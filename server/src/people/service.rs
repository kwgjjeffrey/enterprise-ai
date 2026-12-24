use super::{dao, model::*};
use crate::{
    auth::UserId,
    department,
    http::{ApiError, text},
};
use sqlx::PgPool;
use std::collections::{HashMap, HashSet};

pub async fn read(pool: &PgPool, can_edit: bool) -> Result<Directory, ApiError> {
    let mut tx = pool.begin().await?;
    // Read the department graph and employee assignments from a single MVCC
    // snapshot without taking a long-lived lock on the configuration row.
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        .execute(&mut *tx)
        .await?;
    let departments = sqlx::query_scalar::<_, sqlx::types::Json<department::model::Configuration>>(
        "SELECT value FROM workspace_settings WHERE key='departments'",
    )
    .fetch_one(&mut *tx)
    .await?
    .0;
    let people = dao::directory(&mut tx).await?;
    tx.commit().await?;
    Ok(Directory {
        people,
        departments,
        can_edit,
    })
}

fn managers(
    id: UserId,
    parents: &HashMap<UserId, Option<UserId>>,
) -> Result<Vec<UserId>, ApiError> {
    let mut seen = HashSet::from([id]);
    let mut path = Vec::new();
    let mut next = id;
    while let Some(parent) = parents
        .get(&next)
        .ok_or_else(|| ApiError::Invalid("Select a registered manager.".into()))?
    {
        if !seen.insert(*parent) {
            return Err(ApiError::Invalid(
                "A manager cannot report to themselves or one of their reports.".into(),
            ));
        }
        path.push(*parent);
        next = *parent;
    }
    Ok(path)
}

pub fn detail(directory: Directory, id: UserId) -> Result<Detail, ApiError> {
    let mut reports: HashMap<_, Vec<_>> = HashMap::new();
    let mut parents = HashMap::new();
    for p in &directory.people {
        parents.insert(p.id, p.manager_id);
        if let Some(m) = p.manager_id {
            reports.entry(m).or_default().push(p.id);
        }
    }
    let person = directory
        .people
        .into_iter()
        .find(|p| p.id == id)
        .ok_or(ApiError::NotFound("Person not found."))?;
    let manager_chain = managers(id, &parents)?;
    let department_path = directory
        .departments
        .nodes
        .into_iter()
        .find(|d| Some(d.id) == person.department_id)
        .map(|d| d.full_path)
        .unwrap_or_default();
    let direct_reports = reports.remove(&id).unwrap_or_default();
    let mut all_reports = direct_reports.clone();
    let mut index = 0;
    while index < all_reports.len() {
        if let Some(next) = reports.remove(&all_reports[index]) {
            all_reports.extend(next);
        }
        index += 1;
    }
    Ok(Detail {
        person,
        department_path,
        manager_chain,
        direct_reports,
        all_reports,
    })
}

pub async fn save(
    pool: &PgPool,
    actor: UserId,
    id: UserId,
    mut edit: Edit,
) -> Result<Detail, ApiError> {
    text(&mut edit.title, "Job title", 120, false)?;
    text(&mut edit.location, "Work location", 120, false)?;
    text(&mut edit.employee_number, "Employee number", 64, false)?;
    let mut tx = pool.begin().await?;
    // Serialize graph changes, including two first-time assignments A→B and
    // B→A. Row locks on the individual profiles would permit write skew.
    let departments = department::dao::lock(&mut tx, true).await?;
    if let Some(dept) = edit.department_id
        && !departments.nodes.iter().any(|d| d.id == dept)
    {
        return Err(ApiError::Invalid("Select an existing department.".into()));
    }
    let mut people = dao::directory(&mut tx).await?;
    let mut parents: HashMap<_, _> = people.iter().map(|p| (p.id, p.manager_id)).collect();
    let profile = people
        .iter_mut()
        .find(|p| p.id == id)
        .ok_or(ApiError::NotFound("Person not found."))?;
    if profile.revision != edit.expected_revision {
        return Err(ApiError::Conflict(
            "This profile changed. Reload before saving.",
        ));
    }
    parents.insert(id, edit.manager_id);
    managers(id, &parents)?;
    dao::save(&mut tx, actor, id, &edit).await?;
    profile.department_id = edit.department_id;
    profile.manager_id = edit.manager_id;
    profile.title = edit.title;
    profile.location = edit.location;
    profile.employee_number = edit.employee_number;
    profile.revision += 1;
    let result = detail(
        Directory {
            people,
            departments,
            can_edit: true,
        },
        id,
    )?;
    tx.commit().await?;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn chain_excludes_self_and_rejects_cycles_and_unknown_accounts() {
        let a = "a".parse().unwrap();
        let b = "b".parse().unwrap();
        let c = "c".parse().unwrap();
        let mut parents = HashMap::from([(a, Some(b)), (b, Some(c)), (c, None)]);
        assert_eq!(managers(a, &parents).unwrap(), [b, c]);
        assert!(managers(c, &parents).unwrap().is_empty());
        parents.insert(c, Some(a));
        assert!(managers(a, &parents).is_err());
        parents.insert(c, Some(c));
        assert!(managers(b, &parents).is_err());
        parents.remove(&c);
        assert!(managers(b, &parents).is_err());
    }
}
