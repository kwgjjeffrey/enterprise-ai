use super::render;
use serde_json::json;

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
        "1970-01-01 00:00 UTC  Sam (@sam2) [Codex]",
        "File plot.png  sem://messages/chats/c/messages/2/attachment",
        "More sem://messages/chats/c/messages/1 revision=3 cursor=tail",
        "More sem://messages/chats/c/messages/2 revision=4 cursor=see",
        "More sem://messages/chats/c/messages revision=2 cursor=older",
    ] {
        assert!(result.contains(expected), "{result}");
    }
    assert!(!result.contains("37"));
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
    assert!(render(&who).contains("applications  sem://ats/candidates/42/applications"));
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
        "\tA\tAA\n1\tPlan\tActual\n2\t2 (=1+1)\tline\\nbreak…",
        "Full input sem://sheets/workbooks/b/tabs/t/cells/AA2/input revision=7",
        "More sem://sheets/workbooks/b revision=7 cursor=n",
    ] {
        assert!(s.contains(part), "{s}");
    }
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
        let s = render(&data);
        assert!(
            s.ends_with("😊 @计划 @计划\n    @计划  sem://docs/documents/p"),
            "{s}"
        );
        assert_eq!(s.matches("sem://docs/documents/p").count(), 1);
    }
}
