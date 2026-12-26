use super::api;
use crate::{
    assets::{self, Assets},
    auth::{AssetAccess, UserId},
    realtime,
};
use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Request, StatusCode},
    middleware,
};
use serde_json::{Value, json};
use sqlx::{PgPool, postgres::PgConnectOptions};
use tower::ServiceExt;
use uuid::Uuid;

mod applications;

const ROOM: &str = "407c78de-21ff-4828-8458-01d74815501e";
const ITEM: &str = "82b1df7e-929d-4135-b2cc-807edb57504e";

fn router(pool: PgPool) -> Router {
    let state = Assets::new(pool, None).unwrap();
    Router::new()
        .nest("/api/objects", api::routes(state.clone()))
        .route_layer(middleware::from_fn(realtime::require_actor))
        .route_layer(middleware::from_fn_with_state(state, assets::enforce))
}

fn request(path: &str, cursor: Option<&str>) -> Request<Body> {
    let mut params = url::form_urlencoded::Serializer::new(String::new());
    params.append_pair("path", path);
    if let Some(cursor) = cursor {
        params.append_pair("cursor", cursor);
    }
    let mut req = Request::get(format!("/api/objects/view?{}", params.finish()))
        .body(Body::empty())
        .unwrap();
    req.extensions_mut()
        .insert("u01".parse::<UserId>().unwrap());
    req.extensions_mut().insert(AssetAccess {
        prefixes: vec!["recruitment".into()],
        can_query: true,
    });
    req
}

#[tokio::test]
async fn rejects_nonlocal_paths_invalid_ranges_and_missing_grants_before_reading() {
    // A lazy pool makes any accidental attempt to query data fail the test.
    let app = router(PgPool::connect_lazy("postgres://127.0.0.1:1/unused").unwrap());
    let chat = format!("sem://messages/chats/{ROOM}");
    let item = format!("{chat}/messages/{ITEM}");
    for path in [
        "http://localhost/".to_owned(),
        "sem://assets/recruitment/api/messages/history".into(),
        format!("sem://messages@localhost/chats/{ROOM}"),
        format!("{chat}/../members"),
        format!("{chat}/messages/{}", ITEM.replace('-', "")),
        format!("{chat}/members#text=0,1"),
        format!("{chat}%2Fmessages"),
        format!("{item}/attachment#text=0,1"),
        format!("{item}#text=0,0"),
        format!("{item}#text=8,3"),
        format!("{item}#text=-1,1"),
        format!("{item}#text=0,2#text=0,8"),
        format!("{item}#text=0,16001"),
        format!("{item}?url=https://example.org"),
    ] {
        assert_eq!(
            app.clone()
                .oneshot(request(&path, None))
                .await
                .unwrap()
                .status(),
            StatusCode::BAD_REQUEST,
            "{path}"
        );
    }
    let mut anonymous = request(&chat, None);
    anonymous.extensions_mut().remove::<UserId>();
    assert_eq!(
        app.clone().oneshot(anonymous).await.unwrap().status(),
        StatusCode::UNAUTHORIZED
    );
    for (prefix, can_query) in [
        ("recruitment/api/objects/view", true),
        ("recruitment/api/messages/history", true),
        ("recruitment", false),
    ] {
        let mut restricted = request(&chat, None);
        restricted.extensions_mut().insert(AssetAccess {
            prefixes: vec![prefix.into()],
            can_query,
        });
        assert_eq!(
            app.clone().oneshot(restricted).await.unwrap().status(),
            StatusCode::FORBIDDEN
        );
    }
    let mut projected = request(&chat, None);
    projected
        .headers_mut()
        .insert("x-message-test-contact", "u02".parse().unwrap());
    assert_eq!(
        app.oneshot(projected).await.unwrap().status(),
        StatusCode::FORBIDDEN
    );
}

async fn get(app: &Router, path: &str, cursor: Option<&str>, status: u16) -> Value {
    let response = app.clone().oneshot(request(path, cursor)).await.unwrap();
    let actual = response.status();
    let bytes = to_bytes(response.into_body(), 256_000).await.unwrap();
    assert_eq!(
        actual,
        status,
        "{path}: {}",
        String::from_utf8_lossy(&bytes)
    );
    serde_json::from_slice(&bytes).unwrap()
}

#[tokio::test]
#[ignore = "requires a disposable local PostgreSQL cluster with postgres access"]
async fn history() {
    database(exercise).await;
}

