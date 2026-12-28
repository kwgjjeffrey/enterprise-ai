use super::{at_revision, database, get, request, router};
use crate::{auth::AssetAccess, objects::model::Target};
use serde_json::{Value, json};
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

#[tokio::test]
async fn enforces_the_original_get_for_each_application() {
    let app = router(PgPool::connect_lazy("postgres://127.0.0.1:1/unused").unwrap());
    let id = Uuid::new_v4();
    let tab = Uuid::new_v4();
    for (path, asset, route) in [
        (
            format!("docs/documents/{id}#text=1,2"),
            "docs/get",
            format!("docs/{id}"),
        ),
        (
            format!("sheets/workbooks/{id}"),
            "sheets/get",
            format!("sheets/{id}"),
        ),
        (
            format!("sheets/workbooks/{id}/tabs/{tab}/ranges/A1-B3"),
            "sheets/range",
            format!("sheets/{id}/range"),
        ),
        (
            format!("calendar/events/{id}"),
            "calendar/detail",
            format!("calendar/events/{id}"),
        ),
        (
            "calendar/users/u02".into(),
            "calendar/availability",
            "calendar/availability".into(),
        ),
        (
            format!("ats/candidates/{id}"),
            "talent/get",
            format!("talent/{id}"),
        ),
    ] {
        let path = format!("sem://{path}");
        let target = Target::parse(&path).unwrap();
        assert_eq!(
            target.resource(),
            (
                format!("recruitment/api/{asset}").as_str(),
                format!("/api/{route}")
            )
        );
        let mut req = request(&path, None);
        req.extensions_mut().insert(AssetAccess {
            prefixes: vec![
                "recruitment/api/objects/view".into(),
                "recruitment/api/messages/history".into(),
            ],
            can_query: true,
        });
        assert_eq!(app.clone().oneshot(req).await.unwrap().status(), 403);
    }
    for illegal in [
        format!("docs/documents/{id}#text=5,3"),
        format!("docs/documents/{id}?url=https://external.test"),
        format!("ats/candidates/{id}/resume"),
        format!("calendar/events/{id}#text=0,10"),
        format!("sheets/workbooks/{id}/tabs/Sheet1/ranges/A1"),
        format!("sheets/workbooks/{id}/tabs/{tab}/ranges/A1:B3"),
        format!("sheets/workbooks/{id}/tabs/{tab}/ranges/A1%2DB3"),
    ] {
        assert!(Target::parse(&format!("sem://{illegal}")).is_err());
    }
}

#[tokio::test]
#[ignore = "requires a disposable PostgreSQL cluster"]
async fn documents() {
    database(check_documents).await;
}

