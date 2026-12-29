use super::{Include, render, render_with};
use serde_json::json;

fn extra(value: &serde_json::Value, names: &str) -> String {
    render_with(value, Include::try_from(names.to_owned()).unwrap())
}

#[test]
fn chat_is_a_transcript_not_a_record_dump() {
    let chat = json!({"type":"chat","path":"sem://messages/chats/c1","id":"c1","kind":"group",
      "name":"Team","memberCount":4,"revision":"1","next":null,
      "links":{"members":"sem://messages/chats/c1/members","messages":"sem://messages/chats/c1/messages"},
      "preview":{"messages":{"items":[{"id":"m1","type":"message","identity":"self","senderId":"u",
        "author":"J. Lee","agent":null,"attachment":null,"seq":1,"sentAt":1_i64,"start":0,
        "end":8,"text":"hei guys","path":"sem://messages/chats/c1/messages/m1","next":null}],
        "revision":"2","next":null}}});
    assert_eq!(
        render(&chat),
        "sem://messages/chats/c1\nGroup · Team (4)\nJ. Lee — hei guys"
    );
}

#[test]
fn three_continuations_use_their_own_paths_and_revisions() {
    let chat = json!({"type":"chat","path":"sem://messages/chats/c","kind":"group","name":"Team","revision":"37",
      "preview":{"messages":{"revision":"2","next":"older","items":[
        {"author":"Sam","senderId":"sam1","path":"sem://messages/chats/c/messages/1","revision":"3","next":"tail","text":"hello\nMore ..."},
        {"author":"Sam","senderId":"sam2","path":"sem://messages/chats/c/messages/2","identity":"agent","agent":"Codex","sentAt":0,"text":"ok",
          "attachment":{"name":"plot.png","path":"sem://messages/chats/c/messages/2/attachment"},"revision":"4","next":"see"}]}}});
    let result = render(&chat);
    for expected in [
        "Sam (@sam1) — hello\n    More ...",
        "Sam (@sam2) [Codex]",
        "File plot.png  sem://messages/chats/c/messages/2/attachment",
        "More sem://messages/chats/c/messages/1 revision=3 cursor=tail",
        "More sem://messages/chats/c/messages/2 revision=4 cursor=see",
        "More sem://messages/chats/c/messages revision=2 cursor=older",
    ] {
        assert!(result.contains(expected), "{result}");
    }
    assert!(!result.contains("37"));
    assert!(!result.contains("UTC"));
    let timed = extra(&chat, "time");
    assert!(timed.contains("1970-01-01 00:00 UTC  Sam (@sam2) [Codex]"));
    assert!(!timed.contains("\n    message  "));
}

#[test]
fn selections_keep_exact_text_and_records_keep_links_and_false_values() {
    let doc = json!({"path":"sem://docs/documents/d#text=2,10","type":"document","text":"a\t中\n\n bc","title":"Note","start":2,"end":10});
    assert_eq!(
        render(&doc),
        "sem://docs/documents/d#text=2,10\nNote\na\t中\n\n bc"
    );
    let event = json!({"type":"event","path":"sem://calendar/events/1","title":"Test","allDay":false,"guestCount":0,"location":null,"startTime":"09:00"});
    let value = render(&event);
    for part in ["allDay  false", "guestCount  0", "startTime  09:00"] {
        assert!(value.contains(part));
    }
    assert!(!value.contains("location"));
    let who = json!({"type":"candidate","path":"sem://ats/candidates/42","id":42,"links":{"applications":"sem://ats/candidates/42/applications"}});
    assert!(!render(&who).contains("applications"));
    assert!(extra(&who, "links").contains("applications  sem://ats/candidates/42/applications"));
}

