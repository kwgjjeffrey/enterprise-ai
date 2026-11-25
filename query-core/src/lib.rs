//! Shared read-only semantic SQL compiler. Catalog bindings are trusted server inputs.
use serde::{Deserialize, Serialize};
use sqlparser::{
    ast::{
        ArrayElemTypeDef, BinaryOperator, DataType, Expr, Ident, ObjectName, Query, SetExpr,
        Statement, TableAlias, TableFactor, Visit, VisitMut, Visitor, VisitorMut,
    },
    dialect::PostgreSqlDialect,
    parser::Parser,
};
use std::{
    collections::{BTreeMap, BTreeSet, HashMap, HashSet},
    ops::ControlFlow,
};

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Table {
    #[serde(default)]
    pub asset_path: Option<String>,
    pub schema: String,
    pub table: String,
    pub columns: Vec<String>,
    #[serde(default)]
    pub row_scope: Option<RowScope>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct RowScope {
    #[serde(default)]
    projection: Option<Vec<String>>,
    column: Option<String>,
    attribute: Option<String>,
    #[serde(default)]
    membership: Option<String>,
}

impl RowScope {
    pub fn parse(sql: &str, columns: &[String]) -> Result<Self, String> {
        let invalid = || {
            "Use SELECT * or a comma-separated list of registered columns FROM ${source}, optionally with WHERE column = ANY(:visiting_user.as_leader.org_id) or user_id, or WHERE column IN (SELECT id FROM ${scope.name}).".to_owned()
        };
        let words: Vec<_> = sql.split_whitespace().collect();
        let Some((select, rest)) = words.split_first() else {
            return Err(invalid());
        };
        if !select.eq_ignore_ascii_case("select") {
            return Err(invalid());
        }
        let source = rest
            .windows(2)
            .position(|pair| pair[0].eq_ignore_ascii_case("from") && pair[1] == "${source}")
            .ok_or_else(invalid)?;
        let projection = if rest[..source] == ["*"] {
            None
        } else {
            let names = rest[..source].join(" ");
            let fields: Vec<_> = names.split(',').map(str::trim).map(str::to_owned).collect();
            if fields
                .iter()
                .any(|field| field.is_empty() || !columns.contains(field))
                || fields.iter().collect::<HashSet<_>>().len() != fields.len()
            {
                return Err(invalid());
            }
            Some(fields)
        };
        let (column, attribute, membership) = match &rest[source + 2..] {
            [] => (None, None, None),
            [where_word, column, "=", any]
                if where_word.eq_ignore_ascii_case("where")
                    && columns.iter().any(|name| name == column) =>
            {
                let attribute = any
                    .strip_prefix("ANY(:visiting_user.as_leader.")
                    .and_then(|s| s.strip_suffix(')'))
                    .filter(|value| matches!(*value, "org_id" | "user_id"))
                    .ok_or_else(invalid)?;
                (Some((*column).into()), Some(attribute.into()), None)
            }
            [where_word, column, operator, select, id, from, scope]
                if where_word.eq_ignore_ascii_case("where")
                    && operator.eq_ignore_ascii_case("in")
                    && select.eq_ignore_ascii_case("(select")
                    && id.eq_ignore_ascii_case("id")
                    && from.eq_ignore_ascii_case("from")
                    && columns.iter().any(|name| name == column) =>
            {
                let name = scope
                    .strip_prefix("${scope.")
                    .and_then(|scope| scope.strip_suffix("})"))
                    .filter(|name| valid_scope_name(name))
                    .ok_or_else(invalid)?;
                (Some((*column).into()), None, Some(name.into()))
            }
            _ => return Err(invalid()),
        };
        Ok(Self {
            projection,
            column,
            attribute,
            membership,
        })
    }

    fn visible_columns<'a>(&'a self, columns: &'a [String]) -> Result<&'a [String], String> {
        let visible = self.projection.as_deref().unwrap_or(columns);
        if visible.is_empty() || visible.iter().any(|column| !columns.contains(column)) {
            return Err("The permission CTE refers to an unknown column.".into());
        }
        Ok(visible)
    }

    fn predicate(&self, columns: &[String]) -> Result<String, String> {
        match (&self.column, &self.attribute, &self.membership) {
            (None, None, None) => Ok(String::new()),
            (Some(column), Some(attribute), None)
                if columns.contains(column)
                    && matches!(attribute.as_str(), "org_id" | "user_id") =>
            {
                Ok(format!(
                    " WHERE {}::text = ANY(ARRAY(SELECT pg_catalog.jsonb_array_elements_text(pg_catalog.current_setting('ats.semantic_attributes', true)::jsonb -> 'as_leader' -> '{}')))",
                    quoted(column),
                    attribute
                ))
            }
            (Some(column), None, Some(name))
                if columns.contains(column) && valid_scope_name(name) =>
            {
                Ok(format!(
                    " WHERE {} IN (SELECT id FROM semantic_permissions.{})",
                    quoted(column),
                    quoted(name)
                ))
            }
            _ => Err("The permission CTE refers to an unknown column or attribute.".into()),
        }
    }
}

// Only database-owned actor-scoped key relations live in this namespace.
fn valid_scope_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 63
        && name
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte == b'_')
}

