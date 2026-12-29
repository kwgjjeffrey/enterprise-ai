use crate::{AppState, auth::Principal, http::Error};
use axum::{
    Extension, Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
    routing::{get, put},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool};
use std::{
    collections::{BTreeMap, BTreeSet},
    sync::{Arc, Mutex},
};

const LOCK: i64 = 8439217;
type Resources = BTreeMap<String, BTreeSet<String>>;

#[derive(Clone, Deserialize)]
pub struct Config {
    pub issuer: String,
    pub administrators: BTreeSet<String>,
}

#[derive(Clone)]
pub struct Access {
    config: Config,
    env: Arc<cel::Env>,
    programs: Arc<Mutex<BTreeMap<String, Arc<cel::Program>>>>,
}

#[derive(Serialize, Deserialize, sqlx::FromRow)]
#[serde(deny_unknown_fields)]
struct Role {
    id: String,
    rules: String,
    users: Vec<String>,
}

#[derive(Serialize, Deserialize, sqlx::FromRow)]
#[serde(deny_unknown_fields)]
struct Grant {
    resource: String,
    users: Vec<String>,
    roles: Vec<String>,
    row_sql: Option<String>,
}

#[derive(Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Leader {
    org_id: Vec<String>,
    user_id: Vec<String>,
}

#[derive(Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Attributes {
    as_leader: Leader,
}

impl Access {
    pub fn new(config: Config) -> Self {
        Self {
            config,
            env: Arc::new(cel::Env::stdlib()),
            programs: Default::default(),
        }
    }

    pub fn admin(&self, p: &Principal) -> bool {
        self.is_admin(&p.iss, &p.sub)
    }

    pub(crate) fn is_admin(&self, issuer: &str, subject: &str) -> bool {
        self.config.issuer == issuer && self.config.administrators.contains(subject)
    }

    fn program(&self, rule: &str) -> Result<Arc<cel::Program>, Error> {
        let mut programs = self.programs.lock().expect("CEL program cache");
        if let Some(program) = programs.get(rule) {
            return Ok(program.clone());
        }
        let program =
            Arc::new(cel::Program::compile(rule).map_err(|e| Error::invalid(e.to_string()))?);
        if programs.len() >= 512 {
            programs.clear();
        }
        programs.insert(rule.to_owned(), program.clone());
        Ok(program)
    }

    async fn resources(&self, pool: &PgPool, subject: &str) -> Result<Resources, Error> {
        if let Some(resources) = cached(pool, subject).await? {
            return Ok(resources);
        }
        let mut tx = pool.begin().await?;
        lock_subject(&mut tx, subject).await?;
        let existing = sqlx::query_scalar::<_, sqlx::types::Json<Resources>>(
            "SELECT resources FROM access_user_resources WHERE subject=$1",
        )
        .bind(subject)
        .fetch_optional(&mut *tx)
        .await?;
        let resources = if let Some(existing) = existing {
            existing.0
        } else {
            sqlx::query("INSERT INTO access_subject_attributes(subject,attributes) VALUES($1,$2) ON CONFLICT DO NOTHING")
                .bind(subject).bind(sqlx::types::Json(Attributes::default())).execute(&mut *tx).await?;
            let resources = self.compute(&mut tx, subject).await?;
            sqlx::query("INSERT INTO access_user_resources(subject,resources) VALUES($1,$2)")
                .bind(subject)
                .bind(sqlx::types::Json(&resources))
                .execute(&mut *tx)
                .await?;
            resources
        };
        tx.commit().await?;
        Ok(resources)
    }

