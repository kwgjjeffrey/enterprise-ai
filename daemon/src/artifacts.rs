use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use tokio::io::AsyncReadExt;

const MAX_BYTES: usize = 16 * 1024 * 1024;

pub fn project_dir() -> &'static Path {
    Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap()
}

pub fn output_dir() -> PathBuf {
    project_dir().join("daemon/artifacts")
}

pub fn generated_image(item: &Value) -> Option<Value> {
    let result = item["result"].as_str()?;
    if result.len() > MAX_BYTES.div_ceil(3) * 4 {
        return None;
    }
    let mime = match result {
        x if x.starts_with("iVBORw0KGgo") => "image/png",
        x if x.starts_with("/9j/") => "image/jpeg",
        x if x.starts_with("R0lGOD") => "image/gif",
        x if x.starts_with("UklGR") => "image/webp",
        _ => return None,
    };
    let filename = item["savedPath"]
        .as_str()
        .and_then(|path| Path::new(path).file_name())
        .and_then(|name| name.to_str())
        .unwrap_or("Codex image");
    Some(json!({"type":"image","image":format!("data:{mime};base64,{result}"),"filename":filename}))
}

pub async fn local_file(reference: &str) -> Option<Value> {
    let root = tokio::fs::canonicalize(output_dir()).await.ok()?;
    let path = Path::new(reference);
    let path = if path.is_absolute() {
        path.to_owned()
    } else {
        root.join(path.strip_prefix("daemon/artifacts").unwrap_or(path))
    };
    let path = tokio::fs::canonicalize(path).await.ok()?;
    if !path.starts_with(&root) {
        return None;
    }
    let mut file = tokio::fs::File::open(&path).await.ok()?;
    let metadata = file.metadata().await.ok()?;
    if !metadata.is_file() || metadata.len() > MAX_BYTES as u64 {
        return None;
    }
    let mut data = Vec::with_capacity(metadata.len() as usize);
    (&mut file)
        .take(MAX_BYTES as u64 + 1)
        .read_to_end(&mut data)
        .await
        .ok()?;
    if data.len() > MAX_BYTES {
        return None;
    }
    let filename = path.file_name()?.to_str()?;
    let mime = match path
        .extension()
        .and_then(|ext| ext.to_str())
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("svg") => "image/svg+xml",
        Some("pdf") => "application/pdf",
        Some("csv") => "text/csv",
        Some("txt" | "md" | "py" | "log") => "text/plain",
        Some("json") => "application/json",
        _ => "application/octet-stream",
    };
    let data = STANDARD.encode(data);
    Some(if mime.starts_with("image/") {
        json!({"type":"image","image":format!("data:{mime};base64,{data}"),"filename":filename})
    } else {
        json!({"type":"file","data":data,"filename":filename,"mimeType":mime})
    })
}
