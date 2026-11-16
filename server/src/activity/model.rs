use crate::http::ApiError;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    ResumeEvaluation,
    Test,
    InterviewArrangement,
    Interview,
    Offer,
}
#[derive(Deserialize)]
pub struct Input {
    pub kind: Kind,
    #[serde(flatten)]
    pub fields: Map<String, Value>,
}
impl Input {
    pub fn decode<T: serde::de::DeserializeOwned>(self) -> Result<T, ApiError> {
        if !matches!(self.kind, Kind::InterviewArrangement)
            && self.fields.get("saveToJob").and_then(Value::as_bool) == Some(true)
        {
            return Err(ApiError::Invalid(
                "Save to job is available when scheduling an interview.".into(),
            ));
        }
        if !matches!(self.kind, Kind::Interview)
            && self
                .fields
                .get("arrangementId")
                .is_some_and(|v| !v.is_null())
        {
            return Err(ApiError::Invalid(
                "Only interview feedback can reference an arrangement.".into(),
            ));
        }
        serde_json::from_value(Value::Object(self.fields))
            .map_err(|error| ApiError::Invalid(error.to_string()))
    }
}
pub fn project<T: Serialize>(kind: &str, record: T) -> Result<Value, ApiError> {
    let mut value =
        serde_json::to_value(record).map_err(|error| ApiError::Invalid(error.to_string()))?;
    let object = value.as_object_mut().expect("domain record");
    object.insert("kind".into(), Value::String(kind.into()));
    object.entry("arrangementId").or_insert(Value::Null);
    object.remove("updatedAt");
    Ok(value)
}
