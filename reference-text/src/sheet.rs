use super::{Include, Value, Write, line, list, more, text};
use std::collections::{BTreeMap, BTreeSet};

fn coordinate(s: &str) -> (usize, &str) {
    let n = s.bytes().take_while(u8::is_ascii_uppercase).count();
    (s[n..].parse().unwrap_or_default(), &s[..n])
}

// Reserve actual tabs and line breaks for coordinates. Escape their literal
// spellings too, so a pasted "\\n" stays distinguishable from a line break.
fn field(s: &str) -> String {
    s.replace('\\', "\\\\")
        .replace('\t', "\\t")
        .replace('\n', "\\n")
        .replace('\r', "\\r")
}

fn cell(v: &Value, include: Include) -> String {
    let input = text(&v["input"]);
    let display = v["display"].as_str().unwrap_or(input);
    let mut s = if display.is_empty() && !input.is_empty() {
        "\"\"".to_owned()
    } else {
        field(display)
    };
    if v["displayTruncated"] == true {
        s.push('…');
    }
    if include.inputs && !input.is_empty() && display != input {
        let _ = write!(s, " ({}", field(input));
        if v["truncated"] == true {
            s.push('…');
        }
        s.push(')');
    } else if v["truncated"] == true
        && v["displayTruncated"] != true
        && (include.inputs || v["display"].is_null())
    {
        s.push('…');
    }
    if v["error"] == true {
        s.push_str(" [error]");
    }
    if v["spill"] == true {
        s.push_str(" [spill]");
    }
    s
}

// Dense sheets use one header for all rows. The sparse form keeps a single
// distant value from causing a giant empty grid. Never invent a blank zero.
fn grid(out: &mut String, cells: &[&Value], include: Include) {
    let mut columns = BTreeSet::new();
    let mut rows = BTreeMap::new();
    for v in cells {
        let (row, col) = coordinate(text(&v["address"]));
        columns.insert((col.len(), col));
        rows.entry(row)
            .or_insert_with(BTreeMap::new)
            .insert(col, *v);
    }
    if rows.len() > 1 && columns.len() <= 24 && rows.len() * columns.len() <= cells.len() * 2 {
        out.push('\n');
        for (_, col) in &columns {
            let _ = write!(out, "\t{col}");
        }
        for (n, row) in rows {
            let _ = write!(out, "\n{n}");
            for (_, col) in &columns {
                out.push('\t');
                if let Some(v) = row.get(col) {
                    out.push_str(&cell(v, include));
                }
            }
        }
    } else {
        for v in cells {
            let _ = write!(out, "\n{}  {}", text(&v["address"]), cell(v, include));
        }
    }
}

pub(super) fn write(out: &mut String, v: &Value, path: &str, include: Include) {
    let cells = list(&v["cells"]);
    let tabs = list(&v["tabs"]);
    let count = v["cellCount"].as_u64().unwrap_or(cells.len() as u64);
    let start = v["offset"].as_u64().unwrap_or_default();
    let title = line(text(&v["title"]));
    let _ = write!(out, "\n{title}");
    for key in ["tabName", "range"] {
        if let Some(s) = v[key].as_str()
            && s != title
        {
            let _ = write!(out, " · {}", line(s));
        }
    }
    if v["calculation"] == "unavailable" {
        out.push_str("\nCalculation unavailable. Saved inputs only.");
    }
    if start > 0 || count != cells.len() as u64 {
        let _ = write!(
            out,
            "\nCells {}–{} of {count}",
            start + 1,
            start + cells.len() as u64
        );
    } else if count == 0 {
        out.push_str("\nNo saved cells");
    }
    if tabs.is_empty() {
        grid(out, &cells.iter().collect::<Vec<_>>(), include);
    } else {
        for tab in tabs {
            let name = text(&tab["name"]);
            if tabs.len() > 1 || name != title {
                let _ = write!(out, "\nSheet {}", line(name));
            }
            if let Some(range) = tab["usedRange"].as_str() {
                let _ = write!(out, " · {range}");
            } else {
                out.push_str(" · empty");
            }
            if include.links
                && let Some(target) = tab["path"].as_str()
            {
                let _ = write!(out, "  {target}");
            }
            let here = cells
                .iter()
                .filter(|c| tabs.len() == 1 || c["tab"] == name)
                .collect::<Vec<_>>();
            grid(out, &here, include);
        }
    }
    for c in cells {
        for field in ["input", "display"] {
            if field == "input" && !include.inputs && c["display"].is_string() {
                continue;
            }
            if let Some(uri) = c["links"][field].as_str() {
                let _ = write!(
                    out,
                    "\nFull {field} {uri} revision={}",
                    text(&v["revision"])
                );
            }
        }
    }
    more(out, v, path);
}
