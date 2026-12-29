use super::{database, get, request, router};
use crate::auth::{AssetAccess, UserId};
use axum::{
    Router,
    body::{Body, to_bytes},
    http::{Method, Request},
};
use serde_json::{Value, json};
use sqlx::PgPool;
use tower::ServiceExt;
use uuid::Uuid;

fn post(user: &str, uri: &str, body: Value) -> Request<Body> {
    let mut req = request("unused", None);
    *req.uri_mut() = uri.parse().unwrap();
    *req.method_mut() = Method::POST;
    req.extensions_mut().insert(user.parse::<UserId>().unwrap());
    req.headers_mut()
        .insert("content-type", "application/json".parse().unwrap());
    *req.body_mut() = Body::from(body.to_string());
    req
}

async fn run(app: &Router, req: Request<Body>, code: u16) -> Value {
    let response = app.clone().oneshot(req).await.unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), 256 * 1024).await.unwrap();
    assert_eq!(status, code, "{}", String::from_utf8_lossy(&bytes));
    serde_json::from_slice(&bytes).unwrap_or(Value::Null)
}

#[tokio::test]
#[ignore = "requires a disposable PostgreSQL cluster"]
async fn a_calendar_is_private_busy_time_and_shared_gaps_are_a_separate_operation() {
    database(exercise).await;
}