async fn check_documents(pool: PgPool) {
    let id:Uuid = sqlx::query_scalar(
            "INSERT INTO office_documents(owner_id,title,state,plain_text,updated_by)
            VALUES ('u02','Notes','binary-private','首'||repeat('🙂',1000)||'一二尾','u02') RETURNING id")
            .fetch_one(&pool).await.unwrap();
    let app = router(pool.clone());
    let doc = format!("sem://docs/documents/{id}");
    let selected = format!("{doc}#text=1,1003");
    get(&app, &doc, None, 404).await;
    sqlx::query("INSERT INTO office_document_members VALUES ($1,'u01','viewer')")
        .bind(id)
        .execute(&pool)
        .await
        .unwrap();
    let page = get(&app, &selected, None, 200).await;
    assert_eq!(page["text"], "🙂".repeat(1000));
    assert_eq!(page["start"], 1);
    assert_eq!(page["end"], 1001);
    assert_eq!(page["links"]["document"], doc);
    assert!(page.get("state").is_none() && page.get("members").is_none());
    let next = page["next"].as_str();
    let rest = get(&app, &selected, next, 200).await;
    assert_eq!(rest["text"], "一二");
    assert_eq!(rest["next"], Value::Null);
    get(&app, &doc, next, 409).await;
    get(&app, &format!("{doc}#text=1,1005"), None, 400).await;
    sqlx::query("UPDATE office_documents SET revision=2 WHERE id=$1")
        .bind(id)
        .execute(&pool)
        .await
        .unwrap();
    get(&app, &selected, next, 409).await;
    at_revision(&app, &selected, "1", 409).await;
    let full = get(&app, &doc, None, 200).await;
    assert_eq!(
        get(&app, &doc, full["next"].as_str(), 200).await["text"],
        "🙂一二尾"
    );
    sqlx::query("DELETE FROM office_document_members WHERE document_id=$1")
        .bind(id)
        .execute(&pool)
        .await
        .unwrap();
    get(&app, &doc, full["next"].as_str(), 404).await;
}

#[tokio::test]
#[ignore = "requires a disposable PostgreSQL cluster"]
async fn workbooks() {
    database(check_workbooks).await;
}

async fn check_workbooks(pool: PgPool) {
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO sheet_workbooks(owner_id,title,created_by_mutation,updated_by)
             VALUES ('u02','Report',gen_random_uuid(),'u02') RETURNING id",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    let tab: Uuid = sqlx::query_scalar(
        "INSERT INTO sheet_tabs(workbook_id,ordinal,name) VALUES ($1,1,'Main') RETURNING id",
    )
    .bind(id)
    .fetch_one(&pool)
    .await
    .unwrap();
    sqlx::query(
            "INSERT INTO sheet_cells(workbook_id,tab_id,row_idx,col_idx,input,revision)
             SELECT $1,$2,1+(n-1)/2,1+(n-1)%2,
                CASE WHEN n=1 THEN '='||repeat('🙂',255)||'hidden-tail' ELSE n::text END,1 FROM generate_series(1,101) n")
            .bind(id).bind(tab).execute(&pool).await.unwrap();
    let app = router(pool.clone());
    let book = format!("sem://sheets/workbooks/{id}");
    let tab_path = format!("{book}/tabs/{tab}/ranges");
    let path = format!("{tab_path}/A1-B100");
    get(&app, &book, None, 404).await;
    get(&app, &path, None, 404).await;
    sqlx::query("INSERT INTO sheet_members VALUES ($1,'u01','viewer')")
        .bind(id)
        .execute(&pool)
        .await
        .unwrap();
    let summary = get(&app, &book, None, 200).await;
    assert_eq!(summary["title"], "Report");
    let sheet = format!("{book}/tabs/{tab}");
    assert_eq!(
        summary["tabs"],
        json!([{"id":tab,"name":"Main","path":sheet,"cellCount":101,"usedRange":"A1:B51"}])
    );
    assert_eq!(summary["cellCount"], 101);
    assert_eq!(summary["calculation"], "evaluated");
    assert_eq!(summary["complete"], false);
    assert!(summary.get("members").is_none());
    assert_eq!(summary["cells"].as_array().unwrap().len(), 100);
    let second = get(&app, &book, summary["next"].as_str(), 200).await;
    assert_eq!(second["offset"], 100);
    assert_eq!(second["cells"][0]["address"], "A51");
    assert!(second["next"].is_null());
    get(&app, &sheet, summary["next"].as_str(), 409).await;
    let worksheet = get(&app, &sheet, None, 200).await;
    assert_eq!(worksheet["usedRange"], "A1:B51");
    assert_eq!(worksheet["cells"], summary["cells"]);
    get(&app, &book, Some("1"), 400).await;
    let first = get(&app, &path, None, 200).await;
    assert_eq!(first["links"]["workbook"], book);
    assert_eq!(first["range"], "A1:B100");
    assert_eq!(first["cells"].as_array().unwrap().len(), 100);
    let long = &first["cells"][0];
    assert_eq!(long["address"], "A1");
    assert_eq!(long["input"], format!("={}", "🙂".repeat(255)));
    assert_eq!(long["truncated"], true);
    let full = get(&app, long["links"]["input"].as_str().unwrap(), None, 200).await;
    assert_eq!(full["text"], format!("={}hidden-tail", "🙂".repeat(255)));
    assert!(full["next"].is_null());
    assert_eq!(first["cells"][99]["address"], "B50");
    assert!(!first.to_string().contains("hidden-tail"));
    let next = first["next"].as_str();
    let rest = get(&app, &path, next, 200).await;
    assert_eq!(rest["cells"], json!([{"address":"A51","input":"101"}]));
    assert_eq!(rest["next"], Value::Null);
    let cell = format!("{tab_path}/B3");
    assert_eq!(get(&app, &cell, None, 200).await["cells"][0]["input"], "6");
    get(&app, &cell, next, 409).await;
    let other_tab: Uuid = sqlx::query_scalar(
        "WITH private AS (
           INSERT INTO sheet_workbooks(owner_id,title,created_by_mutation,updated_by)
           VALUES ('u02','Private',gen_random_uuid(),'u02') RETURNING id
         )
         INSERT INTO sheet_tabs(workbook_id,ordinal,name)
         SELECT id,1,'Other' FROM private RETURNING id",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    get(
        &app,
        &format!("{book}/tabs/{other_tab}/ranges/A1"),
        None,
        404,
    )
    .await;
    for invalid in ["B2-A1", "A0", "AMK1", "A100001", "A1-A10001", "A1--B1"] {
        get(&app, &format!("{tab_path}/{invalid}"), None, 400).await;
    }
    assert_eq!(
        get(&app, &format!("{tab_path}/AMJ100000"), None, 200).await["cells"],
        json!([])
    );
    sqlx::query("UPDATE sheet_workbooks SET revision=2 WHERE id=$1")
        .bind(id)
        .execute(&pool)
        .await
        .unwrap();
    get(&app, &path, next, 409).await;
    at_revision(&app, &path, "1", 409).await;
    let current = get(&app, &path, None, 200).await;
    sqlx::query("DELETE FROM sheet_members WHERE workbook_id=$1")
        .bind(id)
        .execute(&pool)
        .await
        .unwrap();
    get(&app, &path, current["next"].as_str(), 404).await;
    get(&app, &book, None, 404).await;
    get(&app, &sheet, None, 404).await;
}

