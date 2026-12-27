//! Only fetch the requested data page and the precedents of stale results.
//! The shared projection code still owns budgets, cursors and response shape.
use super::{
    graph::{self, Graph, Position},
    *,
};
use crate::sheets::{
    calculator::Area,
    dao::reference as sql,
    model::{MAX_COLUMNS, MAX_EDITS, MAX_ROWS, Summary},
};
use sqlx::PgConnection;
use std::collections::BTreeSet;

const SHEET: [i32; 4] = [1, 1, MAX_ROWS, MAX_COLUMNS];

pub(super) struct Window {
    pub snapshot: Snapshot,
    pub calculated: Vec<sql::Calculated>,
}

fn extents(tabs: &[Tab], stats: &[sql::Extent]) -> Vec<Bounds> {
    tabs.iter()
        .map(|tab| {
            stats
                .iter()
                .find(|s| s.tab_id == tab.id)
                .map(|s| Bounds {
                    count: s.n as usize,
                    r1: s.r1,
                    c1: s.c1,
                    r2: s.r2,
                    c2: s.c2,
                })
                .unwrap_or_default()
        })
        .collect()
}

async fn fetch(
    conn: &mut PgConnection,
    book: &Summary,
    slot: &Entry,
    tabs: &[Tab],
    selection: &Selection,
    mut skip: usize,
) -> Result<(Vec<Bounds>, Vec<sql::CellValue>), ApiError> {
    let scope = match selection {
        Selection::Book => None,
        Selection::Tab(id) => Some((*id, SHEET)),
        Selection::Range(id, rect) | Selection::Text(id, rect, _) => {
            Some((*id, parse_range(rect)?))
        }
    };
    if scope.is_some_and(|(id, _)| !tabs.iter().any(|t| t.id == id)) {
        return Err(ApiError::NotFound("Worksheet not found."));
    }
    let rect = scope.map_or(SHEET, |(_, rect)| rect);
    let mut rows = Vec::new();
    // A small selection fits in one SQL result, including blank coordinates.
    // Derive its count / used range without touching the rest of the tab.
    if let Some((tab, [r1, c1, r2, c2])) = scope
        && (r2 - r1 + 1) * (c2 - c1 + 1) <= PAGE as i32
    {
        rows = sql::page(conn, book, tab, rect, 0, PAGE).await?;
        let mut bounds = extents(tabs, &[]);
        let i = tabs.iter().position(|t| t.id == tab).ok_or_else(invalid)?;
        for row in &rows {
            bounds[i].include(row.r, row.c)
        }
        return Ok((bounds, rows.into_iter().skip(skip).collect()));
    }
    let bounds = if scope.is_none() {
        let stats = slot
            .extents
            .get_or_try_init(|| sql::extents(conn, book.id, None))
            .await?;
        extents(tabs, stats)
    } else {
        extents(tabs, &sql::extents(conn, book.id, scope).await?)
    };
    for (tab, stat) in tabs.iter().zip(&bounds) {
        if skip >= stat.count {
            skip -= stat.count;
            continue;
        }
        rows.extend(sql::page(conn, book, tab.id, rect, skip, PAGE - rows.len()).await?);
        skip = 0;
        if rows.len() >= PAGE {
            break;
        }
    }
    Ok((bounds, rows))
}

type Changes = BTreeMap<Position, i64>;

fn dirty(
    areas: &BTreeSet<Area>,
    changes: &Changes,
    since: i64,
    budget: &mut usize,
) -> Option<bool> {
    for area in areas {
        let [r, c, end, last] = area.rect;
        for (p, revision) in changes.range((area.tab, r, c)..=(area.tab, end, last)) {
            *budget = budget.checked_sub(1)?;
            if *revision > since && (c..=last).contains(&p.2) {
                return Some(true);
            }
        }
    }
    Some(false)
}

struct Rebuild {
    targets: BTreeSet<Position>,
    areas: BTreeSet<Area>,
}

fn plan(
    rows: &[(Position, sql::CellValue)],
    graph: &Graph,
    rev: i64,
    changes: Option<&Changes>,
) -> Option<Rebuild> {
    let mut rebuild = Rebuild {
        targets: BTreeSet::new(),
        areas: BTreeSet::new(),
    };
    let mut budget = 300_000;
    for (pos, row) in rows {
        // The join already checked this cell's own revision. A literal has no
        // other inputs. Never substitute a formatted string for a precedent.
        if row.cached.is_some_and(|n| n == rev || !graph.formula(*pos)) {
            continue;
        }
        let areas = graph.dependencies(*pos, &mut budget)?;
        if let (Some(since), Some(edits)) = (row.cached, changes)
            && !dirty(&areas, edits, since, &mut budget)?
        {
            continue;
        }
        rebuild.targets.insert(*pos);
        rebuild.areas.extend(areas);
    }
    graph::bounded(&rebuild.areas).then_some(rebuild)
}

fn literal(input: &str) -> bool {
    if input.len() <= 1 || !input.starts_with(['=', '+', '-']) {
        return true;
    }
    input
        .strip_prefix(['+', '-'])
        .is_some_and(|s| s.parse::<f64>().is_ok())
}

