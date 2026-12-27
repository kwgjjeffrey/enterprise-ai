//! Read-only projections of message history for object references.
use super::{
    dao,
    model::{ObjectMember, ObjectMessage, Room},
};
use crate::objects::page::{Read, invalid, selection, uuid};
use crate::{auth::UserId, http::ApiError};
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool};
use std::ops::Range;
use uuid::Uuid;

const PAGE: usize = 20;
const PREVIEW: usize = 200;

pub(crate) struct Target {
    pub room: Uuid,
    part: Part,
}

enum Part {
    Chat,
    Messages,
    Members,
    Member(UserId),
    Message(Uuid, Option<Range<usize>>),
    Attachment(Uuid),
}

impl Target {
    pub fn parse(path: &str) -> Result<Self, ApiError> {
        let (path, fragment) = path
            .split_once('#')
            .map_or((path, None), |(p, f)| (p, Some(f)));
        let segments = path.split('/').collect::<Vec<_>>();
        let ["chats", id, tail @ ..] = segments.as_slice() else {
            return Err(invalid());
        };
        let part = match (tail, fragment) {
            ([], None) => Part::Chat,
            (["messages"], None) => Part::Messages,
            (["members"], None) => Part::Members,
            (["members", id], None) => Part::Member(id.parse().map_err(|_| invalid())?),
            (["messages", item], fragment) => Part::Message(
                uuid(item)?,
                fragment.map(|s| selection(s, 16_000)).transpose()?,
            ),
            (["messages", item, "attachment"], None) => Part::Attachment(uuid(item)?),
            _ => return Err(invalid()),
        };
        Ok(Self {
            room: uuid(id)?,
            part,
        })
    }

    pub async fn read(self, pool: &PgPool, read: Read<'_>) -> Result<Value, ApiError> {
        let id = self.room;
        let mut tx = pool.begin().await?;
        sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
            .execute(&mut *tx)
            .await?;
        let room = dao::room(&mut tx, read.actor, id, false).await?;
        let chat = format!("sem://messages/chats/{id}");
        let messages = format!("{chat}/messages");
        let members = format!("{chat}/members");
        let result = match self.part {
            Part::Chat => {
                read.single()?;
                let revision = room.members_revision.to_string();
                read.check(&revision)?;
                let roster = dao::object_members(&mut tx, id).await?;
                let name = if room.kind == "direct" {
                    roster
                        .iter()
                        .find(|m| m.user_id != read.actor)
                        .map_or(&room.name, |m| &m.display_name)
                } else {
                    &room.name
                };
                let preview = history(&mut tx, read.child(&messages), id, &room, 5).await?;
                json!({"type":"chat","id":id,"name":name,"kind":room.kind,"memberCount":roster.len(),
                    "revision":revision,"links":{"members":members,"messages":messages},
                    "preview":{"messages":preview},"next":null})
            }
            Part::Messages => {
                let mut result = history(&mut tx, read, id, &room, PAGE).await?;
                result["type"] = json!("messages");
                result["links"] = json!({"chat":chat});
                result
            }
            Part::Members => {
                let roster = dao::object_members(&mut tx, id).await?;
                let revision = room.members_revision.to_string();
                let (range, next) = read
                    .page(&revision, "user-id")?
                    .window(roster.len(), PAGE)?;
                let items = roster[range]
                    .iter()
                    .map(|m| member(m, id, &room))
                    .collect::<Vec<_>>();
                json!({"type":"members","revision":revision,"items":items,"links":{"chat":chat},"next":next})
            }
            Part::Member(user) => {
                read.single()?;
                let roster = dao::object_members(&mut tx, id).await?;
                let person = roster
                    .iter()
                    .find(|m| m.user_id == user)
                    .ok_or(ApiError::NotFound("Conversation member not found."))?;
                member(person, id, &room)
            }
            Part::Message(item, _) | Part::Attachment(item) => {
                let seq = dao::visible_position(&mut tx, id, item).await?;
                let body_limit = if matches!(self.part, Part::Attachment(_)) {
                    0
                } else {
                    16_000
                };
                let row = dao::object_messages(&mut tx, id, seq, seq, 1, body_limit)
                    .await?
                    .pop()
                    .ok_or(ApiError::NotFound("Message not found."))?;
                if let Part::Message(_, selection) = self.part {
                    message(&row, id, read, selection, false)?
                } else {
                    read.single()?;
                    let name = row
                        .file_name
                        .ok_or(ApiError::NotFound("Attachment not found."))?;
                    json!({"type":"attachment","name":name,"size":row.file_size,"revision":row.revision.to_string(),
                        "downloadPath":format!("/api/messages/{id}/items/{item}/file"),
                        "links":{"message":format!("{messages}/{item}")},"next":null})
                }
            }
        };
        tx.commit().await?;
        Ok(result)
    }
}

