use crate::{
    auth::{self, Auth},
    http::ApiError,
};
use axum::{
    Router,
    body::{Body, to_bytes},
    http::{HeaderMap, Method, Request},
};
use serde_json::Value;
use sqlx::PgPool;
use tower::ServiceExt;

#[derive(Clone)]
pub struct Assets {
    pub pool: PgPool,
    auth: Option<Auth>,
    http: reqwest::Client,
    origin: url::Url,
    pub embedded: Option<semantics_service::Service>,
}
impl Assets {
    pub fn application_origin(&self) -> String {
        self.auth
            .as_ref()
            .map(|auth| auth.0.origin.clone())
            .unwrap_or_else(|| {
                std::env::var("ATS_PUBLIC_ORIGIN")
                    .unwrap_or_else(|_| "http://127.0.0.1:4620".into())
            })
    }
    pub fn new(pool: PgPool, auth: Option<Auth>) -> anyhow::Result<Self> {
        let origin = std::env::var("ATS_SEMANTICS_API_ORIGIN")
            .or_else(|_| std::env::var("ATS_SEMANTICS_ORIGIN"))
            .unwrap_or_else(|_| "http://127.0.0.1:4210".into());
        Ok(Self {
            embedded: None,
            pool,
            auth,
            origin: url::Url::parse(&origin)?,
            http: reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .timeout(std::time::Duration::from_secs(10))
                .build()?,
        })
    }
    pub async fn call(
        &self,
        headers: &HeaderMap,
        path: &str,
        body: Option<&Value>,
    ) -> Result<Value, ApiError> {
        let auth = self.auth.as_ref().ok_or(ApiError::Unavailable(
            "Asset authorization is not configured.",
        ))?;
        let registration = (path == "/v1/assets")
            .then(|| body.and_then(|value| value["asset_path"].as_str()))
            .flatten();
        if let Some(service) = &self.embedded {
            let principal = crate::telemetry::step(
                "ats.semantics.principal",
                auth::semantics_principal(auth, headers, registration),
            )
            .await
            .map_err(|_| ApiError::Unauthorized("Sign in to access semantic assets."))?;
            let result = match path {
                "/v1/catalog" => {
                    crate::telemetry::step(
                        "ats.semantics.catalog",
                        service.catalog(principal, false),
                    )
                    .await
                }
                "/v1/catalog?type=table" => service.catalog(principal, true).await,
                "/v1/assets" => {
                    service
                        .register(principal, body.cloned().unwrap_or_default())
                        .await
                }
                "/v1/invocations/resolve" => {
                    service
                        .resolve(principal, body.cloned().unwrap_or_default())
                        .await
                }
                _ => {
                    return Err(ApiError::Unavailable(
                        "Unknown internal Semantics operation.",
                    ));
                }
            };
            return result.map_err(semantic_error);
        }
        let token = auth::semantics_token(auth, headers, registration)
            .await
            .map_err(|_| ApiError::Unauthorized("Sign in to access semantic assets."))?;
        let url = self
            .origin
            .join(path)
            .map_err(|_| ApiError::Unavailable("The semantic service address is invalid."))?;
        let request = if let Some(body) = body {
            self.http.post(url).json(body)
        } else {
            self.http.get(url)
        };
        let response = request.bearer_auth(token).send().await.map_err(|_| {
            ApiError::Unavailable("The semantic service is unavailable. Retry this request.")
        })?;
        let status = response.status();
        if !status.is_success() {
            return Err(match status.as_u16() {
                401 => ApiError::Unauthorized("Your session could not be verified."),
                403 => ApiError::Forbidden("This asset is not available to your account."),
                404 => ApiError::NotFound("Asset not found or not accessible."),
                _ => ApiError::Unavailable("The semantic service could not complete this request."),
            });
        }
        response.json().await.map_err(|_| {
            ApiError::Unavailable("The semantic service returned an invalid response.")
        })
    }
    pub async fn workspace_catalog(
        &self,
        headers: &HeaderMap,
        verified: Option<(auth::UserId, &auth::AssetAccess)>,
    ) -> Result<Value, ApiError> {
        if let (Some(service), Some(config), Some((user, access))) =
            (&self.embedded, &self.auth, verified)
            && config.0.agent.is_some()
            && !headers.contains_key("authorization")
        {
            let principal = semantics_service::Principal {
                sub: user.to_string(),
                iss: config.0.origin.clone(),
                aud: Value::Null,
                exp: 0,
                scope: "assets:read assets:invoke recruitment:api".into(),
                assets: access.prefixes.clone(),
            };
            return crate::telemetry::step(
                "ats.semantics.catalog",
                service.catalog(principal, false),
            )
            .await
            .map_err(semantic_error);
        }
        self.catalog(headers).await
    }

