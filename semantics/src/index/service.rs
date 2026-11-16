//! Rebuildable lexical/vector projections; all candidates are permission-filtered before ranking.
use crate::{auth::Principal, http::Error, metadata::Catalog};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Row};
#[derive(Clone, Deserialize)]
pub struct Embedding {
    pub url: String,
    pub model: String,
    pub dimensions: usize,
    pub key_env: String,
}
impl Embedding {
    fn identity(&self) -> String {
        format!("{}|{}|{}", self.url, self.model, self.dimensions)
    }
    async fn embed(&self, text: &str) -> anyhow::Result<Vec<f64>> {
        let response = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(15))
            .redirect(reqwest::redirect::Policy::none())
            .build()?
            .post(&self.url)
            .bearer_auth(std::env::var(&self.key_env)?)
            .json(&json!({"model":self.model,"input":text,"dimensions":self.dimensions}))
            .send()
            .await?
            .error_for_status()?;
        let body: Value = response.json().await?;
        let vector: Vec<f64> = serde_json::from_value(body["data"][0]["embedding"].clone())?;
        anyhow::ensure!(
            vector.len() == self.dimensions && vector.iter().all(|n| n.is_finite()),
            "Invalid embedding vector"
        );
        Ok(vector)
    }
}
fn vector_literal(v: &[f64]) -> String {
    format!(
        "[{}]",
        v.iter()
            .map(ToString::to_string)
            .collect::<Vec<_>>()
            .join(",")
    )
}
// Index CJK characters individually as well as native words; no language-specific extension is required.
fn text_tokens(text: &str) -> String {
    let mut parts = vec![text.to_lowercase()];
    parts.extend(
        text.chars()
            .filter(|c| ('\u{3400}'..='\u{9fff}').contains(c))
            .map(|c| c.to_string()),
    );
    parts.join(" ")
}
struct Doc {
    key: String,
    path: String,
    fragment: Option<String>,
    kind: String,
    title: String,
    body: String,
    snippet: String,
}
fn documents(c: &Catalog) -> Vec<Doc> {
    let mut out = Vec::new();
    for a in c.assets.values() {
        let kind = if a.document["page"].is_string() {
            "view"
        } else {
            a.document["type"].as_str().unwrap_or("")
        };
        let title = a.document["display_name"]
            .as_str()
            .unwrap_or_else(|| a.document["view"].as_str().unwrap_or(&a.asset_path))
            .to_owned();
        out.push(Doc {
            key: a.asset_path.clone(),
            path: a.asset_path.clone(),
            fragment: None,
            kind: kind.into(),
            title: title.clone(),
            body: crate::metadata::discovery::text(&a.document),
            snippet: a.document["description"].as_str().unwrap_or("").to_owned(),
        });
        let (field, name, childkind) = if kind == "page" {
            ("views", "view", "view")
        } else {
            ("columns", "name", "column")
        };
        for child in a.document[field]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|child| !child["asset"].is_string())
        {
            if let Some(name) = child[name].as_str() {
                out.push(Doc {
                    key: format!("{}#{name}", a.asset_path),
                    path: a.asset_path.clone(),
                    fragment: Some(name.into()),
                    kind: childkind.into(),
                    title: format!("{title} {}", child["display_name"].as_str().unwrap_or(name)),
                    body: crate::metadata::discovery::text(child),
                    snippet: child["description"].as_str().unwrap_or("").to_owned(),
                })
            }
        }
    }
    out
}
pub async fn project(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    c: &Catalog,
) -> anyhow::Result<()> {
    for a in c.assets.values() {
        sqlx::query("INSERT INTO assets VALUES ($1,$2,$3,$4) ON CONFLICT(asset_path) DO UPDATE SET kind=EXCLUDED.kind,document=EXCLUDED.document,revision=EXCLUDED.revision").bind(&a.asset_path).bind(a.document["type"].as_str()).bind(&a.document).bind(&c.revision).execute(&mut **tx).await?;
    }
    for d in documents(c) {
        let hash = format!(
            "{:x}",
            Sha256::digest(format!("{}{}", d.title, d.body).as_bytes())
        );
        sqlx::query("INSERT INTO documents(doc_key,asset_path,fragment,kind,title,body,content_hash,revision,snippet) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(doc_key) DO UPDATE SET fragment=EXCLUDED.fragment,kind=EXCLUDED.kind,title=EXCLUDED.title,body=EXCLUDED.body,snippet=EXCLUDED.snippet,embedding=CASE WHEN documents.content_hash=EXCLUDED.content_hash THEN documents.embedding END,embedding_model=CASE WHEN documents.content_hash=EXCLUDED.content_hash THEN documents.embedding_model END,content_hash=EXCLUDED.content_hash,revision=EXCLUDED.revision")
            .bind(d.key).bind(d.path).bind(d.fragment).bind(d.kind).bind(&d.title).bind(text_tokens(&d.body)).bind(hash).bind(&c.revision)
            .bind(&d.snippet).execute(&mut **tx).await?;
    }
    sqlx::query("DELETE FROM documents WHERE revision<>$1")
        .bind(&c.revision)
        .execute(&mut **tx)
        .await?;
    sqlx::query("DELETE FROM assets WHERE revision<>$1")
        .bind(&c.revision)
        .execute(&mut **tx)
        .await?;
    Ok(())
}
pub async fn prepare(pool: &PgPool, embedding: Option<&Embedding>) -> anyhow::Result<()> {
    if let Some(e) = embedding {
        anyhow::ensure!(
            (1..=2000).contains(&e.dimensions),
            "Embedding dimensions must be 1..2000"
        );
        let statement = format!(
            "CREATE INDEX IF NOT EXISTS documents_vector_{} ON documents USING hnsw ((embedding::vector({})) vector_cosine_ops) WHERE embedding IS NOT NULL AND vector_dims(embedding) = {}",
            e.dimensions, e.dimensions, e.dimensions
        );
        sqlx::query(&statement).execute(pool).await?;
    }
    Ok(())
}
pub async fn embed_pending(pool: PgPool, e: Embedding) {
    let result=async {
        let rows=sqlx::query("SELECT doc_key,title,body,content_hash FROM documents WHERE embedding IS NULL OR embedding_model IS DISTINCT FROM $1").bind(e.identity()).fetch_all(&pool).await?;
        for row in rows {let vector=e.embed(&format!("{} {}",row.get::<String,_>("title"),row.get::<String,_>("body"))).await?;
            sqlx::query("UPDATE documents SET embedding=$1::vector,embedding_model=$2 WHERE doc_key=$3 AND content_hash=$4").bind(vector_literal(&vector)).bind(e.identity()).bind(row.get::<String,_>("doc_key")).bind(row.get::<String,_>("content_hash")).execute(&pool).await?;}
        Ok::<_,anyhow::Error>(())
    }.await;
    if result.is_err() {
        eprintln!("Embedding refresh unavailable; keyword search remains active.")
    }
}
#[derive(Deserialize)]
pub struct Search {
    q: String,
    kind: Option<String>,
    limit: Option<i64>,
    mode: Option<String>,
}
pub async fn search(s: &crate::AppState, p: &Principal, q: Search) -> Result<Value, Error> {
    let snapshot = s.snapshot_for(p).await?;
    let s = &snapshot;
    if q.q.trim().is_empty() || q.q.len() > 500 {
        return Err(Error::invalid("Supply a search query of 1..500 bytes."));
    }
    let requested = q.mode.as_deref().unwrap_or("hybrid");
    if !["keyword", "vector", "hybrid"].contains(&requested) {
        return Err(Error::invalid("Unknown search mode"));
    }
    let allowed: Vec<String> = s
        .catalog
        .assets
        .keys()
        .filter(|a| p.can_read(a))
        .cloned()
        .collect();
    let mut mode = "keyword";
    let mut scores = std::collections::BTreeMap::<String, (f64, Value)>::new();
    let terms = text_tokens(&q.q)
        .split(|c: char| !c.is_alphanumeric() && c != '_')
        .filter(|v| !v.is_empty())
        .collect::<Vec<_>>()
        .join(" | ");
    let mut keyword = true;
    if requested != "keyword"
        && let Some(e) = &s.embedding
        && let Ok(v) = e.embed(&q.q).await
    {
        mode = if requested == "vector" {
            "vector"
        } else {
            "hybrid"
        };
        keyword = requested != "vector";
        let sql = format!(
            "SELECT doc_key,asset_path,fragment,kind,title,snippet FROM documents WHERE asset_path=ANY($1) AND ($2::text IS NULL OR kind=$2) AND embedding_model=$3 AND embedding IS NOT NULL ORDER BY embedding::vector({}) <=> $4::vector({}) LIMIT 100",
            e.dimensions, e.dimensions
        );
        for (i, r) in sqlx::query(&sql)
            .bind(&allowed)
            .bind(&q.kind)
            .bind(e.identity())
            .bind(vector_literal(&v))
            .fetch_all(&s.pool)
            .await?
            .iter()
            .enumerate()
        {
            add(&mut scores, r, i);
        }
    }
    if keyword {
        for (i,r) in sqlx::query("SELECT doc_key,asset_path,fragment,kind,title,snippet FROM documents,to_tsquery('simple',$1) AS query WHERE tokens@@query AND asset_path=ANY($2) AND ($3::text IS NULL OR kind=$3) ORDER BY ts_rank(tokens,query) DESC,doc_key LIMIT 100").bind(if terms.is_empty(){"nomatch"}else{&terms}).bind(&allowed).bind(&q.kind).fetch_all(&s.pool).await?.iter().enumerate(){add(&mut scores,r,i);}
    }
    let mut candidates = scores.into_values().collect::<Vec<_>>();
    candidates.sort_by(|a, b| b.0.total_cmp(&a.0));
    let mut seen = std::collections::HashSet::new();
    let results = candidates
        .into_iter()
        .filter(|(_, v)| seen.insert(v["asset_path"].as_str().unwrap_or("").to_owned()))
        .take(q.limit.unwrap_or(10).clamp(1, 50) as usize)
        .map(|(score, mut v)| {
            v["score"] = json!(score);
            v
        })
        .collect::<Vec<_>>();
    Ok(
        json!({"query":q.q,"mode":mode,"count":results.len(),"results":results,"revision":s.catalog.revision}),
    )
}
fn add(
    scores: &mut std::collections::BTreeMap<String, (f64, Value)>,
    r: &sqlx::postgres::PgRow,
    rank: usize,
) {
    let key: String = r.get("doc_key");
    let path: String = r.get("asset_path");
    let fragment: Option<String> = r.get("fragment");
    let snippet: String = r.get("snippet");
    let item=scores.entry(key).or_insert_with(||(0.0,json!({"asset_path":path,"semantic_ref":fragment.map_or(path.clone(),|f|format!("{path}#{f}")),"type":r.get::<String,_>("kind"),"description":snippet.chars().take(160).collect::<String>()})));
    item.0 += 1.0 / (60.0 + rank as f64 + 1.0);
}
