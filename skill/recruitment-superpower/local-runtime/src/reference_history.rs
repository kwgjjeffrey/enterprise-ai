//! App Server's paged history retains mentions but omits additionalContext.
//! Only look up one already-listed, already-replayed user item, on demand.
//! No client-supplied filenames, generic log access or secondary history store.
use crate::chat_input::{
    MAX_CONTEXT_BYTES, MAX_REFERENCE_BYTES, MAX_REFERENCES, object_path, page_asset,
};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    fs::OpenOptions,
    io::{BufRead, BufReader, Read},
    path::{Path, PathBuf},
};

#[derive(Default)]
pub struct History {
    files: HashMap<String, PathBuf>,
    current: String,
    items: HashMap<String, (String, Vec<String>)>,
}

impl History {
    // Called only after the native workspace/session filter has accepted this thread.
    pub fn listed(&mut self, thread: &Value) {
        if let (Some(id), Some(file)) = (thread["id"].as_str(), thread["path"].as_str()) {
            self.files.insert(id.to_owned(), file.into());
        }
    }

    pub fn begin(&mut self, id: &str) {
        self.items.clear();
        self.current = id.to_owned();
    }

    pub fn register(&mut self, entry: &Value) -> Option<()> {
        let item = &entry["item"];
        if item["type"] != "userMessage" || !self.files.contains_key(&self.current) {
            return None;
        }
        let content = item["content"].as_array()?;
        // Inline clients already have the snapshot in the recorded text.
        if content.iter().any(|c| {
            c["text"]
                .as_str()
                .is_some_and(|s| s.starts_with("## Referenced Enterprise AI object:\n"))
        }) {
            return None;
        }
        let mut paths = Vec::new();
        for mention in content.iter().filter(|m| m["type"] == "mention") {
            let path = mention["path"].as_str()?;
            if !object_path(path) {
                return None;
            }
            if !paths.iter().any(|s| s == path) {
                paths.push(path.to_owned());
                if paths.len() > MAX_REFERENCES {
                    return None;
                }
            }
        }
        if paths.is_empty() {
            return None;
        }
        self.items.insert(
            item["id"].as_str()?.to_owned(),
            (entry["turnId"].as_str()?.to_owned(), paths),
        );
        Some(())
    }

    pub fn lookup(&self, thread: &str, message: &str) -> Option<Lookup> {
        if thread != self.current {
            return None;
        }
        let (turn, paths) = self.items.get(message)?;
        Some(Lookup {
            file: self.files.get(thread)?.clone(),
            thread: thread.to_owned(),
            turn: turn.clone(),
            message: message.to_owned(),
            paths: paths.clone(),
        })
    }
}

pub struct Lookup {
    file: PathBuf,
    thread: String,
    turn: String,
    message: String,
    paths: Vec<String>,
}

impl Lookup {
    pub fn read(self) -> Option<Value> {
        let home = std::env::var_os("CODEX_HOME")
            .map(PathBuf::from)
            .or_else(|| Some(PathBuf::from(std::env::var_os("HOME")?).join(".codex")))?;
        self.read_inside(&home.join("sessions"))
    }

    fn read_inside(&self, root: &Path) -> Option<Value> {
        let filename = self.file.file_name()?.to_str()?;
        if self.thread.len() != 36
            || !self
                .thread
                .bytes()
                .all(|b| b.is_ascii_hexdigit() || b == b'-')
            || !filename.starts_with("rollout-")
            || !filename.ends_with(&format!("-{}.jsonl", self.thread))
            || !self
                .file
                .canonicalize()
                .ok()?
                .starts_with(root.canonicalize().ok()?)
            || !self.file.symlink_metadata().ok()?.is_file()
        {
            return None;
        }
        let mut options = OpenOptions::new();
        options.read(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
        }
        let f = options.open(&self.file).ok()?;
        if !f.metadata().ok()?.is_file() {
            return None;
        }
        self.extract(BufReader::new(f.take(128 * 1024 * 1024)))
    }

