use crate::http::ApiError;
use serde_json::{Value, json};
use sqlparser::{
    ast::{Expr, ObjectName, Query, Statement, TableFactor, Visit, Visitor},
    dialect::PostgreSqlDialect,
    parser::Parser,
};
use sqlx::PgPool;
use std::{collections::HashSet, ops::ControlFlow};
struct Policy {
    scopes: Vec<HashSet<String>>,
}
const TABLES: &[&str] = &[
    "talents",
    "jobs",
    "applications",
    "activities",
    "leads",
    "talent_notes",
    "lead_notes",
];
impl Visitor for Policy {
    type Break = String;
    fn pre_visit_statement(&mut self, s: &Statement) -> ControlFlow<String> {
        if !matches!(s, Statement::Query(_)) {
            return ControlFlow::Break("Only SELECT statements are permitted.".into());
        }
        ControlFlow::Continue(())
    }
    fn pre_visit_query(&mut self, q: &Query) -> ControlFlow<String> {
        if !q.locks.is_empty()
            || matches!(q.body.as_ref(),sqlparser::ast::SetExpr::Select(select) if select.into.is_some())
        {
            return ControlFlow::Break("Row locks and SELECT INTO are not allowed.".into());
        }
        let mut scope = self.scopes.last().cloned().unwrap_or_default();
        if let Some(w) = &q.with {
            for c in &w.cte_tables {
                scope.insert(c.alias.name.value.clone());
            }
        }
        self.scopes.push(scope);
        ControlFlow::Continue(())
    }
    fn post_visit_query(&mut self, _: &Query) -> ControlFlow<String> {
        self.scopes.pop();
        ControlFlow::Continue(())
    }
    fn pre_visit_relation(&mut self, n: &ObjectName) -> ControlFlow<String> {
        if n.0.len() == 1
            && self
                .scopes
                .last()
                .is_some_and(|s| s.contains(&n.0[0].value))
        {
            return ControlFlow::Continue(());
        }
        let allowed = match n.0.as_slice() {
            [table] => TABLES.contains(&table.value.as_str()),
            [schema, table] => schema.value == "public" && TABLES.contains(&table.value.as_str()),
            _ => false,
        };
        if !allowed {
            return ControlFlow::Break("The query references an unexposed object.".into());
        }
        ControlFlow::Continue(())
    }
    fn pre_visit_table_factor(&mut self, t: &TableFactor) -> ControlFlow<String> {
        if !matches!(
            t,
            TableFactor::Table { args: None, .. }
                | TableFactor::Derived { .. }
                | TableFactor::NestedJoin { .. }
        ) {
            return ControlFlow::Break(
                "Table functions and external sources are not allowed.".into(),
            );
        }
        ControlFlow::Continue(())
    }
    fn pre_visit_expr(&mut self, e: &Expr) -> ControlFlow<String> {
        if let Expr::Function(f) = e {
            let name = f.name.to_string().to_ascii_lowercase();
            if ![
                "count",
                "sum",
                "avg",
                "min",
                "max",
                "lower",
                "upper",
                "length",
                "coalesce",
                "nullif",
                "date_trunc",
                "jsonb_array_length",
            ]
            .contains(&name.as_str())
            {
                return ControlFlow::Break("The query uses a function that is not allowed.".into());
            }
        }
        ControlFlow::Continue(())
    }
}
pub fn validate(sql: &str) -> Result<String, ApiError> {
    if sql.len() > 16000 {
        return Err(ApiError::Invalid("SQL is too large.".into()));
    }
    let statements = Parser::parse_sql(&PostgreSqlDialect {}, sql)
        .map_err(|_| ApiError::Invalid("Invalid SQL.".into()))?;
    if statements.len() != 1 || !matches!(statements[0], Statement::Query(_)) {
        return Err(ApiError::Invalid("Supply one SELECT query.".into()));
    }
    let mut policy = Policy { scopes: Vec::new() };
    if let ControlFlow::Break(e) = statements.visit(&mut policy) {
        return Err(ApiError::Invalid(e));
    }
    Ok(statements[0].to_string())
}
pub async fn query(pool: &PgPool, input: &str) -> Result<Value, ApiError> {
    let query = validate(input)?;
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION READ ONLY")
        .execute(&mut *tx)
        .await?;
    sqlx::query("SET LOCAL statement_timeout='5s'")
        .execute(&mut *tx)
        .await?;
    sqlx::query("SET LOCAL search_path=pg_catalog,public")
        .execute(&mut *tx)
        .await?;
    let sql = format!("SELECT row_to_json(result) AS row FROM ({query}) AS result LIMIT 201");
    let mut rows: Vec<Value> = sqlx::query_scalar(&sql).fetch_all(&mut *tx).await?;
    tx.rollback().await?;
    let truncated = rows.len() > 200;
    rows.truncate(200);
    Ok(json!({"rowCount":rows.len(),"rows":rows,"truncated":truncated}))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sql_boundaries() {
        for s in [
            "DELETE FROM talents",
            "SELECT pg_read_file('/etc/passwd')",
            "SELECT * FROM auth_users",
            "SELECT * FROM pg_catalog.pg_authid",
            "SELECT * FROM generate_series(1,10)",
            "WITH gone AS (DELETE FROM talents RETURNING *) SELECT * FROM gone",
            "SELECT 1; SELECT 2",
        ] {
            assert!(validate(s).is_err(), "{s}");
        }
        for s in [
            "SELECT count(*) FROM public.talents",
            "WITH t AS (SELECT name FROM talents) SELECT * FROM t",
            "SELECT t.name FROM talents t JOIN applications a ON a.talent_id=t.id",
        ] {
            assert!(validate(s).is_ok(), "{s}");
        }
    }
}