#[test]
fn sparse_dense_and_incomplete_cells_cannot_be_confused() {
    let sheet = json!({"path":"sem://sheets/workbooks/b","type":"workbook","title":"Budget","cellCount":6,"revision":"7","next":"n",
        "tabs":[{"name":"Budget","path":"sem://sheets/workbooks/b/tabs/t","usedRange":"A1:AA9"}],
        "cells":[{"address":"A1","input":"Plan"},{"address":"AA1","input":"Actual"},{"address":"A2","input":"=1+1","display":"2"},
                 {"address":"AA2","input":"line\nbreak","truncated":true,"links":{"input":"sem://sheets/workbooks/b/tabs/t/cells/AA2/input"}}]});
    let s = render(&sheet);
    for part in [
        "Cells 1–4 of 6",
        "\tA\tAA\n1\tPlan\tActual\n2\t2\tline\\nbreak…",
        "Full input sem://sheets/workbooks/b/tabs/t/cells/AA2/input revision=7",
        "More sem://sheets/workbooks/b revision=7 cursor=n",
    ] {
        assert!(s.contains(part), "{s}");
    }
    assert!(!s.contains("=1+1"));
    assert!(extra(&sheet, "inputs").contains("2 (=1+1)"));
    let sparse = json!({"type":"range","path":"sem://sheets/workbooks/b/tabs/t/ranges/A1-B1","title":"Test","cells":[
        {"address":"B1","input":"="}],"calculation":"unavailable"});
    assert!(render(&sparse).ends_with("Calculation unavailable. Saved inputs only.\nB1  ="));
}

#[test]
fn embedded_links_survive_mentions_without_expansion_or_repetition() {
    for kind in ["document", "message"] {
        let data = json!({"type":kind,"path":"sem://docs/documents/d","start":42,
            "text":"😊 @计划 @计划","references":[
                {"start":44,"end":47,"path":"sem://docs/documents/p"},
                {"start":48,"end":51,"path":"sem://docs/documents/p"}]});
        let plain = render(&data);
        assert!(plain.ends_with("😊 @计划 @计划"));
        assert!(!plain.contains("sem://docs/documents/p"));
        let s = extra(&data, "links");
        assert!(
            s.ends_with("😊 @计划 @计划\n    @计划  sem://docs/documents/p"),
            "{s}"
        );
        assert_eq!(s.matches("sem://docs/documents/p").count(), 1);
    }
}

#[test]
fn all_message_scopes_apply_identical_independent_detail_switches() {
    let path = "sem://messages/chats/c";
    let m = json!({"type":"message","path":format!("{path}/messages/m"),"senderId":"zy","author":"Zhiyuan Yu",
        "text":"@Untitled document","references":[{"start":0,"end":18,"path":"sem://docs/documents/d"}],
        "sentAt":0, "revision":"7","id":"m"});
    let messages =
        json!({"type":"messages","path":format!("{path}/messages"),"items":[m,m],"revision":"9"});
    let chat = json!({"type":"chat","path":path,"kind":"group","name":"Team","memberCount":4,
        "preview":{"messages":messages},"revision":"2"});
    for (obj, count) in [(&m, 1), (&messages, 2), (&chat, 2)] {
        let simple = render(obj);
        assert_eq!(
            simple.matches("Zhiyuan Yu — @Untitled document").count(),
            count
        );
        for hidden in ["UTC", "sem://docs", "revision=", "(@zy)"] {
            assert!(!simple.contains(hidden));
        }
        assert_eq!(
            extra(obj, "time").matches("1970-01-01 00:00 UTC").count(),
            count
        );
        assert!(!extra(obj, "time").contains("sem://docs"));
        assert!(!extra(obj, "links").contains("UTC"));
        assert!(extra(obj, "time,links").contains("@Untitled document  sem://docs/documents/d"));
        assert!(extra(obj, "meta").contains("(@zy)"));
    }
}

