pub mod api;
pub mod dao;
pub(crate) mod model;
pub(crate) mod resume_parser;
mod service;

pub(crate) use service::summarize;
