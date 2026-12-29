use super::{
    crdt::{self, Body, Change},
    dao,
    model::*,
};
use crate::{
    auth::UserId,
    http::{ApiError, text},
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

fn invalid(message: &str) -> ApiError {
    ApiError::Invalid(message.to_owned())
}

fn editable(header: &Header) -> Result<(), ApiError> {
    if header.archived {
        return Err(ApiError::Conflict(
            "Reopen the archived document before editing.",
        ));
    }
    if header.role == "viewer" {
        return Err(ApiError::Forbidden("This document is view only."));
    }
    Ok(())
}

fn owner(header: &Header) -> Result<(), ApiError> {
    if header.role != "owner" {
        return Err(ApiError::Forbidden("Only the owner can do that."));
    }
    Ok(())
}

fn clean_title(title: &mut String) -> Result<(), ApiError> {
    text(title, "Title", 180, true)?;
    if title.chars().any(char::is_control) {
        return Err(invalid("Use a single line for the document title."));
    }
    Ok(())
}

pub async fn library(
    pool: &PgPool,
    actor: UserId,
    mut input: LibraryQuery,
) -> Result<Value, ApiError> {
    text(&mut input.q, "Search", 160, false)?;
    if !matches!(
        input.scope.as_str(),
        "" | "all" | "mine" | "shared" | "archived"
    ) || !(0..=1_000_000).contains(&input.offset)
        || input.q.contains('\0')
    {
        return Err(invalid("Invalid document filter."));
    }
    let mut items = dao::library(pool, actor, &input).await?;
    let more = items.len() > dao::BATCH as usize;
    items.truncate(dao::BATCH as usize);
    Ok(json!({"items": items, "more": more}))
}

pub async fn create(pool: &PgPool, actor: UserId, mut input: Create) -> Result<Value, ApiError> {
    clean_title(&mut input.title)?;
    let content = std::mem::take(&mut input.text);
    let operation = match input.template.as_deref() {
        None | Some("blank") => Change::New(content),
        Some("meeting") => {
            Change::Template(["Attendees", "Agenda", "Notes", "Action items"], content)
        }
        Some("brief") => {
            Change::Template(["Overview", "Goals", "Milestones", "Next steps"], content)
        }
        _ => return Err(invalid("Unknown document template.")),
    };
    let body = crdt::change(vec![], operation).await?;
    let mut tx = pool.begin().await?;
    let (id, created) = dao::create(&mut tx, actor, &input, &body).await?;
    if created && let Some(folder) = input.folder_id {
        use crate::workspace::folders::{FileKind, file_new};
        file_new(&mut tx, actor, FileKind::Document, id, folder).await?;
    }
    if !created {
        // Compare the original creation, not today's potentially edited body.
        // Templates always start with a heading, plain input never does.
        let (title, original) = replay(&mut tx, id, 1).await?;
        if title != input.title
            || original.text != body.text
            || original.starts_with_heading != body.starts_with_heading
        {
            return Err(ApiError::Conflict(
                "This creation ID has already been used.",
            ));
        }
    }
    let header = dao::header(&mut tx, id, actor).await?;
    tx.commit().await?;
    Ok(receipt(&header))
}

fn receipt(header: &Header) -> Value {
    json!({"id":header.id,"revision":header.revision,"generation":header.generation})
}

pub(crate) async fn object(
    pool: &PgPool,
    read: crate::objects::page::Read<'_>,
    id: Uuid,
    selection: Option<std::ops::Range<usize>>,
) -> Result<Value, ApiError> {
    let (mut tx, header) = dao::open(pool, id, read.actor, false).await?;
    let revision = header.revision.to_string();
    let page = read.page(&revision, "unicode")?;
    let len = dao::text_len(&mut tx, id).await?;
    let (range, next) = page.text_span(selection.clone(), len as usize)?;
    let (text, spans) = dao::excerpt(&mut tx, id, range.clone()).await?;
    tx.commit().await?;
    Ok(crate::objects::inline::project(
        json!({"type":"document","id":id,"title":header.title,"revision":revision,"updatedAt":header.updated_at,
        "text":text,"start":range.start,"end":range.end,"next":next,
        "links":{"document":format!("sem://docs/documents/{id}")}}),
        &spans,
        &range,
        selection.as_ref(),
    ))
}

pub async fn read(
    pool: &PgPool,
    id: Uuid,
    actor: UserId,
    query: ReadQuery,
) -> Result<Document, ApiError> {
    let (mut tx, header) = dao::open(pool, id, actor, false).await?;
    let document = assemble(&mut tx, header, query).await?;
    tx.commit().await?;
    Ok(document)
}

async fn assemble(
    conn: &mut PgConnection,
    header: Header,
    query: ReadQuery,
) -> Result<Document, ApiError> {
    let id = header.id;
    let mut document = Document {
        header,
        members: dao::members(conn, id).await?,
        text: None,
        preview: None,
        snapshot: None,
        updates: None,
        comment_count: dao::comment_count(conn, id).await?,
    };
    if let Some(since) = query.since {
        if since < 0 {
            return Err(invalid("The revision must be nonnegative."));
        }
        if since > 0
            && since <= document.header.revision
            && document.header.revision - since <= 64
            && query.generation == document.header.generation
        {
            document.updates = if since == document.header.revision {
                Some(vec![])
            } else {
                dao::changes(conn, id, since)
                    .await?
                    .map(|updates| updates.into_iter().map(|d| STANDARD.encode(d)).collect())
            };
        }
        if query.opening_preview && since == 0 {
            let (bytes, preview) = dao::opening(conn, id).await?;
            document.preview = Some(preview);
            document.snapshot = Some(STANDARD.encode(bytes));
        } else if document.updates.is_none() {
            document.snapshot = Some(STANDARD.encode(dao::state(conn, id).await?));
        }
    } else {
        document.text = Some(dao::text(conn, id).await?);
    }
    Ok(document)
}

pub async fn merge(
    pool: &PgPool,
    id: Uuid,
    actor: UserId,
    input: Merge,
) -> Result<Document, ApiError> {
    if input.update.len() > 2_000_000 || input.update.is_empty() {
        return Err(invalid(
            "The edit is empty or too large. Split large pastes into smaller sections.",
        ));
    }
    let bytes = STANDARD
        .decode(&input.update)
        .map_err(|_| invalid("Malformed edit."))?;
    let (mut tx, mut header) = dao::open(pool, id, actor, true).await?;
    editable(&header)?;
    if header.generation != input.generation || !(1..=header.revision).contains(&input.since) {
        return Err(ApiError::Conflict(
            "A different version has replaced this document. Keep a copy of your changes before reloading.",
        ));
    }
    if !dao::seen(&mut tx, id, actor, input.operation_id, &bytes).await? {
        let state = dao::state(&mut tx, id).await?;
        let body = crdt::change(state, Change::Merge(bytes)).await?;
        if body.delta.is_some() {
            dao::save(
                &mut tx,
                &mut header,
                actor,
                "edit",
                Some(body),
                Some(input.operation_id),
            )
            .await?;
        }
    }
    let response = assemble(
        &mut tx,
        header,
        ReadQuery {
            since: Some(input.since),
            generation: input.generation,
            opening_preview: false,
        },
    )
    .await?;
    tx.commit().await?;
    Ok(response)
}

async fn replay(
    conn: &mut PgConnection,
    id: Uuid,
    revision: i64,
) -> Result<(String, Body), ApiError> {
    let (title, state, deltas) = dao::replay(conn, id, revision).await?;
    Ok((title, crdt::change(state, Change::Replay(deltas)).await?))
}

pub async fn edit(pool: &PgPool, id: Uuid, actor: UserId, input: Edit) -> Result<Value, ApiError> {
    let (mut tx, mut header) = dao::open(pool, id, actor, true).await?;
    if input.kind == "reopen" {
        owner(&header)?;
        if !header.archived {
            return Err(ApiError::Conflict("This document is already open."));
        }
    } else {
        editable(&header)?;
    }
    if header.revision != input.expected_revision {
        return Err(ApiError::Conflict(
            "The document has changed. Read the latest version and try again.",
        ));
    }
    let body = match input.kind.as_str() {
        "rename" => {
            header.title = input.title.ok_or_else(|| invalid("Enter a title."))?;
            clean_title(&mut header.title)?;
            None
        }
        "append" => {
            let content = input
                .text
                .filter(|s| !s.is_empty())
                .ok_or_else(|| invalid("Enter some text."))?;
            Some(crdt::change(dao::state(&mut tx, id).await?, Change::Append(content)).await?)
        }
        "replaceText" => {
            let find = input
                .find
                .ok_or_else(|| invalid("Enter a phrase to find."))?;
            let replacement = input
                .text
                .ok_or_else(|| invalid("Enter the replacement text."))?;
            Some(
                crdt::change(
                    dao::state(&mut tx, id).await?,
                    Change::ReplaceText { find, replacement },
                )
                .await?,
            )
        }
        "replace" => {
            let content = input
                .text
                .ok_or_else(|| invalid("Enter the full replacement text."))?;
            header.generation += 1;
            Some(crdt::change(vec![], Change::New(content)).await?)
        }
        "archive" | "reopen" => {
            owner(&header)?;
            header.archived = input.kind == "archive";
            None
        }
        "restore" => {
            let revision = input.version.ok_or_else(|| invalid("Choose a version."))?;
            if revision >= header.revision {
                return Err(invalid("Choose a previous version."));
            }
            let (title, body) = replay(&mut tx, id, revision).await?;
            header.title = title;
            header.generation += 1;
            Some(body)
        }
        _ => return Err(invalid("Unknown document action.")),
    };
    dao::save(&mut tx, &mut header, actor, &input.kind, body, None).await?;
    tx.commit().await?;
    Ok(receipt(&header))
}

pub async fn share(
    pool: &PgPool,
    id: Uuid,
    actor: UserId,
    input: Share,
) -> Result<Value, ApiError> {
    let (mut tx, header) = dao::open(pool, id, actor, true).await?;
    owner(&header)?;
    editable(&header)?;
    if header.access_revision != input.expected_access_revision {
        return Err(ApiError::Conflict(
            "Document access changed. Check the latest list before saving.",
        ));
    }
    if input.user_id == header.owner_id
        || !matches!(input.role.as_str(), "viewer" | "editor" | "remove")
    {
        return Err(invalid(
            "Choose a different person and a valid access level.",
        ));
    }
    dao::share(&mut tx, id, &input).await?;
    let members = dao::members(&mut tx, id).await?;
    if members.len() > 201 {
        return Err(invalid("A document can be shared with up to 200 people."));
    }
    tx.commit().await?;
    Ok(json!({"id":id,"accessRevision":header.access_revision+1,"members":members}))
}

pub async fn versions(
    pool: &PgPool,
    id: Uuid,
    actor: UserId,
    query: HistoryQuery,
) -> Result<Value, ApiError> {
    let (mut tx, _) = dao::open(pool, id, actor, false).await?;
    let response = if let Some(revision) = query.revision {
        let (title, body) = replay(&mut tx, id, revision).await?;
        let mut result = json!({"id":id,"revision":revision,"title":title,"text":body.text});
        if query.snapshot {
            result["snapshot"] = Value::String(STANDARD.encode(body.state));
        }
        result
    } else {
        let mut items = dao::versions(&mut tx, id, query.before).await?;
        let more = items.len() > dao::BATCH as usize;
        items.truncate(dao::BATCH as usize);
        json!({"items":items,"more":more})
    };
    tx.commit().await?;
    Ok(response)
}

pub async fn comments(pool: &PgPool, id: Uuid, actor: UserId) -> Result<Value, ApiError> {
    let (mut tx, _) = dao::open(pool, id, actor, false).await?;
    let items = dao::comments(&mut tx, id).await?;
    tx.commit().await?;
    Ok(json!({"items":items}))
}

pub async fn add_comment(
    pool: &PgPool,
    id: Uuid,
    actor: UserId,
    mut input: Comment,
) -> Result<Value, ApiError> {
    text(&mut input.body, "Comment", 4000, true)?;
    crate::objects::inline::check_message(&input.body, &input.references)?;
    text(&mut input.quote, "Quote", 1000, false)?;
    if input.body.contains('\0') || input.quote.contains('\0') {
        return Err(invalid("The comment contains an invalid character."));
    }
    if input.position.is_some() != input.generation.is_some()
        || input
            .position
            .as_ref()
            .is_some_and(|position| input.quote.trim().is_empty() || !valid_position(position))
    {
        return Err(invalid("Invalid comment selection."));
    }
    let (mut tx, header) = dao::open(pool, id, actor, true).await?;
    editable(&header)?;
    if input.generation.is_some_and(|g| g != header.generation) {
        return Err(ApiError::Conflict(
            "The document was replaced. Select the passage again.",
        ));
    }
    let comment = dao::add_comment(&mut tx, &header, actor, input).await?;
    tx.commit().await?;
    Ok(json!({"id":comment}))
}

pub async fn resolve(
    pool: &PgPool,
    id: Uuid,
    actor: UserId,
    comment: Uuid,
    input: Resolve,
) -> Result<Value, ApiError> {
    let (mut tx, header) = dao::open(pool, id, actor, true).await?;
    editable(&header)?;
    dao::resolve(&mut tx, id, comment, input.resolved).await?;
    tx.commit().await?;
    Ok(json!({"id":comment,"resolved":input.resolved}))
}

// A cursor contains two Yjs relative positions. User identity and labels come
// exclusively from the verified session and account directory.
fn valid_position(value: &Value) -> bool {
    fn id(value: &Value) -> bool {
        value.is_null()
            || value.as_object().is_some_and(|m| {
                m.len() == 2
                    && value["client"].as_u64().is_some_and(|n| n < (1_u64 << 53))
                    && value["clock"]
                        .as_u64()
                        .is_some_and(|n| n <= u32::MAX as u64)
            })
    }
    value.as_object().is_some_and(|m| m.len() == 2)
        && ["anchor", "head"].iter().all(|k| {
            let p = &value[*k];
            p.as_object().is_some_and(|m| {
                m.keys()
                    .all(|key| matches!(key.as_str(), "type" | "tname" | "item" | "assoc"))
            }) && (p["tname"].is_null() || p["tname"] == "default")
                && (p["assoc"].is_null()
                    || p["assoc"].as_i64().is_some_and(|n| (-1..=1).contains(&n)))
                && id(&p["type"])
                && id(&p["item"])
                && (!p["type"].is_null() || !p["item"].is_null() || p["tname"] == "default")
        })
}

pub async fn presence(
    pool: &PgPool,
    id: Uuid,
    actor: UserId,
    input: Presence,
) -> Result<Value, ApiError> {
    if !(0..(1_i64 << 53)).contains(&input.client_id)
        || input
            .position
            .as_ref()
            .is_some_and(|position| !valid_position(position))
    {
        return Err(invalid("Invalid document cursor."));
    }
    let mut tx = pool.begin().await?;
    let header = dao::presence_access(&mut tx, id, actor).await?;
    if header.generation != input.generation || header.archived {
        return Err(ApiError::Conflict("This version is no longer active."));
    }
    let participants = dao::presence(&mut tx, id, actor, input).await?;
    tx.commit().await?;
    Ok(
        json!({"participants":participants,"revision":header.revision,"accessRevision":header.access_revision}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn presence_only_accepts_relative_positions() {
        let cursor = json!({"anchor":{"type":{"client":3,"clock":12},"item":null,"assoc":0},"head":{"tname":"default","assoc":-1}});
        assert!(valid_position(&cursor));
        assert!(!valid_position(
            &json!({"anchor":{"user":"pretend"},"head":null})
        ));
        assert!(!valid_position(
            &json!({"anchor":{"tname":"another"},"head":{"tname":"default"}})
        ));
    }
}
