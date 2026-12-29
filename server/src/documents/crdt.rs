//! The persisted document is a Yjs V1 update for Tiptap's "default" XML fragment.
//! The plain-text search/Agent projection is derived on the server, never supplied
//! alongside a binary update. CRDT edits use UTF-16 offsets. Projected
//! references use the same Unicode scalar offsets as semantic text selections.
use crate::{
    http::ApiError,
    objects::inline::{self, Span},
};
use yrs::types::Attrs;
use yrs::updates::decoder::Decode;
use yrs::{
    Any, Doc, OffsetKind, Options, Out, ReadTxn, StateVector, Text, Transact, Update, Xml,
    XmlElementPrelim, XmlElementRef, XmlFragment, XmlFragmentRef, XmlOut, XmlTextPrelim,
    XmlTextRef,
};

const MAX_STATE: usize = 8 * 1024 * 1024;
const MAX_TEXT: usize = 1024 * 1024;
const MAX_NODES: usize = 25_000;
const ROOT: &str = "default";

#[derive(Debug)]
pub struct Body {
    pub state: Vec<u8>,
    pub text: String,
    pub references: Vec<Span>,
    pub starts_with_heading: bool,
    pub delta: Option<Vec<u8>>,
}

pub enum Change {
    New(String),
    Template([&'static str; 4], String),
    Append(String),
    ReplaceText { find: String, replacement: String },
    Merge(Vec<u8>),
    Replay(Vec<Vec<u8>>),
}

/// Validation and projection can be CPU-intensive for long documents. Never
/// hold up an Axum worker or share a mutable CRDT across a SQL rollback.
pub async fn change(state: Vec<u8>, change: Change) -> Result<Body, ApiError> {
    tokio::task::spawn_blocking(move || apply(&state, change))
        .await
        .map_err(|_| ApiError::Invalid("Invalid document update.".into()))?
}

fn invalid(detail: &str) -> ApiError {
    ApiError::Invalid(detail.to_string())
}

fn apply(state: &[u8], change: Change) -> Result<Body, ApiError> {
    let doc = Doc::with_options(Options {
        offset_kind: OffsetKind::Utf16,
        ..Options::default()
    });
    let root = doc.get_or_insert_xml_fragment(ROOT);
    if !state.is_empty() {
        import(&doc, state)?;
    }
    let delta = match change {
        Change::New(text) => {
            write_paragraphs(&doc, &root, &text)?;
            None
        }
        Change::Template(headings, text) => {
            let mut txn = doc.transact_mut();
            for (index, name) in headings.into_iter().enumerate() {
                let heading = root.push_back(&mut txn, XmlElementPrelim::empty("heading"));
                heading.insert_attribute(&mut txn, "level", 2);
                heading.push_back(&mut txn, XmlTextPrelim::new(name));
                if index == 3 {
                    let list = root.push_back(&mut txn, XmlElementPrelim::empty("taskList"));
                    let item = list.push_back(&mut txn, XmlElementPrelim::empty("taskItem"));
                    item.insert_attribute(&mut txn, "checked", false);
                    item.push_back(&mut txn, XmlElementPrelim::empty("paragraph"));
                } else {
                    root.push_back(&mut txn, XmlElementPrelim::empty("paragraph"));
                }
            }
            drop(txn);
            // Match Tiptap's trailing paragraph after a list. Merely opening
            // a template must never create a phantom edit in its history.
            write_paragraphs(&doc, &root, &text)?;
            None
        }
        Change::Append(text) => Some(write_paragraphs(&doc, &root, &text)?),
        Change::ReplaceText { find, replacement } => {
            Some(replace_text(&doc, &root, &find, &replacement)?)
        }
        Change::Merge(bytes) => {
            let integrated = import(&doc, &bytes)?;
            integrated.then_some(bytes)
        }
        Change::Replay(deltas) => {
            for bytes in deltas {
                import(&doc, &bytes)?;
            }
            None
        }
    };
    let txn = doc.transact();
    if txn.has_missing_updates() {
        return Err(ApiError::Conflict(
            "An earlier edit is missing. Reconnect before sending these changes.",
        ));
    }
    if txn.root_refs().any(|(name, _)| name != ROOT) {
        return Err(invalid("Unknown document fragment."));
    }
    let mut projection = Projection::default();
    projection.walk(&txn, &root, "doc", 0)?;
    if projection.text.len() > MAX_TEXT {
        return Err(invalid("The document exceeds the 1 MiB text limit."));
    }
    let state = txn.encode_state_as_update_v1(&StateVector::default());
    if state.len() > MAX_STATE {
        return Err(invalid("The document exceeds the editing size limit."));
    }
    Ok(Body {
        state,
        text: projection.text,
        references: projection.references,
        starts_with_heading: matches!(root.children(&txn).next(), Some(XmlOut::Element(first)) if first.tag().as_ref() == "heading"),
        delta,
    })
}

fn import(doc: &Doc, bytes: &[u8]) -> Result<bool, ApiError> {
    let update = Update::decode_v1(bytes).map_err(|_| invalid("Malformed document update."))?;
    let mut txn = doc.transact_mut();
    txn.apply_update(update)
        .map_err(|_| invalid("Cannot integrate this document update."))?;
    Ok(txn.before_state() != &txn.state_vector() || !txn.delete_set().is_empty())
}

fn write_paragraphs(doc: &Doc, root: &XmlFragmentRef, text: &str) -> Result<Vec<u8>, ApiError> {
    if text.len() > MAX_TEXT || text.contains('\0') || text.split('\n').count() > MAX_NODES / 2 {
        return Err(invalid(
            "The text is too long or contains a null character.",
        ));
    }
    let mut txn = doc.transact_mut();
    for line in text.split('\n') {
        let paragraph = root.push_back(&mut txn, XmlElementPrelim::empty("paragraph"));
        let line = line.strip_suffix('\r').unwrap_or(line);
        if !line.is_empty() {
            paragraph.push_back(&mut txn, XmlTextPrelim::new(line));
        }
    }
    Ok(txn.encode_update_v1())
}

fn replace_text(
    doc: &Doc,
    root: &XmlFragmentRef,
    find: &str,
    replacement: &str,
) -> Result<Vec<u8>, ApiError> {
    if find.is_empty()
        || find.len() > 4096
        || replacement.len() > MAX_TEXT
        || find.contains(['\r', '\n'])
        || replacement.contains(['\0', '\r', '\n'])
    {
        return Err(invalid(
            "Use a nonempty phrase and one line of replacement text.",
        ));
    }
    // A phrase can cross a formatting boundary inside an XmlText. Preserve the
    // marks on its first character. Never replace an ambiguous match silently.
    let mut target = None;
    {
        let txn = doc.transact();
        for node in root.successors(&txn) {
            let XmlOut::Text(node) = node else { continue };
            let mut content = String::new();
            let mut spans = Vec::new();
            for part in node.diff(&txn, |_| ()) {
                let Out::Any(Any::String(chunk)) = part.insert else {
                    return Err(invalid("Unsupported embedded object."));
                };
                content.push_str(&chunk);
                spans.push((content.len(), part.attributes));
            }
            if let Some(start) = content.find(find) {
                let next = start + find.chars().next().unwrap().len_utf8();
                if target.is_some() || content[next..].contains(find) {
                    return Err(invalid(
                        "More than one match. Use a longer phrase or replace the selection.",
                    ));
                }
                let attrs = spans
                    .into_iter()
                    .find(|(end, _)| *end > start)
                    .and_then(|(_, attrs)| attrs)
                    .map(|attrs| *attrs)
                    .unwrap_or_default();
                target = Some((node, content[..start].encode_utf16().count() as u32, attrs));
            }
        }
    }
    let (node, offset, attrs) =
        target.ok_or_else(|| invalid("No matching phrase in a single text block."))?;
    let mut txn = doc.transact_mut();
    node.remove_range(&mut txn, offset, find.encode_utf16().count() as u32);
    if !replacement.is_empty() {
        node.insert_with_attributes(&mut txn, offset, replacement, attrs);
    }
    Ok(txn.encode_update_v1())
}

#[derive(Default)]
struct Projection {
    text: String,
    references: Vec<Span>,
    embeds: usize,
    counted_bytes: usize,
    blocks: usize,
    nodes: usize,
}

impl Projection {
    // Never store titles, transcripts, cell values or executable URLs in
    // the node. Readers resolve each locator under their own grants.
    fn embed<T: ReadTxn>(&mut self, txn: &T, el: &XmlElementRef) -> Result<(), ApiError> {
        let get = |key| match el.get_attribute(txn, key) {
            Some(Out::Any(Any::String(s))) => Ok(s),
            _ => Err(invalid("Incomplete preview block.")),
        };
        let kind = get("kind")?;
        let id = get("sourceId")?;
        let label = match kind.as_ref() {
            "spreadsheet" | "taskList" | "document" | "conversation"
                if id.len() == 36 && uuid::Uuid::try_parse(&id).is_ok() =>
            {
                match kind.as_ref() {
                    "spreadsheet" => "[Spreadsheet]",
                    "taskList" => "[Task list]",
                    "document" => "[Document]",
                    _ => "[Conversation]",
                }
            }
            "codex" | "myflicker" | "workbuddy" | "orca"
                if !id.is_empty()
                    && id.len() <= 200
                    && id
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"-_.:".contains(&b)) =>
            {
                "[Agent session]"
            }
            _ => return Err(invalid("Unsupported preview source.")),
        };
        self.embeds += 1;
        if self.embeds > 100 {
            return Err(invalid("Use up to 100 previews per document."));
        }
        self.text.push_str(label);
        Ok(())
    }

    fn reference<T: ReadTxn>(&mut self, txn: &T, el: &XmlElementRef) -> Result<(), ApiError> {
        // Validate an actual inline atom, never infer links from user text.
        let get = |key| match el.get_attribute(txn, key) {
            Some(Out::Any(Any::String(s))) => Ok(s),
            _ => Err(invalid("Incomplete object reference.")),
        };
        let label = get("label")?;
        let path = get("path")?;
        inline::validate(&path, &label)?;
        if self.references.len() >= 4096 {
            return Err(invalid("Too many object references in the document."));
        }
        let start = self.references.last().map_or(0, |s| s.end)
            + self.text[self.counted_bytes..].chars().count();
        self.text.push('@');
        self.text.push_str(&label);
        self.counted_bytes = self.text.len();
        self.references.push(Span {
            start,
            end: start + 1 + label.chars().count(),
            path: path.to_string(),
        });
        Ok(())
    }
    fn walk<T: ReadTxn>(
        &mut self,
        txn: &T,
        fragment: &impl XmlFragment,
        parent: &str,
        depth: usize,
    ) -> Result<(), ApiError> {
        if depth > 40 {
            return Err(invalid("This document is nested too deeply."));
        }
        let mut count = 0;
        for child in fragment.children(txn) {
            self.nodes += 1;
            if self.nodes > MAX_NODES {
                return Err(invalid("Too many document blocks."));
            }
            match child {
                XmlOut::Element(el) => {
                    let tag = el.tag().as_ref();
                    if !accepts(parent, tag, count) {
                        return Err(invalid("Unsupported document structure."));
                    }
                    validate_attributes(txn, &el)?;
                    if matches!(
                        tag,
                        "paragraph" | "heading" | "codeBlock" | "horizontalRule" | "previewBlock"
                    ) {
                        if self.blocks > 0 {
                            self.text.push('\n');
                        }
                        self.blocks += 1;
                        if tag == "previewBlock" {
                            self.embed(txn, &el)?;
                        }
                    } else if tag == "officeReference" {
                        self.reference(txn, &el)?;
                    } else if tag == "hardBreak" {
                        self.text.push('\n');
                    }
                    self.walk(txn, &el, tag, depth + 1)?;
                }
                XmlOut::Text(node) if matches!(parent, "paragraph" | "heading" | "codeBlock") => {
                    self.read_text(txn, &node)?;
                }
                _ => return Err(invalid("Unsupported document element.")),
            }
            count += 1;
        }
        // XmlNodes omits malformed non-XML children. Treat those as invalid
        // instead of exposing a partial view or making a browser repair them.
        if count != fragment.len(txn)
            || count == 0
                && !matches!(
                    parent,
                    "paragraph"
                        | "heading"
                        | "codeBlock"
                        | "horizontalRule"
                        | "hardBreak"
                        | "officeReference"
                        | "previewBlock"
                        | "tableRow"
                )
        {
            return Err(invalid("Incomplete document block."));
        }
        Ok(())
    }

    fn read_text<T: ReadTxn>(&mut self, txn: &T, node: &XmlTextRef) -> Result<(), ApiError> {
        for part in node.diff(txn, |_| ()) {
            let Out::Any(Any::String(text)) = part.insert else {
                return Err(invalid("Unsupported embedded object."));
            };
            if text.contains('\0') {
                return Err(invalid("Text must not contain null characters."));
            }
            if let Some(attrs) = part.attributes {
                validate_marks(&attrs)?;
            }
            self.text.push_str(&text);
        }
        Ok(())
    }
}

fn accepts(parent: &str, child: &str, index: u32) -> bool {
    match parent {
        "paragraph" | "heading" => matches!(child, "hardBreak" | "officeReference"),
        "orderedList" | "bulletList" => child == "listItem",
        "taskList" => child == "taskItem",
        "table" => child == "tableRow",
        "tableRow" => matches!(child, "tableHeader" | "tableCell"),
        "taskItem" | "listItem" if index == 0 => child == "paragraph",
        "doc" | "blockquote" | "tableHeader" | "tableCell" | "listItem" | "taskItem" => {
            matches!(
                child,
                "paragraph"
                    | "heading"
                    | "blockquote"
                    | "codeBlock"
                    | "horizontalRule"
                    | "previewBlock"
                    | "bulletList"
                    | "orderedList"
                    | "taskList"
                    | "table"
            )
        }
        _ => false,
    }
}

fn bounded_integer(value: &Any, maximum: i64) -> bool {
    matches!(value, Any::Number(n) if n.fract() == 0.0 && (1.0..=maximum as f64).contains(n))
}

fn validate_attributes<T: ReadTxn>(txn: &T, el: &XmlElementRef) -> Result<(), ApiError> {
    for (name, attribute) in el.attributes(txn) {
        let Out::Any(value) = attribute else {
            return Err(invalid("Unsupported nested attribute."));
        };
        let valid = match (el.tag().as_ref(), name) {
            ("previewBlock", "kind" | "sourceId") => matches!(value, Any::String(_)),
            ("officeReference", "path" | "label") => matches!(value, Any::String(_)),
            ("heading", "level") => bounded_integer(&value, 6),
            ("taskItem", "checked") => matches!(value, Any::Bool(_)),
            ("orderedList", "start") => bounded_integer(&value, 1_000_000) || value == Any::from(0),
            ("orderedList", "type") => {
                matches!(&value, Any::String(s) if matches!(s.as_ref(), "I"|"i"|"A"|"a"|"1"))
            }
            ("codeBlock", "language") => matches!(&value, Any::String(s) if s.len() <= 100),
            ("tableCell" | "tableHeader", "align") => {
                matches!(&value,Any::String(s) if matches!(s.as_ref(),"left"|"center"|"right"))
            }
            ("tableCell" | "tableHeader", "colspan" | "rowspan") => bounded_integer(&value, 256),
            ("tableCell" | "tableHeader", "colwidth") => matches!(&value, Any::Array(a)
                if a.len() <= 256 && a.iter().all(|w| bounded_integer(w, 10000) || *w == Any::from(0))),
            _ => false,
        };
        if !valid {
            return Err(invalid("Unsupported document attribute."));
        }
    }
    Ok(())
}

fn validate_marks(attrs: &Attrs) -> Result<(), ApiError> {
    for (key, value) in attrs {
        let Any::Map(attrs) = value else {
            return Err(invalid("Malformed text style."));
        };
        match key.as_ref() {
            "bold" | "italic" | "strike" | "underline" | "code" if attrs.is_empty() => (),
            "link" => {
                let Some(Any::String(href)) = attrs.get("href") else {
                    return Err(invalid("A link needs a destination."));
                };
                if href.len() > 4096
                    || href.chars().any(char::is_control)
                    || !url::Url::parse(href).is_ok_and(|url| {
                        matches!(url.scheme(), "http" | "https" | "mailto" | "tel")
                    })
                    || attrs.iter().any(|(name, value)| {
                        !matches!(name.as_str(), "href" | "target" | "rel" | "title" | "class")
                            || !matches!(value, Any::Null | Any::String(_))
                    })
                {
                    return Err(invalid("Use an HTTP, HTTPS, email or telephone link."));
                }
            }
            _ => return Err(invalid("Unsupported text style.")),
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn concurrent_edits_converge_and_retransmission_is_idempotent() {
        let initial = apply(&[], Change::New("Roadmap".into())).unwrap();
        let a = apply(&initial.state, Change::Append("Design".into())).unwrap();
        let b = apply(&initial.state, Change::Append("Engineering".into())).unwrap();
        let (ad, bd) = (a.delta.unwrap(), b.delta.unwrap());
        let merged = apply(&a.state, Change::Merge(bd.clone())).unwrap();
        let reverse = apply(&b.state, Change::Merge(ad.clone())).unwrap();
        assert_eq!(merged.text, reverse.text);
        assert!(merged.text.contains("Design") && merged.text.contains("Engineering"));
        let replay = apply(&initial.state, Change::Replay(vec![ad, bd.clone(), bd])).unwrap();
        assert_eq!(merged.text, replay.text);
    }

    #[test]
    fn exact_edits_keep_unicode_and_reject_ambiguous_or_missing_phrases() {
        let start = apply(&[], Change::New("👩‍💻 计划完成\nLaunch\nLaunch".into())).unwrap();
        let change = |find: &str| Change::ReplaceText {
            find: find.into(),
            replacement: "确认".into(),
        };
        let edited = apply(&start.state, change("完成")).unwrap();
        assert_eq!(edited.text, "👩‍💻 计划确认\nLaunch\nLaunch");
        assert!(apply(&start.state, change("Launch")).is_err());
        assert!(apply(&start.state, change("Unknown")).is_err());
    }

    #[test]
    fn inline_links_survive_replay_and_validate_their_shape() {
        fn fixture(path: &str) -> Vec<u8> {
            let doc = Doc::new();
            let root = doc.get_or_insert_xml_fragment(ROOT);
            let mut tx = doc.transact_mut();
            let p = root.push_back(&mut tx, XmlElementPrelim::empty("paragraph"));
            p.push_back(&mut tx, XmlTextPrelim::new("🌿提及 "));
            for _ in 0..2 {
                let tag = p.push_back(&mut tx, XmlElementPrelim::empty("officeReference"));
                tag.insert_attribute(&mut tx, "label", "人事");
                tag.insert_attribute(&mut tx, "path", path.to_owned());
            }
            tx.encode_state_as_update_v1(&StateVector::default())
        }
        let a = apply(&[], Change::Merge(fixture("sem://people/users/owner"))).unwrap();
        assert_eq!(a.text, "🌿提及 @人事@人事");
        assert_eq!((a.references[0].start, a.references[1].end), (4, 10));
        let b = apply(&a.state, Change::Append("下一行".into())).unwrap();
        assert_eq!(b.text, "🌿提及 @人事@人事\n下一行");
        assert_eq!(b.references.len(), 2);
        assert!(apply(&[], Change::Merge(fixture("javascript:alert(1)"))).is_err());
    }

    #[test]
    fn preview_blocks_only_project_kind_and_preserve_locators_on_replay() {
        fn block(kind: &str, id: &str, extra: bool) -> Vec<u8> {
            let doc = Doc::new();
            let root = doc.get_or_insert_xml_fragment(ROOT);
            let mut tx = doc.transact_mut();
            let el = root.push_back(&mut tx, XmlElementPrelim::empty("previewBlock"));
            el.insert_attribute(&mut tx, "kind", kind.to_string());
            el.insert_attribute(&mut tx, "sourceId", id.to_string());
            if extra {
                el.insert_attribute(&mut tx, "body", "private");
            }
            tx.encode_state_as_update_v1(&StateVector::default())
        }
        let id = uuid::Uuid::new_v4().to_string();
        for (kind, title) in [
            ("spreadsheet", "[Spreadsheet]"),
            ("taskList", "[Task list]"),
            ("conversation", "[Conversation]"),
            ("document", "[Document]"),
            ("codex", "[Agent session]"),
        ] {
            let a = apply(&[], Change::Merge(block(kind, &id, false))).unwrap();
            let b = apply(&a.state, Change::Append("Notes".into())).unwrap();
            assert_eq!(b.text, format!("{title}\nNotes"));
            assert!(b.references.is_empty());
            assert_eq!(
                apply(&a.state, Change::Replay(vec![b.delta.unwrap()]))
                    .unwrap()
                    .text,
                b.text
            );
            assert!(apply(&[], Change::Merge(block(kind, &id, true))).is_err());
            assert!(
                apply(
                    &[],
                    Change::Merge(block(kind, "https://example.org", false))
                )
                .is_err()
            );
        }
        assert!(apply(&[], Change::Merge(block("iframe", &id, false))).is_err());
    }

    #[test]
    fn rejects_foreign_formats_and_updates_missing_their_predecessors() {
        let initial = apply(&[], Change::New("First".into())).unwrap();
        assert!(apply(&initial.state, Change::Merge(vec![0xff, 0xff])).is_err());
        let a = apply(&initial.state, Change::Append("Second".into())).unwrap();
        assert!(apply(&[], Change::Merge(a.delta.unwrap())).is_err());
        let doc = Doc::new();
        let root = doc.get_or_insert_xml_fragment(ROOT);
        root.push_back(&mut doc.transact_mut(), XmlElementPrelim::empty("script"));
        let bytes = doc
            .transact()
            .encode_state_as_update_v1(&StateVector::default());
        assert!(apply(&initial.state, Change::Merge(bytes)).is_err());
    }
}
