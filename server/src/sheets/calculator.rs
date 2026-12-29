//! Calculate untrusted spreadsheets outside the HTTP server's address space.
//! A fixed executable, no shell, credentials, database connection or page.
//! Abort, timeout and oversized spills fall back to the saved inputs.
mod plan;
use super::model::{MAX_CELLS, MAX_COLUMNS, MAX_ROWS, Tab};
use ironcalc_base::{Model, types::CellType};
pub(crate) use plan::Area;
use std::{
    collections::HashMap,
    io::{Read, Write},
};
use uuid::Uuid;

pub type Input = (Uuid, i32, i32, String, Option<String>);
pub type Output = (usize, i32, i32, String, bool);
const MAX_RENDER_BYTES: usize = 16 * 1024 * 1024;

fn number_format(name: &str) -> Option<&'static str> {
    // Keep the display contract aligned with frontend/src/features/sheets/engine.ts.
    Some(match name {
        "number" => "#,##0.00",
        "integer" => "#,##0",
        "decimal" => "0.00",
        "currency" => r##""$"#,##0.00"##,
        "percent" => "0.00%",
        "date" => "yyyy-mm-dd",
        _ => return None,
    })
}

fn evaluate(
    tabs: &[String],
    cells: &[(usize, i32, i32, String, Option<String>)],
) -> Result<Vec<Output>, String> {
    let mut model = Model::new_empty("Workbook", "en", "UTC", "en")?;
    let first = tabs.first().ok_or("Missing sheet")?;
    model.rename_sheet_by_index(0, first)?;
    for name in &tabs[1..] {
        model.add_sheet(name)?;
    }
    // Install literals and their formats before formulas, including formulas
    // on earlier tabs that refer to a later tab.
    for formula in [false, true] {
        for (tab, row, col, value, fmt) in cells {
            if value.starts_with('=') != formula {
                continue;
            }
            let sheet = *tab as u32;
            model.set_user_input(sheet, *row, *col, value.clone())?;
            if let Some(format) = fmt.as_deref().and_then(number_format) {
                let mut style = model.get_style_for_cell(sheet, *row, *col)?;
                style.num_fmt = format.into();
                model.set_cell_style(sheet, *row, *col, &style)?;
            }
        }
    }
    model.evaluate();
    let mut rendered = Vec::with_capacity(cells.len());
    let mut size = 0;
    for pos in model.get_all_cells() {
        let (t, r, c) = (pos.index, pos.row, pos.column);
        if !(1..=MAX_ROWS).contains(&r)
            || !(1..=MAX_COLUMNS).contains(&c)
            || rendered.len() >= MAX_CELLS * 2
        {
            return Err("Result outside workbook bounds".into());
        }
        let text = model.get_formatted_cell_value(t, r, c)?;
        size += text.len();
        if size > MAX_RENDER_BYTES {
            return Err("Oversized result".into());
        }
        let error = matches!(model.get_cell_type(t, r, c)?, CellType::ErrorValue);
        rendered.push((t as usize, r, c, text, error));
    }
    Ok(rendered)
}

type Grid = Vec<(usize, i32, i32, String, Option<String>)>;
#[derive(serde::Serialize, serde::Deserialize, Clone, Copy)]
enum Operation {
    Evaluate,
    Plan,
}
pub fn worker() -> anyhow::Result<()> {
    #[cfg(target_os = "linux")]
    for (resource, max) in [
        (libc::RLIMIT_AS, 384 * 1024 * 1024),
        (libc::RLIMIT_CPU, 3),
        (libc::RLIMIT_CORE, 0),
    ] {
        let limit = libc::rlimit {
            rlim_cur: max,
            rlim_max: max,
        };
        // SAFETY: setrlimit borrows a valid rlimit for this synchronous call.
        // This branch runs only in the single-threaded calculator child.
        if unsafe { libc::setrlimit(resource, &limit) } != 0 {
            return Err(std::io::Error::last_os_error().into());
        }
    }
    let (op, tabs, cells): (Operation, Vec<String>, Grid) =
        serde_json::from_reader(std::io::stdin().lock().take(128 * 1024 * 1024))?;
    let mut out = std::io::BufWriter::new(std::io::stdout().lock());
    match op {
        Operation::Evaluate => {
            let values = evaluate(&tabs, &cells)
                .map_err(|_| anyhow::anyhow!("Sheet calculation unavailable"))?;
            serde_json::to_writer(&mut out, &values)?;
        }
        Operation::Plan => serde_json::to_writer(&mut out, &plan::analyze(&tabs, &cells))?,
    }
    out.flush()?;
    Ok(())
}

