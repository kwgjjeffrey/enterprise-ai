use crate::{assets::Assets, auth::AssetAccess, http::ApiError};
use axum::{
    Extension, Json, Router,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    routing::{get, post},
};
use serde_json::{Value, json};
use uuid::Uuid;
type TableRow = (
    Uuid,
    String,
    String,
    bool,
    bool,
    String,
    String,
    i64,
    Option<i64>,
);
pub fn routes(state: Assets) -> Router {
    Router::new()
        .route("/", get(list).post(create))
        .route("/namespace", get(namespace))
        .route("/{id}/rows", post(append))
        .route("/imports", post(super::imports::begin))
        .route("/imports/{id}/batches", post(super::imports::batch))
        .route("/imports/{id}/complete", post(super::imports::complete))
        .route("/imports/{id}/cancel", post(super::imports::cancel))
        .with_state(state)
}
async fn namespace(Extension(actor): Extension<crate::auth::UserId>) -> Json<Value> {
    Json(
        json!({"ownerId":actor,"physicalSchema":super::service::namespace(actor),"assetDirectory":format!("users/{actor}/tables")}),
    )
}
async fn list(
    State(state): State<Assets>,
    Extension(actor): Extension<crate::auth::UserId>,
    Extension(access): Extension<AssetAccess>,
) -> Result<Json<Value>, ApiError> {
    let rows: Vec<TableRow> = sqlx::query_as("SELECT id,name,asset_path,pending_source IS NULL,importing,physical_schema,physical_table,imported_rows,expected_rows FROM user_tables WHERE owner_id=$1 ORDER BY name")
        .bind(actor).fetch_all(&state.pool).await?;
    Ok(Json(
        json!({"tables":rows.into_iter().filter(|(_,_,path,..)|access.permits(std::slice::from_ref(path))).map(|(id,name,path,ready,importing,schema,table,imported,expected)|json!({"id":id,"name":name,"assetPath":path,"status":if importing {"importing"} else if ready {"ready"} else {"pending_registration"},"physicalSchema":schema,"physicalTable":table,"importedRows":imported,"expectedRows":expected})).collect::<Vec<_>>()}),
    ))
}
async fn create(
    State(state): State<Assets>,
    Extension(actor): Extension<crate::auth::UserId>,
    Extension(access): Extension<AssetAccess>,
    headers: HeaderMap,
    Json(input): Json<super::service::Create>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let result = super::service::create(&state, actor, &access, &headers, input).await?;
    Ok((
        if result["status"] == "ready" {
            StatusCode::CREATED
        } else {
            StatusCode::ACCEPTED
        },
        Json(result),
    ))
}
async fn append(
    State(state): State<Assets>,
    Extension(actor): Extension<crate::auth::UserId>,
    Extension(access): Extension<AssetAccess>,
    Path(id): Path<Uuid>,
    Json(input): Json<super::service::Append>,
) -> Result<Json<Value>, ApiError> {
    super::service::append(&state.pool, actor, id, &access, input)
        .await
        .map(Json)
}
