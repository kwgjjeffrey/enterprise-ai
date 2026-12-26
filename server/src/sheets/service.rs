use super::{dao, model::*};
use crate::{
    auth::UserId,
    http::{self, ApiError},
};
use serde::Serialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::{PgConnection, PgPool};
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

const CONFLICT: &str =
    "Someone changed this workbook. Review the latest values before saving again.";
const INVALID_CELL: &str = "Use an A1 cell address between A1 and AMJ100000.";

pub async fn list(pool: &PgPool, actor: UserId, mut index: Index) -> Result<Books, ApiError> {
    http::text(&mut index.q, "Search", 180, false)?;
    if index.offset < 0 {
        return Err(ApiError::Invalid("Invalid workbook offset.".into()));
    }
    Ok(dao::list(pool, actor, &index).await?)
}

pub(crate) async fn object(
    pool: &PgPool,
    actor: UserId,
    id: Uuid,
    cells: Option<(Uuid, String)>,
    cursor: Option<&str>,
) -> Result<Value, ApiError> {
    use crate::objects::page::{invalid, page};
    const PAGE: usize = 100;
    const INPUT_LIMIT: i32 = 256;
    let mut tx = dao::snapshot(pool).await?;
    let summary = dao::summary(&mut tx, actor, id).await?;
    let revision = summary.revision;
    let workbook = format!("sem://sheets/workbooks/{id}");
    let result = if let Some((tab, range)) = cells {
        let rect = parse_range(&range)?;
        if !dao::has_tab(&mut tx, id, tab).await? {
            return Err(ApiError::NotFound("Worksheet not found."));
        }
        // Paginate the same sparse, row-major cells exposed by GET /range.
        // The first extra row signals continuation without a second scan.
        let scope = format!("r:{id}:{tab}:{range}:{revision}");
        let (positions, next) = page(cursor, &scope, MAX_EDITS, PAGE)?;
        let mut rows = dao::object_cells(
            &mut tx,
            id,
            tab,
            rect,
            positions.start,
            PAGE + 1,
            INPUT_LIMIT,
        )
        .await?;
        if cursor.is_some() && rows.is_empty() {
            return Err(invalid());
        }
        let next = if rows.len() > PAGE {
            rows.pop();
            next
        } else {
            None
        };
        let cells = rows
            .into_iter()
            .map(|(r, c, input, truncated)| {
                json!({
                    "address":address(r,c),"input":input,"truncated":truncated
                })
            })
            .collect::<Vec<_>>();
        json!({"type":"range","id":id,"tabId":tab,"range":range,"revision":revision,
            "cells":cells,"inputLimit":INPUT_LIMIT,"next":next,"links":{"workbook":workbook}})
    } else {
        if cursor.is_some() {
            return Err(invalid());
        }
        let tabs = dao::tabs(&mut tx, id).await?;
        json!({"type":"workbook","id":id,"revision":revision,"title":summary.title,
            "tabs":tabs,"next":null,"links":{"workbook":workbook}})
    };
    tx.commit().await?;
    Ok(result)
}

pub async fn read(
    pool: &PgPool,
    actor: UserId,
    id: Uuid,
    query: Read,
) -> Result<Workbook, ApiError> {
    let mut tx = dao::snapshot(pool).await?;
    let summary = dao::summary(&mut tx, actor, id).await?;
    let mut since = query
        .since
        .filter(|n| *n > 0 && *n <= summary.revision && *n >= summary.revision - SYNC_WINDOW);
    let tabs = dao::tabs(&mut tx, id).await?;
    let members = dao::members(&mut tx, id).await?;
    let mut cells = if since == Some(summary.revision) {
        vec![]
    } else {
        dao::cells(&mut tx, id, since, None).await?
    };
    // A rapid sequence of fills and clears can accumulate more tombstones
    // than live data. Bound the response with an equivalent fresh snapshot.
    if since.is_some() && cells.len() > MAX_CELLS {
        cells.clear();
        cells = dao::cells(&mut tx, id, None, None).await?;
        since = None;
    }
    tx.commit().await?;
    Ok(Workbook {
        summary,
        tabs,
        members,
        cells,
        full: since.is_none(),
    })
}

