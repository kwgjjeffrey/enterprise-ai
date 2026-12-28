//! One access-filtered library. The editor APIs remain authoritative for writes.
use super::*;
use axum::extract::Query;
use uuid::Uuid;

#[derive(Deserialize, Default)]
#[serde(default, deny_unknown_fields)]
pub(super) struct Filters {
    q: String,
    scope: String,
    kind: String,
    offset: i64,
    #[serde(rename = "folderId")]
    folder_id: Option<Uuid>,
}

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
struct File {
    kind: String,
    id: Uuid,
    title: String,
    owner_id: String,
    owner_name: String,
    role: String,
    updated_by: String,
    updated_at: i64,
    revision: i64,
    archived: bool,
    excerpt: String,
    cell_count: i32,
    folder_id: Option<Uuid>,
}

pub(super) async fn list(
    State(assets): State<Assets>,
    Extension(actor): Extension<UserId>,
    Extension(access): Extension<AssetAccess>,
    headers: HeaderMap,
    Query(filters): Query<Filters>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let q = filters.q.trim();
    if q.chars().count() > 180
        || !(0..=1_000_000).contains(&filters.offset)
        || !matches!(
            filters.scope.as_str(),
            "" | "all" | "mine" | "shared" | "archived"
        )
        || !matches!(
            filters.kind.as_str(),
            "" | "all" | "document" | "spreadsheet" | "taskList"
        )
    {
        return Err(ApiError::Invalid("Invalid document search.".into()));
    }

    let (docs, sheets, tasks) = tokio::try_join!(
        grants(&assets, actor, &access, &headers, "docs"),
        grants(&assets, actor, &access, &headers, "sheets"),
        grants(&assets, actor, &access, &headers, "task-lists"),
    )?;
    let mut types = Vec::new();
    let mut creatable = Vec::new();
    for (kind, (read, create)) in [
        ("document", docs),
        ("spreadsheet", sheets),
        ("taskList", tasks),
    ] {
        if read {
            types.push(kind);
        }
        if create {
            creatable.push(kind);
        }
    }
    let include = |kind| matches!(filters.kind.as_str(), "" | "all") || filters.kind == kind;
    let mut tx = assets.pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        .execute(&mut *tx)
        .await?;
    let folders = if types.is_empty() {
        Vec::new()
    } else {
        folders::list(&mut tx, actor).await?
    };
    if filters
        .folder_id
        .is_some_and(|id| !folders.iter().any(|folder| folder.id == id))
    {
        return Err(ApiError::NotFound("Folder no longer available."));
    }
    let mut items = dao::search(
        &mut tx,
        actor,
        &filters,
        docs.0 && include("document"),
        sheets.0 && include("spreadsheet"),
        tasks.0 && include("taskList"),
    )
    .await?;
    tx.commit().await?;
    let more = items.len() > 50;
    items.truncate(50);
    Ok(Json(
        serde_json::json!({ "folders": folders, "items": items, "more":more, "types":types, "creatable":creatable }),
    ))
}

// Membership alone cannot grant access outside the caller's grants.
pub(super) async fn grants(
    assets: &Assets,
    actor: UserId,
    access: &AssetAccess,
    headers: &HeaderMap,
    area: &str,
) -> Result<(bool, bool), ApiError> {
    let page = if area == "task-lists" {
        "/tasks".into()
    } else {
        format!("/{area}")
    };
    let api = format!("/api/{area}");
    let asset = format!("recruitment/api/{area}");
    let check = async |method, path: &str| {
        assets
            .check_access(headers, method, path, Some((actor, access)))
            .await
    };
    let read = access.permits(&[format!("recruitment/{area}/list"), format!("{asset}/list")])
        && check("PAGE", &page).await?
        && check("GET", &api).await?;
    let create =
        read && access.permits(&[format!("{asset}/create")]) && check("POST", &api).await?;
    Ok((read, create))
}

mod dao {
    use super::*;

