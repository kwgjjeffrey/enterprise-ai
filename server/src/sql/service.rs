use crate::http::ApiError;
use serde_json::{Value, json};
use sqlparser::{
    ast::{Expr, ObjectName, Query, Statement, TableFactor, Visit, VisitMut, Visitor, VisitorMut},
    dialect::PostgreSqlDialect,
    parser::Parser,
};
use sqlx::PgPool;
use std::{
    collections::{HashMap, HashSet},
    ops::ControlFlow,
};
struct Policy {
    scopes: Vec<HashSet<String>>,
    cte_scopes: HashMap<usize, HashSet<String>>,
}
// Nonrecursive CTE definitions see earlier siblings, but not their own alias or
// later siblings. The main SELECT sees every alias. Keep those namespaces for
// both authorization and rewriting, including nested WITH queries.
fn query_scope(
    q: &Query,
    inherited: HashSet<String>,
    overrides: &mut HashMap<usize, HashSet<String>>,
) -> HashSet<String> {
    let mut scope = overrides
        .remove(&(q as *const Query as usize))
        .unwrap_or(inherited);
    if let Some(w) = &q.with {
        if w.recursive {
            scope.extend(w.cte_tables.iter().map(|c| c.alias.name.value.clone()));
        }
        for c in &w.cte_tables {
            overrides.insert(c.query.as_ref() as *const Query as usize, scope.clone());
            scope.insert(c.alias.name.value.clone());
        }
    }
    scope
}
const TABLES: &[&str] = &[
    "talents",
    "jobs",
    "applications",
    "resume_evaluations",
    "assessments",
    "interview_arrangements",
    "interview_feedback",
    "offers",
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
        let scope = query_scope(
            q,
            self.scopes.last().cloned().unwrap_or_default(),
            &mut self.cte_scopes,
        );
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
    let mut policy = Policy {
        scopes: Vec::new(),
        cte_scopes: HashMap::new(),
    };
    if let ControlFlow::Break(e) = statements.visit(&mut policy) {
        return Err(ApiError::Invalid(e));
    }
    Ok(statements[0].to_string())
}
struct VisibleRelations {
    scopes: Vec<HashSet<String>>,
    cte_scopes: HashMap<usize, HashSet<String>>,
}
impl VisitorMut for VisibleRelations {
    type Break = ();
    fn pre_visit_query(&mut self, q: &mut Query) -> ControlFlow<()> {
        let scope = query_scope(
            q,
            self.scopes.last().cloned().unwrap_or_default(),
            &mut self.cte_scopes,
        );
        self.scopes.push(scope);
        ControlFlow::Continue(())
    }
    fn post_visit_query(&mut self, _: &mut Query) -> ControlFlow<()> {
        self.scopes.pop();
        ControlFlow::Continue(())
    }
    fn pre_visit_relation(&mut self, n: &mut ObjectName) -> ControlFlow<()> {
        if n.0.len() == 1
            && self
                .scopes
                .last()
                .is_some_and(|s| s.contains(&n.0[0].value))
        {
            return ControlFlow::Continue(());
        }
        let name = n.0.last().map(|i| i.value.as_str()).unwrap_or("");
        if [
            "jobs",
            "applications",
            "resume_evaluations",
            "assessments",
            "interview_arrangements",
            "interview_feedback",
            "offers",
        ]
        .contains(&name)
        {
            n.0 = vec![
                sqlparser::ast::Ident::new("ats_visible"),
                n.0.last().unwrap().clone(),
            ];
        }
        ControlFlow::Continue(())
    }
    fn pre_visit_expr(&mut self, e: &mut Expr) -> ControlFlow<()> {
        if let Expr::CompoundIdentifier(ids) = e
            && ids.len() == 3
            && ids[0].value == "public"
            && [
                "jobs",
                "applications",
                "resume_evaluations",
                "assessments",
                "interview_arrangements",
                "interview_feedback",
                "offers",
            ]
            .contains(&ids[1].value.as_str())
        {
            ids[0].value = "ats_visible".into();
        }
        ControlFlow::Continue(())
    }
}
fn visible_sql(input: &str) -> Result<String, ApiError> {
    let validated = validate(input)?;
    let mut statements = Parser::parse_sql(&PostgreSqlDialect {}, &validated)
        .map_err(|_| ApiError::Invalid("Invalid SQL.".into()))?;
    let _ = VisitMut::visit(
        &mut statements,
        &mut VisibleRelations {
            scopes: vec![],
            cte_scopes: HashMap::new(),
        },
    );
    Ok(statements[0].to_string())
}
pub async fn query(
    pool: &PgPool,
    input: &str,
    actor: Option<uuid::Uuid>,
) -> Result<Value, ApiError> {
    let query = visible_sql(input)?;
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
    sqlx::query("SELECT set_config('ats.actor',$1,true)")
        .bind(actor.map(|id| id.to_string()).unwrap_or_default())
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
    fn scopes_job_and_application_reads_even_through_public_and_ctes() {
        for input in [
            "SELECT * FROM jobs",
            "SELECT * FROM public.applications",
            "WITH jobs AS (SELECT * FROM public.jobs) SELECT * FROM jobs",
            "WITH jobs AS (SELECT * FROM jobs) SELECT * FROM jobs",
            "SELECT public.jobs.id FROM public.jobs",
            "SELECT * FROM offers WHERE application_id IN (SELECT id FROM applications)",
        ] {
            let sql = visible_sql(input).unwrap();
            assert!(sql.contains("ats_visible."), "{sql}");
            assert!(!sql.contains("public.jobs"), "{sql}");
        }
        let sql = visible_sql("WITH jobs AS (SELECT 1 AS id) SELECT * FROM jobs").unwrap();
        assert!(!sql.contains("ats_visible"));
    }
    #[test]
    fn sql_boundaries() {
        for s in [
            "DELETE FROM talents",
            "SELECT pg_read_file('/etc/passwd')",
            "SELECT * FROM auth_users",
            "SELECT * FROM activities",
            "WITH auth_users AS (SELECT * FROM auth_users) SELECT * FROM auth_users",
            "WITH x AS (SELECT * FROM hidden), hidden AS (SELECT 1) SELECT * FROM x",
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
