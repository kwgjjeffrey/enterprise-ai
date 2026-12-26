//! Browser attachments map to the installed Codex App Server UserInput protocol.
//! Protocol verified with codex-cli 0.155.0 app-server generate-ts (v2/UserInput).
use anyhow::{Result, bail};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Deserialize;
use serde_json::{Value, json};

pub const MAX_MESSAGE_BYTES: usize = 32 * 1024 * 1024;
const MAX_IMAGE_BYTES: usize = 8 * 1024 * 1024;
const MAX_TOTAL_BYTES: usize = 20 * 1024 * 1024;
#[derive(Deserialize, serde::Serialize)]
pub struct Image {
    pub url: String,
}

pub fn input(text: &str, images: &[Image]) -> Result<Vec<Value>> {
    if text.trim().is_empty() && images.is_empty() {
        bail!("The message is empty.");
    }
    if text.len() > 256 * 1024 {
        bail!("The message text is too long.");
    }
    if images.len() > 4 {
        bail!("Send up to 4 images at a time.");
    }
    let mut parts = Vec::new();
    if !text.trim().is_empty() {
        parts.push(json!({"type":"text","text":text,"text_elements":[]}));
    }
    let mut total = 0;
    for image in images {
        let Some((header, encoded)) = image.url.split_once(',') else {
            bail!("Invalid image data.");
        };
        if encoded.len() > MAX_IMAGE_BYTES.div_ceil(3) * 4 {
            bail!("Each image must be 8 MB or smaller.");
        }
        let bytes = STANDARD
            .decode(encoded)
            .map_err(|_| anyhow::anyhow!("Invalid image encoding."))?;
        let valid = match header {
            "data:image/png;base64" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
            "data:image/jpeg;base64" => bytes.starts_with(b"\xff\xd8\xff"),
            "data:image/gif;base64" => bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a"),
            "data:image/webp;base64" => {
                bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP")
            }
            _ => false,
        };
        if !valid {
            bail!("Choose a PNG, JPEG, GIF or WebP image with matching image data.");
        }
        if bytes.len() > MAX_IMAGE_BYTES {
            bail!("Each image must be 8 MB or smaller.");
        }
        total += bytes.len();
        if total > MAX_TOTAL_BYTES {
            bail!("Images must total 20 MB or less.");
        }
        parts.push(json!({"type":"image","url":image.url}));
    }
    Ok(parts)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn image() -> Image {
        Image {
            url: format!(
                "data:image/png;base64,{}",
                STANDARD.encode(b"\x89PNG\r\n\x1a\nfixture")
            ),
        }
    }
    #[test]
    fn text_and_image_only_turns_use_native_image_parts() {
        let out = input("Look at this", &[image()]).unwrap();
        assert_eq!(out[0]["type"], "text");
        assert_eq!(out[1]["type"], "image");
        assert!(out[1].get("url").is_some());
        assert!(out[1].get("path").is_none());
        assert_eq!(input("", &[image()]).unwrap().len(), 1);
    }
    #[test]
    fn invalid_inputs_are_rejected_before_turn_start() {
        assert!(input("", &[]).is_err());
        assert!(
            input(
                "",
                &[Image {
                    url: "https://example.test/image.png".into()
                }]
            )
            .is_err()
        );
        assert!(
            input(
                "",
                &[Image {
                    url: "data:image/png;base64,c2VjcmV0".into()
                }]
            )
            .is_err()
        );
        assert!(input("", &(0..5).map(|_| image()).collect::<Vec<_>>()).is_err());
    }
}
