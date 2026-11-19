use serde::Serialize;
use sqlx::PgPool;

#[derive(sqlx::FromRow)]
pub struct Attempt {
    pub nonce: String,
    pub verifier: String,
    pub return_to: String,
}

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct User {
    pub id: super::UserId,
    pub email: String,
    pub display_name: String,
    pub avatar_url: Option<String>,
    #[serde(skip)]
    pub provider_id: String,
}

pub struct Profile<'a> {
    pub issuer: &'a str,
    pub subject: &'a str,
    pub id_seed: Option<&'a str>,
    pub email: &'a str,
    pub display_name: &'a str,
    pub avatar_url: Option<&'a str>,
}

/// Resolve a trusted actor label; clients cannot supply an attribution identity.
pub async fn display_name(pool: &PgPool, id: super::UserId) -> sqlx::Result<Option<String>> {
    sqlx::query_scalar(
        "SELECT COALESCE(NULLIF(btrim(display_name), ''), email) FROM auth_users WHERE id=$1",
    )
    .bind(id)
    .fetch_optional(pool)
    .await
}

pub async fn save_attempt(
    pool: &PgPool,
    state: &str,
    provider: &str,
    attempt: Attempt,
) -> sqlx::Result<()> {
    sqlx::query("DELETE FROM auth_attempts WHERE expires_at <= now()")
        .execute(pool)
        .await?;
    sqlx::query("INSERT INTO auth_attempts (state_hash,provider_id,nonce,verifier,return_to) VALUES ($1,$2,$3,$4,$5)")
        .bind(state).bind(provider).bind(attempt.nonce).bind(attempt.verifier).bind(attempt.return_to).execute(pool).await?;
    Ok(())
}

pub async fn consume_attempt(
    pool: &PgPool,
    state: &str,
    provider: &str,
) -> sqlx::Result<Option<Attempt>> {
    sqlx::query_as("DELETE FROM auth_attempts WHERE state_hash=$1 AND provider_id=$2 AND expires_at>now() RETURNING nonce,verifier,return_to")
        .bind(state).bind(provider).fetch_optional(pool).await
}

pub async fn create_session(
    pool: &PgPool,
    hash: &str,
    provider: &str,
    profile: Profile<'_>,
) -> sqlx::Result<()> {
    let mut tx = pool.begin().await?;
    let id: super::UserId = sqlx::query_scalar("INSERT INTO auth_users (id,issuer,subject,email,display_name,avatar_url) VALUES (ats_allocate_user_id($6,$1,$2),$1,$2,$3,$4,$5)
        ON CONFLICT (issuer,subject) DO UPDATE SET email=EXCLUDED.email,display_name=EXCLUDED.display_name,avatar_url=EXCLUDED.avatar_url RETURNING id")
        .bind(profile.issuer).bind(profile.subject).bind(profile.email).bind(profile.display_name)
        .bind(profile.avatar_url).bind(profile.id_seed).fetch_one(&mut *tx).await?;
    sqlx::query("DELETE FROM auth_sessions WHERE expires_at<=now()")
        .execute(&mut *tx)
        .await?;
    sqlx::query("INSERT INTO auth_sessions (token_hash,user_id,provider_id) VALUES ($1,$2,$3)")
        .bind(hash)
        .bind(id)
        .bind(provider)
        .execute(&mut *tx)
        .await?;
    tx.commit().await
}

pub async fn session(pool: &PgPool, hash: &str) -> sqlx::Result<Option<User>> {
    sqlx::query_as("SELECT u.id,u.email,u.display_name,u.avatar_url,s.provider_id FROM auth_sessions s JOIN auth_users u ON u.id=s.user_id
        WHERE s.token_hash=$1 AND s.expires_at>now()")
        .bind(hash).fetch_optional(pool).await
}

pub async fn logout(pool: &PgPool, hash: &str) -> sqlx::Result<()> {
    sqlx::query("DELETE FROM auth_sessions WHERE token_hash=$1")
        .bind(hash)
        .execute(pool)
        .await?;
    Ok(())
}
