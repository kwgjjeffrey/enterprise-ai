//! Read-only projections of message history for object references.
use super::dao;
use crate::objects::page::{decimal, invalid, page, selection, text_span, uuid};
use crate::{auth::UserId, http::ApiError};
use serde_json::{Value, json};
use sqlx::PgPool;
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

    pub async fn read(
        self,
        pool: &PgPool,
        actor: UserId,
        cursor: Option<&str>,
    ) -> Result<Value, ApiError> {
        let id = self.room;
        let mut tx = pool.begin().await?;
        sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
            .execute(&mut *tx)
            .await?;
        let room = dao::room(&mut tx, actor, id, false).await?;
        let chat = format!("sem://messages/chats/{id}");
        let messages = format!("{chat}/messages");
        let mut links =
            json!({"chat":chat, "messages":messages, "members":format!("{chat}/members")});
        let mut result = match self.part {
            Part::Chat | Part::Messages => {
                let summary = matches!(self.part, Part::Chat);
                let limit = if summary { 5 } else { PAGE };
                let high = match cursor {
                    Some(before) => {
                        let seq = i64::try_from(decimal(before)?).map_err(|_| invalid())?;
                        if seq == 0 {
                            return Err(invalid());
                        }
                        (seq - 1).min(room.last_seq)
                    }
                    None => room.last_seq,
                };
                let mut rows =
                    dao::window(&mut tx, id, actor, 1, high, 0, (limit + 1) as i64).await?;
                let next = if rows.len() > limit {
                    rows.remove(0);
                    Some(rows[0]["seq"].to_string())
                } else {
                    None
                };
                let items = rows
                    .iter()
                    .map(|row| preview(row, &messages))
                    .collect::<Vec<_>>();
                if summary {
                    let members = dao::members(&mut tx, id).await?;
                    let name = if room.kind == "direct" {
                        members
                            .iter()
                            .find(|m| m["id"] != actor.as_str())
                            .and_then(|m| m["displayName"].as_str())
                            .unwrap_or(&room.name)
                    } else {
                        &room.name
                    };
                    json!({"type":"chat", "id":id, "name":name, "kind":room.kind, "memberCount":members.len(),
                        "revision":room.revision, "items":items, "next":next})
                } else {
                    json!({"type":"messages", "items":items, "next":next})
                }
            }
            Part::Members => {
                let mut members = dao::members(&mut tx, id).await?;
                // Names can change independently of the room's membership revision.
                members.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
                let key = format!("m:{id}:{}", room.members_revision);
                let (range, next) = page(cursor, &key, members.len(), PAGE)?;
                let items = members[range]
                    .iter()
                    .map(|m| json!({"id":m["id"],"displayName":m["displayName"]}))
                    .collect::<Vec<_>>();
                json!({"type":"members","items":items,"next":next})
            }
            Part::Message(item, _) | Part::Attachment(item) => {
                let seq = dao::visible_position(&mut tx, id, item).await?;
                let row = dao::window(&mut tx, id, actor, seq, seq, 0, 1)
                    .await?
                    .pop()
                    .ok_or(ApiError::NotFound("Message not found."))?;
                links["message"] = json!(format!("{messages}/{item}"));
                if !row["attachment"].is_null() {
                    links["attachment"] = json!(format!("{messages}/{item}/attachment"));
                }
                if let Part::Message(_, selection) = self.part {
                    message(&row, &messages, selection, cursor)?
                } else {
                    if cursor.is_some() {
                        return Err(invalid());
                    }
                    let file = &row["attachment"];
                    if file.is_null() {
                        return Err(ApiError::NotFound("Attachment not found."));
                    }
                    json!({"type":"attachment","name":file["name"],"size":file["size"],
                        "downloadPath":format!("/api/messages/{id}/items/{item}/file"),"next":null})
                }
            }
        };
        tx.commit().await?;
        result["links"] = links;
        Ok(result)
    }
}

// Project an allowlist. History may contain sender-only session identifiers,
// reply bodies and reaction data, none of which belongs in a selected excerpt.
fn metadata(row: &Value, messages: &str) -> Value {
    let path = format!("{messages}/{}", row["id"].as_str().unwrap_or_default());
    let file = &row["attachment"];
    let attachment = (!file.is_null() && row["removed"] == false).then(
        || json!({"name":file["name"],"size":file["size"],"path":format!("{path}/attachment")}),
    );
    json!({"id":row["id"], "path":path, "seq":row["seq"], "author":row["senderName"],
        "senderId":row["senderId"], "identity":row["identity"], "agent":row["agent"],
        "removed":row["removed"], "revision":row["revision"], "sentAt":row["sentAt"],
        "attachment":attachment})
}

fn preview(row: &Value, messages: &str) -> Value {
    let mut item = metadata(row, messages);
    let body = if row["removed"] == false {
        row["body"].as_str().unwrap_or_default()
    } else {
        ""
    };
    let mut chars = body.chars();
    item["text"] = json!(chars.by_ref().take(PREVIEW).collect::<String>());
    item["truncated"] = json!(chars.next().is_some());
    item
}

fn message(
    row: &Value,
    messages: &str,
    selection: Option<Range<usize>>,
    cursor: Option<&str>,
) -> Result<Value, ApiError> {
    let body = row["body"].as_str().ok_or_else(invalid)?;
    let key = format!(
        "t:{}:{}",
        row["id"].as_str().ok_or_else(invalid)?,
        row["revision"]
    );
    let (range, next) = text_span(&key, selection, cursor, body.chars().count())?;
    let mut output = metadata(row, messages);
    output["type"] = json!("message");
    output["text"] = json!(
        body.chars()
            .skip(range.start)
            .take(range.len())
            .collect::<String>()
    );
    output["start"] = json!(range.start);
    output["end"] = json!(range.end);
    output["next"] = json!(next);
    Ok(output)
}