async fn exercise(pool: PgPool) {
    let app = router(pool.clone());
    let calendar = "sem://calendar/users/u02";
    let selected = format!("{calendar}/days/2036-05-05/2036-05-06");
    let profile = get(&app, "sem://people/users/u02", None, 200).await;
    assert_eq!(profile["links"]["calendar"], calendar);
    assert!(reference_text::render(&profile).contains(calendar));
    let mut limited = request("sem://people/users/u02", None);
    let access = AssetAccess {
        prefixes: vec![
            "recruitment/api/objects/view".into(),
            "recruitment/api/people".into(),
        ],
        can_query: true,
    };
    limited.extensions_mut().insert(access.clone());
    assert!(run(&app, limited, 200).await["links"]["calendar"].is_null());
    let mut denied = request(calendar, None);
    denied.extensions_mut().insert(access.clone());
    run(&app, denied, 403).await;
    let search = || {
        post(
            "u01",
            "/api/objects/search",
            json!({"scope":"calendar","q":"u02"}),
        )
    };
    let mut hidden = search();
    hidden.extensions_mut().insert(access);
    assert_eq!(run(&app, hidden, 200).await["items"], json!([]));
    let hits = run(&app, search(), 200).await;
    assert_eq!(hits["items"][0]["path"], calendar);
    assert!(hits["items"][0].get("busy").is_none());
    let mut comparison = request(calendar, None);
    *comparison.uri_mut() = format!("{}&minutes=30&with=sem://calendar/me", comparison.uri())
        .parse()
        .unwrap();
    run(&app, comparison, 400).await;
    get(&app, calendar, Some("fake"), 400).await;
    get(
        &app,
        &format!("{calendar}/days/2036-05-05/2036-08-05"),
        None,
        400,
    )
    .await;
    get(&app, "sem://calendar/users/no_such_account", None, 404).await;
    for (owner, start, end, show, guest) in [
        ("u02", "10:00", "11:00", "busy", None),
        ("u02", "11:00", "11:30", "busy", None),
        ("u01", "11:15", "12:45", "busy", None),
        ("u02", "13:00", "14:00", "free", None),
        ("u03", "13:00", "14:00", "busy", Some("declined")),
        ("u03", "14:00", "15:00", "busy", Some("pending")),
    ] {
        let body = json!({"title":"Private appointment","location":"Private room","description":"Secret note",
            "requestId":Uuid::new_v4(),"startDate":"2036-05-05","endDate":"2036-05-05",
            "startTime":start,"endTime":end,"timeZone":"UTC","availability":show,
            "guestIds":if guest.is_some(){vec!["u02"]}else{vec![]}});
        let saved = run(&app, post(owner, "/api/calendar/events", body), 201).await;
        if guest == Some("declined") {
            sqlx::query(
                "UPDATE calendar_guests SET response='declined' WHERE event_id=$1::text::uuid",
            )
            .bind(saved["id"].as_str().unwrap())
            .execute(&pool)
            .await
            .unwrap();
        }
    }
    let one = get(&app, &selected, None, 200).await;
    assert_eq!(
        one["busy"],
        json!([
        {"start":"2036-05-05T10:00:00Z","end":"2036-05-05T11:30:00Z"},
        {"start":"2036-05-05T14:00:00Z","end":"2036-05-05T15:00:00Z"}])
    );
    assert_eq!(one["links"]["person"], "sem://people/users/u02");
    assert!(
        !["Private", "Secret", "u03", "guests", "title"]
            .iter()
            .any(|k| one.to_string().contains(k))
    );
    let text = reference_text::render(&one);
    assert!(text.contains("10:00–11:30, 14:00–15:00"), "{text}");
    sqlx::query("UPDATE calendar_events SET title='Changed', revision=revision+1")
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(get(&app, &selected, None, 200).await, one);
    let mut req = post(
        "u01",
        "/api/objects/resolve",
        json!({"references":[{"path":selected}]}),
    );
    req.headers_mut()
        .insert("x-client-time-zone", "Asia/Shanghai".parse().unwrap());
    req.headers_mut()
        .insert("x-reference-text", "1".parse().unwrap());
    let batch = run(&app, req, 200).await;
    assert!(
        batch["readings"][0]
            .as_str()
            .unwrap()
            .contains("18:00–19:30")
    );
    let slots = |body| post("u01", "/api/calendar/free-slots", body);
    let search = json!({"calendars":[calendar,"sem://calendar/me"],"minutes":60,"from":"2036-05-05","to":"2036-05-06","timeZone":"UTC"});
    let gaps = run(&app, slots(search.clone()), 200).await;
    assert_eq!(
        gaps["windows"],
        json!([
            {"start":"2036-05-05T09:00:00Z","end":"2036-05-05T10:00:00Z"},
            {"start":"2036-05-05T12:45:00Z","end":"2036-05-05T14:00:00Z"},
            {"start":"2036-05-05T15:00:00Z","end":"2036-05-05T18:00:00Z"}
        ])
    );
    assert!(
        !["u02", "busy", "Private", "Secret"]
            .iter()
            .any(|k| gaps.to_string().contains(k))
    );
    let mut longer = search.clone();
    longer["minutes"] = json!(181);
    assert_eq!(run(&app, slots(longer), 200).await["windows"], json!([]));
    let check = json!({"guestIds":["u02"],"startDate":"2036-05-05","endDate":"2036-05-05","startTime":"12:45","endTime":"14:00","timeZone":"UTC"});
    assert_eq!(
        run(&app, post("u01", "/api/calendar/availability", check), 200).await["busy"],
        json!([])
    );
    for (key, value, code) in [
        ("minutes", json!(0), 400),
        ("calendars", json!([]), 400),
        ("timeZone", json!("Bad/Zone"), 400),
        (
            "calendars",
            json!(["sem://calendar/users/no_such_account"]),
            404,
        ),
        ("calendars", json!([calendar, calendar]), 400),
        (
            "calendars",
            json!(["sem://calendar/users/u01", "sem://calendar/me"]),
            400,
        ),
        ("calendars", json!(["sem://people/users/u02"]), 400),
        ("calendars", json!([selected]), 400),
        ("startTime", json!("19:00"), 400),
        ("to", json!("2036-05-05"), 400),
    ] {
        let mut invalid = search.clone();
        invalid[key] = value;
        run(&app, slots(invalid), code).await;
    }

    // A floating all-day recurrence must cover 23 hours at spring-forward.
    let all_day = json!({"title":"Away","requestId":Uuid::new_v4(),"timeZone":"Pacific/Auckland",
        "startDate":"2030-03-10","endDate":"2030-03-10","recurrence":"daily","repeatUntil":"2030-03-11","allDay":true});
    run(&app, post("u02", "/api/calendar/events", all_day), 201).await;
    let mut ny = request("sem://calendar/users/u02/days/2030-03-10/2030-03-12", None);
    ny.headers_mut()
        .insert("x-client-time-zone", "America/New_York".parse().unwrap());
    let expected = json!([{"start":"2030-03-10T00:00:00-05:00","end":"2030-03-12T00:00:00-04:00"}]);
    assert_eq!(run(&app, ny, 200).await["busy"], expected);
    let dst = json!({"calendars":["sem://calendar/me",calendar],"minutes":30,"from":"2030-03-10","to":"2030-03-12","timeZone":"America/New_York"});
    assert_eq!(run(&app, slots(dst), 200).await["windows"], json!([]));
}
