//! Rebuildable search projection; metadata remains the source of truth.
mod api;
mod service;
pub use api::search;
pub use service::{Embedding, embed_pending, prepare, project};
