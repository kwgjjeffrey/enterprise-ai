use super::model::*;
use crate::{auth::UserId, http::ApiError};
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

pub const MISSING: ApiError = ApiError::NotFound("Task list not found.");

pub async fn search(pool: &PgPool, actor: UserId, filter: Search) -> Result<Value, ApiError> {
    if !(0..=1000000).contains(&filter.offset) || filter.q.chars().count() > 180 {
        return Err(ApiError::Invalid("Invalid task list search.".into()));
    }
    let mut items:Vec<Value>=sqlx::query_scalar("SELECT jsonb_build_object('id',l.id,'title',l.title,'revision',l.revision,'role',CASE WHEN owner_id=$1 THEN 'owner' ELSE m.role END)
        FROM task_lists l LEFT JOIN task_list_members m ON l.id=m.list_id AND user_id=$1
        WHERE NOT archived AND (owner_id=$1 OR user_id IS NOT NULL) AND strpos(lower(title),lower($2))>0
        ORDER BY updated_at DESC,id LIMIT 51 OFFSET $3")
        .bind(actor).bind(filter.q.trim()).bind(filter.offset).fetch_all(pool).await?;
    let more = items.len() > 50;
    items.truncate(50);
    Ok(json!({"items":items,"more":more}))
}
pub async fn create(
    c: &mut PgConnection,
    actor: UserId,
    key: Uuid,
    list: &List,
) -> sqlx::Result<(Uuid, bool)> {
    let row = sqlx::query_scalar(
        "INSERT INTO task_lists(owner_id,title,fields,roles,updated_by,create_id)
        VALUES($1,$2,$3,$4,$1,$5) ON CONFLICT(owner_id,create_id) DO NOTHING RETURNING id",
    )
    .bind(actor)
    .bind(&list.title)
    .bind(json!(list.fields))
    .bind(json!(list.roles))
    .bind(key)
    .fetch_optional(&mut *c)
    .await?;
    if let Some(id) = row {
        return Ok((id, true));
    }
    let id = sqlx::query_scalar("SELECT id FROM task_lists WHERE owner_id=$1 AND create_id=$2")
        .bind(actor)
        .bind(key)
        .fetch_one(c)
        .await?;
    Ok((id, false))
}

pub async fn open(
    c: &mut PgConnection,
    actor: UserId,
    id: Uuid,
    write: bool,
) -> Result<File, ApiError> {
    // The role lookup must see membership changes committed while waiting on the lock.
    if write {
        sqlx::query("SELECT id FROM task_lists WHERE id=$1 FOR UPDATE")
            .bind(id)
            .fetch_optional(&mut *c)
            .await?
            .ok_or(MISSING)?;
    }
    let file=sqlx::query_as("SELECT l.id,l.title,l.fields,l.roles,l.owner_id,l.revision,l.schema_revision,l.archived,CASE WHEN owner_id=$2 THEN 'owner' ELSE m.role END AS role
        FROM task_lists l LEFT JOIN task_list_members m ON m.list_id=l.id AND user_id=$2 WHERE l.id=$1
        AND (owner_id=$2 OR (NOT archived AND m.user_id IS NOT NULL))")
        .bind(id).bind(actor).fetch_optional(c).await?.ok_or(MISSING)?;
    Ok(file)
}
pub async fn contents(c: &mut PgConnection, file: &File) -> Result<List, ApiError> {
    let rows: Vec<(String, Value)> = sqlx::query_as(
        "SELECT id,cells FROM task_items WHERE list_id=$1 AND cells IS NOT NULL ORDER BY ordinal",
    )
    .bind(file.id)
    .fetch_all(c)
    .await?;
    Ok(List {
        version: 1,
        id: file.id.to_string(),
        title: file.title.clone(),
        roles: file.roles.as_object().unwrap().clone(),
        fields: file.fields.as_array().unwrap().clone(),
        items: rows
            .into_iter()
            .map(|(id, v)| Item {
                id,
                values: v.as_object().unwrap().clone(),
            })
            .collect(),
    })
}
pub async fn members(c: &mut PgConnection, file: &File) -> sqlx::Result<Vec<Value>> {
    sqlx::query_scalar("SELECT jsonb_build_object('userId',u.id,'role',coalesce(m.role,'owner'),'name',coalesce(nullif(trim(display_name),''),u.email))
        FROM auth_users u LEFT JOIN task_list_members m ON u.id=m.user_id AND m.list_id=$1
        WHERE u.id=$2 OR m.role IS NOT NULL ORDER BY u.id<>$2,u.id")
        .bind(file.id).bind(file.owner_id).fetch_all(c).await
}
pub async fn people(c: &mut PgConnection, q: &str) -> sqlx::Result<Vec<Value>> {
    sqlx::query_scalar("SELECT jsonb_build_object('label',coalesce(nullif(trim(display_name),''),email),'username',id,'avatarUrl',avatar_url,
       'value',jsonb_build_object('type','member','id',id,'name',coalesce(nullif(trim(display_name),''),email),'username',id,'avatarUrl',avatar_url))
       FROM auth_users WHERE strpos(lower(concat_ws(' ',id,display_name,email)),lower($1))>0 ORDER BY (id=$1) DESC,display_name,id LIMIT 20").bind(q).fetch_all(c).await
}
pub async fn share(c: &mut PgConnection, id: Uuid, a: &Access) -> Result<(), ApiError> {
    if a.role == "remove" {
        sqlx::query("DELETE FROM task_list_members WHERE list_id=$1 AND user_id=$2")
            .bind(id)
            .bind(a.user_id)
            .execute(c)
            .await?;
    } else {
        let inserted=sqlx::query("INSERT INTO task_list_members(list_id,user_id,role) SELECT $1,id,$3 FROM auth_users WHERE id=$2
          ON CONFLICT(list_id,user_id) DO UPDATE SET role=excluded.role").bind(id).bind(a.user_id).bind(&a.role).execute(c).await?;
        if inserted.rows_affected() != 1 {
            return Err(ApiError::Invalid("Select an existing account.".into()));
        }
    }
    Ok(())
}
pub async fn add(c: &mut PgConnection, id: Uuid, items: &[Item]) -> Result<(), ApiError> {
    let count=sqlx::query("INSERT INTO task_items(list_id,id,cells) SELECT $1,x->>'id',x->'values' FROM jsonb_array_elements($2) WITH ORDINALITY AS t(x,n) ORDER BY n ON CONFLICT DO NOTHING")
       .bind(id).bind(json!(items)).execute(c).await?.rows_affected();
    if count != items.len() as u64 {
        return Err(ApiError::Conflict("This task ID has already been used."));
    }
    Ok(())
}
pub async fn save_item(
    c: &mut PgConnection,
    id: Uuid,
    key: &str,
    item: Option<&Item>,
) -> Result<(), ApiError> {
    let count = sqlx::query(
        "UPDATE task_items SET cells=$3 WHERE list_id=$1 AND id=$2 AND cells IS NOT NULL",
    )
    .bind(id)
    .bind(key)
    .bind(item.map(|i| json!(i.values)))
    .execute(c)
    .await?
    .rows_affected();
    if count != 1 {
        return Err(ApiError::Conflict("This task was removed."));
    }
    Ok(())
}
pub async fn replay(
    c: &mut PgConnection,
    actor: UserId,
    id: Uuid,
    key: Uuid,
    digest: &[u8],
) -> Result<Option<Receipt>, ApiError> {
    let saved: Option<(Vec<u8>, i64, Option<String>)> = sqlx::query_as(
        "SELECT digest,revision,task_id FROM task_list_mutations
       WHERE list_id=$1 AND actor_id=$2 AND mutation_id=$3",
    )
    .bind(id)
    .bind(actor)
    .bind(key)
    .fetch_optional(c)
    .await?;
    match saved {
        None => Ok(None),
        Some((old, revision, task_id)) if old == digest => Ok(Some(Receipt {
            id,
            revision,
            task_id,
        })),
        _ => Err(ApiError::Conflict(
            "Use a new mutation ID for a different change.",
        )),
    }
}
pub async fn advance(
    c: &mut PgConnection,
    file: &File,
    actor: UserId,
    list: &List,
    structural: bool,
) -> sqlx::Result<()> {
    sqlx::query("UPDATE task_lists SET updated_at=now(),updated_by=$2,revision=revision+1,title=$3,fields=$4,archived=$5,
        schema_revision=CASE WHEN $6 THEN revision+1 ELSE schema_revision END WHERE id=$1")
        .bind(file.id).bind(actor).bind(&list.title).bind(json!(list.fields)).bind(file.archived).bind(structural).execute(c).await?;
    Ok(())
}
pub async fn record(
    c: &mut PgConnection,
    actor: UserId,
    key: Uuid,
    digest: &[u8],
    saved: &Receipt,
    extra: Option<UserId>,
) -> sqlx::Result<()> {
    sqlx::query("INSERT INTO task_list_mutations(list_id,actor_id,mutation_id,digest,revision,task_id) VALUES($1,$2,$3,$4,$5,$6)")
         .bind(saved.id).bind(actor).bind(key).bind(digest).bind(saved.revision).bind(&saved.task_id).execute(&mut *c).await?;
    let mut users=sqlx::query_scalar("SELECT owner_id FROM task_lists WHERE id=$1 UNION SELECT user_id FROM task_list_members WHERE list_id=$1")
        .bind(saved.id).fetch_all(&mut *c).await?;
    if let Some(user) = extra
        && !users.contains(&user)
    {
        users.push(user)
    }
    crate::realtime::notify(c, "tasks", saved.id, &users).await
}
