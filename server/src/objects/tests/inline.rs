use super::{database, get, put, request, router};
use axum::{
    Router,
    body::{Body, to_bytes},
    http::Method,
};
use serde_json::{Value, json};
use tower::ServiceExt;
use uuid::Uuid;

async fn send(app: &Router, room: Uuid, input: &Value, expected: u16) -> Value {
    let mut req = request("unused", None);
    *req.uri_mut() = format!("/api/messages/{room}/send").parse().unwrap();
    *req.method_mut() = Method::POST;
    req.headers_mut()
        .insert("content-type", "application/json".parse().unwrap());
    *req.body_mut() = Body::from(input.to_string());
    let response = app.clone().oneshot(req).await.unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), 4096).await.unwrap();
    assert_eq!(status, expected, "{}", String::from_utf8_lossy(&bytes));
    serde_json::from_slice(&bytes).unwrap()
}

#[tokio::test]
#[ignore = "requires a disposable local PostgreSQL cluster with postgres access"]
async fn references_survive_retries_and_remain_scoped_to_their_label() {
    database(|pool| async move {
        let room: Uuid = sqlx::query_scalar(
            "INSERT INTO message_rooms(kind,name,owner_id,create_key)
             VALUES ('group','References','u01',gen_random_uuid()) RETURNING id",
        )
        .fetch_one(&pool)
        .await
        .unwrap();
        sqlx::query("INSERT INTO message_members(room_id,user_id) VALUES ($1,'u01'),($1,'u02')")
            .bind(room)
            .execute(&pool)
            .await
            .unwrap();
        let app = router(pool.clone());
        let address = "sem://people/users/u02";
        let mut input = json!({"clientId":Uuid::new_v4(),"identity":"self","body":"😀 @Ada!",
              "references":[{"start":2,"end":6,"path":address}]});
        let receipt = send(&app, room, &input, 200).await;
        assert_eq!(send(&app, room, &input, 200).await, receipt);
        let id = receipt["id"].as_str().unwrap();
        let message = format!("sem://messages/chats/{room}/messages/{id}");
        let full = get(&app, &message, None, 200).await;
        assert_eq!(full["references"], input["references"]);
        assert!(reference_text::render(&full).ends_with("😀 @Ada!"));
        assert!(!reference_text::render(&full).contains(address));
        assert!(
            reference_text::render_with(&full, "links".to_owned().try_into().unwrap())
                .contains(address)
        );
        for path in [
            format!("sem://messages/chats/{room}"),
            format!("sem://messages/chats/{room}/messages"),
            message.clone(),
        ] {
            for opts in [
                "format=text",
                "include=time",
                "include=links",
                "include=time,links",
            ] {
                let mut req = request(&path, None);
                *req.uri_mut() = format!("{}&{opts}", req.uri()).parse().unwrap();
                let response = app.clone().oneshot(req).await.unwrap();
                assert_eq!(response.status(), 200);
                let result: Value =
                    serde_json::from_slice(&to_bytes(response.into_body(), 256_000).await.unwrap())
                        .unwrap();
                let reading = result["reading"].as_str().unwrap();
                assert!(reading.starts_with(&path) && reading.contains("😀 @Ada!"));
                assert_eq!(reading.contains(" UTC"), opts.contains("time"));
                assert_eq!(reading.contains(address), opts.contains("links"));
            }
        }
        let selected = get(&app, &format!("{message}#text=2,6"), None, 200).await;
        assert_eq!(selected["text"], "@Ada");
        assert_eq!(selected["references"], input["references"]);
        assert!(
            get(&app, &format!("{message}#text=2,5"), None, 200)
                .await
                .get("references")
                .is_none()
        );

        // Same text, different object. A retry cannot silently retarget the link.
        input["references"][0]["path"] = json!("sem://people/users/u03");
        send(&app, room, &input, 409).await;
        input["clientId"] = json!(Uuid::new_v4());
        input["references"][0]["path"] = json!("https://example.test");
        send(&app, room, &input, 400).await;

        let endpoint = format!("/api/messages/{room}/items/{id}");
        put(
            &app,
            &endpoint,
            json!({"expectedRevision":1,"body":"😀 @Ada!"}),
        )
        .await;
        let plain = get(&app, &message, None, 200).await;
        assert_eq!(plain["text"], full["text"]);
        assert!(plain.get("references").is_none());
        put(
            &app,
            &endpoint,
            json!({"expectedRevision":2,"body":full["text"], "references":full["references"]}),
        )
        .await;
        put(
            &app,
            &endpoint,
            json!({"expectedRevision":3,"body":"", "remove":true}),
        )
        .await;
        let saved: (String, Value) =
            sqlx::query_as("SELECT body,object_refs FROM message_items WHERE room_id=$1")
                .bind(room)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(saved, (String::new(), json!([])));
    })
    .await;
}
