use super::{
    model::Role,
    service::{Video, now},
};
use axum::extract::ws::{Message, WebSocket};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    sync::{
        Mutex,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};
use tokio::sync::mpsc;
use uuid::Uuid;

struct Client {
    id: u64,
    client_id: Uuid,
    tx: mpsc::Sender<Value>,
}
type Participants = [Option<Client>; 2];
#[derive(Default)]
pub struct Hub {
    rooms: Mutex<HashMap<Uuid, Participants>>,
    next: AtomicU64,
}
impl Hub {
    fn join(
        &self,
        room: Uuid,
        role: Role,
        client_id: Uuid,
        tx: mpsc::Sender<Value>,
    ) -> Option<u64> {
        let mut rooms = self.rooms.lock().unwrap();
        let peers = rooms.entry(room).or_default();
        if peers[role.index()]
            .as_ref()
            .is_some_and(|p| !p.tx.is_closed() && p.client_id != client_id)
        {
            return None;
        }
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        peers[role.index()] = Some(Client { id, client_id, tx });
        if peers.iter().all(Option::is_some) {
            for p in peers.iter().flatten() {
                let _ = p.tx.try_send(json!({"type":"peer-ready"}));
            }
        }
        Some(id)
    }
    fn relay(&self, room: Uuid, role: Role, value: Value) {
        if let Some(other) = self
            .rooms
            .lock()
            .unwrap()
            .get(&room)
            .and_then(|p| p[1 - role.index()].as_ref())
        {
            let _ = other.tx.try_send(value);
        }
    }
    fn leave(&self, room: Uuid, role: Role, id: u64) {
        let mut rooms = self.rooms.lock().unwrap();
        if let Some(peers) = rooms.get_mut(&room) {
            if peers[role.index()].as_ref().is_some_and(|p| p.id == id) {
                peers[role.index()] = None;
                if let Some(other) = &peers[1 - role.index()] {
                    let _ = other.tx.try_send(json!({"type":"peer-left"}));
                }
            }
            if peers.iter().all(Option::is_none) {
                rooms.remove(&room);
            }
        }
    }
}
async fn send(socket: &mut WebSocket, value: Value) -> Result<(), axum::Error> {
    socket.send(Message::Text(value.to_string().into())).await
}
pub async fn serve(video: Video, room: Uuid, mut socket: WebSocket) {
    let admitted = async {
        let Some(Ok(Message::Text(text))) = socket.recv().await else {
            return None;
        };
        let message: Value = serde_json::from_str(&text).ok()?;
        if message.get("type")?.as_str()? != "authenticate" {
            return None;
        }
        let claims = video
            .verify(message.get("token")?.as_str()?, room, "signal")
            .ok()?;
        let client_id: Uuid = message.get("clientId")?.as_str()?.parse().ok()?;
        video.active(room).await.ok()?;
        Some((claims, client_id))
    };
    let Some((claims, client_id)) = tokio::time::timeout(Duration::from_secs(8), admitted)
        .await
        .ok()
        .flatten()
    else {
        let _ = send(
            &mut socket,
            json!({"type":"error","message":"Video access expired. Reload the page to rejoin."}),
        )
        .await;
        return;
    };
    let (tx, mut rx) = mpsc::channel(32);
    let Some(id) = video.0.hub.join(room, claims.role, client_id, tx) else {
        let _=send(&mut socket,json!({"type":"error","message":"You are already connected in another tab. Leave that call before joining here."})).await;
        return;
    };
    let mut heartbeat = tokio::time::interval(Duration::from_secs(25));
    let mut last_seen = tokio::time::Instant::now();
    let mut window = tokio::time::Instant::now();
    let mut messages = 0;
    loop {
        tokio::select! {
            outgoing=rx.recv()=>{
                let Some(value)=outgoing else{break;};
                if send(&mut socket,value).await.is_err(){break;}
            }
            incoming=socket.recv()=>{
                let Some(Ok(message))=incoming else{break;};
                last_seen=tokio::time::Instant::now();
                match message {
                    Message::Text(text)=>{
                        if window.elapsed()>Duration::from_secs(10){window=tokio::time::Instant::now();messages=0;}
                        messages+=1;if messages>250{break;}
                        let Ok(value)=serde_json::from_str::<Value>(&text) else{break;};
                        match value.get("type").and_then(Value::as_str) {
                            Some("description") if value["description"]["sdp"].is_string() && matches!(value["description"]["type"].as_str(),Some("offer"|"answer"))=>video.0.hub.relay(room,claims.role,value),
                            Some("candidate") if value["candidate"].is_object()=>video.0.hub.relay(room,claims.role,value),
                            Some("restart")=>video.0.hub.relay(room,claims.role,value),
                            _=>break,
                        }
                    }
                    Message::Close(_)=>break,
                    Message::Ping(bytes)=>{if socket.send(Message::Pong(bytes)).await.is_err(){break;}}
                    Message::Pong(_)=>{},
                    _=>break,
                }
            }
            _=heartbeat.tick()=>{
                // A transient database outage should not end an established media call.
                let ended=matches!(video.active(room).await,Err(super::service::Error(axum::http::StatusCode::NOT_FOUND,_)));
                if now()>=claims.exp || last_seen.elapsed()>Duration::from_secs(60) || ended{
                    let _=send(&mut socket,json!({"type":"error","message":"This interview has ended or access has expired."})).await;break;
                }
                if socket.send(Message::Ping(vec![].into())).await.is_err(){break;}
            }
        }
    }
    video.0.hub.leave(room, claims.role, id);
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn room_allows_one_of_each_role_and_releases_slots() {
        let hub = Hub::default();
        let room = Uuid::from_u128(1);
        let (tx, mut rx) = mpsc::channel(8);
        let host = hub
            .join(room, Role::Interviewer, Uuid::from_u128(10), tx)
            .unwrap();
        let (tx, _rx) = mpsc::channel(8);
        assert!(
            hub.join(room, Role::Interviewer, Uuid::from_u128(11), tx)
                .is_none()
        );
        let (tx, mut guest_rx) = mpsc::channel(8);
        let guest = hub
            .join(room, Role::Candidate, Uuid::from_u128(12), tx)
            .unwrap();
        assert_eq!(rx.try_recv().unwrap()["type"], "peer-ready");
        guest_rx.try_recv().unwrap();
        hub.relay(room, Role::Candidate, json!({"type":"restart"}));
        assert_eq!(rx.try_recv().unwrap()["type"], "restart");
        hub.leave(room, Role::Candidate, guest);
        assert_eq!(rx.try_recv().unwrap()["type"], "peer-left");
        hub.leave(room, Role::Interviewer, host);
        assert!(hub.rooms.lock().unwrap().is_empty());
    }
    #[test]
    fn reconnecting_client_replaces_only_its_own_socket() {
        let hub = Hub::default();
        let room = Uuid::from_u128(1);
        let client = Uuid::from_u128(2);
        let (tx, old_rx) = mpsc::channel(8);
        let old = hub.join(room, Role::Interviewer, client, tx).unwrap();
        let (tx, mut candidate) = mpsc::channel(8);
        let guest = hub
            .join(room, Role::Candidate, Uuid::from_u128(3), tx)
            .unwrap();
        candidate.try_recv().unwrap();
        let (tx, mut replacement) = mpsc::channel(8);
        let new = hub.join(room, Role::Interviewer, client, tx).unwrap();
        assert!(old_rx.is_closed());
        assert_eq!(replacement.try_recv().unwrap()["type"], "peer-ready");
        candidate.try_recv().unwrap();
        hub.leave(room, Role::Interviewer, old);
        assert!(candidate.try_recv().is_err());
        assert_eq!(
            hub.rooms.lock().unwrap()[&room][0].as_ref().unwrap().id,
            new
        );
        hub.leave(room, Role::Interviewer, new);
        assert_eq!(candidate.try_recv().unwrap()["type"], "peer-left");
        hub.leave(room, Role::Candidate, guest);
    }
}
