//! An app release binds any nonempty subset of Page, Skill and Daemon.
//! The browser never executes a downloaded program. The local Builder is
//! responsible for checking the platform and activating verified components.
mod api;
mod dao;
mod model;
mod service;
pub use api::downloads;
pub use api::routes;
