#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct View {
    pub path: String,
    pub cursor: Option<String>,
}
