//! Resolve explicit execution targets independently of the application hosting technology.
mod api;
mod dao;
mod projector;
mod service;
pub(crate) use api::sql_stage;
pub use api::{resolve, sql};
pub use dao::replace as project;
pub use projector::extract;
use service::{Resolve, SqlRequest, resolve_request, resolve_sql};
