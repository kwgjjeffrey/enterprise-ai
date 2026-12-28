//! All extension SQL, including validation at build time, passes through this
//! boundary. The connection is always a private app database (never the broker).
use super::definition::{Mode, Operation};
use anyhow::{Context, Result, bail, ensure};
use rusqlite::{
    Batch, Connection, Statement,
    hooks::{AuthAction, AuthContext, Authorization},
    limits::Limit,
    types::ValueRef,
};
use serde_json::{Value, json};
use std::{
    collections::HashSet,
    sync::OnceLock,
    time::{Duration, Instant},
};

#[derive(Clone, Copy, PartialEq)]
pub enum Access {
    Schema,
    Read,
    Write,
}

pub fn configure(db: &Connection) -> Result<()> {
    db.busy_timeout(Duration::from_secs(2))?;
    db.execute_batch(
        "PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF;
        PRAGMA max_page_count=65536; PRAGMA temp_store=MEMORY; PRAGMA cache_size=-2048;",
    )?;
    for (limit, n) in [
        (Limit::SQLITE_LIMIT_ATTACHED, 0),
        (Limit::SQLITE_LIMIT_SQL_LENGTH, 65536),
        (Limit::SQLITE_LIMIT_LENGTH, 262144),
        (Limit::SQLITE_LIMIT_COLUMN, 128),
        (Limit::SQLITE_LIMIT_VARIABLE_NUMBER, 64),
        (Limit::SQLITE_LIMIT_EXPR_DEPTH, 48),
        (Limit::SQLITE_LIMIT_COMPOUND_SELECT, 12),
        (Limit::SQLITE_LIMIT_LIKE_PATTERN_LENGTH, 1024),
    ] {
        db.set_limit(limit, n);
    }
    Ok(())
}

fn application_table(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    !n.starts_with("__") && !n.starts_with("sqlite_") && !n.starts_with("pragma_")
}

fn allowed(access: Access, ctx: AuthContext<'_>) -> bool {
    use AuthAction::*;
    let schema = access == Access::Schema;
    if ctx.database_name.is_some_and(|db| db != "main") || ctx.accessor.is_some() {
        return false;
    }
    match ctx.action {
        Select => true,
        Read { table_name, .. } => {
            application_table(table_name) || (schema && table_name == "sqlite_master")
        }
        Insert { table_name } | Update { table_name, .. } | Delete { table_name } => {
            (schema && table_name == "sqlite_master")
                || (access == Access::Write && application_table(table_name))
        }
        CreateTable { table_name } | AlterTable { table_name, .. } => {
            schema && application_table(table_name)
        }
        CreateIndex { table_name, .. } => schema && application_table(table_name),
        Reindex { .. } => schema,
        Function { function_name } => {
            matches!(
                function_name.to_ascii_lowercase().as_str(),
                "abs"
                    | "avg"
                    | "char"
                    | "coalesce"
                    | "count"
                    | "date"
                    | "datetime"
                    | "dense_rank"
                    | "first_value"
                    | "format"
                    | "glob"
                    | "group_concat"
                    | "hex"
                    | "ifnull"
                    | "iif"
                    | "instr"
                    | "json"
                    | "json_array"
                    | "json_extract"
                    | "json_group_array"
                    | "json_group_object"
                    | "json_object"
                    | "json_valid"
                    | "julianday"
                    | "lag"
                    | "last_value"
                    | "lead"
                    | "length"
                    | "like"
                    | "lower"
                    | "ltrim"
                    | "max"
                    | "min"
                    | "nullif"
                    | "printf"
                    | "rank"
                    | "replace"
                    | "round"
                    | "row_number"
                    | "rtrim"
                    | "strftime"
                    | "substr"
                    | "substring"
                    | "sum"
                    | "time"
                    | "total"
                    | "trim"
                    | "typeof"
                    | "unicode"
                    | "unixepoch"
                    | "upper"
            ) || (schema
                && matches!(
                    function_name,
                    "sqlite_rename_test" | "sqlite_rename_quotefix"
                ))
        }
        _ => false,
    }
}

