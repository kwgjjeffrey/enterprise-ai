use super::model::Office;
pub fn offices() -> anyhow::Result<Vec<Office>> {
    let bytes = if let Ok(path) = std::env::var("ATS_OFFICES_FILE") {
        std::fs::read(path)?
    } else {
        include_bytes!("../../config/offices.json").to_vec()
    };
    let mut offices: Vec<Office> = serde_json::from_slice(&bytes)?;
    validate_offices(&mut offices).map_err(|error| anyhow::anyhow!("{error:?}"))?;
    Ok(offices)
}
pub fn validate_offices(offices: &mut [Office]) -> Result<(), crate::http::ApiError> {
    use crate::http::ApiError;
    let invalid = || {
        ApiError::Invalid(
            "Use unique building, floor and meeting room names; building address is required."
                .into(),
        )
    };
    if offices.len() > 100 {
        return Err(invalid());
    }
    let mut names = std::collections::HashSet::new();
    for office in offices {
        office.name = office.name.trim().to_owned();
        office.address = office.address.trim().to_owned();
        if office.name.is_empty()
            || office.name.len() > 180
            || office.address.is_empty()
            || office.address.len() > 500
            || !names.insert(office.name.clone())
            || office.floors.len() > 100
        {
            return Err(invalid());
        }
        let mut floors = std::collections::HashSet::new();
        for floor in &mut office.floors {
            floor.name = floor.name.trim().to_owned();
            if floor.name.is_empty()
                || floor.name.len() > 180
                || !floors.insert(floor.name.clone())
                || floor.rooms.len() > 200
            {
                return Err(invalid());
            }
            let mut rooms = std::collections::HashSet::new();
            for room in &mut floor.rooms {
                *room = room.trim().to_owned();
                if room.is_empty() || room.len() > 180 || !rooms.insert(room.clone()) {
                    return Err(invalid());
                }
            }
        }
    }
    Ok(())
}
pub async fn initialize_offices(pool: &sqlx::PgPool) -> anyhow::Result<()> {
    // Existing installations keep their configured file as the initial value only.
    if !super::dao::exists(pool).await? {
        super::dao::initialize(pool, serde_json::to_value(offices()?)?).await?;
    }
    Ok(())
}
