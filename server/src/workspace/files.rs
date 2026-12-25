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
            "" | "all" | "document" | "spreadsheet"
        )
    {
        return Err(ApiError::Invalid("Invalid document search.".into()));
    }

    // Membership alone cannot grant an editor or function outside the caller's grants.
    let allowed = async |area: &str| -> Result<(bool, bool), ApiError> {
        let page = format!("/{area}");
        let api = format!("/api/{area}");
        let asset = format!("recruitment/api/{area}");
        let check = async |method, path: &str| {
            assets
                .check_access(&headers, method, path, Some((actor, &access)))
                .await
        };
        let read = access.permits(&[format!("recruitment/{area}/list"), format!("{asset}/list")])
            && check("PAGE", &page).await?
            && check("GET", &api).await?;
        let create =
            read && access.permits(&[format!("{asset}/create")]) && check("POST", &api).await?;
        Ok((read, create))
    };
    let (docs, sheets) = tokio::try_join!(allowed("docs"), allowed("sheets"))?;
    let mut types = Vec::new();
    let mut creatable = Vec::new();
    for (kind, (read, create)) in [("document", docs), ("spreadsheet", sheets)] {
        if read {
            types.push(kind);
        }
        if create {
            creatable.push(kind);
        }
    }
    let include = |kind| matches!(filters.kind.as_str(), "" | "all") || filters.kind == kind;
    let mut items = dao::search(
        &assets.pool,
        actor,
        &filters,
        docs.0 && include("document"),
        sheets.0 && include("spreadsheet"),
    )
    .await?;
    let more = items.len() > 50;
    items.truncate(50);
    Ok(Json(
        serde_json::json!({ "items": items, "more":more, "types":types, "creatable":creatable }),
    ))
}

mod dao {
    use super::*;

    // Limit each ordered branch before the global merge. The owner and member
    // indexes bound work to the caller's files, even in a large installation.
    pub(super) async fn search(
        pool: &sqlx::PgPool,
        actor: UserId,
        filters: &Filters,
        docs: bool,
        sheets: bool,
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
             ), files AS (
                (SELECT 'document'::text AS kind, d.id, d.title, d.owner_id, a.role, d.updated_by, d.updated_at,
                        d.revision, d.archived, left(d.plain_text,180) AS excerpt, 0 AS cell_count
                 FROM doc_access a JOIN office_documents d ON a.id=d.id
                 WHERE d.archived=($2='archived')
                   AND ($3='' OR strpos(lower(d.title),lower($3))>0 OR strpos(lower(d.plain_text),lower($3))>0)
                 ORDER BY d.updated_at DESC, d.id LIMIT $6+51)
                UNION ALL
                (SELECT 'spreadsheet', s.id, s.title, s.owner_id, a.role, s.updated_by, s.updated_at,
                        s.revision, s.archived, '', s.live_cells
                 FROM sheet_access a JOIN sheet_workbooks s ON a.id=s.id
                 WHERE s.archived=($2='archived')
                   AND ($3='' OR strpos(lower(s.title),lower($3))>0)
                 ORDER BY s.updated_at DESC, s.id LIMIT $6+51)
             )
             SELECT f.kind, f.id, f.title, f.owner_id, coalesce(nullif(btrim(u.display_name),''),u.email) AS owner_name, f.role,
                    f.updated_by, (extract(epoch FROM f.updated_at)*1000)::bigint AS updated_at,
                    f.revision, f.archived, f.excerpt, f.cell_count
               FROM files f JOIN auth_users u ON u.id=f.owner_id
              ORDER BY f.updated_at DESC, f.id, f.kind LIMIT 51 OFFSET $6"
        ).bind(actor).bind(&filters.scope).bind(filters.q.trim()).bind(docs).bind(sheets).bind(filters.offset).fetch_all(pool).await
    }
}