    // Limit each ordered branch before the global merge. The owner and member
    // indexes bound work to the caller's files, even in a large installation.
    pub(super) async fn search(
        pool: &mut sqlx::PgConnection,
        actor: UserId,
        filters: &Filters,
        docs: bool,
        sheets: bool,
        tasks: bool,
    ) -> sqlx::Result<Vec<File>> {
        sqlx::query_as(
            "WITH doc_access AS (
                SELECT id, 'owner'::text AS role FROM office_documents
                  WHERE $4 AND owner_id=$1 AND $2 <> 'shared' AND archived=($2='archived')
                UNION ALL
                SELECT document_id, role FROM office_document_members
                  WHERE $4 AND user_id=$1 AND $2 IN ('','all','shared')
             ), sheet_access AS (
                SELECT id, 'owner'::text AS role FROM sheet_workbooks
                  WHERE $5 AND owner_id=$1 AND $2 <> 'shared' AND archived=($2='archived')
                UNION ALL
                SELECT workbook_id, role FROM sheet_members
                  WHERE $5 AND user_id=$1 AND $2 IN ('','all','shared')
             ), task_access AS (
                SELECT id,'owner'::text AS role FROM task_lists WHERE $8 AND owner_id=$1 AND $2<>'shared' AND archived=($2='archived')
                UNION ALL
                SELECT list_id,role FROM task_list_members WHERE $8 AND user_id=$1 AND $2 IN ('','all','shared')
             ), files AS (
                (SELECT 'taskList'::text AS kind,t.id,t.title,t.owner_id,a.role,t.updated_by,t.updated_at,t.revision,t.archived,
                       (SELECT count(*)::text FROM task_items WHERE list_id=t.id AND cells IS NOT NULL) AS excerpt,
                       0 AS cell_count,p.folder_id
                 FROM task_access a JOIN task_lists t ON t.id=a.id
                 LEFT JOIN docs_filing p ON p.user_id=$1 AND p.task_list_id=t.id
                 WHERE ($7::uuid IS NULL OR p.folder_id=$7) AND t.archived=($2='archived')
                   AND ($3='' OR strpos(lower(t.title),lower($3))>0 OR EXISTS(
                     SELECT 1 FROM task_items i WHERE i.list_id=t.id AND strpos(lower(i.cells->>(t.roles->>'title')),lower($3))>0))
                 ORDER BY t.updated_at DESC,t.id LIMIT $6+51)
                UNION ALL
                (SELECT 'document'::text AS kind, d.id, d.title, d.owner_id, a.role, d.updated_by, d.updated_at,
                        d.revision, d.archived, left(d.plain_text,180) AS excerpt, 0 AS cell_count, p.folder_id
                 FROM doc_access a JOIN office_documents d ON a.id=d.id
                 LEFT JOIN docs_filing p ON p.user_id=$1 AND p.document_id=d.id
                 WHERE ($7::uuid IS NULL OR p.folder_id=$7) AND d.archived=($2='archived')
                   AND ($3='' OR strpos(lower(d.title),lower($3))>0 OR strpos(lower(d.plain_text),lower($3))>0)
                 ORDER BY d.updated_at DESC, d.id LIMIT $6+51)
                UNION ALL
                (SELECT 'spreadsheet', s.id, s.title, s.owner_id, a.role, s.updated_by, s.updated_at,
                        s.revision, s.archived, '', s.live_cells, p.folder_id
                 FROM sheet_access a JOIN sheet_workbooks s ON a.id=s.id
                 LEFT JOIN docs_filing p ON p.user_id=$1 AND p.workbook_id=s.id
                 WHERE ($7::uuid IS NULL OR p.folder_id=$7) AND s.archived=($2='archived')
                   AND ($3='' OR strpos(lower(s.title),lower($3))>0)
                 ORDER BY s.updated_at DESC, s.id LIMIT $6+51)
             )
             SELECT f.kind, f.id, f.title, f.owner_id, coalesce(nullif(btrim(u.display_name),''),u.email) AS owner_name, f.role,
                    f.updated_by, (extract(epoch FROM f.updated_at)*1000)::bigint AS updated_at,
                    f.revision, f.archived, f.excerpt, f.cell_count, f.folder_id
               FROM files f JOIN auth_users u ON u.id=f.owner_id
              ORDER BY f.updated_at DESC, f.id, f.kind LIMIT 51 OFFSET $6"
        ).bind(actor).bind(&filters.scope).bind(filters.q.trim()).bind(docs).bind(sheets).bind(filters.offset).bind(filters.folder_id).bind(tasks).fetch_all(pool).await
    }
}
