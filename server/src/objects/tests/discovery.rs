use super::{database, get, request, router};
use crate::auth::AssetAccess;
use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Method, Request},
};
use serde_json::{Value, json};
use sqlx::PgPool;
use tower::ServiceExt;

fn post(input: Value) -> Request<Body> {
    let mut req = request("unused", None);
    *req.uri_mut() = "/api/objects/search".parse().unwrap();
    *req.method_mut() = Method::POST;
    req.headers_mut()
        .insert("content-type", "application/json".parse().unwrap());
    *req.body_mut() = Body::from(input.to_string());
    req
}
async fn check(app: &Router, req: Request<Body>, expected: u16) -> Value {
    let r = app.clone().oneshot(req).await.unwrap();
    let status = r.status();
    let bytes = to_bytes(r.into_body(), 256 * 1024).await.unwrap();
    assert_eq!(status, expected, "{}", String::from_utf8_lossy(&bytes));
    serde_json::from_slice(&bytes).unwrap_or(Value::Null)
}
#[tokio::test]
async fn only_browser_and_bounded_input() {
    let app = router(PgPool::connect_lazy("postgres://127.0.0.1:1/unused").unwrap());
    for key in ["authorization", "x-message-test-contact"] {
        let mut req = post(json!({}));
        req.headers_mut().insert(key, "override".parse().unwrap());
        check(&app, req, 403).await;
    }
    for input in [json!({"scope":"unknown"}), json!({"actor":"u02"})] {
        check(&app, post(input), 422).await;
    }
    for input in [json!({"offset":20001}), json!({"q":"🙂".repeat(121)})] {
        check(&app, post(input), 400).await;
    }
    let mut limited = post(json!({}));
    limited.extensions_mut().insert(AssetAccess {
        prefixes: vec!["recruitment/api/docs".into()],
        can_query: true,
    });
    check(&app, limited, 403).await;
}
#[tokio::test]
#[ignore = "requires a disposable local PostgreSQL cluster"]
async fn authorized_cross_app_search() {
    database(exercise).await;
}

async fn exercise(pool: PgPool) {
    let app = router(pool.clone());
    sqlx::raw_sql(r#"
    INSERT INTO office_documents(owner_id,title,state,plain_text,updated_by)
        VALUES ('u02','Alpha %_ notes','secret','body match','u02'),
        ('u02','Alpha secret','secret','secret','u02');
    INSERT INTO office_document_members SELECT id,'u01','viewer' FROM office_documents WHERE title='Alpha %_ notes';
    INSERT INTO sheet_workbooks(owner_id,title,created_by_mutation,updated_by)
        VALUES ('u01','Alpha costs',gen_random_uuid(),'u01'), ('u02','Alpha secret',gen_random_uuid(),'u02');
    INSERT INTO sheet_tabs(workbook_id,ordinal,name) SELECT id,1,'Main' FROM sheet_workbooks;
    INSERT INTO calendar_events(id,organizer_id,title,description,time_zone,start_date,end_date,start_time,end_time,all_day,recurrence,color,availability)
        SELECT gen_random_uuid(),'u02',t,'secret','Asia/Shanghai','2026-12-26','2026-12-26','15:00','15:30',false,'none','blue','busy'
        FROM unnest(ARRAY['Alpha meet','Alpha secret']) t;
    INSERT INTO calendar_guests(event_id,user_id) SELECT id,'u01' FROM calendar_events WHERE title='Alpha meet';
    INSERT INTO message_rooms(kind,name,owner_id,create_key,last_seq)
        SELECT 'group',t,'u02',gen_random_uuid(),2 FROM unnest(ARRAY['Alpha group','Alpha secret']) t;
    INSERT INTO message_members(room_id,user_id) SELECT id,'u01' FROM message_rooms WHERE name='Alpha group';
    INSERT INTO message_members(room_id,user_id) SELECT id,'u02' FROM message_rooms;
    INSERT INTO message_items(room_id,seq,change_seq,sender_id,client_id,request_hash,body,identity)
        SELECT id,1,1,'u02',gen_random_uuid(),'hash',name||' text','self' FROM message_rooms;
    INSERT INTO talents(name,phone_e164,email,headline,company,location,experience_years,availability,resume)
        VALUES ('Alpha talent','secret','secret@test.invalid','','','',0,'open','{}');
    INSERT INTO jobs(title,owner_id,description) VALUES ('Alpha job','u01','secret'),('Alpha secret','u02','secret');
    INSERT INTO applications(talent_id,job_id) SELECT t.id,j.id FROM talents t CROSS JOIN jobs j;
    "#).execute(&pool).await.unwrap();
    let all = check(&app, post(json!({"q":"aLpHa"})), 200).await;
    assert!(!all.to_string().contains("secret"), "{all}");
    let rows = all["items"].as_array().unwrap();
    assert_eq!(rows.len(), 8, "{all}");
    for row in rows {
        let details = get(&app, row["path"].as_str().unwrap(), None, 200).await;
        assert_eq!(details["type"], row["type"]);
        if row["revision"].is_string() {
            assert_eq!(details["revision"], row["revision"]);
        }
    }
    for (scope, count) in [
        ("docs", 2),
        ("calendar", 1),
        ("messages", 2),
        ("ats", 3),
        ("people", 0),
    ] {
        let response = check(&app, post(json!({"q":"alpha","scope":scope})), 200).await;
        assert_eq!(
            response["items"].as_array().unwrap().len(),
            count,
            "{response}"
        );
    }
    for term in ["%_", "body match"] {
        let literal = check(&app, post(json!({"q":term})), 200).await;
        assert_eq!(literal["items"].as_array().unwrap().len(), 1);
        assert_eq!(literal["items"][0]["type"], "document");
    }
    let mut limited = post(json!({"q":"Alpha"}));
    limited.extensions_mut().insert(AssetAccess {
        prefixes: vec![
            "recruitment/api/docs".into(),
            "recruitment/api/objects/view".into(),
            "recruitment/api/sheets/list".into(),
        ],
        can_query: true,
    });
    let docs = check(&app, limited, 200).await;
    assert_eq!(docs["items"].as_array().unwrap().len(), 1);
    assert_eq!(docs["items"][0]["type"], "document");
    let page = check(&app, post(json!({"scope":"people"})), 200).await;
    assert_eq!(page["next"], 16);
    let next = check(&app, post(json!({"scope":"people","offset":16})), 200).await;
    assert!(next["next"].is_null());
    assert_eq!(next["items"].as_array().unwrap().len(), 5);
    let name = check(&app, post(json!({"q":"u03"})), 200).await;
    assert_eq!(name["items"][0]["path"], "sem://people/users/u03");
    sqlx::raw_sql("DELETE FROM office_document_members;DELETE FROM calendar_guests;DELETE FROM message_members WHERE user_id='u01';").execute(&pool).await.unwrap();
    let revoked = check(&app, post(json!({"q":"alpha"})), 200).await;
    assert_eq!(revoked["items"].as_array().unwrap().len(), 4, "{revoked}");
    for row in rows.iter().filter(|v| {
        v["type"] == "document"
            || v["type"] == "event"
            || v["type"] == "chat"
            || v["type"] == "message"
    }) {
        assert!(
            !app.clone()
                .oneshot(request(row["path"].as_str().unwrap(), None))
                .await
                .unwrap()
                .status()
                .is_success()
        );
    }
}
