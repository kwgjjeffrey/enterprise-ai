use super::{crdt::Body, model::*};
use crate::{auth::UserId, http::ApiError};
use sqlx::{PgConnection, PgPool, Postgres, Transaction};
use uuid::Uuid;

pub const BATCH: i64 = 50;

pub async fn library(
    pool: &PgPool,
    actor: UserId,
    input: &LibraryQuery,
) -> sqlx::Result<Vec<ListItem>> {
    sqlx::query_as(
        "WITH visible AS (
           SELECT id, 'owner'::text AS role FROM office_documents
            WHERE owner_id=$1 AND $2 <> 'shared' AND archived=($2='archived')
           UNION ALL
           SELECT m.document_id, m.role FROM office_document_members m
            WHERE m.user_id=$1 AND $2 IN ('', 'all', 'shared')
         )
         SELECT d.id, d.title, d.owner_id, coalesce(nullif(btrim(u.display_name),''),u.email) AS owner_name,
                v.role, d.revision, d.archived, left(d.plain_text, 180) AS excerpt,
                (extract(epoch FROM d.updated_at)*1000)::bigint AS updated_at
           FROM visible v JOIN office_documents d ON d.id=v.id JOIN auth_users u ON u.id=d.owner_id
          WHERE d.archived=($2='archived')
            AND ($3='' OR strpos(lower(d.title), lower($3))>0 OR strpos(lower(d.plain_text), lower($3))>0)
          ORDER BY d.updated_at DESC, d.id LIMIT $4 OFFSET $5"
    ).bind(actor).bind(&input.scope).bind(&input.q).bind(BATCH+1).bind(input.offset).fetch_all(pool).await
}

/// Keep the header, members, revision window and bytes in a single snapshot.
/// For writes take the same document lock before reading the ACL as the owner
/// takes for grant changes. A blocked writer must see the *new* membership.
pub async fn open(
    pool: &PgPool,
    id: Uuid,
    actor: UserId,
    writing: bool,
) -> Result<(Transaction<'_, Postgres>, Header), ApiError> {
    let mut tx = pool.begin().await?;
    if writing {
        sqlx::query(
            "SELECT id FROM office_documents d
              WHERE id=$1 AND (owner_id=$2 OR EXISTS(
                 SELECT FROM office_document_members m WHERE m.document_id=d.id AND m.user_id=$2))
              FOR UPDATE",
        )
        .bind(id)
        .bind(actor)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(ApiError::NotFound(
            "Document not found or no longer shared.",
        ))?;
    } else {
        sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
            .execute(&mut *tx)
            .await?;
    }
    let header = header(&mut tx, id, actor).await?;
    Ok((tx, header))
}

pub async fn header(conn: &mut PgConnection, id: Uuid, actor: UserId) -> Result<Header, ApiError> {
    sqlx::query_as(
        "SELECT d.id, d.title, d.revision, d.generation, d.access_revision, d.owner_id,
                d.archived, d.updated_by, (extract(epoch FROM d.updated_at)*1000)::bigint AS updated_at,
                CASE WHEN d.owner_id=$2 THEN 'owner' ELSE m.role END AS role
           FROM office_documents d
           LEFT JOIN office_document_members m ON m.document_id=d.id AND m.user_id=$2
          WHERE d.id=$1 AND (d.owner_id=$2 OR (NOT d.archived AND m.role IS NOT NULL))"
    ).bind(id).bind(actor).fetch_optional(conn).await?
        .ok_or(ApiError::NotFound("Document not found or no longer shared."))
}

pub async fn members(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<Vec<Member>> {
    sqlx::query_as(
        "WITH audience AS (
             SELECT owner_id AS user_id, 'owner'::text AS role FROM office_documents WHERE id=$1
             UNION ALL SELECT user_id,role FROM office_document_members WHERE document_id=$1
         )
         SELECT a.user_id, coalesce(nullif(btrim(u.display_name),''),u.email) AS name, a.role
           FROM audience a JOIN auth_users u ON u.id=a.user_id
          ORDER BY (a.role='owner') DESC, name, a.user_id",
    )
    .bind(id)
    .fetch_all(conn)
    .await
}

