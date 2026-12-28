//! One execution path for every Skill CLI. Credentials never enter the Agent prompt or reply.
use crate::network::{self, RemoteFailure};
use crate::store::{Credential, Store};
use anyhow::{Context as _, Result, ensure};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::sync::{Mutex, mpsc, oneshot};
const PRODUCTION_ATS: &str = "https://recruitment.zhiyuanwangluo.online";
const LEGACY_SEMANTICS: &str = "https://semantics.zhiyuanwangluo.online";

pub fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .expect("clock")
        .as_secs()
}
pub fn random() -> Result<String> {
    let mut bytes = [0; 32];
    use ring::rand::SecureRandom;
    ring::rand::SystemRandom::new()
        .fill(&mut bytes)
        .map_err(|_| anyhow::anyhow!("Random generation failed"))?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}
pub struct PageCommand {
    pub request_id: String,
    pub request: Value,
    pub reply: oneshot::Sender<Value>,
}
#[derive(Clone, Default)]
pub struct Context {
    pub tab: Option<String>,
    pub user: Option<String>,
    pub thread: Option<String>,
    pub(crate) audit_id: Option<i64>,
}

struct OperationGuard<'a> {
    store: &'a Store,
    id: i64,
    started: Instant,
    finished: bool,
}
impl Drop for OperationGuard<'_> {
    fn drop(&mut self) {
        if !self.finished {
            let _ = self.store.finish_operation(
                self.id,
                "interrupted",
                self.started.elapsed().as_millis() as u64,
            );
        }
    }
}
pub struct Broker {
    pub origin: String,
    pub semantics: String,
    prefer_embedded: bool,
    semantics_origin: Mutex<Option<(Instant, String)>>,
    pub port: u16,
    pub store: Store,
    pub local_token: String,
    pub(crate) client: reqwest::Client,
    pub(crate) changes: crate::extensions::Changes,
    auth_lock: Mutex<()>,
    tabs: Mutex<HashMap<String, (String, mpsc::UnboundedSender<PageCommand>)>>,
    portable: Mutex<HashMap<String, (String, Option<String>)>>,
    pub shutdown: tokio::sync::broadcast::Sender<()>,
}
impl Broker {
    pub fn new(origin: String, port: u16) -> Result<Arc<Self>> {
        let store = Store::open(crate::runtime::home())?;
        let token = store.setting("local_token")?.unwrap_or(random()?);
        store.set("local_token", &token)?;
        let configured = std::env::var("ATS_SEMANTICS_ORIGIN").ok();
        let semantics = configured
            .clone()
            .or(store.setting("semantics_origin")?)
            .unwrap_or_else(|| LEGACY_SEMANTICS.into());
        let prefer_embedded =
            configured.is_none() && origin == PRODUCTION_ATS && semantics == LEGACY_SEMANTICS;
        store.set("semantics_origin", &semantics)?;
        store.set("web_origin", &origin)?;
        store.set("port", &port.to_string())?;
        Ok(Arc::new(Self {
            origin,
            semantics,
            prefer_embedded,
            semantics_origin: Mutex::new(None),
            port,
            store,
            local_token: token,
            client: crate::network::client()?,
            auth_lock: Mutex::new(()),
            tabs: Mutex::new(HashMap::new()),
            portable: Mutex::new(HashMap::new()),
            changes: tokio::sync::broadcast::channel(64).0,
            shutdown: tokio::sync::broadcast::channel(1).0,
        }))
    }
    pub async fn register(
        &self,
        id: String,
    ) -> Result<(String, String, mpsc::UnboundedReceiver<PageCommand>)> {
        let (tx, rx) = mpsc::unbounded_channel();
        let lease = random()?;
        self.tabs
            .lock()
            .await
            .insert(id.clone(), (lease.clone(), tx));
        Ok((id, lease, rx))
    }
    pub async fn unregister(&self, id: &str, lease: &str) {
        let mut tabs = self.tabs.lock().await;
        if tabs.get(id).is_some_and(|(current, _)| current == lease) {
            tabs.remove(id);
            self.portable.lock().await.remove(id);
        }
    }
    pub async fn portable_register(
        &self,
        id: String,
        asset: String,
        user: Option<String>,
    ) -> Result<(String, String, mpsc::UnboundedReceiver<PageCommand>)> {
        let context = Context {
            user: user.clone(),
            ..Default::default()
        };
        self.portable_resolution(&json!({"asset_path":asset,"params":{}}), &context)
            .await?;
        let result = self.register(id.clone()).await?;
        self.portable.lock().await.insert(id, (asset, user));
        Ok(result)
    }
    async fn portable_resolution(&self, action: &Value, context: &Context) -> Result<Value> {
        let token = self.token(context.user.as_deref(), false).await?;
        let response = network::send(
            self.client
                .post(format!("{}/api/pages/resolve", self.origin))
                .bearer_auth(token)
                .json(&json!({"asset_path":action["asset_path"],"params":action["params"]})),
            "page.resolve",
            &self.origin,
            true,
        )
        .await?;
        let status = response.status();
        let mut result: Value = response.json().await?;
        ensure!(
            status.is_success(),
            "{}",
            result["message"]
                .as_str()
                .unwrap_or("The published page is unavailable")
        );
        if action["open"] == true {
            result["method"] = json!("apply_params");
        }
        Ok(result)
    }
    pub(crate) async fn token(&self, user: Option<&str>, force_refresh: bool) -> Result<String> {
        let _lock = self.auth_lock.lock().await;
        if let Some(c) = self.store.credential(&self.origin, user)? {
            if !force_refresh && c.expires_at > now() + 30 {
                return Ok(c.access_token);
            }
            let response = network::send(
                self.client
                    .post(format!("{}/api/auth/agent/token", self.origin))
                    .json(&json!({"refreshToken":c.refresh_token})),
                "authorization.refresh",
                &self.origin,
                false,
            )
            .await?;
            let status = response.status();
            let value: Value = response.json().await.map_err(|_| {
                RemoteFailure::response("authorization.refresh", &self.origin, status)
            })?;
            if status.is_success() {
                let value: Credential = serde_json::from_value(value).map_err(|_| {
                    RemoteFailure::response("authorization.refresh", &self.origin, status)
                })?;
                ensure!(
                    value.user["id"] == c.user["id"],
                    "Refresh returned a different account"
                );
                self.store.save(&self.origin, &value)?;
                return Ok(value.access_token);
            }
            // A proxy/hosting block page is not proof that the user's grant expired.
            // Only the application's explicit rejection may discard the saved grant.
            if status != reqwest::StatusCode::UNAUTHORIZED
                || value["error"].as_str()
                    != Some("Authorization expired or invalid. Reconnect the local agent.")
            {
                return Err(
                    RemoteFailure::response("authorization.refresh", &self.origin, status).into(),
                );
            }
            self.store.remove(&self.origin, user)?;
        }
        let verifier = random()?;
        let state = random()?;
        let redirect = format!("http://127.0.0.1:{}/api/auth/callback", self.port);
        self.store.pending(&state, &verifier, &redirect, user)?;
        let mut authorize = url::Url::parse(&format!("{}/agent/connect", self.origin))?;
        authorize
            .query_pairs_mut()
            .append_pair("state", &state)
            .append_pair(
                "challenge",
                &URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes())),
            )
            .append_pair("redirect_uri", &redirect);
        let open = std::env::var("RECRUITMENT_BROWSER_COMMAND").unwrap_or_else(|_| {
            if cfg!(target_os = "macos") {
                "open".into()
            } else {
                "xdg-open".into()
            }
        });
        let status = tokio::process::Command::new(open)
            .arg(authorize.as_str())
            .status()
            .await
            .context("Open the application sign-in page")?;
        ensure!(status.success(), "Could not open the authorization page");
        for _ in 0..600 {
            if let Some(c) = self
                .store
                .credential(&self.origin, user)?
                .filter(|c| c.expires_at > now() + 30)
            {
                return Ok(c.access_token);
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
        anyhow::bail!(
            "Authorization was not completed. Connect the local agent in the application and retry."
        )
    }
    // An attachment URL is derived here from two validated identifiers. Neither
    // a model-supplied URL nor a redirect can receive the application token.
    pub(crate) async fn object_image(
        &self,
        user: &str,
        room: &str,
        item: &str,
        size: usize,
    ) -> Result<Vec<u8>> {
        let identifier = |value: &str| {
            value.len() == 36
                && value.bytes().enumerate().all(|(i, b)| {
                    if matches!(i, 8 | 13 | 18 | 23) {
                        b == b'-'
                    } else {
                        b.is_ascii_hexdigit()
                    }
                })
        };
        ensure!(
            identifier(room) && identifier(item) && size > 0 && size <= 8 * 1024 * 1024,
            "Invalid media reference or image size"
        );
        let url = format!(
            "{}/api/messages/{room}/items/{item}/file",
            self.origin.trim_end_matches('/')
        );
        let token = self.token(Some(user), false).await?;
        let mut response = network::send(
            self.client.get(url).bearer_auth(token),
            "application",
            &self.origin,
            true,
        )
        .await?;
        ensure!(
            response.status().is_success(),
            "The image is no longer available."
        );
        let mut bytes = Vec::with_capacity(size);
        while let Some(chunk) = response.chunk().await? {
            ensure!(
                bytes.len() + chunk.len() <= size,
                "The image changed while being read."
            );
            bytes.extend_from_slice(&chunk);
        }
        ensure!(bytes.len() == size, "The image download was incomplete.");
        Ok(bytes)
    }

    pub async fn callback(&self, state: &str, code: &str) -> Result<()> {
        let (verifier, redirect, expected) = self.store.consume(state)?;
        let request = self
            .client
            .post(format!("{}/api/auth/agent/token", self.origin))
            .json(&json!({"code":code,"verifier":verifier,"redirectUri":redirect}));
        let response =
            network::send(request, "authorization.exchange", &self.origin, false).await?;
        if !response.status().is_success() {
            return Err(RemoteFailure::response(
                "authorization.exchange",
                &self.origin,
                response.status(),
            )
            .into());
        }
        let credential: Credential = response.json().await?;
        if let Some(expected) = expected {
            ensure!(
                credential.user["id"].as_str() == Some(expected.as_str()),
                "A different application account was connected"
            )
        }
        self.store.save(&self.origin, &credential)
    }
    async fn semantic_origin(&self) -> String {
        if !self.prefer_embedded {
            return self.semantics.clone();
        }
        let mut cached = self.semantics_origin.lock().await;
        if let Some((observed, origin)) = &*cached
            && observed.elapsed() < Duration::from_secs(30)
        {
            return origin.clone();
        }
        let integrated = async {
            let response = self
                .client
                .get(format!("{}/v1/health", self.origin))
                .timeout(Duration::from_secs(2))
                .send()
                .await
                .ok()?
                .error_for_status()
                .ok()?;
            let health = response.json::<Value>().await.ok()?;
            (health["service"] == "semantics" && health["status"] == "ok").then_some(())
        }
        .await
        .is_some();
        let origin = if integrated {
            &self.origin
        } else {
            &self.semantics
        };
        *cached = Some((Instant::now(), origin.clone()));
        origin.clone()
    }

    async fn semantics(
        &self,
        path: &str,
        body: Option<&Value>,
        context: &Context,
    ) -> Result<Value> {
        let origin = crate::sql_trace::step("ats.daemon.sql.origin", async {
            Ok(self.semantic_origin().await)
        })
        .await?;
        for attempt in 0..2 {
            let token = self
                .measured(
                    context,
                    "auth",
                    self.token(context.user.as_deref(), attempt > 0),
                )
                .await?;
            let url = format!("{}/v1{path}", origin);
            let request = if let Some(body) = body {
                self.client.post(&url).json(body)
            } else {
                self.client.get(&url)
            };
            let (status, value) = self
                .measured(context, "semantics", async {
                    let response =
                        crate::sql_trace::step("ats.daemon.sql.semantics.headers", async {
                            network::send(
                                crate::sql_trace::propagate(request.bearer_auth(token)),
                                "semantics",
                                &origin,
                                true,
                            )
                            .await
                        })
                        .await?;
                    let status = response.status();
                    let value = crate::sql_trace::step("ats.daemon.sql.semantics.decode", async {
                        Ok(response
                            .json::<Value>()
                            .await
                            .map_err(|_| RemoteFailure::response("semantics", &origin, status))?)
                    })
                    .await?;
                    Ok((status, value))
                })
                .await?;
            if status == reqwest::StatusCode::UNAUTHORIZED && attempt == 0 {
                // Refresh the access token using the saved grant; do not erase a valid login.
                continue;
            }
            if status.is_server_error() || status == reqwest::StatusCode::TOO_MANY_REQUESTS {
                return Err(RemoteFailure::response("semantics", &origin, status).into());
            }
            ensure!(
                status.is_success(),
                "{}",
                value["error"]["message"]
                    .as_str()
                    .unwrap_or("Semantics request failed")
            );
            return Ok(value);
        }
        anyhow::bail!("Application authorization is unavailable")
    }
    async fn measured<T>(
        &self,
        context: &Context,
        stage: &str,
        work: impl std::future::Future<Output = Result<T>>,
    ) -> Result<T> {
        let started = Instant::now();
        let result = match stage {
            "auth" => crate::sql_trace::step("ats.daemon.sql.auth", work).await,
            "semantics" => crate::sql_trace::remote("ats.daemon.sql.semantics", work).await,
            "application" => crate::sql_trace::remote("ats.daemon.sql.application", work).await,
            _ => work.await,
        };
        if let Some(id) = context.audit_id {
            self.store
                .operation_stage(id, stage, started.elapsed().as_millis() as u64)?;
        }
        result
    }
    pub async fn execute(&self, mut action: Value, context: Context) -> Value {
        let trace = if action["operation"] == "action.sql" {
            action
                .as_object_mut()
                .and_then(|action| action.remove("_traceparent"))
                .and_then(|value| value.as_str().map(str::to_owned))
        } else {
            None
        };
        crate::sql_trace::operation(
            trace.as_deref(),
            self.execute_logged(action, context),
            |result| result["ok"] != true,
        )
        .await
    }

    async fn execute_logged(&self, action: Value, mut context: Context) -> Value {
        if action["operation"] == "runtime.ping" {
            return json!({"ok":true,"protocolVersion":2});
        }
        let id = match self.store.begin_operation(
            context.thread.as_deref(),
            context.tab.as_deref(),
            action["operation"].as_str().unwrap_or(""),
            action["asset_path"].as_str(),
            action["params"]["action"].as_str(),
        ) {
            Ok(id) => id,
            Err(_) => {
                return json!({"ok":false,"error":{"message":"The local execution journal is unavailable; no operation was started."}});
            }
        };
        context.audit_id = Some(id);
        let mut guard = OperationGuard {
            store: &self.store,
            id,
            started: Instant::now(),
            finished: false,
        };
        let result = match self.execute_inner(action, context).await {
            Ok(v) => v,
            Err(e) => {
                let error = e
                    .downcast_ref::<RemoteFailure>()
                    .map(RemoteFailure::json)
                    .unwrap_or_else(|| json!({"message":format!("{e:#}")}));
                json!({"ok":false,"runtime":{"status":"running","port":self.port},"error":error})
            }
        };
        let status = if result["ok"] == false {
            "failed"
        } else {
            "completed"
        };
        guard.finished = self
            .store
            .finish_operation(id, status, guard.started.elapsed().as_millis() as u64)
            .is_ok();
        result
    }
    async fn execute_inner(&self, action: Value, mut context: Context) -> Result<Value> {
        let op = action["operation"].as_str().unwrap_or("");
        if op == "runtime.ping" {
            return Ok(json!({"ok":true,"protocolVersion":2}));
        }
        if crate::extensions::route(&action) {
            return crate::extensions::execute(self, context.user.as_deref(), action).await;
        }
        if op == "builder.dependencies" {
            return crate::builder::dependencies(
                action["directory"]
                    .as_str()
                    .context("Supply a page project directory")?,
            )
            .await;
        }
        if op == "builder.verify-file" {
            return crate::builder::verify_file(&self.client, &self.origin, &action).await;
        }
        if op == "pages.list" {
            let pages = self.portable.lock().await;
            return Ok(
                json!({"ok":true,"instances":pages.iter().map(|(id,(asset,user))|json!({"instance_id":id,"asset_path":asset,"user_id":user})).collect::<Vec<_>>()}),
            );
        }
        if op == "action.page"
            && let Some(id) = action["instance_id"].as_str()
        {
            ensure!(
                context.tab.as_deref().is_none_or(|tab| tab == id),
                "An ATS conversation cannot switch its originating browser tab"
            );
            let (asset, user) =
                self.portable.lock().await.get(id).cloned().ok_or_else(|| {
                    anyhow::anyhow!("The requested page instance is disconnected")
                })?;
            ensure!(
                Some(asset.as_str()) == action["asset_path"].as_str(),
                "The instance belongs to a different page asset"
            );
            ensure!(
                context
                    .user
                    .as_ref()
                    .is_none_or(|current| Some(current) == user.as_ref()),
                "The page belongs to a different account"
            );
            context.tab = Some(id.into());
            context.user = user;
        }
        if op == "semantics.search" {
            let query = {
                let mut query = url::form_urlencoded::Serializer::new(String::new());
                query.append_pair("q", action["query"].as_str().unwrap_or(""));
                for key in ["kind", "mode"] {
                    if let Some(v) = action[key].as_str() {
                        query.append_pair(key, v);
                    }
                }
                query.finish()
            };
            return self
                .semantics(&format!("/search?{query}"), None, &context)
                .await;
        }
        if op == "semantics.view" {
            let query = {
                let mut query = url::form_urlencoded::Serializer::new(String::new());
                query.append_pair("asset_path", action["asset_path"].as_str().unwrap_or(""));
                for key in ["show", "type", "section"] {
                    if let Some(value) = action[key].as_str() {
                        query.append_pair(key, value);
                    }
                }
                query.finish()
            };
            return self
                .semantics(&format!("/view?{query}"), None, &context)
                .await;
        }
        let prepared = if op == "action.page"
            && action["asset_path"]
                .as_str()
                .is_some_and(|path| path.starts_with("users/"))
        {
            self.portable_resolution(&action, &context).await?
        } else if op == "action.sql" {
            self.semantics(
                "/invocations/sql",
                Some(&json!({"sql":action["sql"]})),
                &context,
            )
            .await?
        } else {
            ensure!(
                ["action.page", "action.function"].contains(&op),
                "Unknown Skill operation"
            );
            let request = resolution_request(&action, op)?;
            self.semantics("/invocations/resolve", Some(&request), &context)
                .await?
        };
        if op == "action.page" {
            ensure!(prepared["kind"] == "page", "The target is not a page asset");
            ensure!(
                prepared["target"]["origin"].as_str() == Some(self.origin.as_str()),
                "The target page belongs to a different application"
            );
            let id=context.tab.as_deref().ok_or_else(||anyhow::anyhow!("Page actions need their originating ATS tab or an explicit standalone runner --instance."))?;
            let mut sender = None;
            for _ in 0..50 {
                sender = self.tabs.lock().await.get(id).map(|(_, tx)| tx.clone());
                if sender.is_some() {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(200)).await;
            }
            let tx=sender.ok_or_else(||anyhow::anyhow!("The originating browser tab is disconnected. Reconnect that tab before retrying."))?;
            let public = prepared.get("public").cloned();
            let reading = prepared["method"] == "get_state";
            let (reply, response) = oneshot::channel();
            tx.send(PageCommand {
                request_id: random()?,
                request: prepared,
                reply,
            })
            .map_err(|_| anyhow::anyhow!("The browser tab disconnected"))?;
            let mut result = self
                .measured(&context, "browser", async {
                    Ok(tokio::time::timeout(Duration::from_secs(12), response)
                        .await
                        .context(
                            "The target page did not respond; read its state before retrying",
                        )??)
                })
                .await?;
            if let Some(public) = public {
                let observed_section = reading
                    .then(|| result["view"].clone())
                    .filter(Value::is_string);
                if let Some(object) = result.as_object_mut() {
                    object.remove("view");
                    object.remove("action");
                }
                if !public["section"].is_null() {
                    result["section"] =
                        observed_section.unwrap_or_else(|| public["section"].clone());
                }
                if public["form"].is_string() && result["phase"] == "executed" {
                    result["action"] = json!("save");
                }
            }
            return Ok(result);
        }
        ensure!(
            prepared["kind"] == "http",
            "The target is not an HTTP invocation"
        );
        let url = url::Url::parse(prepared["url"].as_str().unwrap_or(""))?;
        ensure!(
            url.origin() == url::Url::parse(&self.origin)?.origin(),
            "Invocation target is not authorized for this application credential"
        );
        let method =
            reqwest::Method::from_bytes(prepared["method"].as_str().unwrap_or("GET").as_bytes())?;
        let token = self
            .measured(&context, "auth", self.token(context.user.as_deref(), false))
            .await?;
        let replay_read = matches!(method, reqwest::Method::GET | reqwest::Method::HEAD);
        let local_clock = matches!(url.path(), "/api/objects/view" | "/api/calendar/free-slots");
        let mut request = self.client.request(method, url).bearer_auth(token);
        if local_clock && let Ok(zone) = iana_time_zone::get_timezone() {
            request = request.header("X-Client-Time-Zone", zone);
        }
        if !prepared["body"].is_null() {
            request = request.json(&prepared["body"])
        }
        self.measured(&context, "application", async {
            let mut response =
                crate::sql_trace::step("ats.daemon.sql.application.headers", async {
                    network::send(
                        crate::sql_trace::propagate(request),
                        "application",
                        &self.origin,
                        replay_read,
                    )
                    .await
                })
                .await?;
            let status = response.status();
            let value = crate::sql_trace::step("ats.daemon.sql.application.decode", async {
                let mut bytes = Vec::new();
                while let Some(chunk) = response.chunk().await? {
                    ensure!(
                        bytes.len() + chunk.len() <= 1024 * 1024,
                        "API response exceeds 1 MiB; narrow the request"
                    );
                    bytes.extend_from_slice(&chunk);
                }
                Ok(serde_json::from_slice::<Value>(&bytes)
                    .unwrap_or_else(|_| json!(String::from_utf8_lossy(&bytes))))
            })
            .await?;
            let mut result =
                json!({"ok":status.is_success(),"status":status.as_u16(),"data":value});
            if op == "action.sql" {
                result["assets"] = prepared["assets"].clone();
            } else {
                result["asset_path"] = action["asset_path"].clone();
            }
            Ok(result)
        })
        .await
    }
}

