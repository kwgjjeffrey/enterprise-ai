use super::{dao, model::*};
use crate::http::{ApiError, text};
use sqlx::PgPool;
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

const STALE: ApiError =
    ApiError::Conflict("Channel source configuration changed. Reload before saving.");

fn paths(nodes: &mut [ChannelSource]) -> Result<(), ApiError> {
    let parents: HashMap<_, _> = nodes.iter().map(|n| (n.id, n.parent_id)).collect();
    let mut names = HashSet::new();
    for node in nodes.iter_mut() {
        if !names.insert((node.parent_id, node.name.to_lowercase())) {
            return Err(ApiError::Invalid(
                "Channel source names must be unique within their parent.".into(),
            ));
        }
        let mut path = vec![node.id];
        let mut parent = node.parent_id;
        while let Some(id) = parent {
            if path.contains(&id) {
                return Err(ApiError::Invalid(
                    "A channel source cannot be moved into itself or its descendants.".into(),
                ));
            }
            if path.len() >= 20 {
                return Err(ApiError::Invalid(
                    "Channel source hierarchy supports at most 20 levels.".into(),
                ));
            }
            path.push(id);
            parent = *parents.get(&id).ok_or_else(|| {
                ApiError::Invalid("Parent channel source no longer exists.".into())
            })?;
        }
        path.reverse();
        node.full_path = path;
    }
    let labels: HashMap<_, _> = nodes.iter().map(|n| (n.id, n.name.clone())).collect();
    for node in nodes {
        node.label = node
            .full_path
            .iter()
            .map(|id| labels[id].as_str())
            .collect::<Vec<_>>()
            .join(" / ");
    }
    Ok(())
}

pub async fn save(pool: &PgPool, mut input: Save) -> Result<(Configuration, Uuid), ApiError> {
    text(&mut input.name, "Channel source name", 120, true)?;
    let mut tx = pool.begin().await?;
    let mut config = dao::lock(&mut tx, true).await?;
    if config.revision != input.expected_revision {
        return Err(STALE);
    }
    let id = match input.id {
        Some(id) => id,
        None => {
            sqlx::query_scalar("SELECT gen_random_uuid()")
                .fetch_one(&mut *tx)
                .await?
        }
    };
    if let Some(existing) = config.nodes.iter_mut().find(|n| n.id == id) {
        existing.name = input.name;
        existing.parent_id = input.parent_id;
    } else {
        if input.id.is_some() {
            return Err(ApiError::NotFound("Channel source not found."));
        }
        if config.nodes.len() >= 1000 {
            return Err(ApiError::Invalid(
                "At most 1000 channel sources are supported.".into(),
            ));
        }
        config.nodes.push(ChannelSource {
            id,
            name: input.name,
            parent_id: input.parent_id,
            full_path: vec![],
            system_key: None,
            label: String::new(),
        });
    }
    paths(&mut config.nodes)?;
    config.revision += 1;
    dao::persist(&mut tx, &config).await?;
    tx.commit().await?;
    Ok((config, id))
}

pub async fn delete(
    pool: &PgPool,
    id: Uuid,
    expected_revision: i64,
) -> Result<Configuration, ApiError> {
    let mut tx = pool.begin().await?;
    let mut config = dao::lock(&mut tx, true).await?;
    if config.revision != expected_revision {
        return Err(STALE);
    }
    if !config.nodes.iter().any(|n| n.id == id) {
        return Err(ApiError::NotFound("Channel source not found."));
    }
    if config
        .nodes
        .iter()
        .any(|n| n.id == id && n.system_key.is_some())
    {
        return Err(ApiError::Conflict(
            "Default channel sources cannot be deleted.",
        ));
    }
    if config.nodes.iter().any(|n| n.parent_id == Some(id)) {
        return Err(ApiError::Conflict(
            "Move or delete child channel_sources first.",
        ));
    }
    if dao::referenced(&mut tx, id).await? {
        return Err(ApiError::Conflict(
            "Reassign the applications using this channel source before deleting it.",
        ));
    }
    config.nodes.retain(|n| n.id != id);
    config.revision += 1;
    dao::persist(&mut tx, &config).await?;
    tx.commit().await?;
    Ok(config)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn move_recomputes_descendants_and_rejects_cycles_and_duplicate_siblings() {
        let a = Uuid::from_u128(1);
        let b = Uuid::from_u128(2);
        let c = Uuid::from_u128(3);
        let mut nodes = vec![
            ChannelSource {
                id: a,
                name: "Root".into(),
                parent_id: None,
                full_path: vec![],
                system_key: None,
                label: String::new(),
            },
            ChannelSource {
                id: b,
                name: "Child".into(),
                parent_id: Some(a),
                full_path: vec![],
                system_key: None,
                label: String::new(),
            },
            ChannelSource {
                id: c,
                name: "Other".into(),
                parent_id: None,
                full_path: vec![],
                system_key: None,
                label: String::new(),
            },
        ];
        paths(&mut nodes).unwrap();
        assert_eq!(nodes[1].full_path, vec![a, b]);
        nodes[0].parent_id = Some(c);
        paths(&mut nodes).unwrap();
        assert_eq!(nodes[1].full_path, vec![c, a, b]);
        nodes[2].parent_id = Some(b);
        assert!(paths(&mut nodes).is_err());
        nodes[2].parent_id = None;
        nodes[2].name = "root".into();
        nodes[0].parent_id = None;
        assert!(paths(&mut nodes).is_err());
    }
}