pub type Catalog = BTreeMap<String, Table>;
pub struct Compiled {
    pub sql: String,
    pub assets: Vec<String>,
}

fn key(id: &Ident) -> String {
    if id.quote_style.is_some() {
        id.value.clone()
    } else {
        id.value.to_ascii_lowercase()
    }
}
#[derive(Default)]
struct Scopes {
    stack: Vec<HashSet<String>>,
    overrides: HashMap<usize, HashSet<String>>,
}
impl Scopes {
    fn enter(&mut self, query: &Query) {
        let mut scope = self
            .overrides
            .remove(&(query as *const Query as usize))
            .unwrap_or_else(|| self.stack.last().cloned().unwrap_or_default());
        if let Some(with) = &query.with {
            for cte in &with.cte_tables {
                self.overrides
                    .insert(cte.query.as_ref() as *const Query as usize, scope.clone());
                scope.insert(key(&cte.alias.name));
            }
        }
        self.stack.push(scope);
    }
    fn is_cte(&self, name: &ObjectName) -> bool {
        name.0.len() == 1
            && self
                .stack
                .last()
                .is_some_and(|s| s.contains(&key(&name.0[0])))
    }
}
fn read_body(body: &SetExpr) -> bool {
    match body {
        SetExpr::Select(select) => select.into.is_none(),
        SetExpr::SetOperation { left, right, .. } => read_body(left) && read_body(right),
        SetExpr::Query(_) | SetExpr::Values(_) => true,
        _ => false,
    }
}
fn unsafe_type(kind: &DataType) -> bool {
    match kind {
        DataType::Custom(..) | DataType::Regclass => true,
        DataType::Array(
            ArrayElemTypeDef::SquareBracket(inner, _)
            | ArrayElemTypeDef::AngleBracket(inner)
            | ArrayElemTypeDef::Parenthesis(inner),
        ) => unsafe_type(inner),
        _ => false,
    }
}
fn unsafe_operator(operator: &BinaryOperator) -> bool {
    matches!(
        operator,
        BinaryOperator::Custom(_) | BinaryOperator::PGCustomBinaryOperator(_)
    )
}
struct Check<'a> {
    catalog: &'a Catalog,
    scopes: Scopes,
    assets: BTreeSet<String>,
}
impl Visitor for Check<'_> {
    type Break = String;
    fn pre_visit_statement(&mut self, statement: &Statement) -> ControlFlow<String> {
        if !matches!(statement, Statement::Query(_)) {
            return ControlFlow::Break("Only one read-only SELECT query is permitted.".into());
        }
        ControlFlow::Continue(())
    }
    fn pre_visit_query(&mut self, query: &Query) -> ControlFlow<String> {
        if !query.locks.is_empty()
            || !read_body(&query.body)
            || query.with.as_ref().is_some_and(|w| w.recursive)
        {
            return ControlFlow::Break(
                "Writes, row locks, SELECT INTO and recursive CTEs are not permitted.".into(),
            );
        }
        self.scopes.enter(query);
        ControlFlow::Continue(())
    }
    fn post_visit_query(&mut self, _: &Query) -> ControlFlow<String> {
        self.scopes.stack.pop();
        ControlFlow::Continue(())
    }
    fn pre_visit_relation(&mut self, name: &ObjectName) -> ControlFlow<String> {
        if self.scopes.is_cte(name) {
            return ControlFlow::Continue(());
        }
        if let [id] = name.0.as_slice()
            && id.quote_style == Some('"')
            && self.catalog.contains_key(&id.value)
        {
            self.assets.insert(
                self.catalog[&id.value]
                    .asset_path
                    .clone()
                    .unwrap_or_else(|| id.value.clone()),
            );
            return ControlFlow::Continue(());
        }
        ControlFlow::Break("Reference an accessible quoted table asset path; physical relations are not permitted.".into())
    }
    fn pre_visit_table_factor(&mut self, table: &TableFactor) -> ControlFlow<String> {
        let allowed = match table {
            TableFactor::Table {
                args,
                with_hints,
                version,
                with_ordinality,
                partitions,
                json_path,
                ..
            } => {
                args.is_none()
                    && with_hints.is_empty()
                    && version.is_none()
                    && !with_ordinality
                    && partitions.is_empty()
                    && json_path.is_none()
            }
            TableFactor::Derived { .. } | TableFactor::NestedJoin { .. } => true,
            _ => false,
        };
        if !allowed {
            return ControlFlow::Break(
                "Table functions and external sources are not permitted.".into(),
            );
        }
        ControlFlow::Continue(())
    }
    fn pre_visit_expr(&mut self, expression: &Expr) -> ControlFlow<String> {
        if let Expr::Function(function) = expression {
            let name = function.name.to_string().to_ascii_lowercase();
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
                "date_part",
                "jsonb_array_length",
                "round",
                "abs",
                "ceil",
                "ceiling",
                "floor",
                "concat",
                "concat_ws",
                "replace",
                "substring",
                "trim",
                "string_agg",
                "array_agg",
                "bool_and",
                "bool_or",
                "row_number",
                "rank",
                "dense_rank",
                "lag",
                "lead",
                "first_value",
                "last_value",
                "now",
                "current_user",
                "session_user",
                "current_schema",
                "current_timestamp",
                "current_date",
                "current_time",
                "localtimestamp",
                "localtime",
            ]
            .contains(&name.as_str())
            {
                return ControlFlow::Break("The query uses a function that is not allowed.".into());
            }
        }
        if matches!(expression, Expr::Cast { data_type, .. } if unsafe_type(data_type)) {
            return ControlFlow::Break("Custom database type casts are not permitted.".into());
        }
        if matches!(expression, Expr::BinaryOp {op,..} if unsafe_operator(op))
            || matches!(expression, Expr::AnyOp {compare_op,..} | Expr::AllOp {compare_op,..} if unsafe_operator(compare_op))
        {
            return ControlFlow::Break("Custom database operators are not permitted.".into());
        }
        ControlFlow::Continue(())
    }
}
fn parse(sql: &str) -> Result<Vec<Statement>, String> {
    Parser::new(&PostgreSqlDialect {})
        .with_recursion_limit(64)
        .try_with_sql(sql)
        .and_then(|mut p| p.parse_statements())
        .map_err(|e| format!("Invalid SQL: {e}"))
}
fn quoted(value: &str) -> String {
    format!("\"{}\"", value.replace('"', "\"\""))
}
struct Bind<'a> {
    catalog: &'a Catalog,
    scopes: Scopes,
}
impl VisitorMut for Bind<'_> {
    type Break = String;
    fn pre_visit_query(&mut self, query: &mut Query) -> ControlFlow<String> {
        self.scopes.enter(query);
        ControlFlow::Continue(())
    }
    fn post_visit_query(&mut self, _: &mut Query) -> ControlFlow<String> {
        self.scopes.stack.pop();
        ControlFlow::Continue(())
    }
    fn pre_visit_table_factor(&mut self, factor: &mut TableFactor) -> ControlFlow<String> {
        let TableFactor::Table { name, alias, .. } = factor else {
            return ControlFlow::Continue(());
        };
        if self.scopes.is_cte(name) {
            return ControlFlow::Continue(());
        }
        // Generated physical projections are traversed too; only logical assets are rewritten.
        let [id] = name.0.as_slice() else {
            return ControlFlow::Continue(());
        };
        let Some(table) = self.catalog.get(&id.value) else {
            return ControlFlow::Continue(());
        };
        if table.columns.is_empty() {
            return ControlFlow::Break("The table exposes no queryable columns.".into());
        }
        let (columns, predicate) = match &table.row_scope {
            Some(scope) => match scope.visible_columns(&table.columns).and_then(|columns| {
                scope
                    .predicate(&table.columns)
                    .map(|predicate| (columns, predicate))
            }) {
                Ok(visible) => visible,
                Err(error) => return ControlFlow::Break(error),
            },
            None => (table.columns.as_slice(), String::new()),
        };
        let projection = format!(
            "SELECT {} FROM {}.{}{predicate}",
            columns
                .iter()
                .map(|c| quoted(c))
                .collect::<Vec<_>>()
                .join(", "),
            quoted(&table.schema),
            quoted(&table.table)
        );
        let projection = if predicate.is_empty() {
            projection
        } else {
            format!(
                "WITH __semantic_visible_rows AS ({projection}) SELECT * FROM __semantic_visible_rows"
            )
        };
        let mut statements = match parse(&projection) {
            Ok(s) => s,
            Err(e) => return ControlFlow::Break(e),
        };
        let Statement::Query(subquery) = statements.remove(0) else {
            unreachable!()
        };
        let alias = alias.clone().unwrap_or_else(|| TableAlias {
            name: id.clone(),
            columns: vec![],
        });
        *factor = TableFactor::Derived {
            lateral: false,
            subquery,
            alias: Some(alias),
        };
        ControlFlow::Continue(())
    }
}
pub fn compile(sql: &str, catalog: &Catalog) -> Result<Compiled, String> {
    if sql.len() > 16_000 {
        return Err("SQL exceeds 16000 bytes.".into());
    }
    let mut statements = parse(sql)?;
    if statements.len() != 1 || !matches!(statements[0], Statement::Query(_)) {
        return Err("Supply one read-only SELECT query.".into());
    }
    let mut check = Check {
        catalog,
        scopes: Scopes::default(),
        assets: BTreeSet::new(),
    };
    if let ControlFlow::Break(error) = Visit::visit(&statements, &mut check) {
        return Err(error);
    }
    if let ControlFlow::Break(error) = VisitMut::visit(
        &mut statements,
        &mut Bind {
            catalog,
            scopes: Scopes::default(),
        },
    ) {
        return Err(error);
    }
    Ok(Compiled {
        sql: statements[0].to_string(),
        assets: check.assets.into_iter().collect(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn catalog() -> Catalog {
        BTreeMap::from([(
            "app/tables/jobs".into(),
            Table {
                asset_path: None,
                row_scope: None,
                schema: "scoped".into(),
                table: "jobs".into(),
                columns: vec!["id".into(), "title".into()],
            },
        )])
    }
    #[test]
    fn applies_row_scope_to_each_licensed_table_reference() {
        let mut catalog = catalog();
        let table = catalog.get_mut("app/tables/jobs").unwrap();
        let editor = "SELECT * FROM ${source} WHERE id = ANY(:visiting_user.as_leader.org_id)";
        assert!(RowScope::parse(&format!("{editor}; SELECT 1"), &table.columns).is_err());
        assert!(
            RowScope::parse(&editor.replace("WHERE id", "WHERE secret"), &table.columns).is_err()
        );
        table.row_scope = Some(RowScope::parse(editor, &table.columns).unwrap());
        let result = compile(r#"SELECT count(*) FROM "app/tables/jobs" AS a JOIN "app/tables/jobs" AS b ON a.id = b.id"#, &catalog).unwrap();
        assert_eq!(result.sql.matches("ats.semantic_attributes").count(), 2);
    }

    #[test]
    fn membership_cte_binds_only_registered_columns_and_scoped_keys() {
        let mut catalog = catalog();
        let table = catalog.get_mut("app/tables/jobs").unwrap();
        let expression = "SELECT title FROM ${source} WHERE id IN (SELECT id FROM ${scope.jobs})";
        table.row_scope = Some(RowScope::parse(expression, &table.columns).unwrap());
        for invalid in [
            expression.replace("WHERE id", "WHERE secret"),
            expression.replace("${scope.jobs}", "public.jobs"),
            expression.replace("${scope.jobs}", "${scope.public.jobs}"),
        ] {
            assert!(RowScope::parse(&invalid, &table.columns).is_err());
        }
        let result = compile(r#"SELECT * FROM "app/tables/jobs""#, &catalog).unwrap();
        assert!(
            result
                .sql
                .contains(r#"WHERE "id" IN (SELECT id FROM semantic_permissions."jobs")"#)
        );
        assert!(compile("SELECT * FROM semantic_permissions.jobs", &catalog).is_err());
    }

    #[test]
    fn permission_cte_can_hide_the_filter_column_and_reject_unknown_fields() {
        let mut catalog = catalog();
        let table = catalog.get_mut("app/tables/jobs").unwrap();
        let policy = "SELECT title FROM ${source} WHERE id = ANY(:visiting_user.as_leader.user_id)";
        assert!(RowScope::parse("SELECT id, id FROM ${source}", &table.columns).is_err());
        assert!(RowScope::parse("SELECT secret FROM ${source}", &table.columns).is_err());
        assert!(RowScope::parse("SELECT title FROM ${source}", &table.columns).is_ok());
        table.row_scope = Some(RowScope::parse(policy, &table.columns).unwrap());
        let result = compile(r#"SELECT * FROM "app/tables/jobs""#, &catalog).unwrap();
        assert!(
            result
                .sql
                .contains(r#"SELECT "title" FROM "scoped"."jobs" WHERE"#)
        );
        assert!(result.sql.contains(r#""id"::TEXT = ANY"#), "{}", result.sql);
    }

    #[test]
    fn historical_asset_references_authorize_the_canonical_identity() {
        let canonical = "users/alice/tables/metrics";
        let catalog = Catalog::from([(
            "users/legacy-id/tables/metrics".into(),
            Table {
                asset_path: Some(canonical.into()),
                row_scope: None,
                schema: "u_alice".into(),
                table: "metrics".into(),
                columns: vec!["amount".into()],
            },
        )]);
        let result = compile(
            "SELECT amount FROM \"users/legacy-id/tables/metrics\"",
            &catalog,
        )
        .unwrap();
        assert_eq!(result.assets, vec![canonical.to_string()]);
        assert!(result.sql.contains("\"u_alice\".\"metrics\""));
    }
    #[test]
    fn projects_trusted_columns_in_every_relation_and_preserves_aliases() {
        for sql in [
            "SELECT j.title FROM \"app/tables/jobs\" j",
            "SELECT \"app/tables/jobs\".title FROM \"app/tables/jobs\"",
            "WITH jobs AS (SELECT * FROM \"app/tables/jobs\") SELECT count(*) FROM jobs",
            "SELECT * FROM (SELECT * FROM \"app/tables/jobs\") j",
            "SELECT a.id FROM \"app/tables/jobs\" a LEFT JOIN \"app/tables/jobs\" b ON a.id=b.id",
            "SELECT id FROM \"app/tables/jobs\" UNION ALL SELECT id FROM \"app/tables/jobs\"",
        ] {
            let result = compile(sql, &catalog()).unwrap();
            assert_eq!(result.assets, vec!["app/tables/jobs"]);
            assert!(result.sql.contains("\"scoped\".\"jobs\""));
            assert!(result.sql.contains("\"title\""));
        }
    }
    #[test]
    fn denies_bypasses_and_cte_forward_or_self_shadowing() {
        for sql in [
            "SELECT * FROM jobs",
            "SELECT * FROM public.jobs",
            "SELECT * FROM scoped.jobs",
            "WITH jobs AS (SELECT * FROM jobs) SELECT * FROM jobs",
            "WITH x AS (SELECT * FROM later), later AS (SELECT 1) SELECT * FROM x",
            "WITH \"app/tables/jobs\" AS (SELECT * FROM secret) SELECT * FROM \"app/tables/jobs\"",
            "WITH gone AS (DELETE FROM jobs RETURNING *) SELECT * FROM gone",
            "SELECT 1; SELECT 2",
            "SELECT 1 UNION ALL SELECT 2 INTO hidden",
            "SELECT pg_read_file('/etc/passwd')",
            "SELECT set_config('ats.actor','forged',true)",
            "SELECT * FROM generate_series(1,10)",
            "SELECT * FROM \"app/tables/jobs\" FOR UPDATE",
            "SELECT 'jobs'::regclass",
            "SELECT '{}'::regclass[]",
            "SELECT 1 OPERATOR(public.=) 1",
            "WITH RECURSIVE x AS (SELECT 1) SELECT * FROM x",
        ] {
            assert!(compile(sql, &catalog()).is_err(), "{sql}");
        }
    }
    #[test]
    fn lexical_scope_case_and_scalar_queries() {
        assert!(compile("WITH X AS (SELECT 1 AS id) SELECT * FROM x", &catalog()).is_ok());
        assert!(
            compile(
                "WITH jobs AS (SELECT * FROM \"app/tables/jobs\") SELECT * FROM jobs",
                &catalog()
            )
            .is_ok()
        );
        assert!(
            compile("SELECT 1 AS n", &catalog())
                .unwrap()
                .assets
                .is_empty()
        );
        assert!(
            compile(
                "WITH \"app/tables/jobs\" AS (SELECT 1 AS id) SELECT * FROM \"app/tables/jobs\"",
                &catalog()
            )
            .unwrap()
            .assets
            .is_empty()
        );
    }
}
