use super::model::View;
use crate::{
    assets::Assets,
    auth::{AssetAccess, UserId},
    http::ApiError,
    messages,
};
use axum::http::HeaderMap;
use serde_json::Value;

pub async fn view(
    assets: &Assets,
    actor: UserId,
    access: &AssetAccess,
    headers: &HeaderMap,
    input: View,
) -> Result<Value, ApiError> {
    if input.path.len() > 256
        || input
            .cursor
            .as_ref()
            .is_some_and(|c| c.is_empty() || c.len() > 128)
    {
        return Err(ApiError::Invalid("Invalid object path or cursor.".into()));
    }
    // Dispatch only to local, typed readers. A reference is neither a URL to
    // fetch nor an asset path to invoke with the server's credentials.
    match input
        .path
        .strip_prefix("sem://")
        .and_then(|p| p.split_once('/'))
    {
        Some(("messages", path)) => {
            let target = messages::objects::Target::parse(path)?;
            // Enforce both credential boundaries even on installations where
            // no dynamic grants have been configured for the new route yet.
            if headers.contains_key("x-message-test-contact")
                || !access.permits(&[
                    "recruitment/api/objects/view".into(),
                    "recruitment/api/messages/history".into(),
                ])
                || !assets
                    .check_access(
                        headers,
                        "GET",
                        &format!("/api/messages/{}", target.room),
                        Some((actor, access)),
                    )
                    .await?
            {
                return Err(ApiError::Forbidden(
                    "This conversation is not available to your account.",
                ));
            }
            target
                .read(&assets.pool, actor, &input.path, input.cursor.as_deref())
                .await
        }
        _ => Err(ApiError::Invalid("Unsupported object path.".into())),
    }
}
