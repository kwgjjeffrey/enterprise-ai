use super::{
    dao,
    model::{
        ListQuery, TalentDetail, TalentFacets, TalentListRow, TalentPage, TalentSummary,
        WorkSummary,
    },
};
use sqlx::PgPool;
use std::collections::HashSet;
use uuid::Uuid;

const PAGE_SIZE: i64 = 10;

#[derive(Debug)]
pub enum TalentError {
    InvalidQuery,
    NotFound,
    Database(sqlx::Error),
}

impl From<sqlx::Error> for TalentError {
    fn from(error: sqlx::Error) -> Self {
        Self::Database(error)
    }
}

#[derive(Clone)]
pub struct TalentService(PgPool);

impl TalentService {
    pub fn new(pool: PgPool) -> Self {
        Self(pool)
    }

    pub async fn save(
        &self,
        id: Option<Uuid>,
        mut input: super::model::TalentInput,
    ) -> Result<TalentDetail, crate::http::ApiError> {
        use crate::http::{ApiError, text};
        text(&mut input.name, "Name", 180, true)?;
        text(&mut input.location, "Location", 120, false)?;
        crate::http::optional_text(&mut input.email, "Email", 320)?;
        input.phone_e164 = crate::lead::service::contact_phone(Some(&input.phone_e164))
            .ok_or_else(|| ApiError::Invalid("Phone is required.".into()))?;
        if !matches!(
            input.availability.as_str(),
            "open" | "in_conversation" | "unavailable"
        ) {
            return Err(ApiError::Invalid("Check availability.".into()));
        }
        let mut tx = self.0.begin().await?;
        let job_id = input.job_id;
        if id.is_some() && job_id.is_some() {
            return Err(ApiError::Invalid(
                "Add existing Talent to a job from its profile.".into(),
            ));
        }
        let source_config = if job_id.is_some() {
            Some(crate::channel_source::dao::lock(&mut tx, false).await?)
        } else {
            None
        };
        if let Some(job_id) = job_id {
            let status = crate::application::dao::job_status(&mut tx, job_id)
                .await?
                .ok_or(ApiError::NotFound("Job not found."))?;
            if status != "open" {
                return Err(ApiError::Conflict("Choose an open job."));
            }
        }
        let saved = dao::save(&mut tx, id, input)
            .await
            .map_err(|error| {
                if error
                    .as_database_error()
                    .is_some_and(|error| error.is_unique_violation())
                {
                    ApiError::Conflict("A Talent profile with this phone already exists.")
                } else {
                    ApiError::Database(error)
                }
            })?
            .ok_or(ApiError::NotFound("Talent profile not found."))?;
        if let Some(job_id) = job_id {
            let application_id = crate::application::dao::create(
                &mut tx,
                crate::application::model::ApplicationInput {
                    talent_id: saved,
                    job_id,
                    channel_source_id: None,
                    source_application_id: None,
                },
                crate::channel_source::dao::snapshot(
                    source_config
                        .as_ref()
                        .unwrap()
                        .nodes
                        .iter()
                        .find(|n| n.system_key.as_deref() == Some("talent_pool"))
                        .ok_or_else(|| {
                            ApiError::Invalid("Default channel source is missing.".into())
                        })?,
                ),
            )
            .await?
            .ok_or(ApiError::Conflict(
                "This candidate already has an application for this job.",
            ))?;
            crate::application::dao::record_stage(&mut tx, application_id, None, "screening")
                .await?;
        }
        tx.commit().await?;
        dao::get(&self.0, saved)
            .await?
            .ok_or(ApiError::NotFound("Talent profile not found."))
    }

    pub async fn list(&self, mut query: ListQuery) -> Result<TalentPage, TalentError> {
        query.q = query
            .q
            .take()
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty());
        let page = query.page.unwrap_or(1);
        if !(1..=10000).contains(&page)
            || query
                .q
                .as_ref()
                .is_some_and(|value| value.chars().count() > 120)
            || query
                .location
                .as_ref()
                .is_some_and(|value| value.chars().count() > 100)
            || query
                .min_experience
                .is_some_and(|value| !(0..=60).contains(&value))
            || query
                .availability
                .as_deref()
                .is_some_and(|value| !matches!(value, "open" | "in_conversation" | "unavailable"))
        {
            return Err(TalentError::InvalidQuery);
        }

        let (items, total) = dao::list(&self.0, &query, (page - 1) * PAGE_SIZE, PAGE_SIZE).await?;
        Ok(TalentPage {
            items: items.into_iter().map(summarize).collect(),
            total,
            page,
            page_size: PAGE_SIZE,
        })
    }

    pub async fn get(&self, id: Uuid) -> Result<TalentDetail, TalentError> {
        dao::get(&self.0, id).await?.ok_or(TalentError::NotFound)
    }

    pub async fn facets(&self) -> Result<TalentFacets, TalentError> {
        Ok(dao::facets(&self.0).await?)
    }
}

pub(crate) fn summarize(TalentListRow { fields, mut resume }: TalentListRow) -> TalentSummary {
    // Current roles come first, then past roles by end and start date (ISO year/month/date).
    resume.experience.sort_by(|a, b| {
        a.end
            .is_some()
            .cmp(&b.end.is_some())
            .then_with(|| b.end.cmp(&a.end))
            .then_with(|| b.start.cmp(&a.start))
    });
    let mut companies = HashSet::new();
    let mut recent_work: Vec<_> = resume
        .experience
        .into_iter()
        .filter(|work| {
            let company = work.company.trim();
            !company.is_empty() && companies.insert(company.to_lowercase())
        })
        .take(2)
        .map(|work| WorkSummary {
            company: work.company,
            role: work.role,
        })
        .collect();
    if recent_work.is_empty() && !fields.company.trim().is_empty() {
        recent_work.push(WorkSummary {
            company: fields.company.clone(),
            role: fields.headline.clone(),
        });
    }

    TalentSummary {
        fields,
        skills: resume.skills,
        recent_work,
        education: resume
            .education
            .into_iter()
            .filter(|education| {
                !education.school.trim().is_empty() || !education.field.trim().is_empty()
            })
            .collect(),
    }
}
