//! Authenticated semantic SQL execution. Permissions are database views, never client inputs.
use crate::http::ApiError;
use semantic_query::Catalog;
use serde::de::{MapAccess, Visitor};
use serde::{Deserialize, Deserializer};
use serde_json::{Value, json};
use sqlx::{Column, Executor, PgPool, Statement, TypeInfo};
use std::fmt;

const MAX_ROWS: usize = 200;

// PostgreSQL JSON objects retain duplicate field names and SELECT order. Collect
// their values directly; deserializing into a map would silently discard columns.
struct RowValues(Vec<Value>);
impl<'de> Deserialize<'de> for RowValues {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct Values;
        impl<'de> Visitor<'de> for Values {
            type Value = RowValues;
            fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
                formatter.write_str("a PostgreSQL result row")
            }
            fn visit_map<M: MapAccess<'de>>(self, mut map: M) -> Result<Self::Value, M::Error> {
                let mut values = Vec::new();
                while let Some((_, value)) = map.next_entry::<String, Value>()? {
                    values.push(value);
                }
                Ok(RowValues(values))
            }
        }
        deserializer.deserialize_map(Values)
    }
}
fn query_error(error: sqlx::Error) -> ApiError {
    if let Some(database) = error.as_database_error() {
        let code = database.code();
        if code.as_deref().is_some_and(|c| {
            c.starts_with("22")
                || [
                    "42703", "42P01", "42883", "42804", "42601", "42803", "42P10",
                ]
                .contains(&c)
        }) {
            return ApiError::Invalid(database.message().to_owned());
        }
        if code.as_deref() == Some("57014") {
            return ApiError::Invalid(
                "The query exceeded its execution timeout. Narrow the query.".into(),
            );
        }
    }
    ApiError::Database(error)
}
pub async fn query(
    pool: &PgPool,
    catalog: &Catalog,
    attributes: &Value,
    input: &str,
    actor: Option<crate::auth::UserId>,
    access: &crate::auth::AssetAccess,
) -> Result<Value, ApiError> {
    let actor = actor.ok_or(ApiError::Unauthorized("Sign in to execute SQL."))?;
    let compiled = crate::telemetry::step("ats.sql.compile", async {
        semantic_query::compile(input, catalog).map_err(ApiError::Invalid)
    })
    .await?;
    if !access.permits(&compiled.assets) {
        return Err(ApiError::Forbidden(
            "The credential cannot query these assets.",
        ));
    }
    let mut tx = crate::telemetry::step("ats.sql.db.configure", async {
        let mut tx = pool.begin().await?;
        sqlx::query("SET TRANSACTION READ ONLY")
            .execute(&mut *tx)
            .await?;
        sqlx::query("SET LOCAL statement_timeout='5s'")
            .execute(&mut *tx)
            .await?;
        sqlx::query("SET LOCAL search_path=pg_catalog")
            .execute(&mut *tx)
            .await?;
        sqlx::query("SELECT set_config('ats.actor',$1,true)")
            .bind(actor.to_string())
            .execute(&mut *tx)
            .await?;
        sqlx::query("SELECT set_config('ats.semantic_attributes',$1,true)")
            .bind(attributes.to_string())
            .execute(&mut *tx)
            .await?;
        // No fallback to the application owner's database privileges if provisioning fails.
        sqlx::query("SET LOCAL ROLE ats_sql_reader")
            .execute(&mut *tx)
            .await?;
        Ok::<_, ApiError>(tx)
    })
    .await?;
    let statement = crate::telemetry::step("ats.sql.db.describe", async {
        (&mut *tx).prepare(&compiled.sql).await.map_err(query_error)
    })
    .await?;
    let columns: Vec<Value> = statement
        .columns()
        .iter()
        .map(|c| json!({"name":c.name(),"type":c.type_info().name()}))
        .collect();
    let sql = format!(
        "SELECT row_to_json(__ats_sql_result.*)::text AS row FROM ({}) AS __ats_sql_result LIMIT {}",
        compiled.sql,
        MAX_ROWS + 1
    );
    let raw: Vec<String> = crate::telemetry::step("ats.sql.db.execute", async {
        sqlx::query_scalar(&sql)
            .fetch_all(&mut *tx)
            .await
            .map_err(query_error)
    })
    .await?;
    crate::telemetry::step("ats.sql.db.rollback", tx.rollback()).await?;
    let truncated = raw.len() > MAX_ROWS;
    let rows: Vec<Vec<Value>> = crate::telemetry::step("ats.sql.rows.decode", async {
        raw.into_iter()
            .take(MAX_ROWS)
            .map(|row| serde_json::from_str::<RowValues>(&row).map(|values| values.0))
            .collect::<Result<_, _>>()
            .map_err(|_| ApiError::Invalid("Invalid database result representation.".into()))
    })
    .await?;
    Ok(
        json!({"columns":columns,"rows":rows,"rowCount":rows.len(),"truncated":truncated,"limit":MAX_ROWS}),
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn preserves_order_duplicate_columns_and_decimal_precision() {
        let row: RowValues =
            serde_json::from_str(r#"{"z":1,"z":2,"a":12345678901234567890.123456789}"#).unwrap();
        assert_eq!(row.0.len(), 3);
        assert_eq!(row.0[0], 1);
        assert_eq!(row.0[1], 2);
        assert_eq!(row.0[2].to_string(), "12345678901234567890.123456789");
    }
    #[test]
    fn asset_definitions_drive_queryable_relations_and_columns() {
        let catalog = Catalog::from([(
            "recruitment/tables/jobs".into(),
            semantic_query::Table {
                row_scope: None,
                asset_path: None,
                schema: "ats_visible".into(),
                table: "jobs".into(),
                columns: vec!["owner_id".into()],
            },
        )]);
        let sql = semantic_query::compile("SELECT * FROM \"recruitment/tables/jobs\"", &catalog)
            .unwrap()
            .sql;
        assert!(sql.contains("\"ats_visible\".\"jobs\""));
        assert!(sql.contains("\"owner_id\""));
        assert!(semantic_query::compile("SELECT * FROM public.jobs", &catalog).is_err());
    }
}
