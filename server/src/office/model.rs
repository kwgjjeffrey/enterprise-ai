#[derive(Clone, serde::Serialize, serde::Deserialize)]
pub struct Office {
    pub name: String,
    pub address: String,
    pub floors: Vec<Floor>,
}
#[derive(Clone, serde::Serialize, serde::Deserialize)]
pub struct Floor {
    pub name: String,
    pub rooms: Vec<String>,
}
