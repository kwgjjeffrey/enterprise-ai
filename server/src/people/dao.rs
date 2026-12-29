use super::model::{Edit, Person};
use crate::{auth::UserId, http::ApiError};
use sqlx::PgConnection;

// Same directory boundary as profile. Do not materialize other people's
// profiles, contact details, reports or organizational graph for a reference.
pub(crate) async fn reference(
    pool: &sqlx::PgPool,
    id: UserId,
) -> sqlx::Result<Option<serde_json::Value>> {
    sqlx::query_scalar(
        "SELECT jsonb_build_object(
           'revision',coalesce(p.revision,0)::text,
           'displayName',coalesce(nullif(btrim(u.display_name),''),u.id),
           'title',coalesce(p.title,''),'departmentId',p.department_id,
           'department',(SELECT d->>'name' FROM workspace_settings s,
                        LATERAL jsonb_array_elements(s.value->'nodes') d
                        WHERE s.key='departments' AND d->>'id'=p.department_id::text LIMIT 1))
         FROM workspace_users u LEFT JOIN org_people p ON p.user_id=u.id WHERE u.id=$1",
    )
    .bind(id)
    .fetch_optional(pool)
    .await
}

pub async fn directory(conn: &mut PgConnection) -> sqlx::Result<Vec<Person>> {
    sqlx::query_as(
        "SELECT u.id, u.email, COALESCE(NULLIF(trim(u.display_name),''),u.email) AS display_name,
                u.avatar_url, p.department_id, p.manager_id, COALESCE(p.title,'') AS title,
                COALESCE(p.location,'') AS location, COALESCE(p.employee_number,'') AS employee_number,
                COALESCE(p.revision,0) AS revision
           FROM workspace_users u LEFT JOIN org_people p ON p.user_id=u.id
          ORDER BY lower(u.display_name), u.id"
    ).fetch_all(conn).await
}

pub async fn save(
    conn: &mut PgConnection,
    actor: UserId,
    id: UserId,
    input: &Edit,
) -> Result<(), ApiError> {
    let result = sqlx::query(
        "INSERT INTO org_people(user_id, manager_id, department_id, title, location, employee_number, updated_by)
              VALUES($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (user_id) DO UPDATE SET
             manager_id=excluded.manager_id, department_id=excluded.department_id, title=excluded.title,
             location=excluded.location, employee_number=excluded.employee_number,
             updated_by=excluded.updated_by, updated_at=clock_timestamp(), revision=org_people.revision+1
         WHERE org_people.revision=$8"
    ).bind(id).bind(input.manager_id).bind(input.department_id).bind(&input.title)
        .bind(&input.location).bind(&input.employee_number).bind(actor).bind(input.expected_revision)
        .execute(conn).await;
    match result {
        Ok(done) if done.rows_affected() == 1 => Ok(()),
        Ok(_) => Err(ApiError::Conflict(
            "This profile changed. Reload before saving.",
        )),
        Err(sqlx::Error::Database(e)) if e.constraint() == Some("org_people_employee") => Err(
            ApiError::Conflict("This employee number is already in use."),
        ),
        Err(error) => Err(error.into()),
    }
}