pub async fn range(
    pool: &PgPool,
    actor: UserId,
    id: Uuid,
    query: Range,
) -> Result<RangeResult, ApiError> {
    let rect = parse_range(&query.range)?;
    let mut tx = dao::snapshot(pool).await?;
    let summary = dao::summary(&mut tx, actor, id).await?;
    if !dao::has_tab(&mut tx, id, query.tab_id).await? {
        return Err(ApiError::NotFound("Worksheet not found."));
    }
    let cells = dao::cells(&mut tx, id, None, Some((query.tab_id, rect))).await?;
    tx.commit().await?;
    Ok(RangeResult {
        id,
        tab_id: query.tab_id,
        range: query.range.to_ascii_uppercase(),
        revision: summary.revision,
        cells,
    })
}

pub async fn presence(
    pool: &PgPool,
    actor: UserId,
    id: Uuid,
    input: Presence,
) -> Result<Participants, ApiError> {
    let mut tx = pool.begin().await?;
    // Allow parallel heartbeats. Revocation and tab deletion take the write
    // lock. Check the actual role again after waiting for it.
    let (owner, revision) = dao::presence_access(&mut tx, actor, id).await?;
    if owner != actor {
        match dao::role(&mut tx, id, actor).await?.as_deref() {
            Some("editor") => {}
            Some(_) => return Err(ApiError::Forbidden("Only editors can share a selection.")),
            None => return Err(ApiError::NotFound("Workbook not found.")),
        }
    }
    let changed = if input.action == Movement::Leave {
        dao::leave(&mut tx, id, actor, input.client_id).await?
    } else {
        let tab = input
            .tab_id
            .ok_or_else(|| ApiError::Invalid("Select a worksheet.".into()))?;
        let range = input.range.unwrap_or_default();
        parse_range(&range)?;
        dao::move_cursor(
            &mut tx,
            id,
            actor,
            input.client_id,
            tab,
            &range.to_ascii_uppercase(),
            input.action == Movement::Move,
        )
        .await?
    };
    let participants = dao::selections(&mut tx, id, actor, owner).await?;
    if changed {
        let users = participants.iter().map(|p| p.user_id).collect::<Vec<_>>();
        crate::realtime::notify(&mut tx, "sheet-presence", id, &users).await?;
    }
    tx.commit().await?;
    Ok(Participants {
        revision,
        participants,
    })
}

pub fn address(row: i32, mut col: i32) -> String {
    let mut labels = Vec::with_capacity(3);
    while col > 0 {
        col -= 1;
        labels.push(char::from(b'A' + (col % 26) as u8));
        col /= 26;
    }
    let mut result = labels.into_iter().rev().collect::<String>();
    result.push_str(&row.to_string());
    result
}

fn parse_address(value: &str) -> Result<(i32, i32), ApiError> {
    let invalid = || ApiError::Invalid(INVALID_CELL.into());
    let n = value.bytes().take_while(u8::is_ascii_alphabetic).count();
    if !(1..=3).contains(&n) || value.len() > n + 6 {
        return Err(invalid());
    }
    let (letters, digits) = value.split_at(n);
    if digits.starts_with('0') || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return Err(invalid());
    }
    let row = digits.parse::<i32>().map_err(|_| invalid())?;
    let col = letters.bytes().fold(0, |col, b| {
        col * 26 + i32::from(b.to_ascii_uppercase() - b'A') + 1
    });
    if row > MAX_ROWS || col > MAX_COLUMNS {
        return Err(invalid());
    }
    Ok((row, col))
}

fn parse_range(value: &str) -> Result<[i32; 4], ApiError> {
    let (start, end) = value.split_once(':').unwrap_or((value, value));
    let (r1, c1) = parse_address(start)?;
    let (r2, c2) = parse_address(end)?;
    if r2 < r1 || c2 < c1 || (r2 - r1 + 1) * (c2 - c1 + 1) > MAX_EDITS as i32 {
        return Err(ApiError::Invalid(format!(
            "Select up to {MAX_EDITS} cells from top left to bottom right."
        )));
    }
    Ok([r1, c1, r2, c2])
}

fn checked_name(value: &mut String, tab: bool) -> Result<(), ApiError> {
    let label = if tab {
        "Worksheet name"
    } else {
        "Workbook title"
    };
    http::text(value, label, if tab { 31 } else { 180 }, true)?;
    if value.chars().any(char::is_control) {
        return Err(ApiError::Invalid(format!(
            "{label} cannot contain control characters."
        )));
    }
    if tab
        && (value.contains(['[', ']', '*', '?', '/', ':', '\\'])
            || value.starts_with('\'')
            || value.ends_with('\''))
    {
        return Err(ApiError::Invalid("Worksheet names cannot contain [ ] * ? / : or backslash, or begin or end with an apostrophe.".into()));
    }
    Ok(())
}
fn checked_color(value: &str) -> bool {
    value.len() == 7
        && value.starts_with('#')
        && value.as_bytes()[1..].iter().all(u8::is_ascii_hexdigit)
}

