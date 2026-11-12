//! Resolve explicit execution targets independently of the application hosting technology.
mod api;
mod service;
pub use api::{resolve, sql};
use service::{Resolve, SqlRequest, resolve_request, resolve_sql};
