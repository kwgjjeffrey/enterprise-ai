use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde_json::json;

#[derive(Debug)]
pub enum ApiError {
    Unauthorized(&'static str),
    Forbidden(&'static str),
    Invalid(String),
    Conflict(&'static str),
    NotFound(&'static str),
    Database(sqlx::Error),
    Unavailable(&'static str),
}

impl From<sqlx::Error> for ApiError {
    fn from(error: sqlx::Error) -> Self {
        Self::Database(error)
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let (status, message) = match self {
            Self::Unauthorized(message) => (StatusCode::UNAUTHORIZED, message.to_owned()),
            Self::Forbidden(message) => (StatusCode::FORBIDDEN, message.to_owned()),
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
            Self::Unavailable(message) => (StatusCode::SERVICE_UNAVAILABLE, message.to_owned()),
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

/// One representation for an absent optional value across forms and API callers.
/// An empty HTML field must not turn a persisted SQL NULL into an empty string.
pub fn optional_text(value: &mut Option<String>, label: &str, max: usize) -> Result<(), ApiError> {
    if let Some(text_value) = value {
        text(text_value, label, max, false)?;
        if text_value.is_empty() {
            *value = None;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn optional_values_round_trip_absence_and_preserve_real_content() {
        for input in [None, Some(""), Some("  \t\n"), Some("\u{2003}")] {
            let mut value = input.map(str::to_owned);
            optional_text(&mut value, "Email", 320).unwrap();
            assert_eq!(value, None);
        }
        let mut value = Some(" candidate@example.test ".to_owned());
        optional_text(&mut value, "Email", 320).unwrap();
        assert_eq!(value.as_deref(), Some("candidate@example.test"));
        let mut too_long = Some("x".repeat(321));
        assert!(optional_text(&mut too_long, "Email", 320).is_err());
    }
}
