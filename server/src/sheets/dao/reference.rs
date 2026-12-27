//! SQL for bounded object reads. Every read runs inside the same authorized
//! repeatable-read transaction. Derived displays are published separately.
use super::*;
use crate::sheets::calculator::{Area, Input};

// Bump on engine, number-format or dependency semantics changes.
const ENGINE: i16 = 1;

pub async fn formulas(
    conn: &mut PgConnection,
    book: Uuid,
    since: Option<i64>,
) -> sqlx::Result<Vec<Input>> {
    // Delta queries need cleared or replaced formulas too. Do not bring back
    // unrelated text just to learn that the cell is now a literal.
    // Do not build one graph node per negative number in a financial sheet.
    // Keep compound expressions such as -B1 and +2*A1 for IronCalc to parse.
    const CANDIDATE: &str = "left(input,1) IN ('=','+','-') AND octet_length(input)>1
        AND input !~ '^[+-][0-9]+([.][0-9]+)?$'";
    if let Some(rev) = since {
        return sqlx::query_as(&format!(
            "SELECT tab_id,row_idx,col_idx,CASE WHEN {CANDIDATE} THEN input ELSE '' END,
            NULL::text FROM sheet_cells WHERE workbook_id=$1 AND revision>$2 LIMIT $3"
        ))
        .bind(book)
        .bind(rev)
        .bind(MAX_EDITS as i64 + 1)
        .fetch_all(conn)
        .await;
    }
    sqlx::query_as(&format!(
        "SELECT tab_id,row_idx,col_idx,input,NULL::text FROM sheet_cells WHERE workbook_id=$1 AND {CANDIDATE}"
    )).bind(book).fetch_all(conn).await
}

#[derive(sqlx::FromRow, Clone, Copy, Default)]
pub struct Extent {
    pub tab_id: Uuid,
    pub n: i64,
    pub r1: i32,
    pub c1: i32,
    pub r2: i32,
    pub c2: i32,
}

pub async fn extents(
    conn: &mut PgConnection,
    book: Uuid,
    scope: Option<(Uuid, [i32; 4])>,
) -> sqlx::Result<Vec<Extent>> {
    const SELECT: &str = "SELECT tab_id,count(*) AS n,min(row_idx) AS r1,min(col_idx) AS c1,
        max(row_idx) AS r2,max(col_idx) AS c2 FROM sheet_cells WHERE workbook_id=$1 AND input<>''";
    if let Some((tab, [r1, c1, r2, c2])) = scope {
        sqlx::query_as(&format!(
            "{SELECT} AND tab_id=$2 AND row_idx BETWEEN $3 AND $4
                AND col_idx BETWEEN $5 AND $6 GROUP BY tab_id"
        ))
        .bind(book)
        .bind(tab)
        .bind(r1)
        .bind(r2)
        .bind(c1)
        .bind(c2)
        .fetch_all(conn)
        .await
    } else {
        sqlx::query_as(&format!("{SELECT} GROUP BY tab_id"))
            .bind(book)
            .fetch_all(conn)
            .await
    }
}

#[derive(sqlx::FromRow)]
pub struct CellValue {
    pub tab_id: Uuid,
    pub r: i32,
    pub c: i32,
    pub input: String,
    pub format: Option<String>,
    pub cached: Option<i64>,
    pub display: Option<String>,
    pub error: bool,
}

pub async fn page(
    conn: &mut PgConnection,
    book: &Summary,
    tab: Uuid,
    [r1, c1, r2, c2]: [i32; 4],
    offset: usize,
    limit: usize,
) -> sqlx::Result<Vec<CellValue>> {
    sqlx::query_as(
        "SELECT s.tab_id, s.row_idx AS r,s.col_idx AS c,s.input,s.style->>'format' AS format,
                d.revision AS cached,d.display,coalesce(d.is_error,false) AS error
        FROM (SELECT tab_id,row_idx,col_idx,input,style,revision FROM sheet_cells
          WHERE workbook_id=$1 AND tab_id=$2 AND input<>'' AND row_idx BETWEEN $3 AND $4
            AND col_idx BETWEEN $5 AND $6 ORDER BY row_idx,col_idx OFFSET $7 LIMIT $8) s
        LEFT JOIN sheet_reference_values d ON d.workbook_id=$1 AND d.tab_id=s.tab_id
            AND d.row_idx=s.row_idx AND d.col_idx=s.col_idx AND d.engine=$9
            AND d.revision>=s.revision AND d.revision BETWEEN $10 AND $11
        ORDER BY s.row_idx,s.col_idx",
    )
    .bind(book.id)
    .bind(tab)
    .bind(r1)
    .bind(r2)
    .bind(c1)
    .bind(c2)
    .bind(offset as i64)
    .bind(limit as i64)
    .bind(ENGINE)
    .bind(book.structure_revision.max(book.revision - SYNC_WINDOW))
    .bind(book.revision)
    .fetch_all(conn)
    .await
}

