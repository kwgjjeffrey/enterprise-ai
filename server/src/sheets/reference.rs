//! One sparse snapshot for the inline reference, view, tab, and precise range.
//! Authorization and expected revision are checked before every cache lookup.
use super::{
    calculator::{self, Input, Output},
    dao,
    model::Tab,
    service::{address, parse_range},
};
use crate::{
    http::ApiError,
    objects::page::{Read, invalid},
};
use serde_json::{Value, json};
use sqlx::PgPool;
use std::{
    collections::{BTreeMap, HashMap, VecDeque},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tokio::sync::OnceCell;
use uuid::Uuid;

const PAGE: usize = 100;
const PAGE_BYTES: usize = 11 * 1024;
const TEXT: usize = 256;
const CACHE_BYTES: usize = 32 * 1024 * 1024;

pub enum Selection {
    Book,
    Tab(Uuid),
    Range(Uuid, String),
    Text(Uuid, String, bool),
}

#[derive(Default)]
struct ValueCell {
    input: String,
    display: Option<String>,
    error: bool,
}
type Row = (usize, i32, i32, ValueCell);
struct Snapshot {
    cells: Vec<Row>,
    tabs: Vec<Tab>,
    calculated: bool,
    size: usize,
}
struct Entry {
    book: Uuid,
    revision: i64,
    created: Instant,
    data: OnceCell<Arc<Snapshot>>,
}

// Bounded, short-lived in-process values. Coalesce simultaneous lookups of
// one revision. No draft, identity, access decision or continuation is cached.
fn entry(book: Uuid, revision: i64) -> Arc<Entry> {
    static CACHE: Mutex<VecDeque<Arc<Entry>>> = Mutex::new(VecDeque::new());
    let mut cache = CACHE.lock().unwrap_or_else(|p| p.into_inner());
    let mut available = CACHE_BYTES;
    cache.retain(|e| {
        let size = e.data.get().map_or(0, |v| v.size);
        if (book == e.book && revision != e.revision)
            || e.created.elapsed() >= Duration::from_secs(60)
            || e.data.get().is_some_and(|v| !v.calculated)
            || size > available
        {
            return false;
        }
        available -= size;
        true
    });
    if let Some(i) = cache
        .iter()
        .position(|e| e.book == book && e.revision == revision)
        && let Some(hit) = cache.remove(i)
    {
        cache.push_front(hit.clone());
        return hit;
    }
    let entry = Arc::new(Entry {
        book,
        revision,
        created: Instant::now(),
        data: OnceCell::new(),
    });
    cache.push_front(entry.clone());
    cache.truncate(12);
    entry
}

fn assemble(tabs: Vec<Tab>, inputs: Vec<Input>, outputs: Option<Vec<Output>>) -> Snapshot {
    let positions: HashMap<_, _> = tabs.iter().enumerate().map(|(n, t)| (t.id, n)).collect();
    let mut cells = BTreeMap::new();
    for (id, r, c, input, _) in inputs {
        cells.insert(
            (positions[&id], r, c),
            ValueCell {
                input,
                ..Default::default()
            },
        );
    }
    let calculated = outputs.is_some();
    for (index, r, c, display, error) in outputs.into_iter().flatten() {
        if index >= tabs.len() {
            continue;
        }
        let cell = cells.entry((index, r, c)).or_default();
        cell.display = Some(display);
        cell.error = error;
    }
    let mut size = 0;
    let cells = cells
        .into_iter()
        .map(|((i, r, c), cell)| {
            size += std::mem::size_of::<Row>()
                + cell.input.capacity()
                + cell.display.as_ref().map_or(0, String::capacity);
            (i, r, c, cell)
        })
        .collect();
    Snapshot {
        cells,
        tabs,
        calculated,
        size,
    }
}

fn clip(text: &str) -> (&str, bool) {
    match text.char_indices().nth(TEXT) {
        None => (text, false),
        Some((end, _)) => (&text[..end], true),
    }
}

fn cell_json(row: &Row, tab: &Tab, book: &str, include_tab: bool) -> Value {
    let (_, r, c, cell) = row;
    let pos = address(*r, *c);
    let (input, truncated) = clip(&cell.input);
    let mut out = json!({"address":pos,"input":input});
    if include_tab {
        out["tab"] = json!(tab.name)
    }
    if truncated {
        out["truncated"] = json!(true);
        out["links"]["input"] = json!(format!("{book}/tabs/{}/cells/{pos}/input", tab.id));
    }
    if let Some(display) = &cell.display {
        let (display, cut) = clip(display);
        if display != input || cut || truncated {
            out["display"] = json!(display);
        }
        if cut {
            out["displayTruncated"] = json!(true);
            out["links"]["display"] = json!(format!("{book}/tabs/{}/cells/{pos}/display", tab.id));
        }
        if cell.error {
            out["error"] = json!(true)
        }
        if cell.input.is_empty() {
            out["spill"] = json!(true)
        }
    }
    out
}

#[derive(Default)]
struct Bounds {
    count: usize,
    r1: i32,
    c1: i32,
    r2: i32,
    c2: i32,
}
impl Bounds {
    fn include(&mut self, r: i32, c: i32) {
        if self.count == 0 {
            self.r1 = r;
            self.c1 = c;
        }
        self.r1 = self.r1.min(r);
        self.c1 = self.c1.min(c);
        self.r2 = self.r2.max(r);
        self.c2 = self.c2.max(c);
        self.count += 1;
    }
    fn rect(&self) -> Option<String> {
        (self.count > 0).then(|| {
            format!(
                "{}:{}",
                address(self.r1, self.c1),
                address(self.r2, self.c2)
            )
        })
    }
}

fn project(
    read: Read<'_>,
    id: Uuid,
    title: &str,
    version: &str,
    s: &Snapshot,
    selection: Selection,
) -> Result<Value, ApiError> {
    let book = format!("sem://sheets/workbooks/{id}");
    let mut result = json!({"type":"workbook","id":id,"title":title,"revision":version,"links":{"workbook":book}});
    let tab = match &selection {
        Selection::Book => None,
        Selection::Range(t, _) | Selection::Tab(t) | Selection::Text(t, _, _) => {
            let i = s
                .tabs
                .iter()
                .position(|tab| tab.id == *t)
                .ok_or(ApiError::NotFound("Worksheet not found."))?;
            result["tabId"] = json!(t);
            result["tabName"] = json!(s.tabs[i].name);
            result["links"]["worksheet"] = json!(format!("{book}/tabs/{t}"));
            Some(i)
        }
    };
    let range = match selection {
        Selection::Range(_, rect) => {
            result["type"] = json!("range");
            result["range"] = json!(rect);
            Some(parse_range(&rect)?)
        }
        Selection::Tab(_) => {
            result["type"] = json!("worksheet");
            None
        }
        Selection::Text(_, addr, display) => {
            let [r, c, ..] = parse_range(&addr)?;
            let (i, _, _, cell) = s
                .cells
                .iter()
                .find(|(i, y, x, _)| Some(*i) == tab && *y == r && *x == c)
                .ok_or(ApiError::NotFound("Cell not found."))?;
            let field = if display { "display" } else { "input" };
            let value = if display {
                cell.display
                    .as_deref()
                    .ok_or(ApiError::Unavailable("Calculation unavailable."))?
            } else {
                &cell.input
            };
            let (span, next) = read
                .page(version, "cell-text")?
                .text_span(None, value.chars().count())?;
            let text = value
                .chars()
                .skip(span.start)
                .take(span.len())
                .collect::<String>();
            return Ok(
                json!({"type":"cellText","tabId":s.tabs[*i].id,"address":addr,"field":field,"text":text,
                "revision":version,"links":result["links"],"start":span.start,"end":span.end,"next":next}),
            );
        }
        Selection::Book => None,
    };
    let page = read.page(
        version,
        if s.calculated {
            "tab-row-column"
        } else {
            "saved-inputs"
        },
    )?;
    let start = page.position()?.unwrap_or(0);
    let mut bounds = Vec::new();
    bounds.resize_with(s.tabs.len(), Bounds::default);
    let mut cells = Vec::new();
    let mut bytes = 0;
    let mut count = 0;
    let mut truncated = false;
    let mut full = false;
    for row @ (i, r, c, _) in &s.cells {
        if tab.is_some_and(|t| t != *i)
            || range.is_some_and(|[r1, c1, r2, c2]| *r < r1 || *r > r2 || *c < c1 || *c > c2)
        {
            continue;
        }
        bounds[*i].include(*r, *c);
        count += 1;
        if count <= start || full || cells.len() >= PAGE {
            continue;
        }
        let out = cell_json(row, &s.tabs[*i], &book, tab.is_none() && s.tabs.len() > 1);
        bytes += out.to_string().len() + 1;
        if bytes > PAGE_BYTES && !cells.is_empty() {
            full = true;
            continue;
        }
        truncated |= out.get("truncated").is_some() || out.get("displayTruncated").is_some();
        cells.push(out);
    }
    if start > 0 && start >= count {
        return Err(invalid());
    }
    let end = start + cells.len();
    if let Some(i) = tab {
        result["usedRange"] = json!(bounds[i].rect());
    } else {
        result["tabs"] = Value::Array(
            s.tabs
                .iter()
                .zip(bounds)
                .map(|(t, b)| {
                    json!({
                        "id":t.id,"name":t.name,"path":format!("{book}/tabs/{}",t.id),
                        "cellCount":b.count,"usedRange":b.rect()
                    })
                })
                .collect(),
        );
    }
    result["calculation"] = json!(if s.calculated {
        "evaluated"
    } else {
        "unavailable"
    });
    result["cellCount"] = json!(count);
    result["offset"] = json!(start);
    result["complete"] = json!(start == 0 && end == count && !truncated && s.calculated);
    result["cells"] = Value::Array(cells);
    result["next"] = json!(if end < count {
        Some(page.next(end)?)
    } else {
        None
    });
    Ok(result)
}

pub async fn object(
    pool: &PgPool,
    read: Read<'_>,
    id: Uuid,
    selection: Selection,
) -> Result<Value, ApiError> {
    if let Selection::Range(_, rect) | Selection::Text(_, rect, _) = &selection {
        parse_range(rect)?;
    }
    let mut tx = dao::snapshot(pool).await?;
    let summary = dao::summary(&mut tx, read.actor, id).await?;
    let version = summary.revision.to_string();
    read.check(&version)?;
    let slot = entry(id, summary.revision);
    let data = slot
        .data
        .get_or_try_init(|| async move {
            let tabs = dao::tabs(&mut tx, id).await?;
            let rows = dao::reference_cells(&mut tx, id).await?;
            tx.commit().await?;
            let results = calculator::calculate(&tabs, &rows).await;
            tokio::task::spawn_blocking(move || Arc::new(assemble(tabs, rows, results)))
                .await
                .map_err(|_| ApiError::Unavailable("Workbook snapshot unavailable."))
        })
        .await?
        .clone();
    project(read, id, &summary.title, &version, &data, selection)
}
