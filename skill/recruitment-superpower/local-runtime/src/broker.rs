//! One execution path for every Skill CLI. Credentials never enter the Agent prompt or reply.
use crate::store::{Credential, Store};
use anyhow::{Context as _, Result, ensure};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{collections::HashMap, sync::Arc, time::Duration};
use tokio::sync::{Mutex, mpsc, oneshot};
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
}
pub struct Broker {
    pub origin: String,
    pub semantics: String,
    pub port: u16,
    pub store: Store,
    pub local_token: String,
    client: reqwest::Client,
    auth_lock: Mutex<()>,
    tabs: Mutex<HashMap<String, (String, mpsc::UnboundedSender<PageCommand>)>>,
    pub shutdown: tokio::sync::broadcast::Sender<()>,
}
impl Broker {
    pub fn new(origin: String, port: u16) -> Result<Arc<Self>> {
        let store = Store::open(crate::runtime::home())?;
        let token = store.setting("local_token")?.unwrap_or(random()?);
        store.set("local_token", &token)?;
        let semantics = std::env::var("ATS_SEMANTICS_ORIGIN")
            .ok()
            .or(store.setting("semantics_origin")?)
            .unwrap_or_else(|| "https://semantics.zhiyuanwangluo.online".into());
        store.set("semantics_origin", &semantics)?;
        store.set("web_origin", &origin)?;
        store.set("port", &port.to_string())?;
        Ok(Arc::new(Self {
            origin,
            semantics,
            port,
            store,
            local_token: token,
            client: reqwest::Client::builder()
                .timeout(Duration::from_secs(25))
                .redirect(reqwest::redirect::Policy::none())
                .build()?,
            auth_lock: Mutex::new(()),
            tabs: Mutex::new(HashMap::new()),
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
        }
    }
    async fn token(&self, user: Option<&str>) -> Result<String> {
        let _lock = self.auth_lock.lock().await;
        if let Some(c) = self.store.credential(&self.origin, user)? {
            if c.expires_at > now() + 30 {
                return Ok(c.access_token);
            }
            let response=self.client.post(format!("{}/api/auth/agent/token",self.origin))
                .json(&json!({"refreshToken":c.refresh_token})).send().await
                .context("The application authorization service is unavailable; credentials were retained")?;
            if response.status().is_success() {
                let value: Credential = response.json().await?;
                ensure!(
                    value.user["id"] == c.user["id"],
                    "Refresh returned a different account"
                );
                self.store.save(&self.origin, &value)?;
                return Ok(value.access_token);
            }
            ensure!(
                [401, 403].contains(&response.status().as_u16()),
                "The application authorization service is unavailable; credentials were retained"
            );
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
    pub async fn callback(&self, state: &str, code: &str) -> Result<()> {
        let (verifier, redirect, expected) = self.store.consume(state)?;
        let response = self
            .client
            .post(format!("{}/api/auth/agent/token", self.origin))
            .json(&json!({"code":code,"verifier":verifier,"redirectUri":redirect}))
            .send()
            .await?
            .error_for_status()?;
        let credential: Credential = response.json().await?;
        if let Some(expected) = expected {
            ensure!(
                credential.user["id"].as_str() == Some(expected.as_str()),
                "A different application account was connected"
            )
        }
        self.store.save(&self.origin, &credential)
    }
    async fn semantics(
        &self,
        path: &str,
        body: Option<&Value>,
        context: &Context,
    ) -> Result<Value> {
        for attempt in 0..2 {
            let token = self.token(context.user.as_deref()).await?;
            let url = format!("{}/v1{path}", self.semantics);
            let request = if let Some(body) = body {
                self.client.post(&url).json(body)
            } else {
                self.client.get(&url)
            };
            let response = request.bearer_auth(token).send().await?;
            if response.status() == reqwest::StatusCode::UNAUTHORIZED && attempt == 0 {
                self.store.remove(&self.origin, context.user.as_deref())?;
                continue;
            }
            let status = response.status();
            let value: Value = response.json().await?;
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
    pub async fn execute(&self, action: Value, context: Context) -> Value {
        match self.execute_inner(action, context).await {
            Ok(v) => v,
            Err(e) => json!({"ok":false,"error":{"message":format!("{e:#}")}}),
        }
    }
    async fn execute_inner(&self, action: Value, context: Context) -> Result<Value> {
        let op = action["operation"].as_str().unwrap_or("");
        if op == "runtime.ping" {
            return Ok(json!({"ok":true,"protocolVersion":2}));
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
            let query = url::form_urlencoded::Serializer::new(String::new())
                .append_pair("asset_path", action["asset_path"].as_str().unwrap_or(""))
                .finish();
            return self
                .semantics(&format!("/view?{query}"), None, &context)
                .await;
        }
        let prepared = if op == "action.sql" {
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
            let id=context.tab.as_deref().ok_or_else(||anyhow::anyhow!("Page actions need the tab connection of an ATS chat. Open the application and run this action in its assistant."))?;
            let mut sender = None;
            for _ in 0..50 {
                sender = self.tabs.lock().await.get(id).map(|(_, tx)| tx.clone());
                if sender.is_some() {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(200)).await;
            }
            let tx=sender.ok_or_else(||anyhow::anyhow!("The originating browser tab is disconnected. Reconnect that tab before retrying."))?;
            let (reply, response) = oneshot::channel();
            tx.send(PageCommand {
                request_id: random()?,
                request: prepared,
                reply,
            })
            .map_err(|_| anyhow::anyhow!("The browser tab disconnected"))?;
            return Ok(tokio::time::timeout(Duration::from_secs(12), response)
                .await
                .context("The target page did not respond; read its state before retrying")??);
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
        let token = self.token(context.user.as_deref()).await?;
        let mut request = self.client.request(method, url).bearer_auth(token);
        if !prepared["body"].is_null() {
            request = request.json(&prepared["body"])
        }
        let mut response = request.send().await?;
        let status = response.status();
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await? {
            ensure!(
                bytes.len() + chunk.len() <= 1024 * 1024,
                "API response exceeds 1 MiB; narrow the request"
            );
            bytes.extend_from_slice(&chunk);
        }
        let value = serde_json::from_slice::<Value>(&bytes)
            .unwrap_or_else(|_| json!(String::from_utf8_lossy(&bytes)));
        let mut result = json!({"ok":status.is_success(),"status":status.as_u16(),"data":value});
        if op == "action.sql" {
            result["assets"] = prepared["assets"].clone();
        } else {
            result["asset_path"] = action["asset_path"].clone();
        }
        Ok(result)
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
        json!({"asset_path":action["asset_path"],"params":params,"view":view,"operation":if page && action["params"].is_null(){"get_state"}else{"apply_params"}}),
    )
}
#[cfg(test)]
mod tests {
    use super::*;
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