pub async fn edits(
    conn: &mut PgConnection,
    id: Uuid,
    since: i64,
) -> sqlx::Result<Vec<(Uuid, i32, i32, i64)>> {
    sqlx::query_as(
        "SELECT tab_id,row_idx,col_idx,revision FROM sheet_cells
        WHERE workbook_id=$1 AND revision>$2 LIMIT $3",
    )
    .bind(id)
    .bind(since)
    .bind(MAX_EDITS as i64 + 1)
    .fetch_all(conn)
    .await
}

// Retrieve the union of sparse input ranges. Empty cells stay implicit even
// when referenced. Their later insertion will appear in the revision delta.
pub async fn dependencies(
    conn: &mut PgConnection,
    book: Uuid,
    tabs: &[Tab],
    areas: &[Area],
) -> sqlx::Result<Vec<Input>> {
    if areas.is_empty() {
        return Ok(vec![]);
    }
    let ids: Vec<_> = areas.iter().map(|a| tabs[a.tab].id).collect();
    let axis = |i: usize| areas.iter().map(|a| a.rect[i]).collect::<Vec<_>>();
    sqlx::query_as(
        "WITH coordinates AS MATERIALIZED (
        SELECT DISTINCT p.tab_id,p.row_idx,p.col_idx FROM unnest($2::uuid[],$3::int[],$4::int[],$5::int[],$6::int[]) a(tab,r1,c1,r2,c2)
        CROSS JOIN LATERAL (SELECT tab_id,row_idx,col_idx FROM sheet_cells
           WHERE workbook_id=$1 AND tab_id=a.tab AND row_idx BETWEEN a.r1 AND a.r2
               AND col_idx BETWEEN a.c1 AND a.c2 AND input<>'' OFFSET 0) p
        )
        SELECT s.tab_id,s.row_idx,s.col_idx,s.input,s.style->>'format'
        FROM coordinates k JOIN sheet_cells s USING(tab_id,row_idx,col_idx)
        WHERE s.workbook_id=$1",
    )
    .bind(book)
    .bind(ids)
    .bind(axis(0))
    .bind(axis(1))
    .bind(axis(2))
    .bind(axis(3))
    .fetch_all(conn)
    .await
}

pub struct Calculated {
    pub tab: Uuid,
    pub r: i32,
    pub c: i32,
    pub display: Option<String>,
    pub error: bool,
}

// Never wait for a writer or publish a stale snapshot over a newer revision.
// The condition also covers multiple API processes serving the same database.
pub async fn save(pool: &PgPool, book: &Summary, values: &[Calculated]) -> sqlx::Result<()> {
    if values.is_empty() {
        return Ok(());
    }
    sqlx::query("WITH current_book AS MATERIALIZED (
        SELECT id FROM sheet_workbooks WHERE id=$1 AND revision=$2 AND NOT archived FOR SHARE SKIP LOCKED
    )
    INSERT INTO sheet_reference_values(workbook_id,tab_id,row_idx,col_idx,revision,engine,display,is_error)
        SELECT b.id,p.t,p.r,p.c,$2,$3,p.d,p.e FROM current_book b CROSS JOIN
          unnest($4::uuid[],$5::int[],$6::int[],$7::text[],$8::bool[]) p(t,r,c,d,e)
        ORDER BY p.t,p.r,p.c
    ON CONFLICT (workbook_id,tab_id,row_idx,col_idx) DO UPDATE SET revision=$2,
        engine=$3,display=EXCLUDED.display,is_error=EXCLUDED.is_error
        WHERE sheet_reference_values.revision < $2 OR sheet_reference_values.engine <> $3")
        .bind(book.id).bind(book.revision).bind(ENGINE)
        .bind(values.iter().map(|v|v.tab).collect::<Vec<_>>())
        .bind(values.iter().map(|v|v.r).collect::<Vec<_>>())
        .bind(values.iter().map(|v|v.c).collect::<Vec<_>>())
        .bind(values.iter().map(|v|v.display.as_deref()).collect::<Vec<_>>())
        .bind(values.iter().map(|v|v.error).collect::<Vec<_>>())
        .execute(pool).await?;
    Ok(())
}
