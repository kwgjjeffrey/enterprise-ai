//! An app release binds any nonempty subset of Page, Skill and Local.
//! The browser never executes a downloaded program. The platform installer checks
//! the invited release and activates it without registering the authoring tools.
mod api;
mod dao;
mod local;
mod model;
mod service;
pub use api::downloads;
pub use api::routes;
