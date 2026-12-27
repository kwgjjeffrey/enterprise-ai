//! Parse formulas in the SAME resource-limited worker as evaluation. Only prove
//! single-cell, deterministic results with explicit precedents. Unknown shapes
//! can spill into an apparently empty range, so they require workbook evaluation.
use super::Grid;
use ironcalc_base::{
    expressions::{
        parser::{Node, new_parser_english},
        types::CellReferenceRC,
    },
    language::get_default_language,
};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Serialize, Deserialize, Eq, PartialEq, Hash, Ord, PartialOrd)]
pub(crate) struct Area {
    pub tab: usize,
    pub rect: [i32; 4],
}

pub(super) fn analyze(tabs: &[String], grid: &Grid) -> Option<Vec<Vec<Area>>> {
    let mut parser = new_parser_english(tabs.to_vec(), vec![], Default::default());
    let mut left = 200_000usize;
    grid.iter()
        .map(|(t, r, c, input, _)| {
            let origin = CellReferenceRC {
                sheet: tabs.get(*t)?.clone(),
                row: *r,
                column: *c,
            };
            let formula = input.strip_prefix('=').unwrap_or(input);
            let mut node = parser.parse(formula, &origin);
            if matches!(node, Node::ParseErrorKind { .. }) {
                // IronCalc accepts a missing final ')' when setting a user input.
                node = parser.parse(&format!("{formula})"), &origin);
            }
            let mut refs = Vec::new();
            if !dependencies(&node, &origin, false, &mut refs) {
                return None;
            }
            left = left.checked_sub(refs.len())?;
            refs.sort_unstable();
            refs.dedup();
            Some(refs)
        })
        .collect()
}

fn absolute(value: i32, anchored: bool, base: i32) -> i32 {
    if anchored { value } else { value + base }
}

fn dependencies(
    node: &Node,
    at: &CellReferenceRC,
    allow_range: bool,
    refs: &mut Vec<Area>,
) -> bool {
    use Node::*;
    match node {
        NumberKind(_) | BooleanKind(_) | StringKind(_) | ErrorKind(_) | EmptyArgKind => true,
        ReferenceKind {
            sheet_index,
            row,
            column,
            absolute_row,
            absolute_column,
            ..
        } => {
            let r = absolute(*row, *absolute_row, at.row);
            let c = absolute(*column, *absolute_column, at.column);
            refs.push(Area {
                tab: *sheet_index as usize,
                rect: [r, c, r, c],
            });
            true
        }
        RangeKind {
            sheet_index,
            row1,
            column1,
            row2,
            column2,
            absolute_row1,
            absolute_column1,
            absolute_row2,
            absolute_column2,
            ..
        } if allow_range => {
            let r1 = absolute(*row1, *absolute_row1, at.row);
            let c1 = absolute(*column1, *absolute_column1, at.column);
            let r2 = absolute(*row2, *absolute_row2, at.row);
            let c2 = absolute(*column2, *absolute_column2, at.column);
            refs.push(Area {
                tab: *sheet_index as usize,
                rect: [r1.min(r2), c1.min(c2), r1.max(r2), c1.max(c2)],
            });
            true
        }
        OpConcatenateKind { left, right }
        | OpPowerKind { left, right }
        | OpSumKind { left, right, .. }
        | OpProductKind { left, right, .. }
        | CompareKind { left, right, .. } => {
            dependencies(left, at, false, refs) && dependencies(right, at, false, refs)
        }
        UnaryKind { right, .. } => dependencies(right, at, false, refs),
        FunctionKind { kind, args } => {
            let accepts_range = match kind.to_localized_name(get_default_language()).as_str() {
                "SUM" | "AVERAGE" | "COUNT" | "COUNTA" | "COUNTBLANK" | "MIN" | "MAX"
                | "PRODUCT" | "STDEV.P" | "STDEV.S" | "MEDIAN" | "AND" | "OR" | "CONCAT" => true,
                "IF" | "IFERROR" | "IFNA" | "IFS" | "NOT" | "TRUE" | "FALSE" | "ABS" | "ROUND"
                | "ROUNDUP" | "ROUNDDOWN" | "INT" | "SQRT" | "POWER" | "MOD" | "LOG" | "PI"
                | "SIGN" | "DATE" | "DAY" | "MONTH" | "YEAR" | "HOUR" | "MINUTE" | "SECOND"
                | "TIME" | "ISBLANK" | "ISNUMBER" | "ISERROR" | "ISTEXT" | "LEN" | "LOWER"
                | "UPPER" | "TRIM" | "LEFT" | "RIGHT" | "MID" | "TEXT" | "VALUE"
                | "CONCATENATE" => false,
                _ => return false,
            };
            args.iter()
                .all(|arg| dependencies(arg, at, accepts_range, refs))
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn inspect(f: &str) -> Option<Vec<Area>> {
        analyze(
            &["Main".into(), "Q1's".into()],
            &vec![(0, 8, 5, f.to_owned(), None)],
        )?
        .pop()
    }
    #[test]
    fn exact_addresses_and_nested_aggregates() {
        assert_eq!(
            inspect("=IFERROR(SUM('Q1''s'!$C2:D$9)/B8,0)"),
            Some(vec![
                Area {
                    tab: 0,
                    rect: [8, 2, 8, 2]
                },
                Area {
                    tab: 1,
                    rect: [2, 3, 9, 4]
                }
            ])
        );
        assert_eq!(
            inspect("=SUM(A1:A10"),
            Some(vec![Area {
                tab: 0,
                rect: [1, 1, 10, 1]
            }])
        );
        assert_eq!(
            inspect("=A1&\"B2\""),
            Some(vec![Area {
                tab: 0,
                rect: [1, 1, 1, 1]
            }])
        );
        assert_eq!(
            inspect("+A1"),
            Some(vec![Area {
                tab: 0,
                rect: [1, 1, 1, 1]
            }])
        );
        assert_eq!(inspect("-42"), Some(vec![]));
    }
    #[test]
    fn dynamic_ranges_spills_and_volatile_functions_are_not_scalar_plans() {
        for f in [
            "=A1:A10",
            "=IF(TRUE,A1:A2,1)",
            "=SUM(INDIRECT(\"A1:A10\"))",
            "=B1#",
            "=SEQUENCE(2,2)",
            "=RAND()",
            "=NOW()",
            "=OFFSET(A1,1,1)",
            "=Missing!B3",
            "=SUM(A1:A10*2)",
        ] {
            assert_eq!(inspect(f), None, "{f}");
        }
    }
}
