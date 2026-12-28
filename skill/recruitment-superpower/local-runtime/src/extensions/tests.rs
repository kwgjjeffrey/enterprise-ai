use super::*;
use definition::Mode;
use serde_json::json;

fn project() -> Value {
    json!({
        "schemaVersion":1,"version":"1.0.0","description":"Private counter",
        "migrations":[{"name":"001_notes","sql":"CREATE TABLE notes(id INTEGER PRIMARY KEY, body TEXT NOT NULL); CREATE TABLE totals(n INTEGER UNIQUE);"}],
        "operations":{
            "add":{"description":"Store one note","mode":"write","params":{"body":"text"},"callers":["skill"],"sql":"INSERT INTO notes(body) VALUES (:body) RETURNING id"},
            "all":{"description":"List notes","mode":"read","params":{},"callers":["page","skill"],"sql":"SELECT id, body FROM notes ORDER BY id LIMIT 20"},
            "count":{"description":"Refresh counts","mode":"write","params":{},"callers":["job"],"sql":"INSERT INTO totals SELECT count(*) FROM notes"}
        },
        "jobs":{"update":{"after":"add","operation":"count","params":{}},"daily":{"everySeconds":86400,"operation":"count","params":{}}}
    })
}
fn parse(v: &Value) -> Extension {
    Extension::parse(&serde_json::to_vec(v).unwrap()).unwrap()
}

#[test]
fn callers_bindings_and_events_are_enforced_atomically() -> Result<()> {
    let mut db = Database::memory()?;
    let ext = parse(&project());
    db.prepare(&ext, None, None, false)?;
    let args = json!({"body":"O'Reilly; 你好 😀"});
    assert!(db.invoke(&ext, "a", "add", &args, Caller::Page).is_err());
    assert!(
        db.invoke(&ext, "a", "count", &json!({}), Caller::Skill)
            .is_err()
    );
    for wrong in [
        json!({}),
        json!({"body":1}),
        json!({"body":"x","more":true}),
    ] {
        assert!(db.invoke(&ext, "a", "add", &wrong, Caller::Skill).is_err());
    }
    assert_eq!(
        db.invoke(&ext, "a", "add", &args, Caller::Skill)?["rows"][0]["id"],
        1
    );
    assert_eq!(db.status(&ext, "a")?["jobs"]["update"]["runs"], 1);
    assert_eq!(
        db.invoke(&ext, "a", "all", &json!({}), Caller::Page)?["rows"][0]["body"],
        args["body"]
    );
    let mut fail = project();
    fail["operations"]["count"]["sql"] = json!("INSERT INTO totals VALUES(1)");
    let bad = parse(&fail);
    assert!(db.invoke(&bad, "a", "add", &args, Caller::Skill).is_err());
    assert_eq!(
        db.invoke(&ext, "a", "all", &json!({}), Caller::Page)?["rows"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    Ok(())
}

#[test]
fn scheduling_claims_once_and_backs_off_failures() -> Result<()> {
    let mut db = Database::memory()?;
    let ext = parse(&project());
    db.prepare(&ext, None, None, false)?;
    assert!(db.scheduled(&ext, "r", "daily", false)?);
    assert!(!db.scheduled(&ext, "r", "daily", false)?);
    assert!(db.scheduled(&ext, "r", "daily", true).is_err());
    assert!(!db.scheduled(&ext, "r", "daily", false)?);
    let status = db.status(&ext, "r")?;
    assert_eq!(status["jobs"]["daily"]["runs"], 2);
    assert_eq!(status["jobs"]["daily"]["failures"], 1);
    Ok(())
}

#[test]
fn additive_versioning_and_failed_upgrades_preserve_data() -> Result<()> {
    let mut db = Database::memory()?;
    let ext = parse(&project());
    db.prepare(&ext, None, None, false)?;
    db.invoke(&ext, "v1", "add", &json!({"body":"keep"}), Caller::Skill)?;
    let mut v2 = project();
    v2["migrations"].as_array_mut().unwrap().push(json!({"name":"002_extra","sql":"ALTER TABLE notes ADD COLUMN tag TEXT NOT NULL DEFAULT 'inbox';CREATE INDEX note_tags ON notes(tag);"}));
    v2["operations"]["all"]["sql"] = json!("SELECT tag,body FROM notes");
    let mut broken = v2.clone();
    broken["migrations"][1]["sql"] = json!("CREATE TABLE pending(x INT);CREATE TABLE notes(x INT)");
    assert!(
        db.prepare(&parse(&broken), Some(&ext), None, false)
            .is_err()
    );
    assert_eq!(db.status(&ext, "v1")?["migrations"], 1);
    broken["migrations"][1]["sql"] = json!("CREATE TABLE pending(x INT)");
    assert!(
        db.prepare(&parse(&broken), Some(&ext), None, false)
            .is_err()
    );
    let next = parse(&v2);
    db.preflight(&next, Some(&ext), false)?;
    assert_eq!(db.status(&ext, "v1")?["migrations"], 1);
    db.prepare(&next, Some(&ext), None, false)?;
    db.prepare(&next, None, None, false)?;
    assert_eq!(db.status(&next, "v2")?["migrations"], 2);
    assert_eq!(
        db.invoke(&next, "v2", "all", &json!({}), Caller::Page)?["rows"][0]["tag"],
        "inbox"
    );
    assert!(db.prepare(&ext, None, None, false).is_err());
    db.prepare(&ext, Some(&next), None, true)?;
    assert_eq!(
        db.invoke(&ext, "v1", "all", &json!({}), Caller::Page)?["rows"][0]["body"],
        "keep"
    );
    v2["migrations"][0]["sql"] = json!("CREATE TABLE other(n INT)");
    assert!(db.prepare(&parse(&v2), None, None, false).is_err());
    Ok(())
}

#[test]
fn reject_unsupported_queries_and_migrations() -> Result<()> {
    for sql in [
        "PRAGMA user_version",
        "SELECT name FROM sqlite_master",
        "SELECT * FROM __runs",
        "SELECT * FROM pragma_database_list",
        "SELECT 1; SELECT 2",
        "DELETE FROM notes",
        "SELECT load_extension('x')",
        "SELECT :undeclared",
        "SELECT 1 AS a,2 AS a",
    ] {
        let mut p = project();
        p["operations"]["all"]["sql"] = json!(sql);
        assert!(
            Database::memory()?
                .prepare(&parse(&p), None, None, false)
                .is_err(),
            "accepted {sql}"
        );
    }
    for sql in [
        "ATTACH DATABASE ':memory:' AS x",
        "COMMIT",
        "DROP TABLE notes",
        "ALTER TABLE notes RENAME TO renamed",
        "CREATE VIRTUAL TABLE v USING fts5(a)",
        "CREATE TRIGGER t AFTER INSERT ON notes BEGIN DELETE FROM notes; END",
        "INSERT INTO totals VALUES(42)",
        "CREATE TABLE __guard(x int)",
    ] {
        let mut p = project();
        p["migrations"]
            .as_array_mut()
            .unwrap()
            .push(json!({"name":"002_bad","sql":sql}));
        assert!(
            Database::memory()?
                .prepare(&parse(&p), None, None, false)
                .is_err(),
            "accepted {sql}"
        );
    }
    let mut v = project();
    v["jobs"]["daily"]["everySeconds"] = json!(0);
    assert!(Extension::parse(&serde_json::to_vec(&v)?).is_err());
    let mut ext = parse(&project());
    ext.operations.get_mut("all").unwrap().mode = Mode::Write;
    assert!(
        Database::memory()?
            .prepare(&ext, None, None, false)
            .is_err()
    );
    Ok(())
}
