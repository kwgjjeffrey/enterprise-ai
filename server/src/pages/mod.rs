mod api;
mod install;
pub(crate) use install::install_page;
mod service;
mod source;
pub use api::ready_files;
pub use api::routes;
pub use service::root as service_root;