pub async fn calculate(tabs: &[Tab], cells: &[Input]) -> Option<Vec<Output>> {
    run(tabs, cells, Operation::Evaluate).await
}

pub async fn precedents(tabs: &[Tab], cells: &[Input]) -> Option<Vec<Vec<Area>>> {
    run(tabs, cells, Operation::Plan).await
}

async fn run<T: serde::de::DeserializeOwned + Send + 'static>(
    tabs: &[Tab],
    cells: &[Input],
    op: Operation,
) -> Option<Vec<T>> {
    if cells.is_empty() {
        return Some(vec![]);
    }
    #[cfg(not(test))]
    let _permit = {
        use std::time::Duration;
        use tokio::{sync::Semaphore, time::timeout};
        static SLOTS: Semaphore = Semaphore::const_new(2);
        timeout(Duration::from_secs(3), SLOTS.acquire())
            .await
            .ok()?
            .ok()?
    };
    let positions: HashMap<_, _> = tabs.iter().enumerate().map(|(i, t)| (t.id, i)).collect();
    let names = tabs.iter().map(|t| t.name.clone()).collect::<Vec<_>>();
    let grid: Grid = cells
        .iter()
        .map(|(id, r, c, value, fmt)| {
            Some((*positions.get(id)?, *r, *c, value.clone(), fmt.clone()))
        })
        .collect::<Option<_>>()?;
    #[cfg(test)]
    {
        let value = match op {
            Operation::Evaluate => serde_json::to_value(evaluate(&names, &grid).ok()?).ok()?,
            Operation::Plan => serde_json::to_value(plan::analyze(&names, &grid)?).ok()?,
        };
        serde_json::from_value(value).ok()
    }
    #[cfg(not(test))]
    {
        use std::{process::Stdio, time::Duration};
        use tokio::{io::AsyncWriteExt, process::Command, time::timeout};
        let data = tokio::task::spawn_blocking(move || serde_json::to_vec(&(op, names, grid)))
            .await
            .ok()?
            .ok()?;
        let mut child = Command::new(std::env::current_exe().ok()?)
            .arg("--calculate-sheet")
            .env_clear()
            .current_dir("/")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .ok()?;
        let output = timeout(Duration::from_millis(3200), async move {
            let mut input = child.stdin.take()?;
            input.write_all(&data).await.ok()?;
            drop(input);
            child.wait_with_output().await.ok()
        })
        .await
        .ok()??;
        if !output.status.success() {
            return None;
        }
        tokio::task::spawn_blocking(move || serde_json::from_slice::<Vec<T>>(&output.stdout).ok())
            .await
            .ok()?
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn workbook_formats_references_and_spills() {
        let output = evaluate(
            &["Main".into(), "Team budget".into()],
            &[
                (0, 1, 1, "='Team budget'!B2".into(), Some("currency".into())),
                (1, 2, 2, "7790".into(), Some("currency".into())),
                (
                    1,
                    1,
                    1,
                    "=IFERROR(B2/11300,0)".into(),
                    Some("percent".into()),
                ),
                (1, 7, 2, "=".into(), None),
                (1, 8, 1, "=SEQUENCE(2,2)".into(), None),
                (1, 7, 3, "=2/0".into(), None),
            ],
        )
        .unwrap();
        let at = |t, r, c| {
            output
                .iter()
                .find(|v| (v.0, v.1, v.2) == (t, r, c))
                .unwrap()
        };
        assert_eq!(at(0, 1, 1).3, "$7,790.00");
        assert_eq!(at(1, 1, 1).3, "68.94%");
        assert_eq!(at(1, 7, 2).3, "=");
        assert_eq!(at(1, 9, 2).3, "4");
        assert!(at(1, 7, 3).4);
    }
}