fn member(member: &ObjectMember, id: Uuid, room: &Room) -> Value {
    let chat = format!("sem://messages/chats/{id}");
    let user = member.user_id;
    let mut links = json!({"chat":chat});
    // Account IDs are already URI-unreserved. Synthetic chat contacts have
    // no entry in workspace_users and therefore no person reference.
    if member.in_directory {
        links["person"] = json!(format!("sem://people/users/{user}"));
    }
    let role = if user == room.owner_id {
        "owner"
    } else {
        "member"
    };
    json!({"type":"chatMember","path":format!("{chat}/members/{user}"),
        "revision":room.members_revision.to_string(),"chatId":id,"userId":user,
        "displayName":member.display_name,"role":role,"links":links,"next":null})
}

async fn history(
    conn: &mut PgConnection,
    read: Read<'_>,
    id: Uuid,
    room: &Room,
    limit: usize,
) -> Result<Value, ApiError> {
    let revision = room.revision.to_string();
    let page = read.page(&revision, "seq-desc")?;
    let high = match page.position()? {
        Some(position) => i64::try_from(position).map_err(|_| invalid())? - 1,
        None => room.last_seq,
    };
    let mut rows = dao::object_messages(conn, id, 1, high, limit + 1, PREVIEW as i32).await?;
    let next = if rows.len() > limit {
        rows.pop();
        Some(page.next(rows[limit - 1].seq as usize)?)
    } else {
        None
    };
    rows.reverse();
    let items = rows
        .iter()
        .map(|row| {
            let path = format!("{}/{}", read.path, row.id);
            message(row, id, read.child(&path), None, true)
        })
        .collect::<Result<Vec<_>, _>>()?;
    Ok(json!({"revision":revision,"items":items,"next":next}))
}

fn message(
    row: &ObjectMessage,
    id: Uuid,
    read: Read<'_>,
    selection: Option<Range<usize>>,
    preview: bool,
) -> Result<Value, ApiError> {
    let chat = format!("sem://messages/chats/{id}");
    let source = format!("{chat}/messages/{}", row.id);
    let mut links = json!({"chat":chat});
    if selection.is_some() {
        links["message"] = json!(source);
    }
    let attachment = row.file_name.as_ref().map(|name| {
        let path = format!("{source}/attachment");
        links["attachment"] = json!(path);
        json!({"name":name,"size":row.file_size,"path":path})
    });
    let revision = row.revision.to_string();
    let page = read.page(&revision, "unicode")?;
    let (range, next) = if preview {
        page.window(row.body_len as usize, PREVIEW)?
    } else {
        page.text_span(selection.clone(), row.body_len as usize)?
    };
    let text = row
        .body
        .chars()
        .skip(range.start)
        .take(range.len())
        .collect::<String>();
    Ok(crate::objects::inline::project(
        json!({"type":"message","path":read.path,"revision":revision,"id":row.id,"seq":row.seq,
        "author":row.author,"senderId":row.sender_id,"identity":row.identity,"agent":row.agent,
        "sentAt":row.sent_at,"attachment":attachment,"text":text,"start":range.start,"end":range.end,
        "links":links,"next":next}),
        &row.object_refs,
        &range,
        selection.as_ref(),
    ))
}
