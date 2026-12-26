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
    let mut mixed = post(json!({"references":[person,selected]}));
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
    // Repeated addresses are read once but every serialized copy counts.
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
    resolve(&app, vec![dense; 3], 400).await;
}
