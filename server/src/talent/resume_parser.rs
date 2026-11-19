//! Upload parsing fills the shared draft and never creates a Talent record.
use axum::{
    Json, Router,
    body::to_bytes,
    extract::{Request, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
    routing::post,
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{sync::Arc, time::Duration};
use tokio::sync::Semaphore;

const MAX_BODY: usize = 20 * 1024 * 1024 + 128 * 1024;

#[derive(Clone)]
struct Parser {
    client: reqwest::Client,
    endpoint: Option<(reqwest::Url, String)>,
    admission: Arc<Semaphore>,
}

pub fn routes() -> anyhow::Result<Router> {
    let endpoint = match (
        std::env::var("ATS_RESUME_PARSER_URL"),
        std::env::var("ATS_RESUME_PARSER_API_KEY"),
    ) {
        (Err(_), Err(_)) => None,
        (Ok(base), Ok(key)) if key.len() >= 24 => {
            let url = reqwest::Url::parse(&base)?;
            anyhow::ensure!(
                url.scheme() == "https"
                    || (url.scheme() == "http"
                        && matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "::1"))),
                "Resume parser URL requires HTTPS, except on loopback"
            );
            anyhow::ensure!(
                url.username().is_empty() && url.password().is_none(),
                "Use a separate resume parser credential"
            );
            Some((url.join("/v1/resumes/parse")?, key))
        }
        _ => anyhow::bail!("Configure both ATS_RESUME_PARSER_URL and ATS_RESUME_PARSER_API_KEY"),
    };
    let state = Parser {
        client: reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(180))
            .build()?,
        endpoint,
        admission: Arc::new(Semaphore::new(2)),
    };
    Ok(Router::new()
        .route("/parse-resume", post(parse))
        .with_state(state))
}

#[derive(Deserialize)]
struct Parsed {
    profile: Value,
    resume: Value,
}

fn prefill(mut parsed: Parsed) -> Result<Value, serde_json::Error> {
    if let Some(entries) = parsed
        .resume
        .get_mut("experience")
        .and_then(Value::as_array_mut)
    {
        for entry in entries {
            if entry.get("start").is_none_or(Value::is_null) {
                entry["start"] = json!("");
            }
        }
    }
    if let Some(entries) = parsed
        .resume
        .get_mut("education")
        .and_then(Value::as_array_mut)
    {
        for entry in entries {
            if entry.get("graduationYear").is_none_or(Value::is_null) {
                entry["graduationYear"] = json!(0);
            }
        }
    }
    let _: super::model::Resume = serde_json::from_value(parsed.resume.clone())?;
    let contact = |key: &str| {
        parsed
            .profile
            .get(key)
            .and_then(Value::as_str)
            .unwrap_or("")
    };
    Ok(
        json!({"name":contact("name"),"phoneE164":contact("phoneE164"),"email":contact("email"),"location":contact("location"),"resume":parsed.resume}),
    )
}

fn failure(status: StatusCode, message: &'static str) -> Response {
    let mut response = (status, Json(json!({"message":message}))).into_response();
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        header::HeaderValue::from_static("no-store"),
    );
    if status == StatusCode::TOO_MANY_REQUESTS {
        response
            .headers_mut()
            .insert(header::RETRY_AFTER, header::HeaderValue::from_static("2"));
    }
    response
}

