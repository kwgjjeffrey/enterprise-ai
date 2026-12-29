use super::*;

#[test]
fn every_column_round_trips_and_bounds_are_strict() {
    for col in 1..=MAX_COLUMNS {
        for row in [1, 100, MAX_ROWS] {
            assert_eq!(parse_address(&address(row, col)).unwrap(), (row, col));
        }
    }
    assert_eq!(address(MAX_ROWS, MAX_COLUMNS), "AMJ100000");
    for s in [
        "", "A", "A0", "A01", "A-1", "@1", " A1", "A1 ", "AMK1", "A100001", "B12C", "123", "表1",
        "1A",
    ] {
        assert!(parse_address(s).is_err(), "{s}");
    }
    assert_eq!(parse_range("a1:Z9").unwrap(), [1, 1, 9, 26]);
    assert_eq!(parse_range("C3").unwrap(), [3, 3, 3, 3]);
    for s in ["B2:A1", "A1:B2:C3", "A1:AZ9999"] {
        assert!(parse_range(s).is_err());
    }
}

#[test]
fn rename_only_changes_real_direct_sheet_references() {
    assert_eq!(
        rewrite_references(
            r#"=SUM(Data!A1,'dAtA'!B60,Metadata!Z1,"DATA!D4")"#,
            "Data",
            "Q1's"
        ),
        Some(r#"=SUM('Q1''s'!A1,'Q1''s'!B60,Metadata!Z1,"DATA!D4")"#.into())
    );
    assert_eq!(
        rewrite_references("='Q1''s'!A1+'Q1''s'!B2", "Q1's", "数据"),
        Some("='数据'!A1+'数据'!B2".into())
    );
    assert_eq!(
        rewrite_references(r#"=INDIRECT("Data!A1")"#, "Data", "New"),
        None
    );
}

#[test]
fn updates_are_typed_deduplicated_and_sparse() {
    let edit = |addr: &str| Edit {
        address: addr.into(),
        input: Some(String::new()),
        style: None,
    };
    assert!(batch(Uuid::nil(), vec![edit("A1"), edit("a1")]).is_err());
    assert!(
        batch(
            Uuid::nil(),
            vec![Edit {
                address: "B2".into(),
                input: None,
                style: None
            }]
        )
        .is_err()
    );
    assert_eq!(serde_json::to_string(&Style::default()).unwrap(), "{}");
    assert!(checked_color("#DdeE66"));
    for color in ["#abc", "blue", "#FFFFFg", "url(x)"] {
        assert!(!checked_color(color));
    }
    assert!(serde_json::from_str::<Style>(r#"{"bold":true,"extra":true}"#).is_err());
}

#[test]
fn invalid_sheet_names_are_rejected() {
    for name in [
        "",
        "a/b",
        "Q1?",
        "[A]",
        "a\\b",
        "tab*",
        "tag:",
        "'abc",
        "abc'",
        "Good\0name",
    ] {
        assert!(checked_name(&mut name.to_owned(), true).is_err(), "{name}");
    }
    assert!(checked_name(&mut "CFO's Plan".into(), true).is_ok());
}