#[tokio::test]
#[ignore = "requires a disposable PostgreSQL cluster"]
async fn events() {
    database(check_events).await;
}

async fn check_events(pool: PgPool) {
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO calendar_events(id,organizer_id,title,description,time_zone,start_date,end_date,start_time,end_time,all_day,recurrence,color,availability)
            VALUES ($1,'u02','Planning',repeat('会',1000)||'议','Asia/Shanghai','2026-12-26','2026-12-26','15:00','15:30',false,'none','blue','busy')")
            .bind(id).execute(&pool).await.unwrap();
    let app = router(pool.clone());
    let path = format!("sem://calendar/events/{id}");
    get(&app, &path, None, 404).await;
    sqlx::query("INSERT INTO calendar_guests(event_id,user_id) VALUES($1,'u01')")
        .bind(id)
        .execute(&pool)
        .await
        .unwrap();
    let event = get(&app, &path, None, 200).await;
    assert_eq!(event["title"], "Planning");
    assert_eq!(event["timeZone"], "Asia/Shanghai");
    assert_eq!(event["startTime"], "15:00");
    assert_eq!(event["organizerName"], "User 2");
    assert_eq!(event["guestCount"], 1);
    assert!(event.get("guests").is_none());
    assert_eq!(event["description"], "会".repeat(1000));
    let next = event["next"].as_str();
    let rest = get(&app, &path, next, 200).await;
    assert_eq!(rest["description"], "议");
    assert_eq!(rest["next"], Value::Null);
    sqlx::query("DELETE FROM calendar_guests WHERE event_id=$1")
        .bind(id)
        .execute(&pool)
        .await
        .unwrap();
    get(&app, &path, next, 404).await;
}

#[tokio::test]
#[ignore = "requires a disposable PostgreSQL cluster"]
async fn candidates() {
    database(check_candidates).await;
}

