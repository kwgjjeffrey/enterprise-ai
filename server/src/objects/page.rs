use crate::{auth::UserId, http::ApiError};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use ring::{hmac, rand::SystemRandom};
use std::ops::Range;
use std::sync::OnceLock;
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

fn decimal(value: &str) -> Result<usize, ApiError> {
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

const STALE: &str = "The object, selection or cursor changed. Read the current object again.";

#[derive(Clone, Copy)]
pub struct Read<'a> {
    pub actor: UserId,
    pub path: &'a str,
    pub expected: Option<&'a str>,
    pub cursor: Option<&'a str>,
}

impl<'a> Read<'a> {
    pub fn check(self, revision: &str) -> Result<(), ApiError> {
        if self.expected.is_some_and(|expected| expected != revision) {
            return Err(ApiError::Conflict(STALE));
        }
        Ok(())
    }

    pub fn single(self) -> Result<(), ApiError> {
        if self.cursor.is_some() {
            return Err(invalid());
        }
        Ok(())
    }

    pub fn page(self, revision: &str, order: &str) -> Result<Page<'a>, ApiError> {
        self.check(revision)?;
        Ok(Page {
            scope: format!("{}\n{}\n{}\n{}\n", self.actor, self.path, revision, order),
            cursor: self.cursor,
        })
    }

    // An embedded page continues on the linked object, with its own revision.
    pub fn child<'b>(self, path: &'b str) -> Read<'b> {
        Read {
            actor: self.actor,
            path,
            expected: None,
            cursor: None,
        }
    }
}

pub struct Page<'a> {
    scope: String,
    cursor: Option<&'a str>,
}

// Capability-free, process-local continuations. A restart invalidates the
// cursor, and every read still checks current grants before verifying it.
fn key() -> Result<&'static hmac::Key, ApiError> {
    static KEY: OnceLock<Option<hmac::Key>> = OnceLock::new();
    KEY.get_or_init(|| hmac::Key::generate(hmac::HMAC_SHA256, &SystemRandom::new()).ok())
        .as_ref()
        .ok_or(ApiError::Unavailable("Pagination is unavailable."))
}

impl Page<'_> {
    pub fn position(&self) -> Result<Option<usize>, ApiError> {
        let Some(cursor) = self.cursor else {
            return Ok(None);
        };
        let (position, signature) = cursor.split_once('.').ok_or_else(invalid)?;
        let position = decimal(position)?;
        if position == 0 {
            return Err(invalid());
        }
        let signature = URL_SAFE_NO_PAD.decode(signature).map_err(|_| invalid())?;
        hmac::verify(
            key()?,
            format!("{}{position}", self.scope).as_bytes(),
            &signature,
        )
        .map_err(|_| ApiError::Conflict(STALE))?;
        Ok(Some(position))
    }

    pub fn next(&self, position: usize) -> Result<String, ApiError> {
        let signature = hmac::sign(key()?, format!("{}{position}", self.scope).as_bytes());
        Ok(format!(
            "{position}.{}",
            URL_SAFE_NO_PAD.encode(signature.as_ref())
        ))
    }

    pub fn window(
        &self,
        len: usize,
        size: usize,
    ) -> Result<(Range<usize>, Option<String>), ApiError> {
        let offset = self.position()?;
        if offset.is_some_and(|n| n >= len) {
            return Err(invalid());
        }
        let start = offset.unwrap_or_default();
        let end = (start + size).min(len);
        Ok((start..end, (end < len).then(|| self.next(end)).transpose()?))
    }

    pub fn text_span(
        &self,
        selected: Option<Range<usize>>,
        len: usize,
    ) -> Result<(Range<usize>, Option<String>), ApiError> {
        let selected = selected.unwrap_or(0..len);
        if selected.end > len {
            return Err(invalid());
        }
        let (relative, next) = self.window(selected.len(), TEXT_PAGE)?;
        Ok((
            selected.start + relative.start..selected.start + relative.end,
            next,
        ))
    }
}
