//! The browser proves its signed-in identity with a short, single-use ticket.
//! Only the handshake contacts the workspace. SQL, arguments and results stay local.
use super::{
    definition::Caller,
    registry::{Installed, key_for},
};
use crate::{AppState, broker::Broker};
use anyhow::{Context, Result, ensure};
use axum::{
    extract::{
        State,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{sync::Arc, time::Duration};
use tokio::sync::broadcast;

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Hello {
    user_id: String,
    ticket: String,
}
#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Binding {
    user_id: String,
    publisher: String,
    name: String,
    release_id: String,
    digest: String,
    asset_path: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Call {
    id: u32,
    operation: String,
    params: Value,
}

pub(crate) async fn connect(
    State(state): State<AppState>,
    headers: HeaderMap,
    upgrade: WebSocketUpgrade,
) -> Response {
    if !crate::accepts_origin(&headers, &state.origin) {
        return StatusCode::FORBIDDEN.into_response();
    }
    upgrade
        .max_message_size(64 * 1024)
        .on_upgrade(move |mut socket| async move {
            if let Err(err) = serve(&mut socket, state.broker).await {
                let _ = socket
                    .send(Message::Text(
                        json!({"type":"error","message":err.to_string()})
                            .to_string()
                            .into(),
                    ))
                    .await;
            }
            let _ = socket.send(Message::Close(None)).await;
        })
        .into_response()
}

async fn bind(socket: &mut WebSocket, broker: &Broker) -> Result<Binding> {
    let first = socket
        .recv()
        .await
        .context("Missing local access ticket")??;
    let hello: Hello = serde_json::from_slice(&first.into_data())?;
    ensure!(
        hello.ticket.len() == 64
            && broker
                .store
                .credential(&broker.origin, Some(&hello.user_id))?
                .is_some(),
        "Connect the current account to the shared daemon"
    );
    let token = broker.token(Some(&hello.user_id), false).await?;
    let request = broker
        .client
        .post(format!("{}/api/agent-apps/local-session", broker.origin))
        .bearer_auth(token)
        .json(&json!({"ticket":hello.ticket}));
    let response =
        crate::network::send(request, "page.local-session", &broker.origin, false).await?;
    ensure!(
        response.status().is_success(),
        "Page session expired. Reload and retry"
    );
    let binding: Binding = response.json().await?;
    ensure!(
        binding.user_id == hello.user_id,
        "Local access belongs to a different account"
    );
    Ok(binding)
}

impl Binding {
    fn key(&self, origin: &str) -> String {
        key_for(origin, &self.user_id, &self.publisher, &self.name)
    }
    fn open(&self, origin: &str) -> Result<Installed> {
        let app = Installed::open(
            &self.key(origin),
            origin,
            &self.user_id,
            Some(&self.release_id),
        )?;
        ensure!(
            app.receipt["digest"] == self.digest && app.receipt["assetPath"] == self.asset_path,
            "Install the matching Page and local extension"
        );
        Ok(app)
    }
}

async fn serve(socket: &mut WebSocket, broker: Arc<Broker>) -> Result<()> {
    let binding = tokio::time::timeout(Duration::from_secs(15), bind(socket, &broker))
        .await
        .context("Page authorization timed out")??;
    let key = binding.key(&broker.origin);
    binding.open(&broker.origin)?;
    let mut changes = broker.changes.subscribe();
    let mut stop = broker.shutdown.subscribe();
    let expires = tokio::time::sleep(Duration::from_secs(600));
    tokio::pin!(expires);
    socket
        .send(Message::Text(json!({"type":"ready"}).to_string().into()))
        .await?;
    loop {
        tokio::select! {
            _=stop.recv()=>break,
            _=&mut expires=>break,
            event=changes.recv()=>{
                match event{
                    Ok(changed) if changed!=key=>continue,
                    Err(broadcast::error::RecvError::Closed)=>break,
                    _=>socket.send(Message::Text(json!({"type":"changed"}).to_string().into())).await?,
                }
            }
            message=socket.recv()=>{
                let Some(Ok(message))=message else {break;};
                if matches!(message,Message::Close(_)){break;}
                let Message::Text(text)=message else{continue;};
                let call:Call=serde_json::from_str(&text)?;
                ensure!(broker.store.credential(&broker.origin,Some(&binding.user_id))?.is_some(),"Reconnect this account");
                let bound=binding.clone();
                let origin=broker.origin.clone();
                let result=tokio::task::spawn_blocking(move ||{
                    let app=bound.open(&origin)?;
                    app.database()?.invoke(&app.extension,app.release(),&call.operation,&call.params,Caller::Page)
                }).await?;
                let response=match result {
                    Ok(data)=>{
                        if data["changes"]!=0 {let _=broker.changes.send(key.clone());}
                        json!({"id":call.id,"data":data})
                    }
                    Err(error)=>json!({"id":call.id,"error":error.to_string()}),
                };
                socket.send(Message::Text(response.to_string().into())).await?;
            }
        }
    }
    Ok(())
}
