fn main() {
    println!("cargo:rerun-if-changed=../semantic-assets/recruitment/tables");
    let root = std::path::Path::new("../semantic-assets/recruitment/tables");
    let mut catalog = serde_json::Map::new();
    for entry in std::fs::read_dir(root).expect("table assets") {
        let path = entry.expect("table asset").path();
        if path.extension().and_then(|s| s.to_str()) != Some("yaml") {
            continue;
        }
        let definition: serde_json::Value =
            serde_yaml::from_slice(&std::fs::read(&path).expect("table source"))
                .expect("valid table YAML");
        let binding = &definition["invocation"];
        assert_eq!(definition["type"], "table");
        assert_eq!(binding["kind"], "sql");
        assert_eq!(binding["target"], "recruitment");
        assert_eq!(binding["source"], "recruitment");
        assert_eq!(binding["endpoint"], "/api/sql/query");
        let columns: Vec<_> = definition["columns"]
            .as_array()
            .expect("table columns")
            .iter()
            .map(|column| column["name"].as_str().expect("column name"))
            .collect();
        assert!(!columns.is_empty());
        let identity = format!(
            "recruitment/tables/{}",
            path.file_stem().unwrap().to_str().unwrap()
        );
        catalog.insert(identity,serde_json::json!({"schema":binding["schema"],"table":binding["table"],"columns":columns}));
    }
    std::fs::write(
        std::path::Path::new(&std::env::var("OUT_DIR").unwrap()).join("sql-catalog.json"),
        serde_json::to_vec(&catalog).unwrap(),
    )
    .expect("derived SQL catalog");
    println!("cargo:rerun-if-changed=migrations");
    println!("cargo:rerun-if-env-changed=ATS_CODE_REVISION");
    println!("cargo:rerun-if-changed=../.git/HEAD");
    let revision = std::env::var("ATS_CODE_REVISION")
        .ok()
        .or_else(|| {
            std::process::Command::new("git")
                .args(["rev-parse", "HEAD"])
                .output()
                .ok()
                .filter(|output| output.status.success())
                .map(|output| String::from_utf8_lossy(&output.stdout).trim().to_owned())
        })
        .unwrap_or_else(|| "unknown".to_owned());
    println!("cargo:rustc-env=ATS_CODE_REVISION={revision}");
}
