//! An app release binds any nonempty subset of Page, Skill and Local.
//! The browser never executes a downloaded program. The local Builder is
//! responsible for checking the platform and activating verified components.
mod api;
mod dao;
mod local;
mod model;
mod service;
pub use api::downloads;
pub use api::routes;