// `view` is a page selector, never a reserved business API parameter.
fn resolution_request(action: &Value, operation: &str) -> Result<Value> {
    let page = operation == "action.page";
    ensure!(
        action["params"].is_object() || (page && action["params"].is_null()),
        "Parameters must be an object"
    );
    let mut params = action["params"].as_object().cloned().unwrap_or_default();
    let view = if page { params.remove("view") } else { None };
    Ok(
        json!({"asset_path":action["asset_path"],"params":params,"view":view,"operation":if page && action["params"].is_null() && action["open"] != true {"get_state"}else{"apply_params"}}),
    )
}
#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        Router,
        http::StatusCode,
        response::IntoResponse,
        routing::{get, post},
    };
    use std::sync::atomic::{AtomicUsize, Ordering};

    fn test_broker(origin: &str, home: &std::path::Path) -> Broker {
        Broker {
            origin: origin.into(),
            semantics: origin.into(),
            prefer_embedded: false,
            semantics_origin: Mutex::new(None),
            port: 4184,
            store: Store::open(home).unwrap(),
            local_token: "test-local".into(),
            client: network::client().unwrap(),
            auth_lock: Mutex::new(()),
            tabs: Mutex::new(HashMap::new()),
            portable: Mutex::new(HashMap::new()),
            changes: tokio::sync::broadcast::channel(64).0,
            shutdown: tokio::sync::broadcast::channel(1).0,
        }
    }
    fn temporary_home() -> std::path::PathBuf {
        std::env::temp_dir().join(format!(
            "recruitment-auth-test-{}-{}",
            std::process::id(),
            random().unwrap()
        ))
    }
    #[tokio::test]
    async fn selects_embedded_semantics_only_with_the_service_health_contract() {
        let ready = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let state = ready.clone();
        let router = Router::new().route(
            "/v1/health",
            get(move || {
                let active = state.load(Ordering::SeqCst);
                async move {
                    if active {
                        axum::Json(json!({"service":"semantics","status":"ok"})).into_response()
                    } else {
                        axum::response::Html("<html>ATS</html>").into_response()
                    }
                }
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let task = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let home = temporary_home();
        let mut broker = test_broker(&origin, &home);
        broker.prefer_embedded = true;
        broker.semantics = LEGACY_SEMANTICS.into();
        assert_eq!(broker.semantic_origin().await, LEGACY_SEMANTICS);
        ready.store(true, Ordering::SeqCst);
        *broker.semantics_origin.lock().await = None;
        assert_eq!(broker.semantic_origin().await, origin);
        task.abort();
        drop(broker);
        std::fs::remove_dir_all(home).unwrap();
    }

    #[tokio::test]
    async fn remote_failure_or_proxy_block_retains_login_and_reports_runtime_running() {
        for (status, body) in [
            (StatusCode::SERVICE_UNAVAILABLE, "{\"error\":\"temporary\"}"),
            (StatusCode::FORBIDDEN, "<html>hosting block</html>"),
            (StatusCode::UNAUTHORIZED, "<html>proxy login</html>"),
            (StatusCode::OK, "not the authorization response"),
        ] {
            let calls = Arc::new(AtomicUsize::new(0));
            let counter = calls.clone();
            let router = Router::new().route(
                "/api/auth/agent/token",
                post(move || {
                    let counter = counter.clone();
                    async move {
                        counter.fetch_add(1, Ordering::SeqCst);
                        (status, body).into_response()
                    }
                }),
            );
            let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
            let origin = format!("http://{}", listener.local_addr().unwrap());
            let task = tokio::spawn(async move {
                axum::serve(listener, router).await.unwrap();
            });
            let home = temporary_home();
            let broker = test_broker(&origin, &home);
            let credential = Credential {
                access_token: "old-access".into(),
                refresh_token: "keep-refresh".into(),
                expires_at: 0,
                user: json!({"id":"user"}),
            };
            broker.store.save(&origin, &credential).unwrap();
            let result = broker
                .execute(
                    json!({"operation":"semantics.view","asset_path":"recruitment"}),
                    Context::default(),
                )
                .await;
            assert_eq!(result["ok"], false);
            assert_eq!(result["runtime"]["status"], "running");
            assert_eq!(result["error"]["stage"], "authorization.refresh");
            assert_eq!(
                broker
                    .store
                    .credential(&origin, None)
                    .unwrap()
                    .unwrap()
                    .refresh_token,
                "keep-refresh"
            );
            assert_eq!(calls.load(Ordering::SeqCst), 1);
            assert!(!result.to_string().contains("keep-refresh"));
            task.abort();
            drop(broker);
            std::fs::remove_dir_all(home).unwrap();
        }
    }
    #[tokio::test]
    async fn semantics_unauthorized_refreshes_saved_grant_without_forcing_browser_login() {
        let requests = Arc::new(AtomicUsize::new(0));
        let counter = requests.clone();
        let router=Router::new().route("/v1/view",get(|headers:axum::http::HeaderMap|async move{
            if headers.get("authorization").and_then(|v|v.to_str().ok())==Some("Bearer new-access") {
                (StatusCode::OK,axum::Json(json!({"asset_path":"recruitment","entities":[]})))
            } else {(StatusCode::UNAUTHORIZED,axum::Json(json!({"ok":false,"error":{"message":"expired access token"}})))}
        })).route("/api/auth/agent/token",post(move||{let counter=counter.clone();async move{
            counter.fetch_add(1,Ordering::SeqCst);axum::Json(json!({"accessToken":"new-access","refreshToken":"new-refresh","expiresAt":now()+600,"user":{"id":"user"}}))
        }}));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let task = tokio::spawn(async move {
            axum::serve(listener, router).await.unwrap();
        });
        let home = temporary_home();
        let broker = test_broker(&origin, &home);
        broker
            .store
            .save(
                &origin,
                &Credential {
                    access_token: "old-access".into(),
                    refresh_token: "old-refresh".into(),
                    expires_at: now() + 300,
                    user: json!({"id":"user"}),
                },
            )
            .unwrap();
        let result = broker
            .execute(
                json!({"operation":"semantics.view","asset_path":"recruitment"}),
                Context::default(),
            )
            .await;
        assert_eq!(result["asset_path"], "recruitment");
        assert_eq!(requests.load(Ordering::SeqCst), 1);
        assert_eq!(
            broker
                .store
                .credential(&origin, None)
                .unwrap()
                .unwrap()
                .refresh_token,
            "new-refresh"
        );
        task.abort();
        drop(broker);
        std::fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn dropped_operation_is_recorded_as_interrupted() {
        let home = std::env::temp_dir().join(format!(
            "ats-cancel-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let store = Store::open(&home).unwrap();
        let id = store
            .begin_operation(
                Some("thread"),
                Some("tab"),
                "action.page",
                Some("recruitment/talent/list"),
                None,
            )
            .unwrap();
        {
            let _pending = OperationGuard {
                store: &store,
                id,
                started: Instant::now(),
                finished: false,
            };
        }
        let db = rusqlite::Connection::open(home.join("runtime.sqlite3")).unwrap();
        let status: String = db
            .query_row(
                "SELECT status FROM operation_audit WHERE id=?1",
                [id],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(status, "interrupted");
        drop(db);
        drop(store);
        std::fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn page_selectors_do_not_consume_api_arguments() {
        let action = json!({"asset_path":"application/asset","params":{"view":"full","q":"test"}});
        let api = resolution_request(&action, "action.function").unwrap();
        assert_eq!(api["params"]["view"], "full");
        assert!(api["view"].is_null());
        let page = resolution_request(&action, "action.page").unwrap();
        assert_eq!(page["view"], "full");
        assert!(page["params"].get("view").is_none());
        assert!(resolution_request(&json!({"params":[]}), "action.function").is_err());
        assert!(resolution_request(&json!({"params":null}), "action.page").is_ok());
    }
}
