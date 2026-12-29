use super::{database, request, router};
use crate::auth::AssetAccess;
use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Method, Request},
};
use serde_json::{Value, json};
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

fn post(input: Value) -> Request<Body> {
    let mut req = request("unused", None);
    *req.uri_mut() = "/api/objects/resolve".parse().unwrap();
    *req.method_mut() = Method::POST;
    req.headers_mut()
        .insert("content-type", "application/json".parse().unwrap());
    *req.body_mut() = Body::from(input.to_string());
    req
}

async fn resolve(app: &Router, refs: Vec<Value>, expected: u16) -> Value {
    let response = app
        .clone()
        .oneshot(post(json!({"references":refs})))
        .await
        .unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), 256 * 1024).await.unwrap();
    assert_eq!(status, expected, "{}", String::from_utf8_lossy(&bytes));
    let value: Value = serde_json::from_slice(&bytes).unwrap();
    if expected != 200 {
        assert!(value.get("objects").is_none());
    }
    value
}

#[tokio::test]
async fn rejects_commands_actors_cursors_and_non_browser_credentials() {
    let app = router(PgPool::connect_lazy("postgres://127.0.0.1:1/unused").unwrap());
    let path = "sem://people/users/u01";
    let reference = json!({"path":path});
    resolve(&app, vec![], 400).await;
    resolve(&app, vec![reference.clone(); 17], 400).await;
    for field in ["actor", "headers", "cursor", "command", "permission"] {
        let mut item = reference.clone();
        item[field] = json!("ignored");
        let req = post(json!({"references":[item]}));
        assert_eq!(app.clone().oneshot(req).await.unwrap().status(), 422);
    }
    for include in ["time,secret", "time,time", "time,links,"] {
        let req = post(json!({"references":[{"path":path,"include":include}]}));
        assert_eq!(app.clone().oneshot(req).await.unwrap().status(), 422);
    }
    for extra in [
        "include=definition",
        "include=time,secret",
        "format=html",
        "include=meta,meta",
    ] {
        let mut req = request(path, None);
        *req.uri_mut() = format!("{}&{extra}", req.uri()).parse().unwrap();
        assert_eq!(app.clone().oneshot(req).await.unwrap().status(), 400);
    }
    let mut bearer = post(json!({"references":[reference]}));
    bearer
        .headers_mut()
        .insert("authorization", "Bearer invalid".parse().unwrap());
    assert_eq!(app.clone().oneshot(bearer).await.unwrap().status(), 403);
    let mut restricted = post(json!({"references":[reference]}));
    restricted.extensions_mut().insert(AssetAccess {
        prefixes: vec!["recruitment/api/people/profile".into()],
        can_query: true,
    });
    assert_eq!(app.clone().oneshot(restricted).await.unwrap().status(), 403);
    resolve(
        &app,
        vec![json!({"path":"sem://assets/recruitment/tables/talent"})],
        400,
    )
    .await;
    let too_large = post(json!({"references":[{"path":"x".repeat(16384)}]}));
    assert_eq!(app.oneshot(too_large).await.unwrap().status(), 413);
}

#[tokio::test]
#[ignore = "requires a disposable PostgreSQL cluster"]
async fn authorized_ordered_previews_fail_atomically() {
    database(exercise).await;
}

