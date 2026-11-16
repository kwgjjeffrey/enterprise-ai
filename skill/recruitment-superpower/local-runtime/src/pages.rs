//! Browser-only page connection; the same broker messages without starting Codex/chat.
use axum::extract::ws::{Message, WebSocket};
use serde_json::{Value, json};
use std::{collections::HashMap, sync::Arc};
pub async fn run(
    mut socket: WebSocket,
    broker: Arc<crate::broker::Broker>,
    id: String,
    asset: String,
    user: Option<String>,
) {
    let Ok((id, lease, mut commands)) = broker.portable_register(id, asset, user).await else {
        let _ = socket.send(Message::Close(None)).await;
        return;
    };
    let mut replies = HashMap::new();
    if socket
        .send(Message::Text(
            json!({"type":"page.ready","instance_id":id})
                .to_string()
                .into(),
        ))
        .await
        .is_err()
    {
        broker.unregister(&id, &lease).await;
        return;
    }
    let mut shutdown = broker.shutdown.subscribe();
    loop {
        tokio::select! {
            _=shutdown.recv()=>break,
            Some(command)=commands.recv()=>{
                replies.retain(|_,reply:&mut tokio::sync::oneshot::Sender<Value>|!reply.is_closed());
                replies.insert(command.request_id.clone(),command.reply);
                let message=json!({"type":"page.invoke","requestId":command.request_id,"request":command.request});
                if socket.send(Message::Text(message.to_string().into())).await.is_err(){break}
            },
            message=socket.recv()=>match message{
                Some(Ok(Message::Text(text)))=>{if let Ok(value)=serde_json::from_str::<Value>(&text)&&value["type"]=="page.result"&&let Some(reply)=value["requestId"].as_str().and_then(|id|replies.remove(id)){let _=reply.send(value["result"].clone());}},
                Some(Ok(Message::Close(_)))|None|Some(Err(_))=>break,
                _=>{}
            }
        }
    }
    broker.unregister(&id, &lease).await;
}
