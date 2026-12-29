use super::{dao, model::*, validation};
use crate::{
    auth::UserId,
    http::{self, ApiError},
    objects::page::Read,
    workspace::folders::{FileKind, file_new},
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

const STALE: ApiError =
    ApiError::Conflict("The task list changed. Review the latest values before saving.");
const VIEWER: ApiError = ApiError::Forbidden("You can only view this task list.");
const OWNER: ApiError = ApiError::Forbidden("Only the owner can manage sharing and archiving.");

pub async fn create(pool: &PgPool, actor: UserId, input: Create) -> Result<Receipt, ApiError> {
    let digest = Sha256::digest(serde_json::to_vec(&input).unwrap());
    let mut list = input
        .list
        .unwrap_or_else(|| blank("Untitled task list".into()));
    if let Some(title) = input.title {
        list.title = title;
    }
    http::text(&mut list.title, "Title", 180, true)?;
    validation::normalize(&mut list.fields)?;
    validation::validate(&list)?;
    let mut tx = pool.begin().await?;
    let (id, new) = dao::create(&mut tx, actor, input.mutation_id, &list).await?;
    if !new {
        return dao::replay(&mut tx, actor, id, input.mutation_id, &digest)
            .await?
            .ok_or(STALE);
    }
    if let Some(folder) = input.folder_id {
        file_new(&mut tx, actor, FileKind::TaskList, id, folder).await?
    }
    dao::add(&mut tx, id, &list.items).await?;
    let saved = Receipt {
        id,
        revision: 1,
        task_id: None,
    };
    dao::record(&mut tx, actor, input.mutation_id, &digest, &saved, None).await?;
    tx.commit().await?;
    Ok(saved)
}

async fn snapshot(c: &mut PgConnection, actor: UserId, id: Uuid) -> Result<File, ApiError> {
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        .execute(&mut *c)
        .await?;
    dao::open(c, actor, id, false).await
}

pub async fn read(pool: &PgPool, actor: UserId, id: Uuid) -> Result<Value, ApiError> {
    let mut tx = pool.begin().await?;
    let file = snapshot(&mut tx, actor, id).await?;
    let list = dao::contents(&mut tx, &file).await?;
    let members = dao::members(&mut tx, &file).await?;
    tx.commit().await?;
    Ok(
        json!({"list":list,"revision":file.revision,"role":file.role,"members":members,"archived":file.archived,"ownerId":file.owner_id}),
    )
}
pub async fn lookup(
    pool: &PgPool,
    actor: UserId,
    id: Uuid,
    field: &str,
    q: &str,
) -> Result<Value, ApiError> {
    let mut tx = pool.begin().await?;
    let file = snapshot(&mut tx, actor, id).await?;
    let q = q.trim();
    let field = file
        .fields
        .as_array()
        .and_then(|fields| {
            fields
                .iter()
                .find(|f| f["id"] == field && f["type"] == "identity")
        })
        .ok_or_else(|| ApiError::Invalid("Select an identity field.".into()))?;
    if q.chars().count() > 200 {
        return Err(ApiError::Invalid(
            "Use a query of at most 200 characters.".into(),
        ));
    }
    let accepts = |kind: &str| {
        field["accepts"]
            .as_array()
            .is_none_or(|kinds| kinds.iter().any(|k| k == kind))
    };
    let mut people = if !q.is_empty() && accepts("member") {
        dao::people(&mut tx, q).await?
    } else {
        vec![]
    };
    // These are the workspace's native assistants. Choosing one is inert.
    if accepts("agent") {
        for (id, name) in [
            ("codex", "Codex"),
            ("myflicker", "MyFlicker"),
            ("workbuddy", "WorkBuddy"),
            ("orca", "Orca"),
        ] {
            if id.contains(&q.to_lowercase()) {
                people.push(json!({"label":name,"value":{"type":"agent","id":id,"name":name}}));
            }
        }
    }
    tx.commit().await?;
    Ok(json!({"items":people}))
}

// Validate the prospective snapshot before touching any row. Under the list lock,
// neither an option removal nor a changed role can race a cell assignment.
fn apply(list: &mut List, op: &Command) -> Result<Option<String>, ApiError> {
    use Command::*;
    let task = match op {
        AddTask { task_id, values } => {
            let id = task_id
                .clone()
                .unwrap_or_else(|| Uuid::new_v4().to_string());
            list.items.push(Item {
                id: id.clone(),
                values: values.clone(),
            });
            Some(id)
        }
        UpdateTask {
            task_id,
            changes,
            expected,
        } => {
            let item = list
                .items
                .iter_mut()
                .find(|i| i.id == *task_id)
                .ok_or(STALE)?;
            if changes.is_empty() {
                return Err(ApiError::Invalid("Supply changed fields.".into()));
            }
            for key in changes.keys() {
                if expected.get(key) != Some(item.values.get(key).unwrap_or(&Value::Null)) {
                    return Err(STALE);
                }
            }
            item.values.extend(changes.clone());
            Some(task_id.clone())
        }
        RemoveTask { task_id, expected } => {
            let i = list
                .items
                .iter()
                .position(|i| i.id == *task_id && i.values == *expected)
                .ok_or(STALE)?;
            list.items.remove(i);
            Some(task_id.clone())
        }
        AddField { field } => {
            list.fields.push(field.clone());
            None
        }
        UpdateField {
            field_id,
            changes,
            expected,
        } => {
            let field = list
                .fields
                .iter_mut()
                .find(|f| f["id"] == *field_id && *f == expected)
                .ok_or(STALE)?;
            if changes
                .get("type")
                .is_some_and(|kind| kind != &field["type"])
            {
                for key in ["accepts", "dataSource", "options"] {
                    field.as_object_mut().unwrap().remove(key);
                }
            }
            field.as_object_mut().unwrap().extend(changes.clone());
            if field["id"] != *field_id {
                return Err(ApiError::Invalid("Field IDs cannot change.".into()));
            }
            None
        }
        RenameList { title, expected } => {
            if &list.title != expected {
                return Err(STALE);
            }
            list.title = title.clone();
            http::text(&mut list.title, "Title", 180, true)?;
            None
        }
        Archive | Restore => None,
    };
    validation::normalize(&mut list.fields)?;
    validation::validate(list)?;
    Ok(task)
}

pub enum Edit {
    Content(Change),
    Sharing(Access),
}
pub async fn mutate(
    pool: &PgPool,
    actor: UserId,
    id: Uuid,
    edit: Edit,
) -> Result<Receipt, ApiError> {
    let (key, expected, body) = match &edit {
        Edit::Content(c) => (c.mutation_id, c.expected_revision, json!(c)),
        Edit::Sharing(a) => (a.mutation_id, a.expected_revision, json!(a)),
    };
    let digest = Sha256::digest(serde_json::to_vec(&body).unwrap());
    let mut tx = pool.begin().await?;
    let mut file = dao::open(&mut tx, actor, id, true).await?;
    let owner = file.owner_id == actor;
    if file.role == "viewer" {
        return Err(VIEWER);
    }
    if let Some(previous) = dao::replay(&mut tx, actor, id, key, &digest).await? {
        return Ok(previous);
    }
    let cells = matches!(
        &edit,
        Edit::Content(Change {
            command: Command::UpdateTask { .. }
                | Command::AddTask { .. }
                | Command::RemoveTask { .. },
            ..
        })
    );
    let restore = matches!(
        edit,
        Edit::Content(Change {
            command: Command::Restore,
            ..
        })
    );
    if file.archived != restore
        || expected > file.revision
        || expected < file.schema_revision
        || (!cells && expected != file.revision)
    {
        return Err(STALE);
    }
    let mut list = dao::contents(&mut tx, &file).await?;
    let mut removed = None;
    let mut task_id = None;
    match edit {
        Edit::Content(change) => {
            task_id = apply(&mut list, &change.command)?;
            match change.command {
                Command::Archive | Command::Restore => {
                    if !owner {
                        return Err(OWNER);
                    }
                    file.archived = !restore;
                }
                Command::AddTask { .. } => {
                    dao::add(&mut tx, id, &list.items[list.items.len() - 1..]).await?
                }
                Command::UpdateTask { task_id: key, .. }
                | Command::RemoveTask { task_id: key, .. } => {
                    dao::save_item(&mut tx, id, &key, list.items.iter().find(|v| v.id == key))
                        .await?
                }
                _ => {}
            }
        }
        Edit::Sharing(a) => {
            if !owner {
                return Err(OWNER);
            }
            if a.user_id == actor || !matches!(a.role.as_str(), "viewer" | "editor" | "remove") {
                return Err(ApiError::Invalid(
                    "Choose another registered user and an access level.".into(),
                ));
            }
            if a.role == "remove" {
                removed = Some(a.user_id)
            }
            dao::share(&mut tx, id, &a).await?;
            if dao::members(&mut tx, &file).await?.len() > 201 {
                return Err(ApiError::Invalid("Share with at most 200 people.".into()));
            }
        }
    }
    dao::advance(&mut tx, &file, actor, &list, !cells).await?;
    let saved = Receipt {
        id,
        revision: file.revision + 1,
        task_id,
    };
    dao::record(&mut tx, actor, key, &digest, &saved, removed).await?;
    tx.commit().await?;
    Ok(saved)
}

pub async fn reference(
    pool: &PgPool,
    read: Read<'_>,
    id: Uuid,
    task: Option<String>,
) -> Result<Value, ApiError> {
    let mut tx = pool.begin().await?;
    let file = snapshot(&mut tx, read.actor, id).await?;
    if file.archived {
        return Err(dao::MISSING);
    }
    let mut list = dao::contents(&mut tx, &file).await?;
    tx.commit().await?;
    let revision = file.revision.to_string();
    let root = format!("sem://docs/task-lists/{id}");
    if let Some(key) = &task {
        list.items.retain(|i| i.id == *key);
        if list.items.is_empty() {
            return Err(ApiError::NotFound("Task not found."));
        }
    }
    let total = list.items.len();
    let (span, next) = read.page(&revision, "tasks")?.window(total, 20)?;
    let items = list.items[span.clone()]
        .iter()
        .map(|i| json!({"id":i.id,"values":i.values,"path":format!("{root}/items/{}",i.id)}))
        .collect::<Vec<_>>();
    Ok(
        json!({"type":if task.is_some(){"task"}else{"taskList"},"id":id,"version":1,"taskId":task,"title":list.title,"roles":list.roles,"fields":list.fields,
       "items":items,"total":total,"start":span.start,"next":next,"revision":revision,"links":{"list":root}}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    fn op(v: Value) -> Command {
        serde_json::from_value(v).unwrap()
    }
    fn example() -> List {
        let mut l = blank("Release".into());
        assert!(apply(&mut l,&op(json!({"operation":"add_task","taskId":"item","values":{"title":"Test","status":"todo"}}))).is_ok());
        l
    }
    #[test]
    fn independent_cells_merge_and_same_cell_conflicts() {
        let mut l = example();
        let edit = op(
            json!({"operation":"update_task","taskId":"item","changes":{"status":"done"},"expected":{"status":"todo"}}),
        );
        assert!(apply(&mut l, &edit).is_ok());
        assert!(apply(&mut l,&op(json!({"operation":"update_task","taskId":"item","changes":{"note":"checked"},"expected":{"note":null}}))).is_ok());
        assert!(apply(&mut l, &edit).is_err());
        assert!(apply(&mut l,&op(json!({"operation":"remove_task","taskId":"item","expected":{"title":"Test","status":"todo"}}))).is_err());
        assert_eq!(l.items[0].values["status"], "done");
        assert_eq!(l.items[0].values["note"], "checked");
    }
    #[test]
    fn cannot_orphan_cell_values() {
        let mut l = example();
        let edit = op(
            json!({"operation":"update_field","fieldId":"status","expected":l.fields[1],"changes":{"options":[{"name":"Done","id":"done"}]}}),
        );
        assert!(apply(&mut l, &edit).is_err());
        let mut l = example();
        for id in ["title", "status", "assignee"] {
            let mut fields = l.fields.clone();
            fields.iter_mut().find(|f| f["id"] == id).unwrap()["type"] = json!("date");
            assert!(
                validation::validate(&List {
                    fields,
                    ..l.clone()
                })
                .is_err()
            )
        }
        l.fields[2]["dataSource"]["method"]["tool"] = json!("arbitrary");
        assert!(validation::normalize(&mut l.fields).is_err());
    }
    #[test]
    fn all_seven_types_and_non_default_roles() {
        let mut l = example();
        l.fields.extend([json!({"id":"cost","type":"number","name":"Cost"}),json!({"id":"tags","type":"multi_select","name":"Tags","options":[{"id":"a","name":"Alpha","color":"#abcDeF"}]}),json!({"id":"approved","type":"boolean","name":"Approved"}),json!({"id":"due","type":"date","name":"Due"})]);
        l.roles.insert("title".into(), json!("note"));
        let cells = &mut l.items[0].values;
        cells.extend(serde_json::from_value::<Cells>(json!({"note":"Release","assignee":{"type":"member","id":"alex.smith"},"cost":0.5,"tags":["a"],"approved":false,"due":"2024-02-29"})).unwrap());
        assert!(validation::validate(&l).is_ok());
        for (id, v) in [
            ("cost", json!("5")),
            ("tags", json!(["a", "a"])),
            ("due", json!("2023-02-29")),
            ("approved", json!(1)),
            ("assignee", json!({"type":"unknown","id":"u"})),
            ("status", json!("bad")),
            ("title", json!(" ")),
        ] {
            let mut bad = l.clone();
            bad.items[0].values.insert(id.into(), v);
            assert!(validation::validate(&bad).is_err(), "{id}");
        }
    }
}