fn restricted<T>(db: &Connection, access: Access, f: impl FnOnce() -> Result<T>) -> Result<T> {
    // No caller-controlled SQL runs before the authorizer is installed.
    db.authorizer(Some(move |ctx: AuthContext<'_>| {
        if allowed(access, ctx) {
            Authorization::Allow
        } else {
            Authorization::Deny
        }
    }));
    let until = Instant::now() + Duration::from_secs(2);
    let mut remaining = 10_000;
    db.progress_handler(
        1000,
        Some(move || {
            remaining -= 1;
            remaining <= 0 || Instant::now() >= until
        }),
    );
    let result = f();
    db.authorizer(None::<fn(AuthContext<'_>) -> Authorization>);
    db.progress_handler(0, None::<fn() -> bool>);
    result
}

pub fn migrate(db: &Connection, sql: &str) -> Result<()> {
    // Only additive DDL is eligible. This keeps the previous revision readable
    // without ever restoring an old copy over newer user data.
    static DDL: OnceLock<regex::Regex> = OnceLock::new();
    let ddl=DDL.get_or_init(||regex::Regex::new(
        r"(?i)^(?:\s|--[^\n]*\n)*(?:create\s+(?:(?:unique\s+)?index|table)\s+|alter\s+table\s+[a-z][a-z0-9_]*\s+add\s+)"
    ).expect("DDL prefix"));
    restricted(db, Access::Schema, || {
        let mut batch = Batch::new(db, sql);
        let mut n = 0;
        while let Some(mut stmt) = batch.next()? {
            n += 1;
            ensure!(
                n <= 64
                    && stmt.parameter_count() == 0
                    && !stmt.readonly()
                    && ddl.is_match(&stmt.expanded_sql().unwrap_or_default()),
                "Use CREATE TABLE, CREATE INDEX or ALTER TABLE ... ADD COLUMN migrations"
            );
            stmt.execute([])?;
        }
        ensure!(n > 0, "Empty migration");
        Ok(())
    })
}

fn prepare<'a>(db: &'a Connection, op: &Operation) -> Result<Statement<'a>> {
    let mut batch = Batch::new(db, &op.sql);
    let stmt = batch.next()?.context("Expected a SQL statement")?;
    ensure!(
        batch.next()?.is_none(),
        "Each operation must contain one SQL statement"
    );
    ensure!(
        stmt.readonly() == (op.mode == Mode::Read),
        "Declared mode does not match the SQL operation"
    );
    ensure!(
        stmt.parameter_count() == op.params.len(),
        "Declared parameters do not match SQL placeholders"
    );
    for i in 1..=stmt.parameter_count() {
        let name = stmt
            .parameter_name(i)
            .and_then(|k| k.strip_prefix(':'))
            .context("Use :name bindings")?;
        ensure!(op.params.contains_key(name), "Undeclared parameter: {name}");
    }
    let mut columns = HashSet::new();
    ensure!(
        stmt.column_names()
            .iter()
            .all(|k| !k.is_empty() && columns.insert(*k)),
        "Give each result column a distinct name"
    );
    Ok(stmt)
}

fn access(op: &Operation) -> Access {
    if op.mode == Mode::Read {
        Access::Read
    } else {
        Access::Write
    }
}

pub fn validate(db: &Connection, op: &Operation) -> Result<()> {
    restricted(db, access(op), || prepare(db, op).map(drop))
}

pub fn run(db: &Connection, op: &Operation, params: &Value) -> Result<Value> {
    let values = op.bind(params)?;
    restricted(db, access(op), || {
        let mut stmt = prepare(db, op)?;
        for (k, v) in values {
            let i = stmt
                .parameter_index(&format!(":{k}"))?
                .context("Missing parameter binding")?;
            stmt.raw_bind_parameter(i, v)?;
        }
        let names = stmt
            .column_names()
            .into_iter()
            .map(str::to_owned)
            .collect::<Vec<_>>();
        let mut rows = stmt.raw_query();
        let mut data = Vec::new();
        let mut size = 0;
        while let Some(row) = rows.next()? {
            ensure!(
                data.len() < 250,
                "Over 250 rows. Use a bounded query with a cursor or limit"
            );
            let mut out = serde_json::Map::new();
            for (i, name) in names.iter().enumerate() {
                let value = match row.get_ref(i)? {
                    ValueRef::Null => Value::Null,
                    ValueRef::Integer(n) => json!(n),
                    ValueRef::Real(n) if n.is_finite() => json!(n),
                    ValueRef::Text(s) => json!(std::str::from_utf8(s)?),
                    _ => bail!("Use only finite numbers, text and null in results"),
                };
                out.insert(name.clone(), value);
            }
            size += serde_json::to_vec(&out)?.len();
            ensure!(
                size <= 128 * 1024,
                "Result exceeds 128 KiB. Return fewer rows or columns"
            );
            data.push(out);
        }
        Ok(json!({"rows":data,"changes":if op.mode==Mode::Write {db.changes()} else {0}}))
    })
}
