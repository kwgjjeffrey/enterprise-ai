//! Application-supplied YAML metadata and paired invocation bindings.
mod api;
mod model;
mod service;
pub use api::view;
pub use model::Catalog;
pub use service::valid_path;