async fn exercise(pool: PgPool) {
    let app = router(pool.clone());
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO office_documents(owner_id,title,state,plain_text,updated_by)
        VALUES ('u01','Notes','binary','选区内容','u01') RETURNING id",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    let selected = json!({"path":format!("sem://docs/documents/{id}#text=0,2"),"revision":"1"});
    let person = json!({"path":"sem://people/users/u02"});
    let page = resolve(
        &app,
        vec![selected.clone(), person.clone(), selected.clone()],
        200,
    )
    .await;
    assert_eq!(page["objects"][0]["text"], "选区");
    assert_eq!(page["objects"][1]["displayName"], "User 2");
    assert_eq!(page["objects"][0], page["objects"][2]);
    assert!(page.get("readings").is_none());
    let mut req = post(json!({"references":[selected,person,selected]}));
    req.headers_mut()
        .insert("x-reference-text", "1".parse().unwrap());
    let response = app.clone().oneshot(req).await.unwrap();
    assert_eq!(response.status(), 200);
    let body: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 256_000).await.unwrap()).unwrap();
    assert_eq!(body["objects"], page["objects"]);
    assert_eq!(
        body["readings"][0],
        format!("sem://docs/documents/{id}#text=0,2\nNotes\n选区")
    );
    assert_eq!(body["readings"][0], body["readings"][2]);
    assert!(!body["readings"].to_string().contains("内容"));
    assert!(body["readings"][1].as_str().unwrap().contains("User 2"));
    // Several readings of the same authorized selection share a page, not flags.
    let path = selected["path"].as_str().unwrap();
    let response = app
        .clone()
        .oneshot(post(json!({"references":[selected,
        {"path":path,"revision":"1","include":"time,meta"},
        {"path":path,"revision":"1","include":"links"}]})))
        .await
        .unwrap();
    assert_eq!(response.status(), 200);
    let projected: Value =
        serde_json::from_slice(&to_bytes(response.into_body(), 256_000).await.unwrap()).unwrap();
    assert_eq!(projected["readings"][0], body["readings"][0]);
    assert_eq!(projected["objects"][1], projected["objects"][0]);
    let timed = projected["readings"][1].as_str().unwrap();
    assert!(timed.contains(" UTC") && timed.contains("revision  1"));
    assert!(!projected["readings"][2].as_str().unwrap().contains(" UTC"));
    assert!(!projected["readings"].to_string().contains("内容"));
    for (options, i) in [
        ("format=text", 0),
        ("include=time%2Cmeta", 1),
        ("format=text&include=links", 2),
    ] {
        let mut req = request(path, None);
        *req.uri_mut() = format!("{}&{options}", req.uri()).parse().unwrap();
        let response = app.clone().oneshot(req).await.unwrap();
        assert_eq!(response.status(), 200);
        let result: Value =
            serde_json::from_slice(&to_bytes(response.into_body(), 256_000).await.unwrap())
                .unwrap();
        assert_eq!(result["type"], "reading");
        assert_eq!(result["reading"], projected["readings"][i]);
        assert!(result.get("text").is_none());
    }
    let mut mixed = post(json!({"references":[person,selected]}));
    mixed
        .headers_mut()
        .insert("x-reference-text", "1".parse().unwrap());
    mixed.extensions_mut().insert(AssetAccess {
        prefixes: vec![
            "recruitment/api/objects/view".into(),
            "recruitment/api/docs/get".into(),
        ],
        can_query: true,
    });
    assert_eq!(app.clone().oneshot(mixed).await.unwrap().status(), 403);
    let missing = json!({"path":"sem://people/users/unknown"});
    resolve(&app, vec![person.clone(), missing], 404).await;
    sqlx::query("UPDATE office_documents SET revision=2,plain_text='x' WHERE id=$1")
        .bind(id)
        .execute(&pool)
        .await
        .unwrap();
    resolve(&app, vec![person.clone(), selected], 409).await;
    assert_eq!(
        resolve(&app, vec![person; 16], 200).await["objects"]
            .as_array()
            .unwrap()
            .len(),
        16
    );
    // Dense cells should page by encoded size without breaking a multi-object query.
    let book: Uuid = sqlx::query_scalar(
        "INSERT INTO sheet_workbooks(owner_id,title,created_by_mutation,updated_by)
        VALUES ('u01','Book',gen_random_uuid(),'u01') RETURNING id",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    let tab: Uuid = sqlx::query_scalar(
        "INSERT INTO sheet_tabs(workbook_id,ordinal,name) VALUES ($1,1,'Main') RETURNING id",
    )
    .bind(book)
    .fetch_one(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO sheet_cells(workbook_id,tab_id,row_idx,col_idx,input,revision)
        SELECT $1,$2,n,1,repeat('🙂',256),1 FROM generate_series(1,100) n",
    )
    .bind(book)
    .bind(tab)
    .execute(&pool)
    .await
    .unwrap();
    let dense = json!({"path":format!("sem://sheets/workbooks/{book}/tabs/{tab}/ranges/A1-A100")});
    let dense_batch = resolve(&app, vec![dense; 16], 200).await;
    let first = &dense_batch["objects"][0];
    assert!(first["cells"].as_array().unwrap().len() < 100);
    assert!(first["next"].is_string());
    assert_eq!(first["complete"], false);
    assert_eq!(first, &dense_batch["objects"][15]);
    let second = super::get(
        &app,
        first["path"].as_str().unwrap(),
        first["next"].as_str(),
        200,
    )
    .await;
    let n = first["cells"].as_array().unwrap().len();
    assert_eq!(second["offset"], n);
    assert_eq!(second["cells"][0]["address"], format!("A{}", n + 1));
    // A distant point on a second tab cannot be discovered by guessing A1:Z100.
    let extra: Uuid = sqlx::query_scalar(
        "INSERT INTO sheet_tabs(workbook_id,ordinal,name) VALUES ($1,2,'Extra') RETURNING id",
    )
    .bind(book)
    .fetch_one(&pool)
    .await
    .unwrap();
    sqlx::query(
        r#"INSERT INTO sheet_cells(workbook_id,tab_id,row_idx,col_idx,input,style,revision) VALUES
        ($1,$2,100000,1024,'=SUM(Main!A1,7790)','{"format":"currency"}',2),
        ($1,$2,1,1,'','{"bold":true}',2),
        ($1,$2,3,1,repeat('😺',1001),'{}',2)"#,
    )
    .bind(book)
    .bind(extra)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query("UPDATE sheet_workbooks SET revision=2 WHERE id=$1")
        .bind(book)
        .execute(&pool)
        .await
        .unwrap();
    let root = format!("sem://sheets/workbooks/{book}");
    let tab2 = format!("{root}/tabs/{extra}");
    let mixed = resolve(
        &app,
        vec![
            json!({"path":root}),
            json!({"path":tab2}),
            json!({"path":format!("sem://docs/documents/{id}")}),
        ],
        200,
    )
    .await;
    let tabs = &mixed["objects"][0]["tabs"];
    assert_eq!(tabs[1]["usedRange"], "A3:AMJ100000");
    let data = &mixed["objects"][1];
    assert_eq!(data["cellCount"], 2);
    assert_eq!(data["cells"][1]["address"], "AMJ100000");
    assert_eq!(data["cells"][1]["display"], "$7,790.00");
    assert_eq!(data["complete"], false);
    let text_path = data["cells"][0]["links"]["input"].as_str().unwrap();
    let chunk = super::get(&app, text_path, None, 200).await;
    assert_eq!(chunk["text"], "😺".repeat(1000));
    let tail = super::get(&app, text_path, chunk["next"].as_str(), 200).await;
    assert_eq!(tail["text"], "😺");
    assert!(tail["next"].is_null());
    let isolated = super::get(&app, &format!("{tab2}/ranges/AMJ100000"), None, 200).await;
    assert_eq!(isolated["complete"], true);
    assert_eq!(isolated["cells"][0]["display"], "$7,790.00");
    let empty = super::get(&app, &format!("{tab2}/ranges/A1"), None, 200).await;
    assert_eq!(empty["complete"], true);
    assert!(empty["usedRange"].is_null());
}
