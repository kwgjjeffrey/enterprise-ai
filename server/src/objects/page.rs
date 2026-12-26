use crate::http::ApiError;
use std::ops::Range;
use uuid::Uuid;

const TEXT_PAGE: usize = 1000;

pub fn invalid() -> ApiError {
    ApiError::Invalid("Invalid object path, selection or cursor.".into())
}

pub fn uuid(value: &str) -> Result<Uuid, ApiError> {
    Uuid::parse_str(value)
        .ok()
        .filter(|id| id.to_string() == value)
        .ok_or_else(invalid)
}

pub fn decimal(value: &str) -> Result<usize, ApiError> {
    value
        .parse::<usize>()
        .ok()
        .filter(|v| v.to_string() == value)
        .ok_or_else(invalid)
}

pub fn selection(fragment: &str, max: usize) -> Result<Range<usize>, ApiError> {
    let (start, end) = fragment
        .strip_prefix("text=")
        .and_then(|s| s.split_once(','))
        .ok_or_else(invalid)?;
    let range = decimal(start)?..decimal(end)?;
    if range.is_empty() || range.end > max {
        return Err(invalid());
    }
    Ok(range)
}

// Continuations are positions, never proof of access. Re-bind to the current
// revision and selection after membership is verified on each request.
pub fn page(
    cursor: Option<&str>,
    key: &str,
    len: usize,
    size: usize,
) -> Result<(Range<usize>, Option<String>), ApiError> {
    let start = if let Some(cursor) = cursor {
        let (scope, position) = cursor.rsplit_once(':').ok_or_else(invalid)?;
        let position = decimal(position)?;
        if scope != key {
            return Err(ApiError::Conflict(
                "Object or selection changed. Restart without a cursor.",
            ));
        }
        if position == 0 || position >= len || position % size != 0 {
            return Err(invalid());
        }
        position
    } else {
        0
    };
    let end = (start + size).min(len);
    Ok((start..end, (end < len).then(|| format!("{key}:{end}"))))
}

pub fn text_span(
    key: &str,
    selected: Option<Range<usize>>,
    cursor: Option<&str>,
    len: usize,
) -> Result<(Range<usize>, Option<String>), ApiError> {
    let selected = selected.unwrap_or(0..len);
    if selected.end > len {
        return Err(invalid());
    }
    let scope = format!("{key}:{}:{}", selected.start, selected.end);
    let (relative, next) = page(cursor, &scope, selected.len(), TEXT_PAGE)?;
    Ok((
        selected.start + relative.start..selected.start + relative.end,
        next,
    ))
}