async fn check_candidates(pool: PgPool) {
    let id:Uuid=sqlx::query_scalar(
            "INSERT INTO talents(name,phone_e164,email,headline,company,location,experience_years,availability,resume)
               VALUES ('Kai','private phone','private@test.invalid','','','Private',4,'open',$1) RETURNING id")
            .bind(json!({"summary":"private resume","experience":[{"role":"a".repeat(200),"company":"Example","start":"2010-01","end":null}]}))
            .fetch_one(&pool).await.unwrap();
    let app = router(pool.clone());
    let path = format!("sem://ats/candidates/{id}");
    let summary = get(&app, &path, None, 200).await;
    assert!(summary["revision"].is_string());
    assert_eq!(
        summary,
        json!({"type":"candidate","id":id,"path":path,
            "name":"Kai","headline":"a".repeat(180),"company":"Example",
            "links":{"applications":format!("{path}/applications"),"schema":"sem://assets/recruitment/tables/talent"},
            "revision":summary["revision"],"next":null})
    );
    get(&app, &path, Some("1"), 400).await;
    get(
        &app,
        &format!("sem://ats/candidates/{}", Uuid::new_v4()),
        None,
        404,
    )
    .await;
}

#[tokio::test]
#[ignore = "requires a disposable PostgreSQL cluster"]
async fn candidate_applications_and_job_permissions() {
    database(check_relations).await;
}

async fn check_relations(pool: PgPool) {
    let id:Uuid=sqlx::query_scalar("INSERT INTO talents(name,phone_e164,headline,company,location,experience_years,availability,resume)
        VALUES ('Kai','private phone','','','',0,'open','{}') RETURNING id").fetch_one(&pool).await.unwrap();
    sqlx::query("WITH created AS (
           INSERT INTO jobs(title,owner_id,description) SELECT 'Role '||n,'u01','private description' FROM generate_series(1,21)n RETURNING id)
           INSERT INTO applications(talent_id,job_id) SELECT $1,id FROM created").bind(id).execute(&pool).await.unwrap();
    let job:Uuid=sqlx::query_scalar("INSERT INTO jobs(title,owner_id,description) VALUES ('Private','u02','private description') RETURNING id")
        .fetch_one(&pool).await.unwrap();
    let application: Uuid = sqlx::query_scalar(
        "INSERT INTO applications(talent_id,job_id) VALUES ($1,$2) RETURNING id",
    )
    .bind(id)
    .bind(job)
    .fetch_one(&pool)
    .await
    .unwrap();
    let app = router(pool.clone());
    let path = format!("sem://ats/candidates/{id}/applications");
    let detail = format!("sem://ats/applications/{application}");
    let posting = format!("sem://ats/jobs/{job}");
    let first = get(&app, &path, None, 200).await;
    assert_eq!(first["items"].as_array().unwrap().len(), 20);
    let next = first["next"].as_str();
    let second = get(&app, &path, next, 200).await;
    assert_eq!(second["items"].as_array().unwrap().len(), 1);
    assert_eq!(second["revision"], first["revision"]);
    let visible = &second["items"][0];
    let record = get(&app, visible["path"].as_str().unwrap(), None, 200).await;
    assert_eq!(&record, visible);
    let job_info = get(&app, record["links"]["job"].as_str().unwrap(), None, 200).await;
    assert!(job_info.get("description").is_none() && job_info.get("ownerId").is_none());
    assert!(!first.to_string().contains("private"));
    get(&app, &detail, None, 404).await;
    get(&app, &posting, None, 404).await;
    sqlx::query(
        "INSERT INTO resume_evaluations(application_id,title,reviewer_id,reviewer,outcome)
                 VALUES ($1,'Review','u01','User 1','yes')",
    )
    .bind(application)
    .execute(&pool)
    .await
    .unwrap();
    // The reviewer may now see the application, independently of the job.
    get(&app, &path, next, 409).await;
    let granted = get(&app, &detail, None, 200).await;
    assert_eq!(granted["links"]["job"], posting);
    get(&app, &posting, None, 404).await;
    sqlx::query("DELETE FROM resume_evaluations WHERE application_id=$1")
        .bind(application)
        .execute(&pool)
        .await
        .unwrap();
    get(&app, &detail, None, 404).await;
}
