//! Complete application-supplied YAML definitions, including invocation declarations.
mod api;
pub mod discovery;
mod model;
pub mod page;
mod presentation;
mod service;
pub use api::{browser_view, source, view};
pub use model::Catalog;
pub use service::valid_path;
