use crate::{assets::Assets, auth::AssetAccess, http::ApiError};
use axum::{
    Extension, Json, Router,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    routing::{get, post},
};
use serde_json::{Value, json};
use uuid::Uuid;
pub fn routes(state: Assets) -> Router {
    Router::new()
        .route("/", get(list).post(create))
        .route("/{id}/rows", post(append))
        .with_state(state)
}
async fn list(
    State(state): State<Assets>,
    Extension(actor): Extension<Uuid>,
    Extension(access): Extension<AssetAccess>,
) -> Result<Json<Value>, ApiError> {
    let rows: Vec<(Uuid,String,String,bool)> = sqlx::query_as("SELECT id,name,asset_path,pending_source IS NULL FROM user_tables WHERE owner_id=$1 ORDER BY name")
        .bind(actor).fetch_all(&state.pool).await?;
    Ok(Json(
        json!({"tables":rows.into_iter().filter(|(_,_,path,_)|access.permits(std::slice::from_ref(path))).map(|(id,name,path,ready)|json!({"id":id,"name":name,"assetPath":path,"status":if ready {"ready"} else {"pending_registration"}})).collect::<Vec<_>>()}),
    ))
}
async fn create(
    State(state): State<Assets>,
    Extension(actor): Extension<Uuid>,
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
    Extension(actor): Extension<Uuid>,
    Extension(access): Extension<AssetAccess>,
    Path(id): Path<Uuid>,
    Json(input): Json<super::service::Append>,
) -> Result<Json<Value>, ApiError> {
    super::service::append(&state.pool, actor, id, &access, input)
        .await
        .map(Json)
}