    async fn compute(&self, conn: &mut PgConnection, subject: &str) -> Result<Resources, Error> {
        let attrs = sqlx::query_scalar::<_, sqlx::types::Json<Attributes>>(
            "SELECT attributes FROM access_subject_attributes WHERE subject=$1",
        )
        .bind(subject)
        .fetch_optional(&mut *conn)
        .await?
        .map(|v| v.0)
        .unwrap_or_default();
        let mut ctx = cel::Context::with_env(self.env.clone());
        ctx.add_variable("visiting_user", &attrs)
            .map_err(|_| Error::invalid("Invalid subject attributes."))?;
        let roles = sqlx::query_as::<_, Role>("SELECT id,rules,users FROM access_roles")
            .fetch_all(&mut *conn)
            .await?;
        let mut matched = BTreeSet::new();
        for role in roles {
            if role.users.iter().any(|user| user == subject)
                || (!role.rules.is_empty()
                    && matches!(
                        self.program(&role.rules)?.execute(&ctx),
                        Ok(cel::Value::Bool(true))
                    ))
            {
                matched.insert(role.id);
            }
        }
        let grants = grants(conn).await?;
        let assets = sqlx::query_scalar::<_, String>("SELECT asset_path FROM asset_definitions WHERE origin='file' OR (owner_issuer=$1 AND owner_subject=$2)")
            .bind(&self.config.issuer).bind(subject).fetch_all(conn)
            .await?;
        let mut resources = BTreeSet::new();
        for path in assets {
            for ancestor in parents(&path) {
                if permitted(ancestor, &grants, subject, &matched) {
                    resources.insert(ancestor.to_owned());
                }
            }
        }
        Ok(BTreeMap::from([("as_self".into(), resources)]))
    }

    pub async fn sql_context(&self, pool: &PgPool, p: &Principal) -> Result<Value, Error> {
        if self.config.issuer != p.iss {
            return Ok(json!({}));
        }
        Ok(sqlx::query_scalar::<_, Value>(
            "SELECT attributes FROM access_subject_attributes WHERE subject=$1",
        )
        .bind(&p.sub)
        .fetch_optional(pool)
        .await?
        .unwrap_or_else(|| json!({})))
    }

    pub async fn row_policies(&self, pool: &PgPool) -> Result<BTreeMap<String, String>, Error> {
        Ok(sqlx::query_as::<_, (String, String)>(
            "SELECT resource,row_sql FROM access_grants WHERE row_sql IS NOT NULL",
        )
        .fetch_all(pool)
        .await?
        .into_iter()
        .collect())
    }

    pub async fn restrict(
        &self,
        pool: &PgPool,
        p: &Principal,
        catalog: &mut crate::metadata::Catalog,
    ) -> Result<(), Error> {
        let resources = self.readable_resources(pool, p).await?;
        catalog.assets.retain(|path, _| resources.contains(path));
        Ok(())
    }

    pub(crate) async fn readable_resources(
        &self,
        pool: &PgPool,
        p: &Principal,
    ) -> Result<BTreeSet<String>, Error> {
        if self.config.issuer != p.iss {
            return Ok(BTreeSet::new());
        }
        Ok(self
            .resources(pool, &p.sub)
            .await?
            .remove("as_self")
            .unwrap_or_default())
    }
}

fn parents(path: &str) -> impl Iterator<Item = &str> {
    std::iter::once(path).chain(path.match_indices('/').map(|(i, _)| &path[..i]))
}

fn permitted(path: &str, grants: &[Grant], subject: &str, roles: &BTreeSet<String>) -> bool {
    let mut configured = false;
    for grant in grants
        .iter()
        .filter(|g| parents(path).any(|part| part == g.resource))
    {
        configured = true;
        if grant.users.iter().any(|u| u == subject) || grant.roles.iter().any(|r| roles.contains(r))
        {
            return true;
        }
    }
    !configured
}

async fn grants(conn: &mut PgConnection) -> Result<Vec<Grant>, Error> {
    Ok(
        sqlx::query_as("SELECT resource,users,roles,row_sql FROM access_grants ORDER BY resource")
            .fetch_all(conn)
            .await?,
    )
}

async fn cached(pool: &PgPool, subject: &str) -> Result<Option<Resources>, Error> {
    Ok(sqlx::query_scalar::<_, sqlx::types::Json<Resources>>(
        "SELECT resources FROM access_user_resources WHERE subject=$1",
    )
    .bind(subject)
    .fetch_optional(pool)
    .await?
    .map(|v| v.0))
}

