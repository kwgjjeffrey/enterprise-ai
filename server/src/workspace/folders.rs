//! A private index over the two existing access-controlled file stores.
use super::*;
use sqlx::PgConnection;
use uuid::Uuid;

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub(super) struct Folder {
    pub(super) id: Uuid,
    parent_id: Option<Uuid>,
    name: String,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum FileKind {
    Document,
    Spreadsheet,
    TaskList,
}

#[derive(Deserialize)]
#[serde(
    tag = "action",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(super) enum Operation {
    Create {
        name: String,
        parent_id: Option<Uuid>,
    },
    Rename {
        id: Uuid,
        name: String,
    },
    Move {
        id: Uuid,
        parent_id: Option<Uuid>,
    },
    Remove {
        id: Uuid,
    },
    File {
        id: Uuid,
        kind: FileKind,
        parent_id: Option<Uuid>,
    },
}

pub(super) async fn list(conn: &mut PgConnection, actor: UserId) -> sqlx::Result<Vec<Folder>> {
    sqlx::query_as(
        "SELECT id, parent_id, name FROM docs_folders WHERE user_id=$1 ORDER BY lower(name), id",
    )
    .bind(actor)
    .fetch_all(conn)
    .await
}

fn name(input: &str) -> Result<&str, ApiError> {
    let value = input.trim();
    if value.is_empty() || value.chars().count() > 120 || value.chars().any(char::is_control) {
        return Err(ApiError::Invalid(
            "Enter a folder name of 1 to 120 characters.".into(),
        ));
    }
    Ok(value)
}

const MISSING: ApiError = ApiError::NotFound("Folder no longer available.");

pub(super) async fn organize(
    State(assets): State<Assets>,
    Extension(actor): Extension<UserId>,
    Extension(access): Extension<AssetAccess>,
    headers: HeaderMap,
    Json(operation): Json<Operation>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let areas = match operation {
        Operation::File {
            kind: FileKind::Document,
            ..
        } => &["docs"][..],
        Operation::File {
            kind: FileKind::Spreadsheet,
            ..
        } => &["sheets"][..],
        Operation::File {
            kind: FileKind::TaskList,
            ..
        } => &["task-lists"][..],
        _ => &["docs", "sheets", "task-lists"][..],
    };
    let mut permitted = false;
    for area in areas {
        if files::grants(&assets, actor, &access, &headers, area)
            .await?
            .0
        {
            permitted = true;
            break;
        }
    }
    if !permitted {
        return Err(ApiError::Forbidden("Docs is not available."));
    }

    let mut tx = assets.pool.begin().await?;
    // Serialize edits to this account's hierarchy. Opposing moves cannot
    // both pass the ancestor check against the same old tree.
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,51))")
        .bind(actor)
        .execute(&mut *tx)
        .await?;
    let folders = list(&mut tx, actor).await?;
    let find = |id| folders.iter().find(|f| f.id == id).ok_or(MISSING);
    let id = match operation {
        Operation::Create {
            name: input,
            parent_id,
        } => {
            if let Some(parent) = parent_id {
                find(parent)?;
            }
            dao::create(&mut tx, actor, name(&input)?, parent_id).await?
        }
        Operation::Rename { id, name: input } => {
            dao::update(&mut tx, actor, id, name(&input)?, find(id)?.parent_id).await?;
            id
        }
        Operation::Move { id, parent_id } => {
            let mut ancestor = parent_id;
            while let Some(parent) = ancestor {
                if parent == id {
                    return Err(ApiError::Invalid("A folder cannot contain itself.".into()));
                }
                ancestor = find(parent)?.parent_id;
            }
            dao::update(&mut tx, actor, id, &find(id)?.name, parent_id).await?;
            id
        }
        Operation::Remove { id } => {
            find(id)?;
            if folders.iter().any(|f| f.parent_id == Some(id)) {
                return Err(ApiError::Conflict("Move the subfolders first."));
            }
            // Cascades through filing records only. Files return to the root.
            dao::remove(&mut tx, actor, id).await?;
            id
        }
        Operation::File {
            id,
            kind,
            parent_id,
        } => {
            if let Some(parent) = parent_id {
                find(parent)?;
            }
            dao::check_file(&mut tx, actor, kind, id).await?;
            dao::place(&mut tx, actor, kind, id, parent_id).await?;
            id
        }
    };
    crate::realtime::notify(&mut tx, "folders", id, &[actor]).await?;
    tx.commit().await?;
    Ok(Json(serde_json::json!({"id":id})))
}

