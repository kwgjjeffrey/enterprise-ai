//! Transactional invalidations, not a second store. A single PG listener per
//! process fans out only to connected recipients. Every read still goes through
//! the resource ACL. On any gap, tell clients to reconcile against the database.
use crate::auth::{Auth, UserId};
use crate::http::ApiError;
use axum::{
    Extension, Router,
    extract::{
        Request, State, WebSocketUpgrade,
        ws::{Message, WebSocket},
    },
    http::HeaderMap,
    middleware::Next,
    response::Response,
    routing::get,
};
use serde::{Deserialize, Serialize};
use sqlx::{PgConnection, postgres::PgListener};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{
    sync::broadcast,
    time::{interval, sleep, timeout},
};
use uuid::Uuid;

const CHANNEL: &str = "enterprise_changes";
const RESET: &str = r#"{"topic":"sync"}"#;

#[derive(Deserialize, Serialize)]
struct Change<'a> {
    topic: &'a str,
    id: Uuid,
    users: Vec<UserId>,
}

/// Call with the writer's open transaction. PostgreSQL delivers NOTIFY only
/// after commit, and discards duplicates within the same transaction. Bound the
/// wire size even for 48-character identities (the PG payload limit is 8 KiB).
pub async fn notify(
    conn: &mut PgConnection,
    topic: &'static str,
    id: Uuid,
    users: &[UserId],
) -> sqlx::Result<()> {
    if users.is_empty() {
        return Ok(());
    }
    let chunks: Vec<_> = users
        .chunks(128)
        .map(|batch| {
            serde_json::to_string(&Change {
                topic,
                id,
                users: batch.to_vec(),
            })
            .expect("change events have only string fields")
        })
        .collect();
    sqlx::query("SELECT pg_notify($1, payload) FROM unnest($2::text[]) AS payload")
        .bind(CHANNEL)
        .bind(chunks)
        .execute(conn)
        .await?;
    Ok(())
}

#[derive(Clone, Default)]
struct Hub(Arc<Mutex<HashMap<UserId, broadcast::Sender<Arc<str>>>>>);

struct Subscription {
    hub: Hub,
    actor: UserId,
    rx: Option<broadcast::Receiver<Arc<str>>>,
}

impl Drop for Subscription {
    fn drop(&mut self) {
        let mut channels = self.hub.0.lock().unwrap();
        // Close this receiver inside the same critical section as the count.
        // Otherwise two simultaneous tab closures can both observe count=2.
        drop(self.rx.take());
        if channels
            .get(&self.actor)
            .is_some_and(|tx| tx.receiver_count() == 0)
        {
            channels.remove(&self.actor);
        }
    }
}

impl Hub {
    fn subscribe(&self, actor: UserId) -> Subscription {
        let mut channels = self.0.lock().unwrap();
        let rx = channels
            .entry(actor)
            .or_insert_with(|| broadcast::channel(128).0)
            .subscribe();
        Subscription {
            hub: self.clone(),
            actor,
            rx: Some(rx),
        }
    }

    fn dispatch(&self, event: Change<'_>) {
        let packet: Arc<str> = serde_json::json!({"topic":event.topic, "id":event.id})
            .to_string()
            .into();
        let channels = self.0.lock().unwrap();
        if event.topic == "people" && event.users.is_empty() && event.id.is_nil() {
            for tx in channels.values() {
                let _ = tx.send(packet.clone());
            }
            return;
        }
        for id in event.users {
            if let Some(tx) = channels.get(&id) {
                let _ = tx.send(packet.clone());
            }
        }
    }

    fn reset(&self) {
        for tx in self.0.lock().unwrap().values() {
            let _ = tx.send(RESET.into());
        }
    }
    async fn listen(&self, url: &str) -> sqlx::Result<()> {
        let mut listener = PgListener::connect(url).await?;
        listener.listen(CHANNEL).await?;
        self.reset();
        loop {
            match listener.try_recv().await? {
                Some(notification) => {
                    if let Ok(change) = serde_json::from_str(notification.payload()) {
                        self.dispatch(change);
                    }
                }
                None => self.reset(),
            }
        }
    }
}

