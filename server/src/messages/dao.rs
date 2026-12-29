//! Every read includes membership, or is made after verifying membership in
//! the very same repeatable-read snapshot / locked room transaction.
use super::model::*;
use crate::{auth::UserId, http::ApiError};
use serde_json::Value;
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

pub async fn inbox(pool: &PgPool, actor: UserId) -> sqlx::Result<Vec<Value>> {
    sqlx::query_scalar(r#"
        SELECT jsonb_build_object(
          'id',r.id,'kind',r.kind,'name',CASE WHEN r.kind='direct' THEN coalesce(nullif(other.display_name,''),other.id) ELSE r.name END,
          'ownerId',r.owner_id,'peerId',other.id,'avatarUrl',other.avatar_url,
          'memberCount',(SELECT count(*) FROM message_members n WHERE n.room_id=r.id),
          'faces',CASE WHEN r.kind='group' THEN ARRAY(
              SELECT jsonb_build_object('id',p.id,'displayName',coalesce(nullif(p.display_name,''),p.id),'avatarUrl',p.avatar_url)
              FROM (SELECT n.user_id FROM message_members n WHERE n.room_id=r.id
                    ORDER BY (n.user_id=r.owner_id) DESC,n.user_id LIMIT 9) face
              JOIN auth_users p ON p.id=face.user_id ORDER BY (p.id=r.owner_id) DESC,p.id
          ) END,
          'lastSeq',r.last_seq,'revision',r.revision,'membersRevision',r.members_revision,
          'unread',r.last_seq-a.read_seq,'pinned',a.pinned,'muted',a.muted,
          'activityAt',(extract(epoch FROM r.activity_at)*1000)::bigint,
          'preview',CASE WHEN m.removed THEN 'Message recalled' ELSE coalesce(nullif(left(m.body,160),''),f.name,'') END,
          'lastSender',coalesce(CASE WHEN m.identity='agent' THEN m.agent ELSE nullif(u.display_name,'') END,u.id,'')
        )
        FROM message_members a JOIN message_rooms r ON r.id=a.room_id
        LEFT JOIN LATERAL (SELECT u.id,u.display_name,u.avatar_url FROM message_members b JOIN auth_users u ON u.id=b.user_id
          WHERE r.kind='direct' AND b.room_id=a.room_id AND b.user_id<>a.user_id LIMIT 1) other ON true
        LEFT JOIN message_items m ON m.room_id=r.id AND m.seq=r.last_seq
        LEFT JOIN auth_users u ON u.id=m.sender_id LEFT JOIN message_files f ON f.item_id=m.id
        WHERE a.user_id=$1 ORDER BY a.pinned DESC,r.activity_at DESC,r.id
    "#).bind(actor).fetch_all(pool).await
}

pub async fn search(pool: &PgPool, actor: UserId, input: &Search) -> sqlx::Result<Vec<Value>> {
    let pattern = format!(
        "%{}%",
        input
            .q
            .replace('\\', "\\\\")
            .replace('%', "\\%")
            .replace('_', "\\_")
    );
    sqlx::query_scalar(r#"
        WITH hits AS (
          (SELECT i.id,i.sent_at FROM message_items i
           JOIN message_members a ON a.room_id=i.room_id AND a.user_id=$1
           WHERE ($3::uuid IS NULL OR i.room_id=$3) AND NOT i.removed AND i.body ILIKE $4
           ORDER BY i.sent_at DESC,i.id DESC LIMIT 80)
          UNION
          (SELECT i.id,i.sent_at FROM message_files f JOIN message_items i ON i.id=f.item_id
           JOIN message_members a ON a.room_id=i.room_id AND a.user_id=$1
           WHERE ($3::uuid IS NULL OR i.room_id=$3) AND NOT i.removed AND f.name ILIKE $4
           ORDER BY i.sent_at DESC,i.id DESC LIMIT 80)
        )
        SELECT jsonb_build_object('id',i.id,'roomId',i.room_id,'seq',i.seq,
           'senderId',i.sender_id,'identity',i.identity,'agent',i.agent,
           'sentAt',(extract(epoch FROM i.sent_at)*1000)::bigint,
           'snippet',substring(i.body FROM greatest(1,strpos(lower(i.body),lower($2))-42) FOR 160),'fileName',f.name)
        FROM hits h JOIN message_items i ON i.id=h.id LEFT JOIN message_files f ON f.item_id=i.id
        ORDER BY i.sent_at DESC,i.id DESC LIMIT 80
    "#).bind(actor).bind(&input.q).bind(input.room_id).bind(pattern).fetch_all(pool).await
}

pub async fn room(
    conn: &mut PgConnection,
    actor: UserId,
    id: Uuid,
    write: bool,
) -> Result<Room, ApiError> {
    let room = if write {
        // Re-check membership after locking. A removal committed while the
        // writer was waiting must be visible before any message can be sent.
        let r = sqlx::query_as::<_, Room>("SELECT * FROM message_rooms WHERE id=$1 FOR UPDATE")
            .bind(id)
            .fetch_optional(&mut *conn)
            .await?;
        if r.is_some()
            && sqlx::query_scalar::<_, bool>(
                "SELECT EXISTS (SELECT 1 FROM message_members WHERE room_id=$1 AND user_id=$2)",
            )
            .bind(id)
            .bind(actor)
            .fetch_one(&mut *conn)
            .await?
        {
            r
        } else {
            None
        }
    } else {
        sqlx::query_as("SELECT r.* FROM message_rooms r JOIN message_members m ON r.id=m.room_id WHERE r.id=$1 AND m.user_id=$2")
            .bind(id).bind(actor).fetch_optional(conn).await?
    };
    room.ok_or(ApiError::NotFound("Conversation not found."))
}

pub async fn recipients(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<Vec<UserId>> {
    sqlx::query_scalar("SELECT user_id FROM message_members WHERE room_id=$1")
        .bind(id)
        .fetch_all(conn)
        .await
}
pub async fn members(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<Vec<Value>> {
    sqlx::query_scalar("SELECT jsonb_build_object('id',m.user_id,'readSeq',m.read_seq,'displayName',coalesce(nullif(u.display_name,''),u.id),'avatarUrl',u.avatar_url) FROM message_members m JOIN auth_users u ON u.id=m.user_id WHERE m.room_id=$1 ORDER BY lower(u.display_name),u.id")
        .bind(id).fetch_all(conn).await
}
pub async fn test_contacts(pool: &PgPool) -> sqlx::Result<Vec<Value>> {
    sqlx::query_scalar("SELECT jsonb_build_object('id',id,'displayName',display_name,'email',email) FROM message_test_contacts ORDER BY display_name,id")
        .fetch_all(pool).await
}

pub async fn roster_counts(conn: &mut PgConnection, ids: &[UserId]) -> sqlx::Result<(i64, i64)> {
    sqlx::query_as("SELECT count(*),count(t.id) FROM auth_users u LEFT JOIN message_test_contacts t ON t.id=u.id WHERE u.id=ANY($1)")
        .bind(ids).fetch_one(conn).await
}

pub async fn can_compare(
    conn: &mut PgConnection,
    id: Uuid,
    owner: UserId,
    contact: UserId,
) -> sqlx::Result<bool> {
    sqlx::query_scalar(
        "SELECT coalesce(bool_and(t.id IS NOT NULL) AND bool_or(t.id=$3),false)
       FROM message_members m LEFT JOIN message_test_contacts t ON t.id=m.user_id
       WHERE m.room_id=$1 AND m.user_id<>$2",
    )
    .bind(id)
    .bind(owner)
    .bind(contact)
    .fetch_one(conn)
    .await
}

pub async fn create(
    conn: &mut PgConnection,
    actor: UserId,
    create: &Create,
    key: Option<&str>,
    hash: &[u8],
) -> Result<(Uuid, bool), ApiError> {
    let created:Option<Uuid> = sqlx::query_scalar("INSERT INTO message_rooms(kind,name,owner_id,direct_key,create_key,create_hash) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING RETURNING id")
        .bind(&create.kind).bind(&create.name).bind(actor).bind(key).bind(create.client_id).bind(hash).fetch_optional(&mut *conn).await?;
    if let Some(id) = created {
        return Ok((id, true));
    }
    if let Some((id, previous)) = sqlx::query_as::<_, (Uuid, Option<Vec<u8>>)>(
        "SELECT id,create_hash FROM message_rooms WHERE owner_id=$1 AND create_key=$2",
    )
    .bind(actor)
    .bind(create.client_id)
    .fetch_optional(&mut *conn)
    .await?
    {
        if previous.as_deref() != Some(hash) {
            return Err(ApiError::Conflict(
                "This creation ID belongs to a different conversation.",
            ));
        }
        return Ok((id, false));
    }
    // A concurrent request by either peer may have opened the same direct chat.
    let id = sqlx::query_scalar("SELECT id FROM message_rooms WHERE direct_key=$1")
        .bind(key)
        .fetch_one(conn)
        .await?;
    Ok((id, false))
}

pub async fn roster(
    conn: &mut PgConnection,
    id: Uuid,
    ids: &[UserId],
    last_seq: i64,
) -> sqlx::Result<()> {
    sqlx::query("DELETE FROM message_members WHERE room_id=$1 AND NOT (user_id=ANY($2))")
        .bind(id)
        .bind(ids)
        .execute(&mut *conn)
        .await?;
    sqlx::query("INSERT INTO message_members(room_id,user_id,read_seq) SELECT $1,uid,$3 FROM unnest($2::text[]) uid ON CONFLICT DO NOTHING")
        .bind(id).bind(ids).bind(last_seq).execute(conn).await?;
    Ok(())
}
pub async fn rename(conn: &mut PgConnection, id: Uuid, name: &str) -> sqlx::Result<i64> {
    sqlx::query_scalar("UPDATE message_rooms SET name=$2,revision=revision+1,members_revision=members_revision+1 WHERE id=$1 RETURNING members_revision")
        .bind(id).bind(name).fetch_one(conn).await
}
pub async fn preference(
    conn: &mut PgConnection,
    id: Uuid,
    actor: UserId,
    value: Preferences,
) -> sqlx::Result<()> {
    sqlx::query("UPDATE message_members SET pinned=$3,muted=$4 WHERE room_id=$1 AND user_id=$2")
        .bind(id)
        .bind(actor)
        .bind(value.pinned)
        .bind(value.muted)
        .execute(conn)
        .await?;
    Ok(())
}
pub async fn mark_read(
    conn: &mut PgConnection,
    id: Uuid,
    actor: UserId,
    seq: i64,
) -> sqlx::Result<bool> {
    let result = sqlx::query(
        "UPDATE message_members SET read_seq=$3 WHERE room_id=$1 AND user_id=$2 AND read_seq<$3",
    )
    .bind(id)
    .bind(actor)
    .bind(seq)
    .execute(conn)
    .await?;
    Ok(result.rows_affected() > 0)
}

pub async fn visible_position(
    conn: &mut PgConnection,
    room: Uuid,
    id: Uuid,
) -> Result<i64, ApiError> {
    sqlx::query_scalar("SELECT seq FROM message_items WHERE room_id=$1 AND id=$2 AND NOT removed")
        .bind(room)
        .bind(id)
        .fetch_optional(conn)
        .await?
        .ok_or(ApiError::NotFound("Message not found."))
}

pub async fn window(
    conn: &mut PgConnection,
    id: Uuid,
    actor: UserId,
    low: i64,
    high: i64,
    since: i64,
    limit: i64,
) -> sqlx::Result<Vec<Value>> {
    // Session links and idempotency receipts belong to the sender only.
    // A peer sees the harness and delegator, never identifiers from their client.
    sqlx::query_scalar(r#"
      WITH page AS MATERIALIZED (
          SELECT * FROM message_items WHERE room_id=$1 AND seq BETWEEN $3 AND $4
            AND change_seq>$5 ORDER BY seq DESC LIMIT $6
      )
      SELECT jsonb_build_object(
        'id',i.id,'seq',i.seq,'revision',i.revision,'senderId',i.sender_id,
        'senderName',coalesce(nullif(u.display_name,''),u.id),'avatarUrl',u.avatar_url,
        'body',i.body,'references',i.object_refs,'identity',i.identity,'agent',i.agent,
        'threadId', CASE WHEN i.sender_id=$2 THEN i.thread_id END,
        'clientId', CASE WHEN i.sender_id=$2 THEN i.client_id END,
        'sentAt',(extract(epoch FROM i.sent_at)*1000)::bigint,'removed',i.removed,
        'editedAt',(extract(epoch FROM i.edited_at)*1000)::bigint,
        'attachment',CASE WHEN f.item_id IS NOT NULL THEN jsonb_build_object('name',f.name,'size',octet_length(f.content)) END,
        'reply',CASE WHEN parent.id IS NOT NULL THEN jsonb_build_object('id',parent.id,'seq',parent.seq,
          'senderId',parent.sender_id,'identity',parent.identity,'agent',parent.agent,'removed',parent.removed,
          'body',coalesce(nullif(left(parent.body,200),''),pf.name,'')) END,
        'reactions',coalesce((SELECT jsonb_agg(jsonb_build_object('reaction',reaction,'count',n,'mine',mine) ORDER BY reaction)
           FROM (SELECT reaction,count(*) n,bool_or(user_id=$2) mine FROM message_reactions WHERE item_id=i.id GROUP BY reaction) rr),'[]'::jsonb)
      )
      FROM page i JOIN auth_users u ON u.id=i.sender_id
        LEFT JOIN message_items parent ON parent.room_id=i.room_id AND parent.id=i.reply_to
        LEFT JOIN message_files f ON f.item_id=i.id
        LEFT JOIN message_files pf ON pf.item_id=parent.id
      ORDER BY i.seq
    "#).bind(id).bind(actor).bind(low).bind(high).bind(since).bind(limit).fetch_all(conn).await
}

pub async fn duplicate(
    conn: &mut PgConnection,
    room: Uuid,
    actor: UserId,
    key: Uuid,
) -> sqlx::Result<Option<(Uuid, i64, Vec<u8>)>> {
    sqlx::query_as("SELECT id,seq,request_hash FROM message_items WHERE room_id=$1 AND sender_id=$2 AND client_id=$3")
        .bind(room).bind(actor).bind(key).fetch_optional(conn).await
}
pub async fn existing(
    conn: &mut PgConnection,
    room: Uuid,
    id: Uuid,
) -> Result<(UserId, i64, bool), ApiError> {
    sqlx::query_as(
        "SELECT sender_id, revision, removed FROM message_items WHERE room_id=$1 AND id=$2",
    )
    .bind(room)
    .bind(id)
    .fetch_optional(conn)
    .await?
    .ok_or(ApiError::NotFound("Message not found."))
}

pub async fn insert(
    conn: &mut PgConnection,
    id: Uuid,
    actor: UserId,
    msg: &Send,
    digest: &[u8],
    file: Option<Vec<u8>>,
) -> sqlx::Result<(Uuid, i64)> {
    let row:(Uuid,i64)= sqlx::query_as(r#"
        WITH r AS (UPDATE message_rooms SET last_seq=last_seq+1,revision=revision+1,activity_at=clock_timestamp() WHERE id=$1 RETURNING last_seq,revision)
        INSERT INTO message_items(room_id,seq,change_seq,sender_id,body,client_id,request_hash,reply_to,identity,agent,thread_id,object_refs)
        SELECT $1,last_seq,revision,$2,$3,$4,$5,$6,$7,$8,$9,$10 FROM r RETURNING id,seq
    "#).bind(id).bind(actor).bind(&msg.body).bind(msg.client_id).bind(digest).bind(msg.reply_to)
        .bind(&msg.identity).bind(msg.origin.as_ref().map(|v|&v.agent)).bind(msg.origin.as_ref().map(|v|&v.thread_id))
        .bind(sqlx::types::Json(&msg.references))
        .fetch_one(&mut *conn).await?;
    if let (Some(upload), Some(data)) = (&msg.attachment, file) {
        sqlx::query("INSERT INTO message_files(item_id,name,content) VALUES($1,$2,$3)")
            .bind(row.0)
            .bind(&upload.name)
            .bind(data)
            .execute(conn)
            .await?;
    }
    Ok(row)
}

pub async fn attachment(
    pool: &PgPool,
    actor: UserId,
    room: Uuid,
    id: Uuid,
) -> sqlx::Result<Option<(String, Vec<u8>)>> {
    sqlx::query_as("SELECT f.name,f.content FROM message_files f JOIN message_items i ON f.item_id=i.id JOIN message_members m ON i.room_id=m.room_id WHERE m.user_id=$1 AND i.room_id=$2 AND i.id=$3 AND NOT i.removed")
        .bind(actor).bind(room).bind(id).fetch_optional(pool).await
}
pub async fn edit(conn: &mut PgConnection, room: Uuid, id: Uuid, edit: &Edit) -> sqlx::Result<()> {
    if edit.remove {
        sqlx::query("DELETE FROM message_files WHERE item_id=$1")
            .bind(id)
            .execute(&mut *conn)
            .await?;
        sqlx::query("DELETE FROM message_reactions WHERE item_id=$1")
            .bind(id)
            .execute(&mut *conn)
            .await?;
    }
    sqlx::query(
        r#"WITH r AS (UPDATE message_rooms SET revision=revision+1 WHERE id=$1 RETURNING revision)
        UPDATE message_items SET change_seq=r.revision,
           body=CASE WHEN id=$2 THEN $3 ELSE body END,
           object_refs=CASE WHEN id=$2 THEN $5 ELSE object_refs END,
           revision=message_items.revision+(id=$2)::integer,
           edited_at=CASE WHEN id=$2 THEN clock_timestamp() ELSE edited_at END,
           removed=CASE WHEN id=$2 THEN $4 ELSE removed END
        FROM r WHERE room_id=$1 AND (id=$2 OR reply_to=$2)"#,
    )
    .bind(room)
    .bind(id)
    .bind(&edit.body)
    .bind(edit.remove)
    .bind(sqlx::types::Json(&edit.references))
    .execute(conn)
    .await?;
    Ok(())
}
pub async fn react(
    conn: &mut PgConnection,
    room: Uuid,
    id: Uuid,
    actor: UserId,
    value: &Reaction,
) -> sqlx::Result<bool> {
    let sql = if value.active {
        "INSERT INTO message_reactions(item_id,user_id,reaction) VALUES($1,$2,$3) ON CONFLICT DO NOTHING"
    } else {
        "DELETE FROM message_reactions WHERE item_id=$1 AND user_id=$2 AND reaction=$3"
    };
    let changed = sqlx::query(sql)
        .bind(id)
        .bind(actor)
        .bind(&value.reaction)
        .execute(&mut *conn)
        .await?
        .rows_affected()
        > 0;
    if changed {
        sqlx::query("WITH r AS (UPDATE message_rooms SET revision=revision+1 WHERE id=$1 RETURNING revision) UPDATE message_items SET change_seq=r.revision FROM r WHERE id=$2")
            .bind(room).bind(id).execute(conn).await?;
    }
    Ok(changed)
}

pub async fn unread(pool: &PgPool, actor: UserId) -> sqlx::Result<i64> {
    sqlx::query_scalar(
        "SELECT coalesce(sum(r.last_seq - m.read_seq),0)::bigint FROM message_members m
          JOIN message_rooms r ON m.room_id=r.id WHERE m.user_id=$1 AND NOT m.muted",
    )
    .bind(actor)
    .fetch_one(pool)
    .await
}

// Called only inside the same read-only snapshot as room(). Select no local
// session ID, reply, reaction, private sender receipt or attachment bytes.
pub async fn object_messages(
    conn: &mut PgConnection,
    id: Uuid,
    low: i64,
    high: i64,
    limit: usize,
    text_limit: i32,
) -> sqlx::Result<Vec<ObjectMessage>> {
    sqlx::query_as(
        "SELECT i.id,i.seq,i.revision,i.sender_id,i.identity,i.agent,
           left(coalesce(nullif(u.display_name,''),u.id),180) AS author,
           (extract(epoch FROM i.sent_at)*1000)::bigint AS sent_at,
           left(i.body,$5) AS body,char_length(i.body) AS body_len,i.object_refs,
           f.name AS file_name,octet_length(f.content) AS file_size
         FROM message_items i JOIN auth_users u ON u.id=i.sender_id
         LEFT JOIN message_files f ON f.item_id=i.id
         WHERE i.room_id=$1 AND i.seq BETWEEN $2 AND $3 AND NOT i.removed
         ORDER BY i.seq DESC LIMIT $4",
    )
    .bind(id)
    .bind(low)
    .bind(high)
    .bind(limit as i64)
    .bind(text_limit)
    .fetch_all(conn)
    .await
}

pub async fn object_members(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<Vec<ObjectMember>> {
    // Chat membership is capped at 100. Read only the current roster, using
    // immutable IDs instead of mutable names as the pagination order.
    sqlx::query_as(
        r#"SELECT m.user_id,left(coalesce(nullif(u.display_name,''),u.id),180) AS display_name,
                w.id IS NOT NULL AS in_directory
           FROM message_members m JOIN auth_users u ON u.id=m.user_id
           LEFT JOIN workspace_users w ON w.id=m.user_id
           WHERE m.room_id=$1 ORDER BY m.user_id COLLATE "C""#,
    )
    .bind(id)
    .fetch_all(conn)
    .await
}