// Part of the original file creation transaction. An idempotent replay
// must never undo a later move or re-create a removed folder.
pub(crate) async fn file_new(
    conn: &mut PgConnection,
    actor: UserId,
    kind: FileKind,
    id: Uuid,
    folder: Uuid,
) -> Result<(), ApiError> {
    dao::place(conn, actor, kind, id, Some(folder)).await
}

mod dao {
    use super::*;
    fn conflict(error: sqlx::Error) -> ApiError {
        if error
            .as_database_error()
            .is_some_and(|e| e.is_unique_violation())
        {
            return ApiError::Conflict("A folder with this name already exists here.");
        }
        error.into()
    }
    pub(super) async fn create(
        conn: &mut PgConnection,
        actor: UserId,
        name: &str,
        parent: Option<Uuid>,
    ) -> Result<Uuid, ApiError> {
        sqlx::query_scalar(
            "INSERT INTO docs_folders(user_id,name,parent_id) VALUES ($1,$2,$3) RETURNING id",
        )
        .bind(actor)
        .bind(name)
        .bind(parent)
        .fetch_one(conn)
        .await
        .map_err(conflict)
    }
    pub(super) async fn update(
        conn: &mut PgConnection,
        actor: UserId,
        id: Uuid,
        name: &str,
        parent: Option<Uuid>,
    ) -> Result<(), ApiError> {
        sqlx::query("UPDATE docs_folders SET name=$3,parent_id=$4 WHERE user_id=$1 AND id=$2")
            .bind(actor)
            .bind(id)
            .bind(name)
            .bind(parent)
            .execute(conn)
            .await
            .map_err(conflict)?;
        Ok(())
    }
    pub(super) async fn remove(
        conn: &mut PgConnection,
        actor: UserId,
        id: Uuid,
    ) -> sqlx::Result<()> {
        sqlx::query("DELETE FROM docs_folders WHERE user_id=$1 AND id=$2")
            .bind(actor)
            .bind(id)
            .execute(conn)
            .await?;
        Ok(())
    }
    pub(super) async fn check_file(
        conn: &mut PgConnection,
        actor: UserId,
        kind: FileKind,
        id: Uuid,
    ) -> Result<(), ApiError> {
        let query = match kind {
            FileKind::Document => {
                "SELECT id FROM office_documents WHERE id=$2 AND NOT archived AND (owner_id=$1 OR EXISTS(SELECT 1 FROM office_document_members WHERE user_id=$1 AND document_id=$2)) FOR SHARE"
            }
            FileKind::TaskList => {
                "SELECT id FROM task_lists WHERE id=$2 AND NOT archived AND (owner_id=$1 OR EXISTS(SELECT 1 FROM task_list_members WHERE user_id=$1 AND list_id=$2)) FOR SHARE"
            }
            FileKind::Spreadsheet => {
                "SELECT id FROM sheet_workbooks WHERE id=$2 AND NOT archived AND (owner_id=$1 OR EXISTS(SELECT 1 FROM sheet_members WHERE user_id=$1 AND workbook_id=$2)) FOR SHARE"
            }
        };
        sqlx::query(query)
            .bind(actor)
            .bind(id)
            .fetch_optional(conn)
            .await?
            .ok_or(ApiError::NotFound("File no longer available."))?;
        Ok(())
    }
    pub(super) async fn place(
        conn: &mut PgConnection,
        actor: UserId,
        kind: FileKind,
        id: Uuid,
        folder: Option<Uuid>,
    ) -> Result<(), ApiError> {
        let column = match kind {
            FileKind::Document => "document_id",
            FileKind::Spreadsheet => "workbook_id",
            FileKind::TaskList => "task_list_id",
        };
        if let Some(folder) = folder {
            let result = sqlx::query(&format!(
                "INSERT INTO docs_filing(user_id,{column},folder_id)
                 SELECT $1,$2,id FROM docs_folders WHERE user_id=$1 AND id=$3 FOR KEY SHARE
                 ON CONFLICT (user_id,{column}) DO UPDATE SET folder_id=excluded.folder_id"
            ))
            .bind(actor)
            .bind(id)
            .bind(folder)
            .execute(conn)
            .await?;
            if result.rows_affected() == 0 {
                return Err(MISSING);
            }
        } else {
            sqlx::query(&format!(
                "DELETE FROM docs_filing WHERE user_id=$1 AND {column}=$2"
            ))
            .bind(actor)
            .bind(id)
            .execute(conn)
            .await?;
        }
        Ok(())
    }
}
