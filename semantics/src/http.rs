use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde_json::json;
#[derive(Debug)]
pub struct Error(pub StatusCode, pub String);
impl Error {
    pub fn invalid(s: impl Into<String>) -> Self {
        Self(StatusCode::BAD_REQUEST, s.into())
    }
    pub fn missing() -> Self {
        Self(
            StatusCode::NOT_FOUND,
            "Asset not found or not accessible.".into(),
        )
    }
}
impl From<sqlx::Error> for Error {
    fn from(e: sqlx::Error) -> Self {
        eprintln!("semantics database error: {e}");
        Self(
            StatusCode::INTERNAL_SERVER_ERROR,
            "The semantic index is unavailable.".into(),
        )
    }
}
impl IntoResponse for Error {
    fn into_response(self) -> Response {
        (self.0, Json(json!({"ok":false,"error":{"message":self.1}}))).into_response()
    }
}