    fn extract(&self, mut reader: impl BufRead) -> Option<Value> {
        let mut line = Vec::new();
        let mut turn = String::new();
        let mut first = true;
        let mut refs: Vec<_> = (0..self.paths.len())
            .map(|i| Slot::new(format!("enterprise.reference.{i:02}")))
            .collect();
        let mut page = Slot::new("enterprise.page".into());
        loop {
            line.clear();
            // Skip unrelated large outputs, including encoded images.
            if (&mut reader)
                .take(512 * 1024)
                .read_until(b'\n', &mut line)
                .ok()?
                == 0
            {
                return None;
            }
            if line.last() != Some(&b'\n') {
                let prefix = &line[..line.len().min(512)];
                let start = String::from_utf8_lossy(prefix);
                if first || start.contains("\"world_state\"") || start.contains("\"turn_context\"")
                {
                    return None;
                }
                if turn == self.turn && start.contains("\"UserMessage\"") {
                    // An input with images may exceed the usual line limit.
                    (&mut reader)
                        .take(crate::chat_input::MAX_MESSAGE_BYTES as u64)
                        .read_until(b'\n', &mut line)
                        .ok()?;
                    if line.last() != Some(&b'\n') {
                        return None;
                    }
                } else {
                    reader.skip_until(b'\n').ok()?;
                    continue;
                }
            }
            let s = std::str::from_utf8(&line).ok()?;
            if !first
                && !s.contains("\"turn_context\"")
                && !s.contains("\"session_meta\"")
                && !s.contains("\"world_state\"")
                && !s.contains("\"enterprise_")
                && !(turn == self.turn && s.contains("\"UserMessage\""))
            {
                continue;
            }
            let row: Value = serde_json::from_str(s).ok()?;
            let p = &row["payload"];
            if first {
                if row["type"] != "session_meta" || p["id"] != self.thread {
                    return None;
                }
                first = false;
            } else if row["type"] == "session_meta" {
                return None;
            } else if row["type"] == "turn_context" {
                if turn == self.turn {
                    return None;
                }
                turn = p["turn_id"].as_str()?.to_owned();
            } else if row["type"] == "world_state" {
                let delta = &p["state"]["additional_context"];
                for slot in refs.iter_mut().chain([&mut page]) {
                    slot.apply(
                        delta,
                        p["full"] == true
                            || p["state"]
                                .get("additional_context")
                                .is_some_and(Value::is_null),
                    );
                }
            } else if turn == self.turn
                && row["type"] == "event_msg"
                && p["type"] == "item_completed"
                && p["item"]["type"] == "UserMessage"
            {
                if p["turn_id"] != self.turn || p["item"]["id"] != self.message {
                    return None;
                }
                let mut total = 0;
                let mut objects = Vec::new();
                for (slot, path) in refs.iter().zip(&self.paths) {
                    let value = slot.active()?;
                    total += value.len();
                    if total > MAX_CONTEXT_BYTES {
                        return None;
                    }
                    if crate::chat_input::reading_matches(path, value) {
                        objects.push(json!({"type":"agentText","path":path,"text":value}));
                        continue;
                    }
                    // Prior turns contain a JSON object. Preserve its original representation.
                    let object: Value = serde_json::from_str(value).ok()?;
                    if object["path"] != *path || !object["type"].is_string() {
                        return None;
                    }
                    objects.push(object);
                }
                return Some(
                    json!({"references":objects,"page":page.active().filter(|s| page_asset(s))}),
                );
            } else if row["type"] == "response_item"
                && p["type"] == "function_call_output"
                && p["namespace"] == "agent"
                && p["internal_chat_message_metadata_passthrough"]["turn_id"] == turn
            {
                let name = p["name"].as_str()?;
                if name == "enterprise_active_page" {
                    page.record(&turn, p)?;
                } else if let Some(index) = name.strip_prefix("enterprise_reference_")
                    && index.len() == 2
                    && index.bytes().all(|b| b.is_ascii_digit())
                    && let Some(slot) = refs.get_mut(index.parse::<usize>().ok()?)
                {
                    slot.record(&turn, p)?;
                }
            }
        }
    }
}

// Codex writes only changes. An identical object on consecutive turns reuses
// its output ID. Accept that ID only while it is the confirmed active source,
// never on a path-only match or across a removal, replacement or reset.
struct Slot {
    key: String,
    source_turn: String,
    output_id: String,
    value: Option<String>,
    confirmed: bool,
}

