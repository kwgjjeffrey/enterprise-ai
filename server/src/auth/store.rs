use serde::Serialize;
use sqlx::PgPool;
use uuid::Uuid;

#[derive(sqlx::FromRow)]
pub struct Attempt {
    pub nonce: String,
    pub verifier: String,
    pub return_to: String,
}

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct User {
    pub id: Uuid,
    pub email: String,
    pub display_name: String,
    #[serde(skip)]
    pub provider_id: String,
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
    issuer: &str,
    subject: &str,
    email: &str,
    name: &str,
) -> sqlx::Result<()> {
    let mut tx = pool.begin().await?;
    let id: Uuid = sqlx::query_scalar("INSERT INTO auth_users (issuer,subject,email,display_name) VALUES ($1,$2,$3,$4)
        ON CONFLICT (issuer,subject) DO UPDATE SET email=EXCLUDED.email,display_name=EXCLUDED.display_name RETURNING id")
        .bind(issuer).bind(subject).bind(email).bind(name).fetch_one(&mut *tx).await?;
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
    sqlx::query_as("SELECT u.id,u.email,u.display_name,s.provider_id FROM auth_sessions s JOIN auth_users u ON u.id=s.user_id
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
