//! Platform-owned immutable account identifier. Business records and grants retain UUID keys.
use serde::{Deserialize, Serialize};
use sqlx::{
    Decode, Encode, Postgres, Type,
    error::BoxDynError,
    postgres::{PgArgumentBuffer, PgHasArrayType, PgTypeInfo, PgValueRef},
};
use std::{fmt, str::FromStr};

#[derive(Clone, Copy, Debug, Eq, PartialEq, Ord, PartialOrd, Hash, Serialize, Deserialize)]
#[serde(try_from = "String", into = "String")]
pub struct UserId {
    bytes: [u8; 48],
    len: u8,
}
impl UserId {
    pub fn as_str(&self) -> &str {
        std::str::from_utf8(&self.bytes[..self.len as usize]).expect("validated ASCII account ID")
    }
}
impl FromStr for UserId {
    type Err = String;
    fn from_str(value: &str) -> Result<Self, Self::Err> {
        if value.is_empty()
            || value.len() > 48
            || !value
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"._-".contains(&b))
            || !value.as_bytes()[0].is_ascii_alphanumeric()
        {
            return Err("Invalid account identifier".into());
        }
        let mut bytes = [0; 48];
        bytes[..value.len()].copy_from_slice(value.as_bytes());
        Ok(Self {
            bytes,
            len: value.len() as u8,
        })
    }
}
impl TryFrom<String> for UserId {
    type Error = String;
    fn try_from(s: String) -> Result<Self, Self::Error> {
        s.parse()
    }
}
impl From<UserId> for String {
    fn from(id: UserId) -> Self {
        id.as_str().to_owned()
    }
}
impl fmt::Display for UserId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}
impl Type<Postgres> for UserId {
    fn type_info() -> PgTypeInfo {
        <String as Type<Postgres>>::type_info()
    }
    fn compatible(ty: &PgTypeInfo) -> bool {
        <String as Type<Postgres>>::compatible(ty)
    }
}
impl PgHasArrayType for UserId {
    fn array_type_info() -> PgTypeInfo {
        <String as PgHasArrayType>::array_type_info()
    }
}
impl<'q> Encode<'q, Postgres> for UserId {
    fn encode_by_ref(
        &self,
        buf: &mut PgArgumentBuffer,
    ) -> Result<sqlx::encode::IsNull, BoxDynError> {
        self.as_str().encode_by_ref(buf)
    }
}
impl<'r> Decode<'r, Postgres> for UserId {
    fn decode(v: PgValueRef<'r>) -> Result<Self, BoxDynError> {
        Ok(<&str as Decode<Postgres>>::decode(v)?.parse()?)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn identifiers_preserve_email_prefixes_without_identifier_injection() {
        for id in [
            "alice",
            "alice.smith",
            "a-b_2",
            "49730002-8f0a-495c-99ee-90d2db50b1d0",
        ] {
            assert_eq!(id.parse::<UserId>().unwrap().to_string(), id);
        }
        for id in ["", "Alice", "../x", "x' OR true", "a/b", "_name"] {
            assert!(id.parse::<UserId>().is_err());
        }
    }
}