async fn parse(State(parser): State<Parser>, request: Request) -> Response {
    let Some((endpoint, key)) = &parser.endpoint else {
        return failure(
            StatusCode::SERVICE_UNAVAILABLE,
            "Resume parsing is temporarily unavailable.",
        );
    };
    // Admission and authentication (the enclosing resource router) precede upload allocation.
    let Ok(_permit) = parser.admission.try_acquire() else {
        return failure(
            StatusCode::TOO_MANY_REQUESTS,
            "Resume parsing is busy. Please retry shortly.",
        );
    };
    let content_type = request
        .headers()
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
        .to_owned();
    if !content_type
        .to_ascii_lowercase()
        .starts_with("multipart/form-data;")
    {
        return failure(StatusCode::BAD_REQUEST, "Choose a resume file to upload.");
    }
    let Ok(body) = to_bytes(request.into_body(), MAX_BODY).await else {
        return failure(
            StatusCode::PAYLOAD_TOO_LARGE,
            "Use a resume up to 20 MB and 10 pages.",
        );
    };
    // Keep the multipart boundary and bytes; the parser validates the actual file.
    let mut response = match parser
        .client
        .post(endpoint.clone())
        .bearer_auth(key)
        .header(header::CONTENT_TYPE, content_type)
        .body(body)
        .send()
        .await
    {
        Ok(response) => response,
        Err(error) => {
            return failure(
                if error.is_timeout() {
                    StatusCode::GATEWAY_TIMEOUT
                } else {
                    StatusCode::BAD_GATEWAY
                },
                "Resume parsing could not complete. Please retry.",
            );
        }
    };
    if !response.status().is_success() {
        return match response.status().as_u16() {
            400 | 415 | 422 => failure(
                StatusCode::UNPROCESSABLE_ENTITY,
                "This resume could not be read. Try another document or enter the details manually.",
            ),
            413 => failure(
                StatusCode::PAYLOAD_TOO_LARGE,
                "Use a resume up to 20 MB and 10 pages.",
            ),
            429 => failure(
                StatusCode::TOO_MANY_REQUESTS,
                "Resume parsing is busy. Please retry shortly.",
            ),
            504 => failure(
                StatusCode::GATEWAY_TIMEOUT,
                "Resume parsing timed out. Please retry.",
            ),
            _ => failure(
                StatusCode::BAD_GATEWAY,
                "Resume parsing is temporarily unavailable. Please retry.",
            ),
        };
    }
    let mut bytes = Vec::new();
    loop {
        match response.chunk().await {
            Ok(Some(chunk)) if bytes.len() + chunk.len() <= 2 * 1024 * 1024 => {
                bytes.extend_from_slice(&chunk)
            }
            Ok(None) => break,
            _ => {
                return failure(
                    StatusCode::BAD_GATEWAY,
                    "The parsed resume could not be loaded. Please retry.",
                );
            }
        }
    }
    let value = serde_json::from_slice::<Parsed>(&bytes)
        .ok()
        .and_then(|parsed| prefill(parsed).ok());
    match value {
        Some(value) => {
            let mut response = Json(value).into_response();
            response.headers_mut().insert(
                header::CACHE_CONTROL,
                header::HeaderValue::from_static("no-store"),
            );
            response
        }
        None => failure(
            StatusCode::BAD_GATEWAY,
            "The parsed resume could not be loaded. Please retry.",
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn prefill_preserves_original_text_and_extensions_and_does_not_invent_candidate_metadata() {
        let result = prefill(Parsed {profile:json!({"name":"Sample","phoneE164":"00123","email":null}),resume:json!({"summary":"First\nsecond","skills":[],"experience":[{"role":"Engineer","company":"Sample Co","start":null,"end":null,"description":"A\nB"}],"education":[{"school":"School","degree":"BACHELOR","field":"CS","graduationYear":null}],"projects":[{"name":"Project","description":"Original project","achievements":"Result","start":null,"end":null}]})}).unwrap();
        assert_eq!(result["resume"]["experience"][0]["start"], "");
        assert_eq!(result["resume"]["education"][0]["graduationYear"], 0);
        assert_eq!(result["resume"]["projects"][0]["name"], "Project");
        assert_eq!(result["resume"]["summary"], "First\nsecond");
        assert_eq!(result["phoneE164"], "00123");
        assert_eq!(result["email"], "");
        assert!(result.get("availability").is_none());
        assert!(result.get("id").is_none());
    }
}
