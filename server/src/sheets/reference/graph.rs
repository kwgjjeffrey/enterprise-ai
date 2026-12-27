//! A plan is valid for one workbook revision. It contains addresses only.
//! A change in the sync window updates just the edited formula definitions.
//! Store ranges as rectangles, including cells which are currently blank.
use super::*;
use crate::sheets::{
    calculator::Area,
    dao::reference as sql,
    model::{MAX_COLUMNS, MAX_EDITS, MAX_ROWS, SYNC_WINDOW, Summary},
};
use sqlx::PgConnection;
use std::collections::BTreeSet;

pub(super) type Position = (usize, i32, i32);
type Formulas = BTreeMap<Position, Vec<Area>>;

#[derive(Clone, Default)]
pub(super) struct Graph {
    nodes: Formulas,
    pub size: usize,
}

impl Graph {
    pub async fn load(
        conn: &mut PgConnection,
        book: &Summary,
        tabs: &[Tab],
        prior: Option<(i64, Arc<Self>)>,
    ) -> Result<Option<Arc<Self>>, ApiError> {
        let mut previous = prior.filter(|(rev, _)| {
            *rev >= book.structure_revision
                && *rev >= book.revision - SYNC_WINDOW
                && *rev < book.revision
        });
        let mut delta = sql::formulas(conn, book.id, previous.as_ref().map(|p| p.0)).await?;
        if previous.is_some() && delta.len() > MAX_EDITS {
            previous = None;
            delta = sql::formulas(conn, book.id, None).await?;
        }
        let mut graph = previous.map(|(_, g)| g).unwrap_or_default();
        if delta.is_empty() {
            return Ok(Some(graph));
        }
        let positions: HashMap<_, _> = tabs.iter().enumerate().map(|(i, t)| (t.id, i)).collect();
        if !graph.nodes.is_empty() {
            for (t, r, c, _, _) in &delta {
                let pos = (positions[t], *r, *c);
                if graph.nodes.contains_key(&pos) {
                    let g = Arc::make_mut(&mut graph);
                    if let Some(old) = g.nodes.remove(&pos) {
                        g.size -= cost(&old)
                    }
                }
            }
        }
        delta.retain(|row| !row.3.is_empty());
        if delta.is_empty() {
            return Ok(Some(graph));
        }
        let Some(edges) = calculator::precedents(tabs, &delta).await else {
            return Ok(None);
        };
        if edges.len() != delta.len() {
            return Ok(None);
        }
        let g = Arc::make_mut(&mut graph);
        for ((id, r, c, _, _), refs) in delta.into_iter().zip(edges) {
            if refs.iter().any(|a| a.tab >= tabs.len()) {
                return Ok(None);
            }
            g.size += cost(&refs);
            if g.size > CACHE_BYTES {
                return Ok(None);
            }
            g.nodes.insert((positions[&id], r, c), refs);
        }
        Ok(Some(graph))
    }
    pub fn formula(&self, position: Position) -> bool {
        self.nodes.contains_key(&position)
    }

    // A single edit to a referenced input, format, or a previously empty
    // coordinate invalidates the result. Walk only reachable formula nodes.
    pub fn dependencies(&self, root: Position, budget: &mut usize) -> Option<BTreeSet<Area>> {
        let mut seen = BTreeSet::new();
        let mut areas = BTreeSet::new();
        let mut todo = vec![root];
        while let Some(pos) = todo.pop() {
            if !seen.insert(pos) {
                continue;
            }
            let Some(node) = self.nodes.get(&pos) else {
                continue;
            };
            for &area in node {
                *budget = budget.checked_sub(1)?;
                if !areas.insert(area) {
                    continue;
                }
                let [r, c, end, col] = area.rect;
                if r == end && c == col {
                    todo.push((area.tab, r, c));
                    continue;
                }
                for (&p, _) in self.nodes.range((area.tab, r, c)..=(area.tab, end, col)) {
                    *budget = budget.checked_sub(1)?;
                    if (c..=col).contains(&p.2) {
                        todo.push(p)
                    }
                }
            }
        }
        Some(areas)
    }
}

fn cost(refs: &[Area]) -> usize {
    96 + std::mem::size_of_val(refs)
}

// Never let overlapping giant rectangles amplify the SQL join. Fall back
// to one pass through the original engine when a selection is that dense.
pub(super) fn bounded(areas: &BTreeSet<Area>) -> bool {
    areas.len() <= 4096
        && areas
            .iter()
            .map(|area| {
                let [r1, c1, r2, c2] = area.rect;
                i64::from((r2.min(MAX_ROWS) - r1 + 1).max(0))
                    * i64::from((c2.min(MAX_COLUMNS) - c1 + 1).max(0))
            })
            .sum::<i64>()
            <= 300_000
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cross_tab_range_tracks_an_empty_cell_and_cycles_terminate() {
        let a = Area {
            tab: 1,
            rect: [3, 2, 7, 3],
        };
        let b = Area {
            tab: 0,
            rect: [1, 1, 1, 1],
        };
        let c = Area {
            tab: 1,
            rect: [1, 5, 1, 5],
        };
        let graph = Graph {
            nodes: BTreeMap::from([
                ((0, 1, 1), vec![a]),
                ((1, 5, 3), vec![b]),
                ((1, 5, 4), vec![c]),
            ]),
            size: 0,
        };
        let mut limit = 100;
        assert_eq!(
            graph.dependencies((0, 1, 1), &mut limit).unwrap(),
            BTreeSet::from([a, b])
        );
        assert!(graph.dependencies((0, 1, 1), &mut 1).is_none());
    }
}