pub async fn lock(conn: &mut PgConnection) -> Result<(), sqlx::Error> {
    sqlx::query("SELECT pg_advisory_xact_lock($1)")
        .bind(LOCK)
        .execute(conn)
        .await?;
    Ok(())
}

async fn lock_subject(conn: &mut PgConnection, subject: &str) -> Result<(), sqlx::Error> {
    sqlx::query("SELECT pg_advisory_xact_lock_shared($1)")
        .bind(LOCK)
        .execute(&mut *conn)
        .await?;
    // The two-key namespace separates subject locks from the policy barrier.
    // Acquire the shared barrier first on every subject-scoped write.
    sqlx::query("SELECT pg_advisory_xact_lock($1, hashtext($2))")
        .bind(LOCK as i32)
        .bind(subject)
        .execute(conn)
        .await?;
    Ok(())
}

pub async fn invalidate(conn: &mut PgConnection) -> Result<(), sqlx::Error> {
    sqlx::query("DELETE FROM access_user_resources")
        .execute(conn)
        .await?;
    Ok(())
}

fn admin<'a>(state: &'a AppState, p: &Principal) -> Result<&'a Access, Error> {
    state.access.as_ref().filter(|a| a.admin(p)).ok_or_else(|| {
        Error(
            StatusCode::FORBIDDEN,
            "Permission administration is restricted.".into(),
        )
    })
}

pub fn routes() -> Router<AppState> {
    Router::new()
        .route("/access", get(read))
        .route("/access/session", get(|State(s): State<AppState>, Extension(p): Extension<Principal>| async move {
            Json(json!({"access_admin": s.access.as_ref().is_some_and(|access| access.admin(&p))}))
        }))
        .route("/access/roles", put(save_role))
        .route("/access/grants", get(read_grant).put(save_grant))
        .route("/access/users/{subject}", get(audit).put(save_attributes))
}

#[derive(Deserialize)]
struct ResourceQuery {
    resource: String,
}

async fn read_grant(
    State(s): State<AppState>,
    Extension(p): Extension<Principal>,
    Query(query): Query<ResourceQuery>,
) -> Result<Json<Option<Grant>>, Error> {
    admin(&s, &p)?;
    Ok(Json(
        sqlx::query_as("SELECT resource,users,roles,row_sql FROM access_grants WHERE resource=$1")
            .bind(query.resource)
            .fetch_optional(&s.pool)
            .await?,
    ))
}

async fn read(
    State(s): State<AppState>,
    Extension(p): Extension<Principal>,
) -> Result<Json<Value>, Error> {
    admin(&s, &p)?;
    let mut conn = s.pool.acquire().await?;
    let grants = grants(&mut conn).await?;
    let roles = sqlx::query_as::<_, Role>("SELECT id,rules,users FROM access_roles ORDER BY id")
        .fetch_all(&mut *conn)
        .await?;
    let assets = sqlx::query_scalar::<_, String>(
        "SELECT asset_path FROM asset_definitions WHERE origin='file' ORDER BY asset_path",
    )
    .fetch_all(&mut *conn)
    .await?;
    let resources: BTreeSet<_> = assets.iter().flat_map(|path| parents(path)).collect();
    let tables = sqlx::query_as::<_, (String, String)>(
        "SELECT asset_path,source FROM asset_definitions WHERE origin='file'",
    )
    .fetch_all(&mut *conn)
    .await?
    .into_iter()
    .filter_map(|(path, source)| {
        let document = serde_yaml::from_str::<Value>(&source).ok()?;
        (document["type"] == "table").then_some(path)
    })
    .collect::<BTreeSet<_>>();
    let subjects = sqlx::query_scalar::<_, String>("SELECT subject FROM access_user_resources UNION SELECT subject FROM access_subject_attributes ORDER BY subject")
        .fetch_all(&mut *conn).await?;
    Ok(Json(
        json!({"grants":grants,"roles":roles,"resources":resources,"subjects":subjects,"tables":tables}),
    ))
}