    pub async fn workspace_assets(
        &self,
        headers: &HeaderMap,
        verified: Option<(auth::UserId, &auth::AssetAccess)>,
        asset: Option<&str>,
    ) -> Result<Value, ApiError> {
        if let Some(service) = &self.embedded {
            let auth = self.auth.as_ref().ok_or(ApiError::Unavailable(
                "Asset authorization is not configured.",
            ))?;
            let principal = match verified {
                Some((actor, access))
                    if auth.0.agent.is_some() && !headers.contains_key("authorization") =>
                {
                    self.access_principal(actor, access)
                }
                _ => crate::telemetry::step(
                    "ats.semantics.principal",
                    auth::semantics_principal(auth, headers, None),
                )
                .await
                .map_err(|_| ApiError::Unauthorized("Sign in to access semantic assets."))?,
            };
            return crate::telemetry::step(
                "ats.semantics.workspace.assets",
                service.workspace(principal, asset),
            )
            .await
            .map_err(semantic_error);
        }
        let catalog = self.catalog(headers).await?;
        let assets = catalog["assets"]
            .as_array()
            .ok_or(ApiError::Unavailable("Invalid asset catalog."))?;
        if let Some(path) = asset {
            return assets
                .iter()
                .find(|asset| asset["asset_path"].as_str() == Some(path))
                .cloned()
                .ok_or(ApiError::NotFound("Asset not found or accessible."));
        }
        let assets: Vec<_> = assets
            .iter()
            .map(semantics_service::summarize_asset)
            .collect();
        Ok(serde_json::json!({"assets":assets,"revision":catalog["revision"]}))
    }

    pub async fn catalog(&self, headers: &HeaderMap) -> Result<Value, ApiError> {
        self.call(headers, "/v1/catalog", None).await
    }
    pub async fn invoke(
        &self,
        headers: &HeaderMap,
        input: &Value,
        targets: Router,
    ) -> Result<Value, ApiError> {
        let prepared = self
            .call(
                headers,
                "/v1/invocations/resolve",
                Some(
                    &serde_json::json!({"asset_path":input["asset_path"],"params":input["params"]}),
                ),
            )
            .await?;
        let target = url::Url::parse(prepared["url"].as_str().unwrap_or(""))
            .map_err(|_| ApiError::Invalid("Invalid API target.".into()))?;
        if prepared["kind"] != "http"
            || target.origin()
                != url::Url::parse(&self.application_origin())
                    .map_err(|_| ApiError::Unavailable("Invalid application origin."))?
                    .origin()
        {
            return Err(ApiError::Forbidden(
                "This page can call registered application APIs.",
            ));
        }
        let method = Method::from_bytes(prepared["method"].as_str().unwrap_or("GET").as_bytes())
            .map_err(|_| ApiError::Invalid("Invalid API method.".into()))?;
        // Dispatch through the same protected business router used by public ATS requests.
        // Page publication and invocation routes are excluded from this target router.
        let uri = &target[url::Position::BeforePath..url::Position::AfterQuery];
        let mut request = Request::builder().method(method).uri(uri);
        for name in ["cookie", "authorization", "origin"] {
            if let Some(value) = headers.get(name) {
                request = request.header(name, value)
            }
        }
        let body = if prepared["body"].is_null() {
            Body::empty()
        } else {
            request = request.header("content-type", "application/json");
            Body::from(prepared["body"].to_string())
        };
        let request = request
            .body(body)
            .map_err(|_| ApiError::Invalid("Invalid page API request.".into()))?;
        let response = crate::telemetry::step("ats.pages.invoke.dispatch", async {
            targets.oneshot(request).await
        })
        .await
        .unwrap_or_else(|never| match never {});
        let (parts, body) = response.into_parts();
        let status = parts.status;
        let bytes = to_bytes(body, 32 * 1024 * 1024)
            .await
            .map_err(|_| ApiError::Unavailable("Invalid page API response."))?;
        let data: Value = serde_json::from_slice(&bytes)
            .map_err(|_| ApiError::Unavailable("Invalid page API response."))?;
        if !status.is_success() {
            return Err(ApiError::Invalid(
                data["message"]
                    .as_str()
                    .unwrap_or("The API call failed.")
                    .into(),
            ));
        }
        Ok(serde_json::json!({"data":data}))
    }
    pub async fn page_access(
        &self,
        headers: &HeaderMap,
        uri: &str,
        verified: Option<(auth::UserId, &auth::AssetAccess)>,
    ) -> Result<Value, ApiError> {
        if let (Some(service), Some((actor, access))) = (&self.embedded, verified) {
            let result = crate::telemetry::step(
                "ats.semantics.access.page",
                service.page_access(self.access_principal(actor, access), uri),
            )
            .await
            .map_err(semantic_error)?;
            return Ok(
                serde_json::json!({"uri":uri,"allowed":result.allowed,"navigationKeys":result.navigation_keys}),
            );
        }
        let allowed = self.check_access(headers, "PAGE", uri, verified).await?;
        Ok(serde_json::json!({"uri":uri,"allowed":allowed}))
    }

    fn access_principal(
        &self,
        actor: auth::UserId,
        access: &auth::AssetAccess,
    ) -> semantics_service::Principal {
        semantics_service::Principal {
            sub: actor.to_string(),
            iss: self.application_origin(),
            aud: Value::Null,
            exp: 0,
            scope: if access.can_query {
                "assets:read assets:invoke".into()
            } else {
                String::new()
            },
            assets: access.prefixes.clone(),
        }
    }