pub async fn announce(
    conn: &mut PgConnection,
    id: Uuid,
    removed: Option<UserId>,
) -> sqlx::Result<()> {
    let mut users: Vec<UserId> = sqlx::query_scalar(
        "SELECT owner_id FROM office_documents WHERE id=$1
         UNION ALL SELECT user_id FROM office_document_members WHERE document_id=$1",
    )
    .bind(id)
    .fetch_all(&mut *conn)
    .await?;
    if let Some(user) = removed {
        users.push(user);
    }
    crate::realtime::notify(conn, "docs", id, &users).await
}

pub async fn create(
    conn: &mut PgConnection,
    actor: UserId,
    input: &Create,
    body: &Body,
) -> sqlx::Result<(Uuid, bool)> {
    let id: Option<Uuid> = sqlx::query_scalar(
        "INSERT INTO office_documents(owner_id,create_key,title,state,plain_text,updated_by,object_refs)
         VALUES ($1,$2,$3,$4,$5,$1,$6) ON CONFLICT (owner_id,create_key) DO NOTHING RETURNING id",
    )
    .bind(actor)
    .bind(input.operation_id)
    .bind(&input.title)
    .bind(&body.state)
    .bind(&body.text)
    .bind(sqlx::types::Json(&body.references))
    .fetch_optional(&mut *conn)
    .await?;
    if let Some(id) = id {
        checkpoint(conn, id, actor, "create", None, None).await?;
        announce(conn, id, None).await?;
        Ok((id, true))
    } else {
        let existing = sqlx::query_scalar(
            "SELECT id FROM office_documents WHERE owner_id=$1 AND create_key=$2",
        )
        .bind(actor)
        .bind(input.operation_id)
        .fetch_one(conn)
        .await?;
        Ok((existing, false))
    }
}