// ATS_OBJECT_TEST_SOCKET=/tmp/my-empty-cluster cargo test -p ats-server objects::tests -- --include-ignored
async fn database<F: Future<Output = ()> + Send + 'static>(run: fn(PgPool) -> F) {
    let socket = std::env::var("ATS_OBJECT_TEST_SOCKET").unwrap();
    assert!(std::path::Path::new(&socket).join(".s.PGSQL.5432").exists());
    let options = PgConnectOptions::new()
        .socket(socket)
        .port(5432)
        .username("postgres");
    let admin = PgPool::connect_with(options.clone().database("postgres"))
        .await
        .unwrap();
    let name = format!("objects_{}", Uuid::new_v4().simple());
    sqlx::query(&format!("CREATE DATABASE {name}"))
        .execute(&admin)
        .await
        .unwrap();
    let pool = PgPool::connect_with(options.database(&name)).await.unwrap();
    let test_pool = pool.clone();
    let test = tokio::spawn(async move {
        sqlx::migrate!().run(&test_pool).await.unwrap();
        sqlx::query("INSERT INTO auth_users(id,issuer,subject,email,display_name)
            SELECT 'u'||lpad(n::text,2,'0'),'test',n::text,n||'@test.invalid','User '||n FROM generate_series(1,21) n")
            .execute(&test_pool).await.unwrap();
        run(test_pool).await
    }).await;
    pool.close().await;
    // An error response can leave a rollback queued in the pool while the
    // test finishes. Only disconnect sessions in this freshly created DB.
    sqlx::query(&format!("DROP DATABASE {name} WITH (FORCE)"))
        .execute(&admin)
        .await
        .unwrap();
    test.unwrap();
}