impl Slot {
    fn new(key: String) -> Self {
        Self {
            key,
            source_turn: String::new(),
            output_id: String::new(),
            value: None,
            confirmed: false,
        }
    }

    fn record(&mut self, turn: &str, output: &Value) -> Option<()> {
        if self.source_turn == turn {
            return None;
        }
        self.source_turn = turn.to_owned();
        self.output_id = output["id"].as_str()?.to_owned();
        self.value = output["output"]
            .as_str()
            .filter(|s| s.len() <= MAX_REFERENCE_BYTES)
            .map(str::to_owned);
        self.confirmed = false;
        Some(())
    }

    fn apply(&mut self, delta: &Value, full: bool) {
        let update = delta.get(&self.key);
        if update.is_none() && !full {
            return;
        }
        self.confirmed =
            update.is_some_and(|entry| entry[1] == self.output_id && !self.output_id.is_empty());
        if !self.confirmed {
            self.value = None;
        }
    }

    fn active(&self) -> Option<&str> {
        self.value.as_deref().filter(|_| self.confirmed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    const ID: &str = "12345678-1234-1234-1234-123456789012";
    const BOOK: &str = "sem://sheets/workbooks/budget";

    fn entry() -> Value {
        json!({"turnId":"this-turn","item":{"type":"userMessage","id":"this-item","content":[
            {"type":"text","text":"[Budget](sem://sheets/workbooks/budget)"},
            {"type":"mention","path":BOOK},{"type":"mention","path":BOOK}]}})
    }
    fn lookup() -> Lookup {
        let mut history = History::default();
        history.begin(ID);
        assert!(history.register(&entry()).is_none());
        history.listed(&json!({"id":ID,"path":format!("/tmp/rollout-test-{ID}.jsonl")}));
        assert!(history.register(&entry()).is_some());
        assert!(history.lookup(ID, "not-a-message").is_none());
        assert!(history.lookup("other-thread", "this-item").is_none());
        let target = history.lookup(ID, "this-item").unwrap();
        assert_eq!(target.paths, [BOOK]);
        history.begin("other-thread");
        assert!(history.lookup(ID, "this-item").is_none());
        target
    }
    fn recorded() -> Vec<Value> {
        vec![
            json!({"type":"session_meta","payload":{"id":ID}}),
            json!({"type":"turn_context","payload":{"turn_id":"this-turn"}}),
            json!({"type":"response_item","payload":{"type":"function_call_output","namespace":"agent","id":"fco_page","name":"enterprise_active_page",
                "internal_chat_message_metadata_passthrough":{"turn_id":"this-turn"},"output":"recruitment/messages/conversation"}}),
            json!({"type":"response_item","payload":{"type":"function_call_output","namespace":"agent","id":"fco_book","name":"enterprise_reference_00",
                "internal_chat_message_metadata_passthrough":{"turn_id":"this-turn"},"output":json!({"type":"workbook","path":BOOK,"revision":"v1"}).to_string()}}),
            json!({"type":"world_state","payload":{"full":false,"state":{"additional_context":{"enterprise.reference.00":["hash","fco_book"],"enterprise.page":["hash","fco_page"]}}}}),
            json!({"type":"event_msg","payload":{"type":"item_completed","turn_id":"this-turn","item":{"id":"this-item","type":"UserMessage"}}}),
        ]
    }
    fn lines(records: &[Value]) -> String {
        records.iter().map(|v| format!("{v}\n")).collect()
    }

    #[test]
    fn issued_text_is_recovered_verbatim_only_with_the_original_mention() {
        let mut rows = recorded();
        let body = format!("{BOOK}\nBudget\nA1\t$700");
        rows[3]["payload"]["output"] = json!(body);
        let data = lookup().extract(Cursor::new(lines(&rows))).unwrap();
        assert_eq!(
            data["references"][0],
            json!({"type":"agentText","path":BOOK,"text":body})
        );
        rows[3]["payload"]["output"] = json!(format!("sem://sheets/workbooks/other\n{body}"));
        assert!(lookup().extract(Cursor::new(lines(&rows))).is_none());
    }

    #[test]
    fn original_revision_and_page_only_from_the_requested_turn() {
        let mut rows = recorded();
        let mut other = recorded();
        other[1]["payload"]["turn_id"] = json!("previous-turn");
        other[3]["payload"]["output"] =
            json!(json!({"type":"workbook","path":BOOK,"revision":"v0"}).to_string());
        rows.splice(1..1, other.into_iter().skip(1));
        rows.insert(6,json!({"type":"response_item","payload":{"type":"message","role":"developer","content":"unrelated"}}));
        rows.insert(7,json!({"type":"response_item","payload":{"type":"function_call_output","name":"other","output":"x".repeat(800000)}}));
        let got = lookup().extract(Cursor::new(lines(&rows))).unwrap();
        assert_eq!(
            got,
            json!({"references":[{"type":"workbook","path":BOOK,"revision":"v1"}],"page":"recruitment/messages/conversation"})
        );
    }

    #[test]
    fn unrelated_or_ambiguous_outputs_never_stand_in_for_a_reference() {
        for (row, key, value) in [
            (0, "id", "other"),
            (1, "turn_id", "other"),
            (3, "namespace", "other"),
            (3, "name", "enterprise_reference_01"),
            (3, "type", "message"),
            (3, "output", "not json"),
            (
                3,
                "output",
                r#"{"path":"sem://sheets/workbooks/other","type":"workbook"}"#,
            ),
            (5, "turn_id", "other"),
        ] {
            let mut rows = recorded();
            rows[row]["payload"][key] = json!(value);
            assert!(lookup().extract(Cursor::new(lines(&rows))).is_none());
        }
        let mut rows = recorded();
        rows[5]["payload"]["item"]["id"] = json!("different");
        assert!(lookup().extract(Cursor::new(lines(&rows))).is_none());
        let mut rows = recorded();
        rows.insert(3, rows[3].clone());
        assert!(lookup().extract(Cursor::new(lines(&rows))).is_none());
        let mut rows = recorded();
        rows[3]["payload"]["internal_chat_message_metadata_passthrough"]["turn_id"] =
            json!("different");
        assert!(lookup().extract(Cursor::new(lines(&rows))).is_none());
    }

    #[test]
    fn duplicate_mentions_reuse_only_an_explicitly_active_context_id() {
        let mut rows = recorded();
        let mut second = lookup();
        second.turn = "next-turn".into();
        second.message = "next-item".into();
        rows.push(json!({"type":"turn_context","payload":{"turn_id":"next-turn"}}));
        rows.push(json!({"type":"event_msg","payload":{"type":"item_completed","turn_id":"next-turn","item":{"id":"next-item","type":"UserMessage"}}}));
        assert_eq!(
            second.extract(Cursor::new(lines(&rows))).unwrap()["references"][0]["revision"],
            "v1"
        );
        for value in [Value::Null, json!(["hash", "fco_other"])] {
            let mut changed = rows.clone();
            changed.insert(7,json!({"type":"world_state","payload":{"full":false,"state":{"additional_context":{"enterprise.reference.00":value}}}}));
            assert!(second.extract(Cursor::new(lines(&changed))).is_none());
        }
        rows.insert(
            7,
            json!({"type":"world_state","payload":{"full":true,"state":{}}}),
        );
        assert!(second.extract(Cursor::new(lines(&rows))).is_none());
    }

    #[cfg(unix)]
    #[test]
    fn refuses_symlinks_and_non_session_paths() {
        let root = std::env::temp_dir().join(format!("ats-replay-{}", std::process::id()));
        std::fs::create_dir(&root).unwrap();
        let mut q = lookup();
        std::fs::write(root.join("data"), lines(&recorded())).unwrap();
        q.file = root.join(q.file.file_name().unwrap());
        std::os::unix::fs::symlink(root.join("data"), &q.file).unwrap();
        assert!(q.read_inside(&root).is_none());
        std::fs::remove_file(&q.file).unwrap();
        std::fs::rename(root.join("data"), &q.file).unwrap();
        assert!(q.read_inside(&root).is_some());
        std::fs::create_dir(root.join("subdir")).unwrap();
        assert!(q.read_inside(&root.join("subdir")).is_none());
        std::fs::remove_dir_all(root).unwrap();
    }
}
