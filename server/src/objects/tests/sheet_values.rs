//! Exercise the authorized object API and check which cells were recomputed.
//! The editor uses the same revision/tombstone protocol as these fixtures.
use super::{at_revision, database, get, router};
use sqlx::PgPool;
use uuid::Uuid;

#[tokio::test]
#[ignore = "requires a disposable local PostgreSQL cluster with postgres access"]
async fn persisted_results_follow_transitive_dependencies_and_access() {
    database(exercise).await;
}

async fn revisions(pool: &PgPool, tab: Uuid) -> Vec<(i32, i64)> {
    sqlx::query_as(
        "SELECT row_idx,revision FROM sheet_reference_values WHERE tab_id=$1 ORDER BY row_idx",
    )
    .bind(tab)
    .fetch_all(pool)
    .await
    .unwrap()
}

async fn edit(pool: &PgPool, tab: Uuid, r: i32, c: i32, value: &str) {
    sqlx::query(
        "WITH next AS (UPDATE sheet_workbooks SET revision=revision+1 RETURNING id, revision)
         INSERT INTO sheet_cells(workbook_id,tab_id,row_idx,col_idx,input,revision)
            SELECT id,$1,$2,$3,$4,revision FROM next
         ON CONFLICT (workbook_id,tab_id,row_idx,col_idx) DO UPDATE
            SET input=EXCLUDED.input,revision=EXCLUDED.revision",
    )
    .bind(tab)
    .bind(r)
    .bind(c)
    .bind(value)
    .execute(pool)
    .await
    .unwrap();
}

async fn exercise(pool: PgPool) {
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO sheet_workbooks(owner_id,title,created_by_mutation,updated_by)
        VALUES ('u02','Cross-sheet',gen_random_uuid(),'u02') RETURNING id",
    )
    .fetch_one(&pool)
    .await
    .unwrap();
    let data = Uuid::new_v4();
    let report = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO sheet_tabs(workbook_id,id,ordinal,name)
        VALUES ($1,$2,1,'Data'),($1,$3,2,'Report')",
    )
    .bind(id)
    .bind(data)
    .bind(report)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query("INSERT INTO sheet_members VALUES ($1,'u01','viewer')")
        .bind(id)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query(
        "INSERT INTO sheet_cells(workbook_id,tab_id,row_idx,col_idx,input,revision) VALUES
        ($1,$2,1,1,'2',1),($1,$2,3,1,'4',1),($1,$2,4,1,'5',1),
        ($1,$3,1,1,'=SUM(Data!A1:A3)',1),($1,$3,2,1,'=A1*2',1),
        ($1,$3,3,1,'=Data!A4+1',1),($1,$3,4,1,'=1/0',1)",
    )
    .bind(id)
    .bind(data)
    .bind(report)
    .execute(&pool)
    .await
    .unwrap();
    let app = router(pool.clone());
    let book = format!("sem://sheets/workbooks/{id}");
    let path = format!("{book}/tabs/{report}/ranges/A2-A4");
    let first = get(&app, &path, None, 200).await;
    assert_eq!(first["cellCount"], 3);
    assert_eq!(first["cells"][0]["display"], "12");
    assert_eq!(first["cells"][1]["display"], "6");
    assert_eq!(first["cells"][2]["error"], true);
    assert_eq!(get(&app, &path, None, 200).await, first);
    assert_eq!(revisions(&pool, report).await, vec![(2, 1), (3, 1), (4, 1)]);
    assert!(revisions(&pool, data).await.is_empty());

    edit(&pool, data, 99999, 1, "90").await;
    at_revision(&app, &path, "1", 409).await;
    let unchanged = get(&app, &path, None, 200).await;
    assert_eq!(unchanged["cells"], first["cells"]);
    assert_eq!(revisions(&pool, report).await, vec![(2, 1), (3, 1), (4, 1)]);

    // A formerly empty address is a dependency even though no row existed.
    edit(&pool, data, 2, 1, "5").await;
    let updated = get(&app, &path, None, 200).await;
    assert_eq!(updated["cells"][0]["display"], "22");
    assert_eq!(revisions(&pool, report).await, vec![(2, 3), (3, 1), (4, 1)]);
    edit(&pool, data, 2, 1, "").await;
    assert_eq!(get(&app, &path, None, 200).await["cells"], first["cells"]);
    assert_eq!(revisions(&pool, report).await, vec![(2, 4), (3, 1), (4, 1)]);

    // Replace a formula outside the response, then edit its former input.
    edit(&pool, report, 1, 1, "=Data!A4").await;
    let replacement = get(&app, &path, None, 200).await;
    assert_eq!(replacement["cells"][0]["display"], "10");
    edit(&pool, data, 1, 1, "6").await;
    assert_eq!(
        get(&app, &path, None, 200).await["cells"],
        replacement["cells"]
    );
    assert_eq!(revisions(&pool, report).await, vec![(2, 5), (3, 1), (4, 1)]);
    edit(&pool, data, 4, 1, "8").await;
    let changed = get(&app, &path, None, 200).await;
    assert_eq!(changed["cells"][0]["display"], "16");
    assert_eq!(changed["cells"][1]["display"], "9");
    assert_eq!(revisions(&pool, report).await, vec![(2, 7), (3, 7), (4, 1)]);

    sqlx::raw_sql(
        r#"UPDATE sheet_workbooks SET revision=8;
        UPDATE sheet_cells SET style='{"format":"percent"}',revision=8 WHERE input='=A1*2';"#,
    )
    .execute(&pool)
    .await
    .unwrap();
    assert_eq!(
        get(&app, &path, None, 200).await["cells"][0]["display"],
        "1600.00%"
    );

    // Old results cannot survive compaction or a tab rename.
    sqlx::query("UPDATE sheet_workbooks SET revision=521")
        .execute(&pool)
        .await
        .unwrap();
    get(&app, &path, None, 200).await;
    assert_eq!(
        revisions(&pool, report).await,
        vec![(2, 521), (3, 521), (4, 521)]
    );
    sqlx::raw_sql(
        "UPDATE sheet_workbooks SET structure_revision=522,revision=522;
        UPDATE sheet_tabs SET name='Other' WHERE name='Data';",
    )
    .execute(&pool)
    .await
    .unwrap();
    assert_eq!(get(&app, &path, None, 200).await["cells"][1]["error"], true);

    // A spill from an anchor outside E6 must still be visible in E6.
    edit(&pool, report, 5, 4, "=SEQUENCE(2,2)").await;
    let spill = format!("{book}/tabs/{report}/ranges/E6");
    let result = get(&app, &spill, None, 200).await;
    assert_eq!(result["cells"][0]["display"], "4");
    assert_eq!(result["cells"][0]["spill"], true);
    let literal = format!("{book}/tabs/{data}/ranges/A1");
    assert_eq!(
        get(&app, &literal, None, 200).await["cells"][0]["input"],
        "6"
    );
    assert_eq!(revisions(&pool, data).await, vec![(1, 523)]);
    sqlx::query("DELETE FROM sheet_members WHERE user_id='u01'")
        .execute(&pool)
        .await
        .unwrap();
    for p in [path, spill, literal] {
        get(&app, &p, None, 404).await;
    }
}