#[derive(Deserialize)]
struct RoleWrite {
    #[serde(flatten)]
    role: Role,
    resources: Vec<String>,
}

async fn save_role(
    State(s): State<AppState>,
    Extension(p): Extension<Principal>,
    Json(input): Json<RoleWrite>,
) -> Result<StatusCode, Error> {
    let access = admin(&s, &p)?;
    let role = input.role;
    if !crate::metadata::valid_path(&role.id) || role.rules.len() > 8192 {
        return Err(Error::invalid("Invalid role identifier or rule."));
    }
    if !role.rules.is_empty() {
        let program = access.program(&role.rules)?;
        let mut context = cel::Context::with_env(access.env.clone());
        context
            .add_variable("visiting_user", Attributes::default())
            .map_err(|_| Error::invalid("Invalid membership context."))?;
        if !matches!(program.execute(&context), Ok(cel::Value::Bool(_))) {
            return Err(Error::invalid(
                "The CEL membership rule must evaluate to a boolean.",
            ));
        }
    }
    let mut tx = s.pool.begin().await?;
    lock(&mut tx).await?;
    for resource in &input.resources {
        validate_resource(&mut tx, resource).await?;
    }
    sqlx::query("INSERT INTO access_roles(id,rules,users) VALUES($1,$2,$3) ON CONFLICT(id) DO UPDATE SET rules=excluded.rules,users=excluded.users")
        .bind(&role.id).bind(role.rules).bind(role.users).execute(&mut *tx).await?;
    sqlx::query("UPDATE access_grants SET roles=array_remove(roles,$1) WHERE $1=ANY(roles)")
        .bind(&role.id)
        .execute(&mut *tx)
        .await?;
    for resource in input.resources.into_iter().collect::<BTreeSet<_>>() {
        sqlx::query("INSERT INTO access_grants(resource,users,roles) VALUES($1,'{}',ARRAY[$2]::text[]) ON CONFLICT(resource) DO UPDATE SET roles=array_append(access_grants.roles,$2)")
            .bind(resource).bind(&role.id).execute(&mut *tx).await?;
    }
    invalidate(&mut tx).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn validate_resource(conn: &mut PgConnection, resource: &str) -> Result<(), Error> {
    if !crate::metadata::valid_path(resource) {
        return Err(Error::invalid("Invalid resource path."));
    }
    let found = sqlx::query_scalar::<_, bool>("SELECT EXISTS(SELECT 1 FROM asset_definitions WHERE origin='file' AND (asset_path=$1 OR starts_with(asset_path,$1 || '/')))")
        .bind(resource).fetch_one(conn).await?;
    if !found {
        return Err(Error::missing());
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct GrantWrite {
    resource: String,
    users: Vec<String>,
    roles: Vec<String>,
}

async fn save_grant(
    State(s): State<AppState>,
    Extension(p): Extension<Principal>,
    Json(input): Json<GrantWrite>,
) -> Result<StatusCode, Error> {
    admin(&s, &p)?;
    let mut tx = s.pool.begin().await?;
    lock(&mut tx).await?;
    validate_resource(&mut tx, &input.resource).await?;
    let exists = sqlx::query_scalar::<_, i64>("SELECT count(*) FROM access_roles WHERE id=ANY($1)")
        .bind(&input.roles)
        .fetch_one(&mut *tx)
        .await?;
    if exists as usize != input.roles.iter().collect::<BTreeSet<_>>().len() {
        return Err(Error::invalid("Select existing roles."));
    }
    sqlx::query("INSERT INTO access_grants(resource,users,roles) VALUES($1,$2,$3) ON CONFLICT(resource) DO UPDATE SET users=excluded.users,roles=excluded.roles")
        .bind(input.resource).bind(input.users).bind(input.roles).execute(&mut *tx).await?;
    invalidate(&mut tx).await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn audit(
    State(s): State<AppState>,
    Extension(p): Extension<Principal>,
    Path(subject): Path<String>,
) -> Result<Json<Value>, Error> {
    let access = admin(&s, &p)?;
    let resources = access.resources(&s.pool, &subject).await?;
    Ok(Json(json!({"user_id":subject,"resources":resources})))
}

async fn save_attributes(
    State(s): State<AppState>,
    Extension(p): Extension<Principal>,
    Path(subject): Path<String>,
    Json(attrs): Json<Attributes>,
) -> Result<StatusCode, Error> {
    admin(&s, &p)?;
    let mut tx = s.pool.begin().await?;
    lock_subject(&mut tx, &subject).await?;
    sqlx::query("INSERT INTO access_subject_attributes(subject,attributes) VALUES($1,$2) ON CONFLICT(subject) DO UPDATE SET attributes=excluded.attributes")
        .bind(&subject).bind(sqlx::types::Json(attrs)).execute(&mut *tx).await?;
    sqlx::query("DELETE FROM access_user_resources WHERE subject=$1")
        .bind(subject)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn descendants_inherit_grants_and_siblings_do_not_match() {
        let grants = [Grant {
            resource: "recruitment/jobs".into(),
            users: vec!["alice".into()],
            roles: vec!["recruiter".into()],
            row_sql: None,
        }];
        assert!(permitted(
            "recruitment/jobs/detail/edit",
            &grants,
            "alice",
            &BTreeSet::new()
        ));
        assert!(permitted(
            "recruitment/jobs/detail",
            &grants,
            "bob",
            &BTreeSet::from(["recruiter".into()])
        ));
        assert!(!permitted(
            "recruitment/jobs/detail",
            &grants,
            "bob",
            &BTreeSet::new()
        ));
        assert!(permitted(
            "recruitment/jobs-other",
            &grants,
            "bob",
            &BTreeSet::new()
        ));
    }

    #[test]
    fn executes_standard_cel_against_the_leadership_context() {
        let access = Access::new(Config {
            issuer: "test".into(),
            administrators: BTreeSet::new(),
        });
        let program = access
            .program(r#"visiting_user.as_leader.org_id.exists(id, id in ["org_1"])"#)
            .unwrap();
        let mut context = cel::Context::with_env(access.env.clone());
        context
            .add_variable(
                "visiting_user",
                Attributes {
                    as_leader: Leader {
                        org_id: vec!["org_1".into()],
                        user_id: vec![],
                    },
                },
            )
            .unwrap();
        assert!(matches!(
            program.execute(&context),
            Ok(cel::Value::Bool(true))
        ));
    }
}

#[derive(Deserialize)]
pub struct Check {
    target: String,
    method: String,
    uri: String,
}

pub async fn check(
    State(s): State<AppState>,
    Extension(p): Extension<Principal>,
    Json(input): Json<Check>,
) -> Result<Json<Value>, Error> {
    Ok(Json(
        json!({"allowed": allows(&s, &p, &input.target, &input.method, &input.uri).await?}),
    ))
}

pub async fn allows(
    s: &AppState,
    p: &Principal,
    target: &str,
    method: &str,
    uri: &str,
) -> Result<bool, Error> {
    Ok(decision(s, p, target, method, uri, false).await?.allowed)
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageDecision {
    pub allowed: bool,
    pub navigation_keys: BTreeSet<String>,
}

async fn route_bindings(
    s: &AppState,
    target: &str,
    method: &str,
    include_navigation: bool,
) -> Result<Vec<(String, Value, bool)>, Error> {
    let page = method == "PAGE";
    let bindings = sqlx::query_as::<_, (String, Value, bool)>(
        "SELECT b.asset_path,b.definition,g.configured FROM invocation_bindings b
         CROSS JOIN LATERAL (SELECT EXISTS(SELECT 1 FROM access_grants g
           WHERE b.asset_path=g.resource OR starts_with(b.asset_path,g.resource || '/')) AS configured) g
         WHERE b.kind=$1 AND b.definition->>'target'=$2
           AND ($1='page' OR b.definition->>'method'=$3)
           AND ($4 OR g.configured)",
    )
    .bind(if page { "page" } else { "http" })
    .bind(target)
    .bind(if method == "HEAD" { "GET" } else { method })
    .bind(include_navigation)
    .fetch_all(&s.pool).await?;
    Ok(bindings)
}

// A picker checks a fixed set of list and detail routes together. Match all
// overlapping routes with exactly the same subject, scope and grants as a GET.
pub async fn allowed_reads(
    s: &AppState,
    p: &Principal,
    target: &str,
    paths: &[&str],
) -> Result<Vec<bool>, Error> {
    let Some(access) = &s.access else {
        return Ok(vec![true; paths.len()]);
    };
    let bindings = route_bindings(s, target, "GET", false).await?;
    let mut allowed = vec![true; paths.len()];
    let mut resources = None;
    for (asset, definition, _) in bindings {
        let route = definition["path"].as_str().unwrap_or("");
        for (index, path) in paths.iter().enumerate() {
            if !route_matches(route, path) {
                continue;
            }
            if p.iss != access.config.issuer || !p.can_invoke(&asset) {
                allowed[index] = false;
                continue;
            }
            if resources.is_none() {
                resources = Some(access.resources(&s.pool, &p.sub).await?);
            }
            allowed[index] &= resources
                .as_ref()
                .and_then(|r| r.get("as_self"))
                .is_some_and(|r| r.contains(&asset));
        }
    }
    Ok(allowed)
}

pub async fn decision(
    s: &AppState,
    p: &Principal,
    target: &str,
    method: &str,
    uri: &str,
    include_navigation: bool,
) -> Result<PageDecision, Error> {
    let mut result = PageDecision {
        allowed: true,
        navigation_keys: BTreeSet::new(),
    };
    let Some(access) = &s.access else {
        return Ok(result);
    };
    let uri: axum::http::Uri = uri
        .parse()
        .map_err(|_| Error::invalid("Invalid request path."))?;
    if uri.scheme().is_some() || uri.authority().is_some() || !uri.path().starts_with('/') {
        return Err(Error::invalid("Invalid request path."));
    }
    let page = method == "PAGE";
    let bindings = route_bindings(s, target, method, include_navigation).await?;
    let navigation: BTreeMap<_, _> =
        url::form_urlencoded::parse(uri.query().unwrap_or_default().as_bytes()).collect();
    let mut matched = Vec::new();
    for (asset, definition, configured) in bindings {
        let route = definition[if page { "route" } else { "path" }]
            .as_str()
            .unwrap_or("");
        if !route_matches(route, uri.path()) {
            continue;
        }
        if include_navigation && let Some(conditions) = definition["navigation"].as_object() {
            result.navigation_keys.extend(conditions.keys().cloned());
        }
        if configured && (!page || navigation_matches(&definition["navigation"], &navigation)) {
            matched.push(asset);
        }
    }
    if matched.is_empty() {
        return Ok(result);
    }
    if p.iss != access.config.issuer {
        result.allowed = false;
        return Ok(result);
    }
    let resources = access.resources(&s.pool, &p.sub).await?;
    result.allowed = resources.get("as_self").is_some_and(|resources| {
        matched
            .iter()
            .all(|id| resources.contains(id) && p.can_invoke(id))
    });
    Ok(result)
}

fn route_matches(route: &str, path: &str) -> bool {
    let mut template = route.trim_end_matches('/').split('/');
    let mut actual = path.trim_end_matches('/').split('/');
    loop {
        match (template.next(), actual.next()) {
            (Some(expected), Some(value))
                if expected == value
                    || (!value.is_empty()
                        && (expected.starts_with(':')
                            || (expected.starts_with('{') && expected.ends_with('}')))) => {}
            (None, None) => return true,
            _ => return false,
        }
    }
}

fn navigation_matches(
    definition: &Value,
    navigation: &BTreeMap<std::borrow::Cow<'_, str>, std::borrow::Cow<'_, str>>,
) -> bool {
    definition.as_object().is_none_or(|conditions| {
        conditions.iter().all(|(key, value)| {
            navigation.get(key.as_str()).map(|value| value.as_ref()) == value.as_str()
        })
    })
}