pub fn routes(database_url: &str, auth: Option<Auth>) -> Router {
    let Some(auth) = auth else {
        return Router::new();
    };
    let hub = Hub::default();
    let state = (auth, hub.clone());
    let url = database_url.to_owned();
    tokio::spawn(async move {
        loop {
            if hub.listen(&url).await.is_err() {
                eprintln!("Office change stream interrupted. Retrying.");
                hub.reset();
                sleep(Duration::from_secs(3)).await;
            }
        }
    });
    Router::new()
        .route("/events", get(upgrade))
        .with_state(state)
}

/// Office records always require an actor, including on local installations
/// where anonymous browsing of the legacy recruiting demo is enabled.
pub async fn require_actor(request: Request, next: Next) -> Result<Response, ApiError> {
    if request.extensions().get::<UserId>().is_none() {
        return Err(ApiError::Unauthorized("Sign in to open this application."));
    }
    Ok(next.run(request).await)
}

async fn upgrade(
    State((auth, hub)): State<(Auth, Hub)>,
    Extension(actor): Extension<UserId>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Result<Response, ApiError> {
    // Exact browser origin and the same session cookie as normal reads. Do
    // not transport tokens in a URL or let a client specify its own recipient.
    if !crate::auth::browser_socket(&auth, &headers, actor).await {
        return Err(ApiError::Forbidden("Open the stream from this workspace."));
    }
    Ok(ws
        .max_frame_size(512)
        .max_message_size(512)
        .on_upgrade(move |socket| serve(socket, hub.subscribe(actor), auth, headers)))
}

async fn serve(mut socket: WebSocket, mut sub: Subscription, auth: Auth, headers: HeaderMap) {
    let mut tick = interval(Duration::from_secs(20));
    tick.tick().await;
    let mut responded = true;
    let rx = sub.rx.as_mut().expect("open subscription");
    if socket.send(Message::Text(RESET.into())).await.is_err() {
        return;
    }
    loop {
        let frame = tokio::select! {
            packet = rx.recv() => match packet {
                Ok(text) => Message::Text(text.to_string().into()),
                Err(broadcast::error::RecvError::Lagged(_)) => Message::Text(RESET.into()),
                Err(broadcast::error::RecvError::Closed) => break,
            },
            _ = tick.tick() => {
                if !responded || !crate::auth::browser_socket(&auth, &headers, sub.actor).await { break; }
                responded = false;
                Message::Ping(Default::default())
            }
            incoming = socket.recv() => match incoming {
                Some(Ok(Message::Pong(_))) => { responded = true; continue; }
                Some(Ok(Message::Ping(_))) => continue,
                _ => break,
            },
        };
        if !matches!(
            timeout(Duration::from_secs(5), socket.send(frame)).await,
            Ok(Ok(()))
        ) {
            break;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn recipients_and_cleanup_are_per_user_not_per_tab() {
        let hub = Hub::default();
        let alice = "alice".parse().unwrap();
        let mut tab = hub.subscribe(alice);
        let mut second = hub.subscribe(alice);
        let mut other = hub.subscribe("other".parse().unwrap());
        hub.dispatch(Change {
            topic: "messages",
            id: Uuid::nil(),
            users: vec![alice],
        });
        assert!(other.rx.as_mut().unwrap().try_recv().is_err());
        assert_eq!(
            tab.rx.as_mut().unwrap().try_recv().unwrap(),
            second.rx.as_mut().unwrap().try_recv().unwrap()
        );
        drop(tab);
        assert_eq!(hub.0.lock().unwrap().len(), 2);
        drop(second);
        drop(other);
        assert!(hub.0.lock().unwrap().is_empty());
    }
}