fn batch(tab_id: Uuid, cells: Vec<Edit>) -> Result<Batch, ApiError> {
    let mut unique = HashSet::with_capacity(cells.len());
    let mut rows = Vec::with_capacity(cells.len());
    let mut columns = Vec::with_capacity(cells.len());
    let mut values = Vec::with_capacity(cells.len());
    let mut styles = Vec::with_capacity(cells.len());
    for edit in cells {
        let (row, col) = parse_address(&edit.address)?;
        if !unique.insert((row, col)) {
            return Err(ApiError::Invalid(
                "Each cell may appear only once per change.".into(),
            ));
        }
        if edit.input.is_none() && edit.style.is_none() {
            return Err(ApiError::Invalid(
                "Supply input or formatting for each cell.".into(),
            ));
        }
        if let Some(input) = &edit.input
            && (input.contains('\0') || input.chars().count() > MAX_CELL_CHARS)
        {
            return Err(ApiError::Invalid(format!(
                "A cell may contain up to {MAX_CELL_CHARS} characters and no null bytes."
            )));
        }
        if let Some(style) = &edit.style
            && [style.fill.as_deref(), style.color.as_deref()]
                .into_iter()
                .flatten()
                .any(|color| !checked_color(color))
        {
            return Err(ApiError::Invalid("Use a #RRGGBB cell color.".into()));
        }
        rows.push(row);
        columns.push(col);
        values.push(edit.input);
        styles.push(
            edit.style
                .map(|s| serde_json::to_string(&s).expect("style has only primitive fields")),
        );
    }
    Ok(Batch {
        tab_id,
        rows,
        columns,
        values,
        styles,
    })
}

fn digest(kind: &str, body: &impl Serialize) -> Vec<u8> {
    let mut hash = Sha256::new();
    hash.update(kind);
    serde_json::to_writer(&mut hash, body).expect("validated changes have JSON field names");
    hash.finalize().to_vec()
}

fn apply_delta(book: &mut Locked, delta: Delta) -> Result<(), ApiError> {
    if delta.conflict {
        return Err(ApiError::Conflict(CONFLICT));
    }
    let cells = i64::from(book.live_cells) + delta.cells;
    let bytes = i64::from(book.input_bytes) + delta.bytes;
    if !(0..=MAX_CELLS as i64).contains(&cells) || !(0..=MAX_INPUT_BYTES).contains(&bytes) {
        return Err(ApiError::Invalid(
            "A workbook can contain up to 100,000 nonempty cells and 16 MiB of cell text.".into(),
        ));
    }
    book.live_cells = cells as i32;
    book.input_bytes = bytes as i32;
    Ok(())
}

pub async fn create(pool: &PgPool, actor: UserId, mut input: Create) -> Result<Receipt, ApiError> {
    checked_name(&mut input.title, false)?;
    let digest = digest("create", &input);
    let mut tabs = input.tabs.unwrap_or_else(|| {
        vec![InitialTab {
            name: "Sheet1".into(),
            cells: vec![],
        }]
    });
    if tabs.is_empty()
        || tabs.len() > MAX_TABS
        || tabs.iter().map(|t| t.cells.len()).sum::<usize>() > MAX_CELLS
    {
        return Err(ApiError::Invalid(
            "Use 1 to 32 worksheets and up to 100,000 cells per workbook.".into(),
        ));
    }
    for tab in &mut tabs {
        checked_name(&mut tab.name, true)?;
    }
    let mut tx = pool.begin().await?;
    let Some(id) = dao::create(&mut tx, actor, &input.title, input.mutation_id).await? else {
        let id = dao::existing_create(&mut tx, actor, input.mutation_id).await?;
        return dao::replay(&mut tx, id, actor, input.mutation_id, &digest)
            .await?
            .ok_or(ApiError::Conflict(CONFLICT));
    };
    let mut book = dao::lock(&mut tx, actor, id).await?;
    let mut first = None;
    for tab in tabs {
        let tab_id = dao::insert_tab(&mut tx, id, &tab.name).await?;
        first.get_or_insert(tab_id);
        let changes = batch(tab_id, tab.cells)?;
        apply_delta(&mut book, dao::apply(&mut tx, id, changes, 0, 1).await?)?;
    }
    dao::advance(&mut tx, &book, 1, true, actor).await?;
    let receipt = Receipt {
        id,
        revision: 1,
        tab_id: first,
    };
    dao::record(&mut tx, actor, input.mutation_id, &digest, receipt, None).await?;
    tx.commit().await?;
    Ok(receipt)
}

