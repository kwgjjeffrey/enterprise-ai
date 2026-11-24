//! Complete application-supplied YAML definitions, including invocation declarations.
mod api;
pub mod discovery;
mod model;
pub mod page;
mod presentation;
pub(crate) mod runtime;
mod service;
pub mod store;
pub use api::{browser_view, source, view};
pub use model::Catalog;
pub use runtime::{Filter, Registration, catalog, register};
pub use service::valid_path;
