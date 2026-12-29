use super::{dao, model::*};
use crate::{
    auth::UserId,
    http::{ApiError, text},
    realtime::notify,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

fn invalid(reason: &str) -> ApiError {
    ApiError::Invalid(reason.to_owned())
}

fn roster(mut ids: Vec<UserId>, owner: UserId) -> Result<Vec<UserId>, ApiError> {
    ids.push(owner);
    ids.sort_unstable();
    ids.dedup();
    if ids.len() > 100 {
        return Err(invalid("Select up to 100 people, including yourself."));
    }
    Ok(ids)
}

async fn publish(conn: &mut PgConnection, id: Uuid) -> Result<(), ApiError> {
    let users = dao::recipients(conn, id).await?;
    notify(conn, "messages", id, &users).await?;
    Ok(())
}

// Called only after a real member is authenticated. The optional perspective
// can never select a human account, a different room or an assistant session.
async fn open(
    conn: &mut PgConnection,
    viewer: Viewer,
    id: Uuid,
    writing: bool,
) -> Result<(Room, UserId), ApiError> {
    let room = dao::room(conn, viewer.account, id, writing).await?;
    let Some(contact) = viewer.test_contact else {
        return Ok((room, viewer.account));
    };
    if room.owner_id != viewer.account
        || !dao::can_compare(conn, id, viewer.account, contact).await?
    {
        return Err(ApiError::Forbidden(
            "Choose a test contact in your private test chat.",
        ));
    }
    Ok((room, contact))
}

async fn test_roster(conn: &mut PgConnection, ids: &[UserId]) -> Result<bool, ApiError> {
    let (count, tests) = dao::roster_counts(conn, ids).await?;
    if count != ids.len() as i64 {
        return Err(invalid("Choose registered workspace members."));
    }
    if tests > 0 && tests != count - 1 {
        return Err(invalid(
            "Test contacts can only chat with you and other test contacts.",
        ));
    }
    Ok(tests > 0)
}

pub async fn create(pool: &PgPool, actor: UserId, mut create: Create) -> Result<Value, ApiError> {
    let ids = roster(std::mem::take(&mut create.member_ids), actor)?;
    let key = match create.kind.as_str() {
        "direct" if ids.len() == 2 => {
            create.name.clear();
            Some(format!("{}:{}", ids[0], ids[1]))
        }
        "direct" => {
            return Err(invalid(
                "Choose one other person to start a direct conversation.",
            ));
        }
        "group" => {
            text(&mut create.name, "Group name", 120, true)?;
            None
        }
        _ => return Err(invalid("Choose a direct conversation or group.")),
    };
    let mut tx = pool.begin().await?;
    test_roster(&mut tx, &ids).await?;
    let digest = Sha256::digest(json!([create.kind, create.name, ids]).to_string());
    let (id, created) = dao::create(&mut tx, actor, &create, key.as_deref(), &digest).await?;
    if created {
        dao::roster(&mut tx, id, &ids, 0).await?;
        notify(&mut tx, "messages", id, &ids).await?;
    }
    tx.commit().await?;
    Ok(json!({"id":id,"created":created}))
}

pub async fn update(
    pool: &PgPool,
    actor: UserId,
    id: Uuid,
    mut update: Update,
) -> Result<Value, ApiError> {
    text(&mut update.name, "Group name", 120, true)?;
    let ids = roster(update.member_ids, actor)?;
    let mut tx = pool.begin().await?;
    let room = dao::room(&mut tx, actor, id, true).await?;
    if room.kind != "group" || room.owner_id != actor {
        return Err(ApiError::Forbidden(
            "Only the group owner can change this group.",
        ));
    }
    if room.members_revision != update.expected_revision {
        return Err(ApiError::Conflict(
            "The group changed. Reload its members first.",
        ));
    }
    let mut recipients = dao::recipients(&mut tx, id).await?;
    if test_roster(&mut tx, &ids).await? != test_roster(&mut tx, &recipients).await? {
        return Err(invalid(
            "Keep test chats separate from workspace conversations.",
        ));
    }
    recipients.extend(&ids);
    recipients.sort_unstable();
    recipients.dedup();
    dao::roster(&mut tx, id, &ids, room.last_seq).await?;
    let revision = dao::rename(&mut tx, id, &update.name).await?;
    notify(&mut tx, "messages", id, &recipients).await?;
    tx.commit().await?;
    Ok(json!({"id":id,"membersRevision":revision}))
}

pub async fn preferences(
    pool: &PgPool,
    actor: UserId,
    id: Uuid,
    input: Preferences,
) -> Result<Value, ApiError> {
    let mut tx = pool.begin().await?;
    dao::room(&mut tx, actor, id, true).await?;
    dao::preference(&mut tx, id, actor, input).await?;
    notify(&mut tx, "messages", id, &[actor]).await?;
    tx.commit().await?;
    Ok(json!({"id":id}))
}

pub async fn read(pool: &PgPool, viewer: Viewer, id: Uuid, input: Read) -> Result<Value, ApiError> {
    let mut tx = pool.begin().await?;
    let (room, actor) = open(&mut tx, viewer, id, true).await?;
    if !(0..=room.last_seq).contains(&input.through) {
        return Err(invalid("Read position is outside the conversation."));
    }
    if dao::mark_read(&mut tx, id, actor, input.through).await? {
        publish(&mut tx, id).await?;
    }
    tx.commit().await?;
    Ok(json!({"id":id}))
}

pub async fn window(
    pool: &PgPool,
    viewer: Viewer,
    id: Uuid,
    args: Window,
) -> Result<Value, ApiError> {
    let limit = args.limit.unwrap_or(60);
    let selectors = [args.before, args.around, args.since_revision];
    if !(1..=120).contains(&limit)
        || selectors.iter().flatten().count() > 1
        || selectors.iter().flatten().any(|&n| n <= 0)
    {
        return Err(invalid(
            "Use one positive cursor and a page size between 1 and 120.",
        ));
    }
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        .execute(&mut *tx)
        .await?;
    let (room, actor) = open(&mut tx, viewer, id, false).await?;
    let members = dao::members(&mut tx, id).await?;
    let high = if let Some(seq) = args.around {
        if seq > room.last_seq {
            return Err(ApiError::NotFound("Message not found."));
        }
        (seq.saturating_add(limit / 2)).min(room.last_seq)
    } else {
        args.before
            .map_or(room.last_seq, |s| (s - 1).min(room.last_seq))
    };
    let mut delta = args.since_revision.is_some_and(|n| n <= room.revision);
    let mut items = if delta {
        dao::window(
            &mut tx,
            id,
            actor,
            1,
            high,
            args.since_revision.unwrap_or_default(),
            limit + 1,
        )
        .await?
    } else {
        vec![]
    };
    // If the client missed a whole window of changes, replace its view instead
    // of merging an incomplete delta and advancing past invisible changes.
    if !delta || items.len() as i64 > limit {
        delta = false;
        items = dao::window(
            &mut tx,
            id,
            actor,
            (high - limit + 1).max(1),
            high,
            0,
            limit,
        )
        .await?;
    }
    tx.commit().await?;
    Ok(
        json!({"id":id,"items":items,"members":members,"lastSeq":room.last_seq,"revision":room.revision,
        "membersRevision":room.members_revision,"delta":delta,"earlier":high>limit,"later":high<room.last_seq}),
    )
}

fn validate_identity(msg: &Send) -> Result<(), ApiError> {
    if !matches!(msg.identity.as_str(), "agent" | "self") {
        return Err(invalid("Unknown sender identity."));
    }
    match &msg.origin {
        None if msg.identity == "self" => Ok(()),
        Some(origin)
            if matches!(
                origin.agent.as_str(),
                "codex" | "myflicker" | "workbuddy" | "orca"
            ) && (1..=256).contains(&origin.thread_id.len())
                && origin
                    .thread_id
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"-_.:".contains(&c)) =>
        {
            Ok(())
        }
        _ => Err(invalid(
            "A valid assistant session is required to send as an agent.",
        )),
    }
}
fn decode_file(upload: &mut Upload) -> Result<Vec<u8>, ApiError> {
    text(&mut upload.name, "File name", 240, true)?;
    if upload.name.contains(['/', '\\'])
        || upload.name.chars().any(char::is_control)
        || matches!(upload.name.as_str(), "." | "..")
    {
        return Err(invalid("Choose a valid file name."));
    }
    let bytes = STANDARD
        .decode(&upload.data)
        .map_err(|_| invalid("Invalid attachment data."))?;
    if bytes.is_empty() || bytes.len() > 10 * 1024 * 1024 {
        return Err(invalid("Attach a non-empty file up to 10 MB."));
    }
    Ok(bytes)
}
pub async fn send(
    pool: &PgPool,
    viewer: Viewer,
    id: Uuid,
    mut msg: Send,
) -> Result<Value, ApiError> {
    if viewer.test_contact.is_some() && (msg.origin.is_some() || msg.identity != "self") {
        return Err(ApiError::Forbidden(
            "Test contacts cannot send as assistants.",
        ));
    }
    validate_identity(&msg)?;
    text(&mut msg.body, "Message", 16000, msg.attachment.is_none())?;
    crate::objects::inline::check_message(&msg.body, &msg.references)?;
    let file = msg.attachment.as_mut().map(decode_file).transpose()?;
    let mut hasher = Sha256::new();
    let mut payload = json!([
        msg.body,
        msg.reply_to,
        msg.identity,
        msg.origin,
        msg.attachment.as_ref().map(|u| &u.name)
    ]);
    // Keep the old digest for all existing plain-text retries.
    if !msg.references.is_empty() {
        payload
            .as_array_mut()
            .expect("request tuple")
            .push(json!(&msg.references));
    }
    hasher.update(payload.to_string());
    if let Some(data) = &file {
        hasher.update(data);
    }
    let digest = hasher.finalize();
    let mut tx = pool.begin().await?;
    let (_, actor) = open(&mut tx, viewer, id, true).await?;
    if let Some((mid, seq, previous)) = dao::duplicate(&mut tx, id, actor, msg.client_id).await? {
        if previous[..] != digest[..] {
            return Err(ApiError::Conflict(
                "This send ID belongs to a different message.",
            ));
        }
        return Ok(json!({"id":mid,"roomId":id,"seq":seq}));
    }
    if let Some(parent) = msg.reply_to
        && dao::existing(&mut tx, id, parent).await?.2
    {
        return Err(invalid("The original message was recalled."));
    }
    let (mid, seq) = dao::insert(&mut tx, id, actor, &msg, &digest, file).await?;
    dao::mark_read(&mut tx, id, actor, seq).await?;
    publish(&mut tx, id).await?;
    tx.commit().await?;
    Ok(json!({"id":mid,"roomId":id,"seq":seq}))
}
pub async fn edit(
    pool: &PgPool,
    viewer: Viewer,
    room: Uuid,
    id: Uuid,
    mut value: Edit,
) -> Result<Value, ApiError> {
    if value.remove {
        value.body.clear();
        value.references.clear();
    } else {
        text(&mut value.body, "Message", 16000, true)?;
        crate::objects::inline::check_message(&value.body, &value.references)?;
    }
    let mut tx = pool.begin().await?;
    let (_, actor) = open(&mut tx, viewer, room, true).await?;
    let (author, revision, removed) = dao::existing(&mut tx, room, id).await?;
    if actor != author {
        return Err(ApiError::Forbidden(
            "Only the sender can edit or recall a message.",
        ));
    }
    if removed || revision != value.expected_revision {
        return Err(ApiError::Conflict("The message changed. Read it again."));
    }
    dao::edit(&mut tx, room, id, &value).await?;
    publish(&mut tx, room).await?;
    tx.commit().await?;
    Ok(json!({"id":id,"revision":revision+1}))
}
pub async fn react(
    pool: &PgPool,
    viewer: Viewer,
    room: Uuid,
    id: Uuid,
    value: Reaction,
) -> Result<Value, ApiError> {
    if !matches!(
        value.reaction.as_str(),
        "like" | "heart" | "celebrate" | "done" | "eyes" | "smile"
    ) {
        return Err(invalid("Choose a supported reaction."));
    }
    let mut tx = pool.begin().await?;
    let (_, actor) = open(&mut tx, viewer, room, true).await?;
    if dao::existing(&mut tx, room, id).await?.2 {
        return Err(invalid("The message was recalled."));
    }
    if dao::react(&mut tx, room, id, actor, &value).await? {
        publish(&mut tx, room).await?;
    }
    tx.commit().await?;
    Ok(json!({"id":id}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn direct_pairs_are_canonical_and_cannot_inject_an_account() {
        let a = "amy".parse().unwrap();
        let b = "bob".parse().unwrap();
        assert_eq!(
            roster(vec![a, b, b], a).unwrap(),
            roster(vec![a], b).unwrap()
        );
        assert!(
            serde_json::from_value::<Send>(
                json!({"clientId":Uuid::nil(),"identity":"self","senderId":"bob","body":"test"})
            )
            .is_err()
        );
    }
    #[test]
    fn agent_needs_a_real_session_locator_and_no_path_components() {
        let mut msg = Send {
            references: Vec::new(),
            client_id: Uuid::nil(),
            body: "Hi".into(),
            identity: "agent".into(),
            origin: None,
            reply_to: None,
            attachment: None,
        };
        assert!(validate_identity(&msg).is_err());
        msg.origin = Some(Origin {
            agent: "codex".into(),
            thread_id: "../../wrong".into(),
        });
        assert!(validate_identity(&msg).is_err());
        msg.origin.as_mut().unwrap().thread_id = Uuid::new_v4().to_string();
        assert!(validate_identity(&msg).is_ok());
    }
}
