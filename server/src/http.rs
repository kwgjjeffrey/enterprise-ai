use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde_json::json;

#[derive(Debug)]
pub enum ApiError {
    Invalid(String),
    Conflict(&'static str),
    NotFound(&'static str),
    Database(sqlx::Error),
}

impl From<sqlx::Error> for ApiError {
    fn from(error: sqlx::Error) -> Self {
        Self::Database(error)
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let (status, message) = match self {
            Self::Invalid(message) => (StatusCode::BAD_REQUEST, message),
            Self::Conflict(message) => (StatusCode::CONFLICT, message.to_owned()),
            Self::NotFound(message) => (StatusCode::NOT_FOUND, message.to_owned()),
            Self::Database(error) => {
                eprintln!("ATS database request failed: {error}");
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Unable to complete this request.".to_owned(),
                )
            }
        };
        (status, Json(json!({ "message": message }))).into_response()
    }
}

pub fn text(value: &mut String, label: &str, max: usize, required: bool) -> Result<(), ApiError> {
    let trimmed = value.trim();
    if required && trimmed.is_empty() {
        return Err(ApiError::Invalid(format!("{label} is required.")));
    }
    if trimmed.chars().count() > max {
        return Err(ApiError::Invalid(format!(
            "{label} must be at most {max} characters."
        )));
    }
    if trimmed.len() != value.len() {
        *value = trimmed.to_owned();
    }
    Ok(())
}