pub(super) async fn load(
    conn: &mut PgConnection,
    book: &Summary,
    slot: &Entry,
    tabs: &[Tab],
    selection: &Selection,
    read: Read<'_>,
) -> Result<Option<Window>, ApiError> {
    let version = book.revision.to_string();
    let rect = match selection {
        Selection::Range(_, rect) | Selection::Text(_, rect, _) => Some(parse_range(rect)?),
        _ => None,
    };
    let skip = if matches!(selection, Selection::Text(..)) {
        0
    } else {
        match read.page(&version, "tab-row-column")?.position() {
            Ok(position) => position.unwrap_or_default(),
            // Reject a stale or altered cursor before it can force a full read.
            // A continuation from a saved-inputs-only page belongs to fallback.
            Err(error) => {
                if read.page(&version, "saved-inputs")?.position().is_err() {
                    return Err(error);
                }
                return Ok(None);
            }
        }
    };
    if matches!(slot.graph.get(), Some(None))
        && rect.is_none_or(|[r, c, end, last]| (end - r + 1) * (last - c + 1) > PAGE as i32)
    {
        return Ok(None);
    }
    let (bounds, values) = fetch(conn, book, slot, tabs, selection, skip).await?;
    // An array cannot overwrite an existing literal. A complete rectangle of
    // literals is independent of every other formula, including dynamic ones.
    let literals = rect.is_some_and(|[r, c, end, last]| {
        (end - r + 1) * (last - c + 1) <= PAGE as i32
            && values.len() + skip == ((end - r + 1) * (last - c + 1)) as usize
            && values.iter().all(|v| literal(&v.input))
    });
    let empty = Graph::default();
    let graph = if literals {
        &empty
    } else {
        let result = slot
            .graph
            .get_or_try_init(|| {
                let prior = slot.prior.lock().unwrap_or_else(|p| p.into_inner()).take();
                Graph::load(conn, book, tabs, prior)
            })
            .await?;
        let Some(graph) = result else { return Ok(None) };
        graph.as_ref()
    };
    let indices: HashMap<_, _> = tabs.iter().enumerate().map(|(i, t)| (t.id, i)).collect();
    let rows: Vec<_> = values
        .into_iter()
        .map(|v| ((indices[&v.tab_id], v.r, v.c), v))
        .collect();
    let since = rows
        .iter()
        .filter(|(p, _)| graph.formula(*p))
        .filter_map(|(_, v)| v.cached)
        .min();
    let edits = if let Some(since) = since
        && since < book.revision
    {
        let changes = sql::edits(conn, book.id, since).await?;
        (changes.len() <= MAX_EDITS).then(|| {
            changes
                .into_iter()
                .map(|(t, r, c, v)| ((indices[&t], r, c), v))
                .collect::<Changes>()
        })
    } else {
        None
    };
    let Some(rebuild) = plan(&rows, graph, book.revision, edits.as_ref()) else {
        return Ok(None);
    };
    let mut inputs = BTreeMap::new();
    for (p, row) in &rows {
        if rebuild.targets.contains(p) {
            inputs.insert(
                (row.tab_id, row.r, row.c),
                (row.input.clone(), row.format.clone()),
            );
        }
    }
    let areas = Vec::from_iter(rebuild.areas);
    for (t, r, c, input, fmt) in sql::dependencies(conn, book.id, tabs, &areas).await? {
        inputs.insert((t, r, c), (input, fmt));
    }
    let grid = inputs
        .into_iter()
        .map(|((t, r, c), (input, fmt))| (t, r, c, input, fmt))
        .collect::<Vec<_>>();
    let Some(evaluated) = calculator::calculate(tabs, &grid).await else {
        return Ok(None);
    };
    if evaluated.len() != grid.len() {
        return Ok(None);
    }
    let mut output: BTreeMap<_, _> = evaluated
        .into_iter()
        .map(|(t, r, c, value, error)| ((t, r, c), (value, error)))
        .collect();
    let mut calculated = Vec::new();
    let mut cells = Vec::new();
    for (p, row) in rows {
        let (display, error) = if rebuild.targets.contains(&p) {
            let Some((value, error)) = output.remove(&p) else {
                return Ok(None);
            };
            if value.len() <= 4096 || value == row.input {
                calculated.push(sql::Calculated {
                    tab: row.tab_id,
                    r: row.r,
                    c: row.c,
                    display: (value != row.input).then(|| value.clone()),
                    error,
                });
            }
            (value, error)
        } else {
            (row.display.unwrap_or_else(|| row.input.clone()), row.error)
        };
        cells.push((
            p.0,
            p.1,
            p.2,
            ValueCell {
                input: row.input,
                display: Some(display),
                error,
            },
        ));
    }
    let snapshot = Snapshot {
        cells,
        tabs: tabs.to_vec(),
        bounds: Some(bounds),
        calculated: true,
        size: 0,
    };
    Ok(Some(Window {
        snapshot,
        calculated,
    }))
}
