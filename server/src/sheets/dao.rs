use super::model::*;
use super::service::address;
use crate::{auth::UserId, http::ApiError};
use sqlx::{PgConnection, PgPool, Postgres, Transaction, types::Json};
use uuid::Uuid;

const SUMMARY: &str = r#"
    SELECT b.id, b.title, b.owner_id, COALESCE(NULLIF(TRIM(u.display_name),''),u.id) AS owner_name,
           CASE WHEN b.owner_id=$1 THEN 'owner' ELSE m.role END AS role,
           b.updated_by, (extract(epoch FROM b.updated_at) * 1000)::bigint AS updated_at,
           b.revision, b.live_cells AS cell_count, b.archived
    FROM sheet_workbooks b
    JOIN auth_users u ON u.id=b.owner_id
    LEFT JOIN sheet_members m ON m.workbook_id=b.id AND m.user_id=$1
    WHERE (b.owner_id=$1 OR m.user_id IS NOT NULL)"#;

pub async fn list(pool: &PgPool, actor: UserId, index: &Index) -> sqlx::Result<Books> {
    let scope = match index.scope {
        Scope::Owned | Scope::Trash => " AND b.owner_id=$1",
        Scope::Shared => " AND b.owner_id<>$1",
        Scope::All => "",
    };
    let sql = format!(
        "{SUMMARY} {scope} AND b.archived=$2 AND strpos(lower(b.title),lower($3))>0
         ORDER BY b.updated_at DESC,b.id LIMIT $4 OFFSET $5"
    );
    let mut items = sqlx::query_as::<_, Summary>(&sql)
        .bind(actor)
        .bind(matches!(index.scope, Scope::Trash))
        .bind(index.q.trim())
        .bind(PAGE_SIZE + 1)
        .bind(index.offset)
        .fetch_all(pool)
        .await?;
    let has_more = items.len() > PAGE_SIZE as usize;
    items.truncate(PAGE_SIZE as usize);
    Ok(Books { items, has_more })
}

// Read ACL, metadata and cells at one snapshot. An arriving edit cannot advance
// our synchronization cursor past data that this response did not contain.
pub async fn snapshot(pool: &PgPool) -> sqlx::Result<Transaction<'_, Postgres>> {
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        .execute(&mut *tx)
        .await?;
    Ok(tx)
}

pub async fn summary(
    conn: &mut PgConnection,
    actor: UserId,
    id: Uuid,
) -> Result<Summary, ApiError> {
    sqlx::query_as::<_, Summary>(&format!("{SUMMARY} AND b.id=$2 AND NOT b.archived"))
        .bind(actor)
        .bind(id)
        .fetch_optional(conn)
        .await?
        .ok_or(ApiError::NotFound("Workbook not found."))
}

