//! Links in human-authored text. The surrounding text owns the label. Positions
//! count Unicode code points, just like the #text= selections on the same body.
//! A link is never a permission, a snapshot, or a request to follow it.
use super::model::Target;
use crate::http::ApiError;
use percent_encoding::percent_decode_str;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::ops::Range;

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Span {
    pub start: usize,
    pub end: usize,
    pub path: String,
}

fn invalid() -> ApiError {
    ApiError::Invalid("Invalid inline reference. Remove it and select the object again.".into())
}

fn asset(path: &str) -> bool {
    let mut parts = path.split('/');
    matches!(parts.next(), Some("users" | "recruitment"))
        && parts.clone().count() > 0
        && parts.all(|p| {
            percent_decode_str(p).decode_utf8().is_ok_and(|part| {
                !matches!(part.as_ref(), "" | "." | "..")
                    && part.trim() == part
                    && part
                        .chars()
                        .all(|c| c.is_alphanumeric() || matches!(c, '.' | '_' | ' ' | '-'))
            })
        })
}

pub fn validate(path: &str, label: &str) -> Result<(), ApiError> {
    if path.len() > 512
        // A stored mention must keep the original owner for every reader.
        // The "me" shorthand is only meaningful in a caller's own request.
        || path == "sem://calendar/me"
        || path.starts_with("sem://calendar/me/")
        || !path
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b":/.-_%".contains(&c))
        || !path
            .strip_prefix("sem://assets/")
            .map_or_else(|| Target::parse(path).is_ok(), asset)
        || label.is_empty()
        || label.starts_with('@')
        || label.trim() != label
        || label.chars().count() > 96
        || label
            .chars()
            .any(|c| c.is_control() || matches!(c, '\u{2028}'..='\u{202e}'|'\u{2066}'..='\u{2069}'))
    {
        return Err(invalid());
    }
    Ok(())
}

pub fn check_message(body: &str, spans: &[Span]) -> Result<(), ApiError> {
    if spans.is_empty() {
        return Ok(());
    }
    if spans.len() > 64 {
        return Err(ApiError::Invalid(
            "Use at most 64 references at a time.".into(),
        ));
    }
    let chars: Vec<_> = body.chars().collect();
    let mut last = 0;
    for span in spans {
        if span.start < last
            || span.start >= span.end
            || span.end > chars.len()
            || chars[span.start] != '@'
        {
            return Err(invalid());
        }
        let label = chars[span.start + 1..span.end].iter().collect::<String>();
        validate(&span.path, &label)?;
        last = span.end;
    }
    Ok(())
}

// Only an explicitly selected, complete reference can furnish an address.
// A natural page break through a label keeps the address on its first page.
pub fn project(
    mut object: Value,
    spans: &[Span],
    page: &Range<usize>,
    selection: Option<&Range<usize>>,
) -> Value {
    let links: Vec<_> = spans
        .iter()
        .filter(|s| {
            page.contains(&s.start)
                && selection.is_none_or(|r| r.start <= s.start && r.end >= s.end)
        })
        .collect();
    if !links.is_empty() {
        object["references"] = json!(links);
    }
    object
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn offsets_survive_non_bmp_characters_and_bad_links_fail_closed() {
        let mut item = Span {
            start: 1,
            end: 6,
            path: "sem://people/users/demo".into(),
        };
        let body = "猫@J😀 L!";
        assert!(check_message(body, std::slice::from_ref(&item)).is_ok());
        assert!(check_message(body, &[item.clone(), item.clone()]).is_err());
        assert!(
            project(
                json!({}),
                std::slice::from_ref(&item),
                &(1..3),
                Some(&(1..3))
            )
            .get("references")
            .is_none()
        );
        assert_eq!(
            project(json!({}), std::slice::from_ref(&item), &(0..3), None)["references"][0]["path"],
            item.path
        );
        item.start = usize::MAX;
        assert!(check_message(body, &[item]).is_err());
        for target in [
            "https://example.org",
            "javascript:alert(1)",
            "sem://assets/users/%2fxx",
            "sem://assets/users/%2e%2e",
            "sem://nonexistent/nope",
            "sem://messages/chats/not-an-id",
            "sem://calendar/me",
            "sem://calendar/me/days/2030-05-06/2030-05-08",
        ] {
            assert!(validate(target, "Report").is_err(), "{target}");
        }
        assert!(validate("sem://calendar/users/me", "My calendar").is_ok());
        assert!(validate("sem://assets/recruitment/tables/talent", "Talent").is_ok());
        assert!(validate("sem://assets/users/demo/%E6%96%87%E6%A1%A3", "文档").is_ok());
    }
}