#[test]
fn envelope_times_are_optional_but_business_times_are_lossless() {
    let doc =
        json!({"type":"document","title":"Date","text":"2026-12-28 11:01 UTC", "updatedAt":0});
    assert_eq!(render(&doc), "\nDate\n2026-12-28 11:01 UTC");
    assert!(extra(&doc, "time").ends_with("updatedAt  1970-01-01 00:00 UTC"));
    let apps = json!({"type":"applications","items":[{"type":"application","status":"active",
        "updatedAt":0,"links":{"job":"sem://ats/jobs/j"}}]});
    assert!(render(&apps).ends_with("status  active"));
    assert!(
        extra(&apps, "time,links")
            .contains("updatedAt  1970-01-01 00:00 UTC\njob  sem://ats/jobs/j")
    );
    let asset = json!({"type":"asset","path":"sem://assets/recruitment/api/x",
        "definition":{"type":"function","description":"Open roles","effect":"read",
            "params":{"updatedAt":"a business column"},"invocation":{"path":"/private"}}});
    assert_eq!(
        render(&asset),
        "sem://assets/recruitment/api/x\nfunction · Open roles · read"
    );
    assert!(extra(&asset, "definition").contains("updatedAt a business column"));
    for bad in [
        "",
        "time,",
        "time,time",
        "time,unknown",
        "links, downloadPath",
        "*",
    ] {
        assert!(Include::try_from(bad.to_owned()).is_err());
    }
}

#[test]
fn compact_views_keep_discovery_addresses_and_calendar_business_time() {
    let dir = json!({"type":"asset","path":"sem://assets/recruitment/api/calendar",
        "definition":{"entities":[{"type":"function","asset_path":"recruitment/api/calendar/find_free_slots",
            "description":"Very long summary"}]}});
    assert!(
        render(&dir).ends_with(
            "Catalog (1)\nfunction  sem://assets/recruitment/api/calendar/find_free_slots"
        )
    );
    let busy = json!({"type":"calendar","path":"sem://calendar/users/lee","name":"Lee",
        "from":"2030-11-03","to":"2030-11-06","timeZone":"America/New_York",
        "busy":[{"start":"2030-11-03T01:30:00-04:00","end":"2030-11-03T01:30:00-05:00"},
                {"start":"2030-11-04T00:00:00-05:00","end":"2030-11-05T00:00:00-05:00"},
                {"start":"2030-11-05T14:30:00-05:00","end":"2030-11-05T15:30:00-05:00"}]});
    assert_eq!(
        render(&busy),
        "sem://calendar/users/lee\nCalendar · Lee · America/New_York\n2030-11-03 through 2030-11-05\nBusy\n2030-11-03 Sun  01:30 -04:00 – 2030-11-03 01:30 -05:00\n2030-11-04 Mon  all day\n2030-11-05 Tue  14:30–15:30"
    );
    let mut repeated = busy;
    repeated["busy"] = json!([
        {"start":"2030-11-03T01:05:00-04:00","end":"2030-11-03T01:15:00-04:00"},
        {"start":"2030-11-03T01:05:00-05:00","end":"2030-11-03T01:15:00-05:00"}
    ]);
    let clocks = render(&repeated);
    assert!(clocks.contains("01:05 -04:00") && clocks.contains("01:05 -05:00"));
    let event = json!({"type":"event","startTime":"13:00","updatedAt":0,"title":"Call"});
    assert!(render(&event).contains("startTime  13:00"));
    assert!(!render(&event).contains("updatedAt"));
}

#[test]
fn hidden_formula_is_not_a_truncated_display_or_lost_empty_result() {
    let range = json!({"type":"range","title":"Test","cells":[
        {"address":"A1","input":"=IF(","display":"","truncated":true,"links":{"input":"sem://sheets/workbooks/b/tabs/t/cells/A1/input"}},
        {"address":"A2","input":"2026-12-28"}]});
    let compact = render(&range);
    assert!(!compact.contains("…") && !compact.contains("/input") && !compact.contains("=IF("));
    assert!(compact.contains("2026-12-28"));
    let details = extra(&range, "inputs");
    assert!(details.contains("(=IF(…)"));
    assert!(details.contains("Full input sem://sheets/workbooks/b/tabs/t/cells/A1/input"));
}