pub enum Mutation {
    Cells(Changes),
    Structure(Structure),
    Share(Share),
}
impl Mutation {
    fn identity(&self) -> (Uuid, i64, Vec<u8>) {
        match self {
            Self::Cells(c) => (c.mutation_id, c.expected_revision, digest("cells", c)),
            Self::Structure(c) => (c.mutation_id, c.expected_revision, digest("structure", c)),
            Self::Share(c) => (c.mutation_id, c.expected_revision, digest("share", c)),
        }
    }
}

async fn check_permission(
    conn: &mut PgConnection,
    book: &Locked,
    actor: UserId,
    command: &Mutation,
) -> Result<(), ApiError> {
    if book.owner_id == actor {
        return Ok(());
    }
    let Some(role) = dao::role(conn, book.id, actor).await? else {
        return Err(ApiError::NotFound("Workbook not found."));
    };
    if book.archived {
        return Err(ApiError::NotFound("Workbook not found."));
    }
    if role != "editor" {
        return Err(ApiError::Forbidden("You can only view this workbook."));
    }
    if matches!(
        command,
        Mutation::Share(_)
            | Mutation::Structure(Structure {
                action: Action::Archive | Action::Restore,
                ..
            })
    ) {
        return Err(ApiError::Forbidden(
            "Only the owner can manage sharing or trash.",
        ));
    }
    Ok(())
}

// Stale writes may merge only when the structure is unchanged and the entire
// affected range is untouched. Destructive changes and sharing always need an
// exact revision. Failed batches (including nonconflicting rows) roll back.
pub async fn mutate(
    pool: &PgPool,
    actor: UserId,
    id: Uuid,
    command: Mutation,
) -> Result<Receipt, ApiError> {
    let (mutation_id, expected, digest) = command.identity();
    let mut tx = pool.begin().await?;
    let mut book = dao::lock(&mut tx, actor, id).await?;
    check_permission(&mut tx, &book, actor, &command).await?;
    if let Some(previous) = dao::replay(&mut tx, id, actor, mutation_id, &digest).await? {
        return Ok(previous);
    }
    let restore = matches!(
        command,
        Mutation::Structure(Structure {
            action: Action::Restore,
            ..
        })
    );
    if book.archived != restore {
        return Err(ApiError::Conflict(
            "This workbook's trash status has changed. Refresh first.",
        ));
    }
    if expected > book.revision
        || expected < book.revision - SYNC_WINDOW
        || expected < book.structure_revision
        || (expected != book.revision && !matches!(command, Mutation::Cells(_)))
    {
        return Err(ApiError::Conflict(CONFLICT));
    }
    let revision = book.revision + 1;
    let structural = matches!(command, Mutation::Structure(_));
    let mut removed = None;
    let tab_id = match command {
        Mutation::Cells(input) => {
            if input.cells.is_empty() || input.cells.len() > MAX_EDITS {
                return Err(ApiError::Invalid(format!(
                    "Change between 1 and {MAX_EDITS} cells at once."
                )));
            }
            if !dao::has_tab(&mut tx, id, input.tab_id).await? {
                return Err(ApiError::NotFound("Worksheet not found."));
            }
            let changes = batch(input.tab_id, input.cells)?;
            apply_delta(
                &mut book,
                dao::apply(&mut tx, id, changes, expected, revision).await?,
            )?;
            Some(input.tab_id)
        }
        Mutation::Share(input) => {
            if input.user_id == book.owner_id {
                return Err(ApiError::Invalid(
                    "The owner's access cannot be changed.".into(),
                ));
            }
            dao::set_role(&mut tx, id, input.user_id, input.role).await?;
            if input.role == Role::Remove {
                removed = Some(input.user_id);
            }
            None
        }
        Mutation::Structure(input) => structure(&mut tx, &mut book, input).await?,
    };
    let receipt = Receipt {
        id,
        revision,
        tab_id,
    };
    dao::advance(&mut tx, &book, revision, structural, actor).await?;
    dao::record(&mut tx, actor, mutation_id, &digest, receipt, removed).await?;
    tx.commit().await?;
    Ok(receipt)
}