    pub(crate) async fn allowed_reads(
        &self,
        headers: &HeaderMap,
        actor: auth::UserId,
        access: &auth::AssetAccess,
        paths: &[&str],
    ) -> Result<Vec<bool>, ApiError> {
        if let Some(service) = &self.embedded {
            return service
                .allowed_reads(self.access_principal(actor, access), paths)
                .await
                .map_err(semantic_error);
        }
        let mut allowed = Vec::with_capacity(paths.len());
        for path in paths {
            allowed.push(
                self.check_access(headers, "GET", path, Some((actor, access)))
                    .await?,
            );
        }
        Ok(allowed)
    }

    pub async fn check_access(
        &self,
        headers: &HeaderMap,
        method: &str,
        uri: &str,
        verified: Option<(crate::auth::UserId, &crate::auth::AssetAccess)>,
    ) -> Result<bool, ApiError> {
        if self.auth.is_none()
            || (self.embedded.is_none()
                && std::env::var("ATS_SEMANTIC_ACCESS").as_deref() != Ok("1"))
        {
            return Ok(true);
        }
        if let Some(service) = &self.embedded {
            let (actor, access) =
                verified.ok_or(ApiError::Unauthorized("Sign in to access this resource."))?;
            let principal = self.access_principal(actor, access);
            return crate::telemetry::step(
                if method == "PAGE" {
                    "ats.semantics.access.page"
                } else {
                    "ats.semantics.access.api"
                },
                service.allows(principal, method, uri),
            )
            .await
            .map_err(semantic_error);
        }
        let decision = self
            .call(
                headers,
                "/v1/access/check",
                Some(&serde_json::json!({
                    "target":"recruitment", "method":method, "uri":uri
                })),
            )
            .await?;
        decision["allowed"]
            .as_bool()
            .ok_or(ApiError::Unavailable("Invalid permission response."))
    }
    pub async fn sql_catalog(
        &self,
        headers: &HeaderMap,
    ) -> Result<(semantic_query::Catalog, Value), ApiError> {
        let response = self.call(headers, "/v1/catalog?type=table", None).await?;
        let paths: Vec<String> = response["assets"]
            .as_array()
            .ok_or(ApiError::Unavailable("Invalid table catalog."))?
            .iter()
            .filter_map(|v| v["asset_path"].as_str())
            .filter(|p| p.starts_with("users/"))
            .map(str::to_owned)
            .collect();
        let personal:std::collections::HashMap<String,(String,String)>=sqlx::query_as::<_,(String,String,String)>("SELECT asset_path,physical_schema,physical_table FROM user_tables WHERE asset_path=ANY($1) AND NOT importing AND pending_source IS NULL")
            .bind(paths).fetch_all(&self.pool).await?.into_iter().map(|(path,schema,table)|(path,(schema,table))).collect();
        let mut catalog = semantic_query::Catalog::new();
        for document in response["assets"]
            .as_array()
            .ok_or(ApiError::Unavailable("Invalid table catalog."))?
        {
            let binding = &document["invocation"];
            if binding["kind"] != "sql"
                || binding["target"] != "recruitment"
                || binding["source"] != "recruitment"
                || binding["endpoint"] != "/api/sql/query"
            {
                continue;
            }
            let text = |v: &Value| {
                v.as_str()
                    .map(str::to_owned)
                    .ok_or(ApiError::Unavailable("Invalid table definition."))
            };
            let path = text(&document["asset_path"])?;
            let (schema, table) = if path.starts_with("users/") {
                let Some(binding) = personal.get(&path) else {
                    continue;
                };
                binding.clone()
            } else {
                (text(&binding["schema"])?, text(&binding["table"])?)
            };
            let columns = document["columns"]
                .as_array()
                .ok_or(ApiError::Unavailable("Invalid table schema."))?
                .iter()
                .map(|c| text(&c["name"]))
                .collect::<Result<Vec<_>, _>>()?;
            let row_scope = document["row_sql"]
                .as_str()
                .map(|sql| semantic_query::RowScope::parse(sql, &columns))
                .transpose()
                .map_err(ApiError::Invalid)?;
            catalog.insert(
                path.clone(),
                semantic_query::Table {
                    asset_path: Some(path.clone()),
                    schema,
                    table,
                    columns,
                    row_scope,
                },
            );
            // One-time historical aliases come from authoritative metadata; data
            // permissions and physical bindings remain the canonical owner's.
            for alias in document["legacy_paths"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|v| v.as_str())
            {
                if let Some(binding) = catalog.get(&path).cloned() {
                    catalog.entry(alias.to_owned()).or_insert(binding);
                }
            }
        }
        Ok((catalog, response["sql_attributes"].clone()))
    }
}

fn semantic_error(error: semantics_service::ServiceError) -> ApiError {
    match error.0.as_u16() {
        400 => ApiError::Invalid(error.1),
        401 => ApiError::Unauthorized("Your session could not be verified."),
        403 => ApiError::Forbidden("This asset is not available to your account."),
        404 => ApiError::NotFound("Asset not found or not accessible."),
        _ => ApiError::Unavailable("Semantics could not complete this request."),
    }
}