/// Keep the first readable lines and the editing state on the same revision.
/// The extra character lets the renderer mark a truncated opening.
pub async fn opening(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<(Vec<u8>, String)> {
    sqlx::query_as("SELECT state, left(plain_text, 2401) FROM office_documents WHERE id=$1")
        .bind(id)
        .fetch_one(conn)
        .await
}

pub async fn state(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<Vec<u8>> {
    sqlx::query_scalar("SELECT state FROM office_documents WHERE id=$1")
        .bind(id)
        .fetch_one(conn)
        .await
}

pub async fn text_len(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<i32> {
    sqlx::query_scalar("SELECT char_length(plain_text) FROM office_documents WHERE id=$1")
        .bind(id)
        .fetch_one(conn)
        .await
}

pub async fn excerpt(
    conn: &mut PgConnection,
    id: Uuid,
    range: std::ops::Range<usize>,
) -> sqlx::Result<(String, sqlx::types::Json<Vec<crate::objects::inline::Span>>)> {
    // PostgreSQL indexes UTF-8 characters from one. The object protocol uses
    // zero-based Unicode scalar offsets. Never fetch the binary editor state.
    sqlx::query_as(
        "SELECT substring(plain_text FROM $2 FOR $3),
          coalesce((SELECT jsonb_agg(item ORDER BY (item->>'start')::integer)
              FROM jsonb_array_elements(object_refs) item
              WHERE (item->>'start')::integer >= $2-1 AND (item->>'start')::integer < $2-1+$3),'[]')
         FROM office_documents WHERE id=$1",
    )
    .bind(id)
    .bind(range.start as i32 + 1)
    .bind(range.len() as i32)
    .fetch_one(conn)
    .await
}

pub async fn text(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<String> {
    sqlx::query_scalar("SELECT plain_text FROM office_documents WHERE id=$1")
        .bind(id)
        .fetch_one(conn)
        .await
}

pub async fn changes(
    conn: &mut PgConnection,
    id: Uuid,
    since: i64,
) -> sqlx::Result<Option<Vec<Vec<u8>>>> {
    // Avoid returning an unbounded chain of pastes for a lagging client. In
    // that case the current state alone is a smaller, sufficient Yjs update.
    let deltas: Option<Vec<Vec<u8>>> = sqlx::query_scalar(
        "SELECT CASE WHEN coalesce(sum(octet_length(delta)),0) <= 1048576
          THEN coalesce(array_agg(delta ORDER BY revision), ARRAY[]::bytea[]) END
           FROM office_document_versions WHERE document_id=$1 AND revision>$2 AND delta IS NOT NULL"
    ).bind(id).bind(since).fetch_one(conn).await?;
    Ok(deltas)
}

pub async fn seen(
    conn: &mut PgConnection,
    id: Uuid,
    actor: UserId,
    key: Uuid,
    update: &[u8],
) -> Result<bool, ApiError> {
    let same: Option<bool> = sqlx::query_scalar(
        "SELECT delta=$4 FROM office_document_versions WHERE document_id=$1 AND actor_id=$2 AND operation_id=$3"
    ).bind(id).bind(actor).bind(key).bind(update).fetch_optional(conn).await?;
    match same {
        Some(false) => Err(ApiError::Conflict("This edit ID has already been used.")),
        _ => Ok(same.is_some()),
    }
}

pub async fn save(
    conn: &mut PgConnection,
    header: &mut Header,
    actor: UserId,
    kind: &str,
    body: Option<Body>,
    operation: Option<Uuid>,
) -> sqlx::Result<()> {
    let (revision, updated_at): (i64, i64) = sqlx::query_as(
        "UPDATE office_documents
            SET title=$2, generation=$3, archived=$4, updated_by=$5, updated_at=clock_timestamp(),
                state=coalesce($6,state), plain_text=coalesce($7,plain_text), object_refs=coalesce($8,object_refs), revision=revision+1
          WHERE id=$1 RETURNING revision, (extract(epoch FROM updated_at)*1000)::bigint",
    )
    .bind(header.id)
    .bind(&header.title)
    .bind(header.generation)
    .bind(header.archived)
    .bind(actor)
    .bind(body.as_ref().map(|b| &b.state))
    .bind(body.as_ref().map(|b| &b.text))
    .bind(body.as_ref().map(|b| sqlx::types::Json(&b.references)))
    .fetch_one(&mut *conn)
    .await?;
    header.revision = revision;
    header.updated_at = updated_at;
    header.updated_by = actor;
    checkpoint(
        conn,
        header.id,
        actor,
        kind,
        operation,
        body.and_then(|b| b.delta),
    )
    .await?;
    announce(conn, header.id, None).await
}

async fn checkpoint(
    conn: &mut PgConnection,
    id: Uuid,
    actor: UserId,
    kind: &str,
    operation: Option<Uuid>,
    delta: Option<Vec<u8>>,
) -> sqlx::Result<()> {
    sqlx::query(
        "INSERT INTO office_document_versions(document_id,revision,generation,actor_id,operation_id,kind,title,delta,snapshot)
         SELECT id,revision,generation,$2,$3,$4,title,$5,
                CASE WHEN revision%64=0 OR $4 IN ('create','replace','restore') THEN state END
           FROM office_documents WHERE id=$1"
    ).bind(id).bind(actor).bind(operation).bind(kind).bind(delta).execute(conn).await?;
    Ok(())
}

pub async fn share(conn: &mut PgConnection, id: Uuid, input: &Share) -> Result<(), ApiError> {
    let removed = input.role == "remove";
    if removed {
        if sqlx::query("DELETE FROM office_document_members WHERE document_id=$1 AND user_id=$2")
            .bind(id)
            .bind(input.user_id)
            .execute(&mut *conn)
            .await?
            .rows_affected()
            == 0
        {
            return Err(ApiError::NotFound("This person does not have access."));
        }
        sqlx::query("DELETE FROM office_document_presence WHERE document_id=$1 AND user_id=$2")
            .bind(id)
            .bind(input.user_id)
            .execute(&mut *conn)
            .await?;
    } else {
        if sqlx::query(
            "INSERT INTO office_document_members(document_id,user_id,role)
             SELECT $1,id,$3 FROM workspace_users WHERE id=$2
             ON CONFLICT(document_id,user_id) DO UPDATE SET role=excluded.role",
        )
        .bind(id)
        .bind(input.user_id)
        .bind(&input.role)
        .execute(&mut *conn)
        .await?
        .rows_affected()
            == 0
        {
            return Err(ApiError::Invalid("Choose an existing account.".into()));
        }
    }
    sqlx::query("UPDATE office_documents SET access_revision=access_revision+1 WHERE id=$1")
        .bind(id)
        .execute(&mut *conn)
        .await?;
    announce(conn, id, removed.then_some(input.user_id)).await?;
    Ok(())
}

pub async fn versions(
    conn: &mut PgConnection,
    id: Uuid,
    before: Option<i64>,
) -> sqlx::Result<Vec<Version>> {
    sqlx::query_as(
        "SELECT v.revision, v.kind, v.actor_id, v.title, coalesce(nullif(btrim(u.display_name),''),u.email) AS name,
                (extract(epoch FROM v.changed_at)*1000)::bigint AS changed_at
           FROM office_document_versions v JOIN auth_users u ON u.id=v.actor_id
          WHERE v.document_id=$1 AND v.revision<$2 ORDER BY v.revision DESC LIMIT $3"
    ).bind(id).bind(before.unwrap_or(i64::MAX)).bind(BATCH+1).fetch_all(conn).await
}

pub async fn replay(
    conn: &mut PgConnection,
    id: Uuid,
    revision: i64,
) -> Result<(String, Vec<u8>, Vec<Vec<u8>>), ApiError> {
    let (title, start, state): (String, i64, Vec<u8>) = sqlx::query_as(
        "SELECT target.title, base.revision, base.snapshot
           FROM office_document_versions target JOIN office_document_versions base
             ON base.document_id=target.document_id AND base.generation=target.generation
            AND base.revision<=target.revision AND base.snapshot IS NOT NULL
          WHERE target.document_id=$1 AND target.revision=$2 ORDER BY base.revision DESC LIMIT 1",
    )
    .bind(id)
    .bind(revision)
    .fetch_optional(&mut *conn)
    .await?
    .ok_or(ApiError::NotFound("Version not found."))?;
    let deltas = sqlx::query_scalar(
        "SELECT delta FROM office_document_versions
          WHERE document_id=$1 AND revision>$2 AND revision<=$3 AND delta IS NOT NULL ORDER BY revision"
    ).bind(id).bind(start).bind(revision).fetch_all(conn).await?;
    Ok((title, state, deltas))
}

pub async fn comment_count(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<i64> {
    sqlx::query_scalar(
        "SELECT count(*) FROM office_document_comments WHERE document_id=$1 AND NOT resolved",
    )
    .bind(id)
    .fetch_one(conn)
    .await
}

pub async fn comments(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<Vec<CommentItem>> {
    sqlx::query_as(
        "SELECT c.id,c.actor_id,coalesce(nullif(btrim(u.display_name),''),u.email) AS name,
                c.body,c.object_refs AS \"references\",c.quote,c.generation,c.position,c.revision,c.resolved,
                (extract(epoch FROM c.created_at)*1000)::bigint AS created_at
           FROM office_document_comments c JOIN auth_users u ON u.id=c.actor_id
          WHERE c.document_id=$1 ORDER BY c.resolved,c.created_at DESC LIMIT 200",
    )
    .bind(id)
    .fetch_all(conn)
    .await
}

pub async fn add_comment(
    conn: &mut PgConnection,
    header: &Header,
    actor: UserId,
    input: Comment,
) -> Result<Uuid, ApiError> {
    let id = sqlx::query_scalar(
        "INSERT INTO office_document_comments(document_id,actor_id,operation_id,revision,body,quote,generation,position,object_refs)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT(document_id,actor_id,operation_id) DO UPDATE SET id=office_document_comments.id
         WHERE office_document_comments.body=excluded.body AND office_document_comments.quote=excluded.quote
           AND office_document_comments.object_refs=excluded.object_refs
           AND office_document_comments.generation IS NOT DISTINCT FROM excluded.generation
           AND office_document_comments.position IS NOT DISTINCT FROM excluded.position
         RETURNING id"
    ).bind(header.id).bind(actor).bind(input.operation_id).bind(header.revision)
        .bind(input.body).bind(input.quote).bind(input.generation).bind(input.position)
        .bind(sqlx::types::Json(input.references))
        .fetch_optional(&mut *conn).await?
        .ok_or(ApiError::Conflict("This comment ID has already been used."))?;
    announce(conn, header.id, None).await?;
    Ok(id)
}

pub async fn resolve(
    conn: &mut PgConnection,
    id: Uuid,
    comment: Uuid,
    resolved: bool,
) -> Result<(), ApiError> {
    if sqlx::query("UPDATE office_document_comments SET resolved=$3 WHERE document_id=$1 AND id=$2")
        .bind(id)
        .bind(comment)
        .bind(resolved)
        .execute(&mut *conn)
        .await?
        .rows_affected()
        == 0
    {
        return Err(ApiError::NotFound("Comment not found."));
    }
    announce(conn, id, None).await?;
    Ok(())
}

pub async fn presence_access(
    conn: &mut PgConnection,
    id: Uuid,
    actor: UserId,
) -> Result<Header, ApiError> {
    sqlx::query("SELECT id FROM office_documents d WHERE id=$1 AND (owner_id=$2 OR EXISTS(
                 SELECT FROM office_document_members m WHERE m.document_id=d.id AND m.user_id=$2)) FOR SHARE")
        .bind(id).bind(actor).fetch_optional(&mut *conn).await?
        .ok_or(ApiError::NotFound("Document not found or no longer shared."))?;
    header(conn, id, actor).await
}

pub async fn presence(
    conn: &mut PgConnection,
    id: Uuid,
    actor: UserId,
    input: Presence,
) -> Result<Vec<Participant>, ApiError> {
    if input.leave == Some(true) {
        sqlx::query("DELETE FROM office_document_presence WHERE document_id=$1 AND user_id=$2 AND client_id=$3")
            .bind(id).bind(actor).bind(input.client_id).execute(conn).await?;
        return Ok(vec![]);
    }
    sqlx::query("DELETE FROM office_document_presence WHERE document_id=$1 AND seen_at<clock_timestamp()-interval '30 seconds'")
        .bind(id).execute(&mut *conn).await?;
    let affected = sqlx::query(
        "INSERT INTO office_document_presence(document_id,user_id,client_id,generation,position)
         SELECT $1,$2,$3,$4,$5 WHERE (SELECT count(*) FROM office_document_presence
             WHERE document_id=$1 AND user_id=$2 AND client_id<>$3) < 12
         ON CONFLICT(document_id,client_id) DO UPDATE SET position=excluded.position,
             generation=excluded.generation, seen_at=clock_timestamp()
         WHERE office_document_presence.user_id=excluded.user_id",
    )
    .bind(id)
    .bind(actor)
    .bind(input.client_id)
    .bind(input.generation)
    .bind(input.position)
    .execute(&mut *conn)
    .await?
    .rows_affected();
    if affected == 0 {
        return Err(ApiError::Conflict("This presence session is unavailable."));
    }
    let users = sqlx::query_as(
        "SELECT p.user_id,p.client_id,coalesce(nullif(btrim(u.display_name),''),u.email) AS name,p.position
           FROM office_document_presence p JOIN auth_users u ON u.id=p.user_id
          WHERE p.document_id=$1 AND p.generation=$2 AND p.client_id<>$3 AND p.seen_at>clock_timestamp()-interval '15 seconds'
          ORDER BY p.seen_at DESC LIMIT 100"
    ).bind(id).bind(input.generation).bind(input.client_id).fetch_all(conn).await?;
    Ok(users)
}