pub async fn tabs(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<Vec<Tab>> {
    sqlx::query_as("SELECT id,name FROM sheet_tabs WHERE workbook_id=$1 ORDER BY ordinal")
        .bind(id)
        .fetch_all(conn)
        .await
}

pub async fn members(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<Vec<Member>> {
    sqlx::query_as(
        "SELECT u.id,COALESCE(NULLIF(TRIM(u.display_name),''),u.id) AS name,m.role
         FROM sheet_members m JOIN auth_users u ON u.id=m.user_id
         WHERE m.workbook_id=$1 ORDER BY lower(u.display_name),u.id",
    )
    .bind(id)
    .fetch_all(conn)
    .await
}

pub async fn object_cells(
    conn: &mut PgConnection,
    id: Uuid,
    tab: Uuid,
    [r1, c1, r2, c2]: [i32; 4],
    offset: usize,
    limit: usize,
    input_limit: i32,
) -> sqlx::Result<Vec<(i32, i32, String, bool)>> {
    sqlx::query_as(
        "SELECT row_idx,col_idx,left(input,$9),char_length(input)>$9
           FROM sheet_cells WHERE workbook_id=$1 AND tab_id=$2
            AND row_idx BETWEEN $3 AND $4 AND col_idx BETWEEN $5 AND $6
            AND (input<>'' OR style<>'{}')
          ORDER BY row_idx,col_idx LIMIT $7 OFFSET $8",
    )
    .bind(id)
    .bind(tab)
    .bind(r1)
    .bind(r2)
    .bind(c1)
    .bind(c2)
    .bind(limit as i64)
    .bind(offset as i64)
    .bind(input_limit)
    .fetch_all(conn)
    .await
}

type StoredCell = (Uuid, i32, i32, String, Json<Style>);
pub async fn cells(
    conn: &mut PgConnection,
    id: Uuid,
    since: Option<i64>,
    rect: Option<(Uuid, [i32; 4])>,
) -> sqlx::Result<Vec<Cell>> {
    const SELECT: &str =
        "SELECT tab_id,row_idx,col_idx,input,style FROM sheet_cells WHERE workbook_id=$1";
    const LIVE: &str = "AND (input<>'' OR style<>'{}')";
    let rows: Vec<StoredCell> = if let Some((tab, [r1, c1, r2, c2])) = rect {
        sqlx::query_as(&format!("{SELECT} {LIVE} AND tab_id=$2 AND row_idx BETWEEN $3 AND $4 AND col_idx BETWEEN $5 AND $6 ORDER BY row_idx,col_idx"))
            .bind(id).bind(tab).bind(r1).bind(r2).bind(c1).bind(c2).fetch_all(conn).await?
    } else if let Some(rev) = since {
        sqlx::query_as(&format!("{SELECT} AND revision > $2 LIMIT $3"))
            .bind(id)
            .bind(rev)
            .bind((MAX_CELLS + 1) as i64)
            .fetch_all(conn)
            .await?
    } else {
        sqlx::query_as(&format!("{SELECT} {LIVE}"))
            .bind(id)
            .fetch_all(conn)
            .await?
    };
    Ok(rows
        .into_iter()
        .map(|(tab_id, r, c, input, style)| Cell {
            tab_id,
            address: address(r, c),
            input,
            style,
        })
        .collect())
}

pub async fn create(
    conn: &mut PgConnection,
    actor: UserId,
    title: &str,
    mutation_id: Uuid,
) -> sqlx::Result<Option<Uuid>> {
    sqlx::query_scalar(
        "INSERT INTO sheet_workbooks(owner_id,title,created_by_mutation,updated_by)
        VALUES ($1,$2,$3,$1) ON CONFLICT (owner_id,created_by_mutation) DO NOTHING RETURNING id",
    )
    .bind(actor)
    .bind(title)
    .bind(mutation_id)
    .fetch_optional(conn)
    .await
}

pub async fn existing_create(
    conn: &mut PgConnection,
    actor: UserId,
    mutation_id: Uuid,
) -> sqlx::Result<Uuid> {
    sqlx::query_scalar(
        "SELECT id FROM sheet_workbooks WHERE owner_id=$1 AND created_by_mutation=$2",
    )
    .bind(actor)
    .bind(mutation_id)
    .fetch_one(conn)
    .await
}

// All mutations, including revocation and structural changes, take the same lock.
// Check membership again after obtaining it. A writer waiting on a revocation
// must never use the statement snapshot from before the wait.
pub async fn lock(conn: &mut PgConnection, actor: UserId, id: Uuid) -> Result<Locked, ApiError> {
    sqlx::query_as(
        "SELECT id,owner_id,revision,structure_revision,archived,live_cells,input_bytes
        FROM sheet_workbooks WHERE id=$1 AND (owner_id=$2 OR EXISTS (
            SELECT FROM sheet_members WHERE workbook_id=$1 AND user_id=$2)) FOR UPDATE",
    )
    .bind(id)
    .bind(actor)
    .fetch_optional(conn)
    .await?
    .ok_or(ApiError::NotFound("Workbook not found."))
}

pub async fn role(
    conn: &mut PgConnection,
    id: Uuid,
    actor: UserId,
) -> sqlx::Result<Option<String>> {
    sqlx::query_scalar("SELECT role FROM sheet_members WHERE workbook_id=$1 AND user_id=$2")
        .bind(id)
        .bind(actor)
        .fetch_optional(conn)
        .await
}

pub async fn replay(
    conn: &mut PgConnection,
    id: Uuid,
    actor: UserId,
    mutation_id: Uuid,
    digest: &[u8],
) -> Result<Option<Receipt>, ApiError> {
    let stored: Option<(Vec<u8>, i64, Option<Uuid>)> = sqlx::query_as(
        "SELECT digest,revision,tab_id FROM sheet_mutations
        WHERE workbook_id=$1 AND actor_id=$2 AND mutation_id=$3",
    )
    .bind(id)
    .bind(actor)
    .bind(mutation_id)
    .fetch_optional(conn)
    .await?;
    match stored {
        Some((previous, revision, tab_id)) if previous == digest => Ok(Some(Receipt {
            id,
            revision,
            tab_id,
        })),
        Some(_) => Err(ApiError::Conflict(
            "This operation ID was already used. Refresh before retrying.",
        )),
        None => Ok(None),
    }
}

pub async fn insert_tab(conn: &mut PgConnection, id: Uuid, name: &str) -> Result<Uuid, ApiError> {
    sqlx::query_scalar(
        "INSERT INTO sheet_tabs(workbook_id,name,ordinal)
        SELECT $1,$2,COALESCE(max(ordinal),0)+1 FROM sheet_tabs WHERE workbook_id=$1
        ON CONFLICT DO NOTHING RETURNING id",
    )
    .bind(id)
    .bind(name)
    .fetch_optional(conn)
    .await?
    .ok_or_else(|| ApiError::Invalid("A worksheet with that name already exists.".into()))
}
pub async fn rename_tab(
    conn: &mut PgConnection,
    id: Uuid,
    tab: Uuid,
    name: &str,
) -> Result<(), ApiError> {
    let changed = sqlx::query("UPDATE sheet_tabs SET name=$3 WHERE workbook_id=$1 AND id=$2
        AND NOT EXISTS (SELECT FROM sheet_tabs WHERE workbook_id=$1 AND id<>$2 AND lower(name)=lower($3))")
        .bind(id).bind(tab).bind(name).execute(conn).await?.rows_affected();
    if changed == 0 {
        return Err(ApiError::Invalid(
            "A worksheet with that name already exists.".into(),
        ));
    }
    Ok(())
}

pub async fn references(
    conn: &mut PgConnection,
    id: Uuid,
    skip: Option<Uuid>,
) -> sqlx::Result<Vec<(Uuid, i32, i32, String)>> {
    sqlx::query_as(
        "SELECT tab_id,row_idx,col_idx,input FROM sheet_cells WHERE workbook_id=$1
       AND ($2::uuid IS NULL OR tab_id<>$2) AND left(input,1)='=' AND strpos(input,'!')>0",
    )
    .bind(id)
    .bind(skip)
    .fetch_all(conn)
    .await
}

pub async fn delete_tab(conn: &mut PgConnection, id: Uuid, tab: Uuid) -> sqlx::Result<Delta> {
    let delta = sqlx::query_as(
        "SELECT false AS conflict,-count(*) AS cells,-coalesce(sum(octet_length(input)),0) AS bytes
        FROM sheet_cells WHERE workbook_id=$1 AND tab_id=$2 AND (input<>'' OR style<>'{}')",
    )
    .bind(id)
    .bind(tab)
    .fetch_one(&mut *conn)
    .await?;
    sqlx::query("DELETE FROM sheet_tabs WHERE workbook_id=$1 AND id=$2")
        .bind(id)
        .bind(tab)
        .execute(conn)
        .await?;
    Ok(delta)
}

pub async fn rename(conn: &mut PgConnection, id: Uuid, name: &str) -> sqlx::Result<()> {
    sqlx::query("UPDATE sheet_workbooks SET title=$2 WHERE id=$1")
        .bind(id)
        .bind(name)
        .execute(conn)
        .await?;
    Ok(())
}
pub async fn archive(conn: &mut PgConnection, id: Uuid, archived: bool) -> sqlx::Result<()> {
    if archived {
        sqlx::query("DELETE FROM sheet_presence WHERE workbook_id=$1")
            .bind(id)
            .execute(&mut *conn)
            .await?;
    }
    sqlx::query("UPDATE sheet_workbooks SET archived=$2 WHERE id=$1")
        .bind(id)
        .bind(archived)
        .execute(conn)
        .await?;
    Ok(())
}

pub async fn set_role(
    conn: &mut PgConnection,
    id: Uuid,
    user: UserId,
    role: Role,
) -> Result<(), ApiError> {
    if role != Role::Editor {
        sqlx::query("DELETE FROM sheet_presence WHERE workbook_id=$1 AND user_id=$2")
            .bind(id)
            .bind(user)
            .execute(&mut *conn)
            .await?;
    }
    if role == Role::Remove {
        let n = sqlx::query("DELETE FROM sheet_members WHERE workbook_id=$1 AND user_id=$2")
            .bind(id)
            .bind(user)
            .execute(conn)
            .await?
            .rows_affected();
        if n == 0 {
            return Err(ApiError::Invalid(
                "This account is not a collaborator.".into(),
            ));
        }
    } else {
        let n = sqlx::query(
            "INSERT INTO sheet_members(workbook_id,user_id,role)
            SELECT $1,id,$3 FROM workspace_users WHERE id=$2
            ON CONFLICT (workbook_id,user_id) DO UPDATE SET role=EXCLUDED.role",
        )
        .bind(id)
        .bind(user)
        .bind(if role == Role::Editor {
            "editor"
        } else {
            "viewer"
        })
        .execute(&mut *conn)
        .await?
        .rows_affected();
        if n == 0 {
            return Err(ApiError::Invalid("Account not found.".into()));
        }
        let count: i64 =
            sqlx::query_scalar("SELECT count(*) FROM sheet_members WHERE workbook_id=$1")
                .bind(id)
                .fetch_one(conn)
                .await?;
        if count > MAX_MEMBERS {
            return Err(ApiError::Invalid(format!(
                "A workbook can have up to {MAX_MEMBERS} collaborators."
            )));
        }
    }
    Ok(())
}

pub async fn has_tab(conn: &mut PgConnection, id: Uuid, tab: Uuid) -> sqlx::Result<bool> {
    sqlx::query_scalar("SELECT EXISTS(SELECT FROM sheet_tabs WHERE workbook_id=$1 AND id=$2)")
        .bind(id)
        .bind(tab)
        .fetch_one(conn)
        .await
}

// Batch parameters keep round trips and prepared statement size constant.
// Null input/style means preserve that field, whereas an empty string/object
// explicitly clears it. Tombstones protect a remote clear from stale writes.
pub async fn apply(
    conn: &mut PgConnection,
    id: Uuid,
    batch: Batch,
    expected: i64,
    revision: i64,
) -> sqlx::Result<Delta> {
    if batch.rows.is_empty() {
        return Ok(Delta::default());
    }
    sqlx::query_as(
        "WITH patch AS MATERIALIZED (
            SELECT p.r,p.c,coalesce(p.v,s.input,'') AS v,coalesce(p.f::jsonb,s.style,'{}') AS f,
                   coalesce(s.input,'') AS old_v,coalesce(s.style,'{}') AS old_f,coalesce(s.revision,0) AS old_rev
            FROM unnest($3::int[],$4::int[],$5::text[],$6::text[]) AS p(r,c,v,f)
            LEFT JOIN sheet_cells s ON s.workbook_id=$1 AND s.tab_id=$2 AND s.row_idx=p.r AND s.col_idx=p.c
         ), written AS (
            INSERT INTO sheet_cells(workbook_id,tab_id,row_idx,col_idx,input,style,revision)
            SELECT $1,$2,r,c,v,f,$8 FROM patch WHERE (v,f)<>(old_v,old_f) AND old_rev<=$7
            ON CONFLICT (workbook_id,tab_id,row_idx,col_idx) DO UPDATE
            SET input=EXCLUDED.input,style=EXCLUDED.style,revision=EXCLUDED.revision
         )
         SELECT bool_or(old_rev>$7) AS conflict,
            sum((v<>'' OR f<>'{}')::integer - (old_v<>'' OR old_f<>'{}')::integer) AS cells,
            sum(octet_length(v)-octet_length(old_v)) AS bytes FROM patch"
    ).bind(id).bind(batch.tab_id).bind(batch.rows).bind(batch.columns)
        .bind(batch.values).bind(batch.styles).bind(expected).bind(revision)
        .fetch_one(conn).await
}

pub async fn advance(
    conn: &mut PgConnection,
    book: &Locked,
    revision: i64,
    structural: bool,
    actor: UserId,
) -> sqlx::Result<()> {
    sqlx::query("UPDATE sheet_workbooks SET revision=$2, updated_at=clock_timestamp(), updated_by=$3,
        live_cells=$4,input_bytes=$5,structure_revision=CASE WHEN $6 THEN $2 ELSE structure_revision END
        WHERE id=$1")
        .bind(book.id).bind(revision).bind(actor).bind(book.live_cells).bind(book.input_bytes)
        .bind(structural).execute(&mut *conn).await?;
    if revision > SYNC_WINDOW {
        sqlx::query("DELETE FROM sheet_cells WHERE workbook_id=$1 AND input='' AND style='{}' AND revision<=$2")
            .bind(book.id).bind(revision-SYNC_WINDOW).execute(conn).await?;
    }
    Ok(())
}

pub async fn record(
    conn: &mut PgConnection,
    actor: UserId,
    mutation_id: Uuid,
    digest: &[u8],
    receipt: Receipt,
    removed: Option<UserId>,
) -> sqlx::Result<()> {
    sqlx::query(
        "INSERT INTO sheet_mutations(workbook_id,actor_id,mutation_id,digest,revision,tab_id)
        VALUES ($1,$2,$3,$4,$5,$6)",
    )
    .bind(receipt.id)
    .bind(actor)
    .bind(mutation_id)
    .bind(digest)
    .bind(receipt.revision)
    .bind(receipt.tab_id)
    .execute(&mut *conn)
    .await?;
    let mut users: Vec<UserId> = sqlx::query_scalar(
        "SELECT owner_id FROM sheet_workbooks WHERE id=$1
        UNION ALL SELECT user_id FROM sheet_members WHERE workbook_id=$1",
    )
    .bind(receipt.id)
    .fetch_all(&mut *conn)
    .await?;
    if let Some(user) = removed {
        users.push(user);
    }
    crate::realtime::notify(conn, "sheets", receipt.id, &users).await
}

pub async fn presence_access(
    conn: &mut PgConnection,
    actor: UserId,
    id: Uuid,
) -> Result<(UserId, i64), ApiError> {
    sqlx::query_as(
        "SELECT owner_id,revision FROM sheet_workbooks WHERE id=$1 AND NOT archived
           AND (owner_id=$2 OR EXISTS (
               SELECT FROM sheet_members WHERE workbook_id=$1 AND user_id=$2)) FOR SHARE",
    )
    .bind(id)
    .bind(actor)
    .fetch_optional(conn)
    .await?
    .ok_or(ApiError::NotFound("Workbook not found."))
}

pub async fn leave(
    conn: &mut PgConnection,
    id: Uuid,
    actor: UserId,
    client: Uuid,
) -> sqlx::Result<bool> {
    Ok(sqlx::query(
        "DELETE FROM sheet_presence WHERE workbook_id=$1 AND user_id=$2 AND client_id=$3",
    )
    .bind(id)
    .bind(actor)
    .bind(client)
    .execute(conn)
    .await?
    .rows_affected()
        != 0)
}

pub async fn move_cursor(
    conn: &mut PgConnection,
    id: Uuid,
    actor: UserId,
    client: Uuid,
    tab: Uuid,
    range: &str,
    moved: bool,
) -> Result<bool, ApiError> {
    let exists: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT FROM sheet_tabs WHERE workbook_id=$1 AND id=$2)")
            .bind(id)
            .bind(tab)
            .fetch_one(&mut *conn)
            .await?;
    if !exists {
        return Err(ApiError::Conflict("The worksheet is no longer available."));
    }
    // A background refresh must never displace a newer foreground tab.
    // Unchanged refreshes avoid rewriting a row for seven seconds.
    let changed = sqlx::query_scalar::<_, bool>(
        "INSERT INTO sheet_presence AS p(workbook_id,user_id,client_id,tab_id,selection)
         VALUES($1,$2,$3,$4,$5)
         ON CONFLICT (workbook_id,user_id) DO UPDATE
         SET client_id=$3,tab_id=$4,selection=$5,seen_at=statement_timestamp(),
             moved_at=CASE WHEN (p.tab_id,p.selection) IS DISTINCT FROM ($4,$5)
                         OR p.seen_at<statement_timestamp()-interval '25 seconds'
                       THEN statement_timestamp() ELSE p.moved_at END
         WHERE ($6 OR p.client_id=$3 OR p.seen_at<statement_timestamp()-interval '25 seconds')
           AND ((p.client_id,p.tab_id,p.selection) IS DISTINCT FROM ($3,$4,$5)
                OR p.seen_at<statement_timestamp()-interval '7 seconds')
         RETURNING moved_at=seen_at",
    )
    .bind(id)
    .bind(actor)
    .bind(client)
    .bind(tab)
    .bind(range)
    .bind(moved)
    .fetch_optional(conn)
    .await?;
    Ok(changed.unwrap_or(false))
}

pub async fn selections(
    conn: &mut PgConnection,
    id: Uuid,
    actor: UserId,
    owner: UserId,
) -> sqlx::Result<Vec<Selection>> {
    // A crashed tab cannot keep a presence row visible. Cleanup is bounded
    // and skips any row that another request is currently refreshing.
    sqlx::query(
        "DELETE FROM sheet_presence WHERE (workbook_id,user_id) IN
         (SELECT workbook_id,user_id FROM sheet_presence
          WHERE seen_at<statement_timestamp()-interval '25 seconds' LIMIT 32 FOR UPDATE SKIP LOCKED)"
    ).execute(&mut *conn).await?;
    sqlx::query_as(
        "SELECT p.user_id,COALESCE(NULLIF(TRIM(u.display_name),''),u.id) AS name,
                p.tab_id,p.selection AS range
         FROM sheet_presence p JOIN auth_users u ON u.id=p.user_id
         WHERE p.workbook_id=$1 AND p.user_id<>$2
           AND p.seen_at>=statement_timestamp()-interval '25 seconds'
           AND (p.user_id=$3 OR EXISTS (SELECT FROM sheet_members m
               WHERE m.workbook_id=$1 AND m.user_id=p.user_id AND m.role='editor'))
         ORDER BY p.user_id",
    )
    .bind(id)
    .bind(actor)
    .bind(owner)
    .fetch_all(conn)
    .await
}