async fn structure(
    conn: &mut PgConnection,
    book: &mut Locked,
    input: Structure,
) -> Result<Option<Uuid>, ApiError> {
    let needs_name = matches!(
        input.action,
        Action::Rename | Action::RenameTab | Action::AddTab
    );
    let needs_tab = matches!(input.action, Action::RenameTab | Action::DeleteTab);
    if needs_name != input.name.is_some() || needs_tab != input.tab_id.is_some() {
        return Err(ApiError::Invalid(
            "Supply only the name and worksheet ID required for this action.".into(),
        ));
    }
    let mut name = input.name.unwrap_or_default();
    if needs_name {
        checked_name(&mut name, input.action != Action::Rename)?;
    }
    let id = book.id;
    match input.action {
        Action::Archive | Action::Restore => {
            dao::archive(conn, id, input.action == Action::Archive).await?
        }
        Action::Rename => dao::rename(conn, id, &name).await?,
        Action::AddTab => {
            if dao::tabs(conn, id).await?.len() >= MAX_TABS {
                return Err(ApiError::Invalid(format!(
                    "Use up to {MAX_TABS} worksheets."
                )));
            }
            return Ok(Some(dao::insert_tab(conn, id, &name).await?));
        }
        Action::RenameTab | Action::DeleteTab => {
            let tabs = dao::tabs(conn, id).await?;
            let current = tabs
                .iter()
                .find(|t| Some(t.id) == input.tab_id)
                .ok_or(ApiError::NotFound("Worksheet not found."))?;
            let delete = input.action == Action::DeleteTab;
            if delete && tabs.len() == 1 {
                return Err(ApiError::Invalid("Keep at least one worksheet.".into()));
            }
            let refs = dao::references(conn, id, delete.then_some(current.id)).await?;
            let mut updates: HashMap<Uuid, Vec<Edit>> = HashMap::new();
            for (tab, row, col, formula) in refs {
                if let Some(rewritten) = rewrite_references(&formula, &current.name, &name) {
                    if delete {
                        return Err(ApiError::Conflict(
                            "Another worksheet references this one. Remove those formulas first.",
                        ));
                    }
                    updates.entry(tab).or_default().push(Edit {
                        address: address(row, col),
                        input: Some(rewritten),
                        style: None,
                    });
                }
            }
            if delete {
                apply_delta(book, dao::delete_tab(conn, id, current.id).await?)?;
            } else {
                dao::rename_tab(conn, id, current.id, &name).await?;
                for (tab, changes) in updates {
                    let delta = dao::apply(
                        conn,
                        id,
                        batch(tab, changes)?,
                        book.revision,
                        book.revision + 1,
                    )
                    .await?;
                    apply_delta(book, delta)?;
                }
                return Ok(Some(current.id));
            }
        }
    }
    Ok(None)
}

// Only direct worksheet qualifiers are structural references. Skip quoted text
// (including text passed to INDIRECT) and correctly unescape doubled apostrophes.
fn rewrite_references(formula: &str, old: &str, new: &str) -> Option<String> {
    let old = old.to_lowercase();
    let replacement = format!("'{}'!", new.replace('\'', "''"));
    let mut out = String::new();
    let mut last = 0;
    let mut it = formula.char_indices().peekable();
    while let Some((start, ch)) = it.next() {
        let mut name = String::new();
        if ch == '"' || ch == '\'' {
            let mut closed = false;
            while let Some((_, c)) = it.next() {
                if c == ch {
                    if it.peek().is_some_and(|(_, next)| *next == ch) {
                        it.next();
                    } else {
                        closed = true;
                        break;
                    }
                }
                name.push(c);
            }
            if ch == '"' || !closed {
                continue;
            }
        } else if name_char(ch) {
            name.push(ch);
            while it.peek().is_some_and(|(_, c)| name_char(*c)) {
                name.push(it.next().unwrap().1);
            }
        } else {
            continue;
        }
        if let Some(&(end, '!')) = it.peek()
            && name.to_lowercase() == old
        {
            out.push_str(&formula[last..start]);
            out.push_str(&replacement);
            last = end + 1;
            it.next();
        }
    }
    if last == 0 {
        return None;
    }
    out.push_str(&formula[last..]);
    Some(out)
}
fn name_char(c: char) -> bool {
    c.is_alphanumeric() || matches!(c, '_' | '.')
}

#[cfg(test)]
mod tests;