async fn exercise(pool: PgPool) {
    let room = Uuid::parse_str(ROOM).unwrap();
    let item = Uuid::parse_str(ITEM).unwrap();
    sqlx::query(
        "INSERT INTO message_rooms(id,kind,name,owner_id,create_key,last_seq)
        VALUES ($1,'group','Fixture','u01',gen_random_uuid(),27)",
    )
    .bind(room)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO message_members(room_id,user_id) SELECT $1,id FROM auth_users")
        .bind(room)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO message_items(id,room_id,seq,change_seq,sender_id,client_id,request_hash,body,identity,agent,thread_id)
        SELECT CASE WHEN n=27 THEN $2 ELSE gen_random_uuid() END,$1,n,n,'u01',gen_random_uuid(),'x',
        CASE WHEN n=27 THEN '一'||repeat('🙂',1000)||'好尾' ELSE n::text END,'self','codex','session-private'
        FROM generate_series(1,27) n").bind(room).bind(item).execute(&pool).await.unwrap();
    sqlx::query("INSERT INTO message_files VALUES ($1,'photo.png','secret')")
        .bind(item)
        .execute(&pool)
        .await
        .unwrap();
    let app = router(pool.clone());
    let chat = format!("sem://messages/chats/{ROOM}");
    let messages = format!("{chat}/messages");
    let members = format!("{chat}/members");
    let message = format!("{messages}/{ITEM}");
    let file = format!("{message}/attachment");
    let other: Uuid = sqlx::query_scalar(
        "INSERT INTO message_rooms(kind,name,owner_id,create_key,direct_key)
         VALUES ('direct','','u01',gen_random_uuid(),'u01:u02') RETURNING id",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO message_members(room_id,user_id) VALUES ($1,'u01'),($1,'u02')")
        .bind(other)
        .execute(&pool)
        .await
        .unwrap();
    let direct = format!("sem://messages/chats/{other}");
    let empty = get(&app, &direct, None, 200).await;
    assert_eq!(empty["name"], "User 2");
    assert_eq!(empty["items"], json!([]));
    assert_eq!(empty["next"], Value::Null);
    // Membership in both rooms must never let one room resolve another's item.
    get(&app, &format!("{direct}/messages/{ITEM}"), None, 404).await;
    get(
        &app,
        &format!("{direct}/messages/{ITEM}/attachment"),
        None,
        404,
    )
    .await;
    let mut outsider = request(&file, None);
    outsider
        .extensions_mut()
        .insert("outsider".parse::<UserId>().unwrap());
    assert_eq!(
        app.clone().oneshot(outsider).await.unwrap().status(),
        StatusCode::NOT_FOUND
    );
    let first = get(&app, &chat, None, 200).await;
    assert_eq!(first["items"].as_array().unwrap().len(), 5);
    assert_eq!(first["items"][0]["seq"], 23);
    assert_eq!(first["next"], "23");
    assert_eq!(first["memberCount"], 21);
    assert_eq!(
        first["links"],
        json!({"chat":chat,"messages":messages,"members":members})
    );
    assert_eq!(first["items"][4]["attachment"]["path"], file);
    assert_eq!(first["items"][4]["truncated"], true);
    assert_eq!(
        first["items"][4]["text"].as_str().unwrap().chars().count(),
        200
    );
    assert!(!first.to_string().contains("session-private"));
    let second = get(&app, &messages, first["next"].as_str(), 200).await;
    assert_eq!(second["items"].as_array().unwrap().len(), 20);
    assert_eq!(second["items"][19]["seq"], 22);
    assert_eq!(second["next"], "3");
    let last = get(&app, &messages, second["next"].as_str(), 200).await;
    assert_eq!(last["items"].as_array().unwrap().len(), 2);
    assert_eq!(last["next"], Value::Null);
    get(&app, &messages, Some("0"), 400).await;
    get(&app, &messages, Some("9223372036854775808"), 400).await;
    let again = get(&app, &chat, first["next"].as_str(), 200).await;
    assert_eq!(again["items"][0]["seq"], 18);
    let roster = get(&app, &members, None, 200).await;
    assert_eq!(roster["items"].as_array().unwrap().len(), 20);
    assert_eq!(
        get(&app, &members, roster["next"].as_str(), 200).await["items"],
        json!([{"id":"u21","displayName":"User 21"}])
    );
    let selected = format!("{message}#text=1,1002");
    let full = get(&app, &message, None, 200).await;
    assert_eq!(full["start"], 0);
    assert_eq!(full["end"], 1000);
    assert_eq!(
        get(&app, &message, full["next"].as_str(), 200).await["text"],
        "🙂好尾"
    );
    let part = get(&app, &selected, None, 200).await;
    assert_eq!(part["path"], selected);
    assert_eq!(part["text"], "🙂".repeat(1000));
    assert_eq!(part["end"], 1001);
    assert!(
        part.get("body").is_none()
            && part.get("threadId").is_none()
            && part.get("clientId").is_none()
    );
    let rest = get(&app, &selected, part["next"].as_str(), 200).await;
    assert_eq!(rest["text"], "好");
    assert_eq!(rest["next"], Value::Null);
    get(&app, &message, part["next"].as_str(), 409).await;
    get(&app, &format!("{message}#text=1,1004"), None, 400).await;
    let attachment = get(&app, &file, None, 200).await;
    assert_eq!(
        attachment["downloadPath"],
        format!("/api/messages/{room}/items/{item}/file")
    );
    assert_eq!(attachment["size"], 6);
    assert!(attachment.get("content").is_none() && !attachment.to_string().contains("secret"));
    get(&app, &file, Some("1"), 400).await;
    sqlx::query("UPDATE message_items SET revision=revision+1 WHERE id=$1")
        .bind(item)
        .execute(&pool)
        .await
        .unwrap();
    get(&app, &selected, part["next"].as_str(), 409).await;
    sqlx::query("UPDATE message_items SET removed=true WHERE id=$1")
        .bind(item)
        .execute(&pool)
        .await
        .unwrap();
    get(&app, &message, None, 404).await;
    get(&app, &file, None, 404).await;
    let recalled = &get(&app, &chat, None, 200).await["items"][4];
    assert_eq!(recalled["text"], "");
    assert_eq!(recalled["attachment"], Value::Null);
    sqlx::query("UPDATE message_rooms SET members_revision=members_revision+1 WHERE id=$1")
        .bind(room)
        .execute(&pool)
        .await
        .unwrap();
    get(&app, &members, roster["next"].as_str(), 409).await;
    let read: i64 = sqlx::query_scalar(
        "DELETE FROM message_members WHERE room_id=$1 AND user_id='u01' RETURNING read_seq",
    )
    .bind(room)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(read, 0);
    get(&app, &chat, None, 404).await;
    get(&app, &messages, first["next"].as_str(), 404).await;
    get(&app, &members, roster["next"].as_str(), 404).await;
}
