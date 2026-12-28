//! Small, authorized search projections only. Each branch filters the
//! original tables before LIMIT. No copies of office content or search index
//! maintained separately from object permissions.
use super::discovery::Source;
use crate::auth::UserId;
use serde_json::Value;
use sqlx::PgPool;

fn query(source: Source) -> &'static str {
    match source {
        Source::Document => {
            r#"
            SELECT jsonb_build_object('type','document','path','sem://docs/documents/'||d.id,
                'name',left(d.title,180),'revision',d.revision::text,
                'detail',coalesce(nullif(trim(u.display_name),''),u.id),
                'time',(extract(epoch FROM d.updated_at)*1000)::bigint) AS item
            FROM office_documents d JOIN auth_users u ON u.id=d.owner_id
            WHERE NOT d.archived AND (d.owner_id=$1 OR EXISTS (
                SELECT 1 FROM office_document_members m WHERE m.document_id=d.id AND m.user_id=$1))
                AND ($5='' OR d.title ILIKE $2 OR d.plain_text ILIKE $2)
            ORDER BY (lower(d.title)=lower($5)) DESC,(d.title ILIKE $2) DESC,d.updated_at DESC,d.id"#
        }
        Source::TaskList => {
            r#"
            SELECT jsonb_build_object('type','taskList','path','sem://docs/task-lists/'||l.id,
                'name',l.title,'revision',l.revision::text,'detail','Task list',
                'time',(extract(epoch FROM l.updated_at)*1000)::bigint) AS item
            FROM task_lists l WHERE NOT archived AND (owner_id=$1 OR EXISTS(SELECT 1 FROM task_list_members m WHERE m.user_id=$1 AND m.list_id=l.id))
            AND ($5='' OR title ILIKE $2) ORDER BY (lower(title)=lower($5)) DESC,updated_at DESC,id"#
        }
        Source::Task => {
            r#"
            SELECT jsonb_build_object('type','task','path','sem://docs/task-lists/'||l.id||'/items/'||i.id,
                'name',left(i.cells->>(l.roles->>'title'),180),'revision',l.revision::text,'detail',l.title,
                'time',(extract(epoch FROM l.updated_at)*1000)::bigint) AS item
            FROM task_lists l JOIN task_items i ON l.id=i.list_id
            WHERE NOT archived AND (owner_id=$1 OR EXISTS(SELECT 1 FROM task_list_members m WHERE m.user_id=$1 AND m.list_id=l.id))
            AND i.cells IS NOT NULL AND $5<>'' AND (i.cells->>(l.roles->>'title')) ILIKE $2
            ORDER BY (lower(i.cells->>(l.roles->>'title'))=lower($5)) DESC,l.updated_at DESC,i.ordinal"#
        }
        Source::Workbook => {
            r#"
            SELECT jsonb_build_object('type','workbook','path','sem://sheets/workbooks/'||b.id,
                'name',left(b.title,180),'revision',b.revision::text,
                'detail',coalesce(nullif(trim(u.display_name),''),u.id),
                'time',(extract(epoch FROM b.updated_at)*1000)::bigint) AS item
            FROM sheet_workbooks b JOIN auth_users u ON u.id=b.owner_id
            WHERE NOT b.archived AND (b.owner_id=$1 OR EXISTS (
                SELECT 1 FROM sheet_members m WHERE m.workbook_id=b.id AND m.user_id=$1))
                AND ($5='' OR b.title ILIKE $2)
            ORDER BY (lower(b.title)=lower($5)) DESC,b.updated_at DESC,b.id"#
        }
        Source::Chat => {
            r#"
            SELECT jsonb_build_object('type','chat','path','sem://messages/chats/'||r.id,
                'name',left(coalesce(peer.name,r.name),180),'revision',r.members_revision::text,
                'detail',CASE r.kind WHEN 'direct' THEN 'Direct chat' ELSE 'Group chat' END,
                'personId',peer.id,'avatarUrl',peer.avatar_url,
                'time',(extract(epoch FROM r.activity_at)*1000)::bigint) AS item
            FROM message_members a JOIN message_rooms r ON r.id=a.room_id
            LEFT JOIN LATERAL (
                SELECT u.id,coalesce(nullif(trim(u.display_name),''),u.id) AS name,u.avatar_url
                FROM message_members b JOIN auth_users u ON u.id=b.user_id
                WHERE r.kind='direct' AND b.room_id=r.id AND b.user_id<>$1 LIMIT 1
            ) peer ON true
            WHERE a.user_id=$1 AND ($5='' OR coalesce(peer.name,r.name) ILIKE $2 OR peer.id ILIKE $2)
            ORDER BY (lower(coalesce(peer.name,r.name))=lower($5)) DESC,r.activity_at DESC,r.id"#
        }
        Source::Message => {
            r#"
            WITH hits AS (
                (SELECT i.id,i.sent_at FROM message_items i
                 JOIN message_members m ON m.room_id=i.room_id AND m.user_id=$1
                 WHERE NOT i.removed AND ($5='' OR i.body ILIKE $2)
                 ORDER BY i.sent_at DESC,i.id DESC LIMIT ($3+$4))
                UNION
                (SELECT i.id,i.sent_at FROM message_files f JOIN message_items i ON i.id=f.item_id
                 JOIN message_members m ON m.room_id=i.room_id AND m.user_id=$1
                 WHERE $5<>'' AND NOT i.removed AND f.name ILIKE $2
                 ORDER BY i.sent_at DESC,i.id DESC LIMIT ($3+$4))
            )
            SELECT jsonb_build_object('type','message',
                'path','sem://messages/chats/'||i.room_id||'/messages/'||i.id,
                'revision',i.revision::text,
                'name',CASE WHEN i.identity='agent' THEN coalesce(i.agent,'Assistant')
                       ELSE coalesce(nullif(trim(u.display_name),''),u.id) END,
                'personId',u.id,'avatarUrl',u.avatar_url,
                'detail',left(coalesce(peer.name,r.name),120),
                'time',(extract(epoch FROM i.sent_at)*1000)::bigint,
                'snippet',CASE WHEN f.name ILIKE $2 AND ($5<>'' OR i.body='') THEN left(f.name,120)
                    ELSE substring(i.body FROM greatest(1,strpos(lower(i.body),lower($5))-32) FOR 120) END) AS item
            FROM hits h JOIN message_items i ON h.id=i.id JOIN message_rooms r ON r.id=i.room_id
            JOIN auth_users u ON u.id=i.sender_id LEFT JOIN message_files f ON f.item_id=i.id
            LEFT JOIN LATERAL (
                SELECT coalesce(nullif(trim(p.display_name),''),p.id) AS name
                FROM message_members b JOIN auth_users p ON p.id=b.user_id
                WHERE r.kind='direct' AND b.room_id=r.id AND b.user_id<>$1 LIMIT 1
            ) peer ON true
            ORDER BY h.sent_at DESC,h.id DESC"#
        }
        Source::Event => {
            r#"
            SELECT jsonb_build_object('type','event','path','sem://calendar/events/'||e.id,
                'name',left(e.title,180),'revision',e.revision::text,
                'detail',concat_ws(' · ',e.start_date::text,
                    CASE WHEN e.all_day THEN 'All day' ELSE left(e.start_time::text,5)||' '||e.time_zone END,
                    nullif(left(e.location,80),''))) AS item
            FROM calendar_events e
            WHERE (e.organizer_id=$1 OR EXISTS (
                SELECT 1 FROM calendar_guests g WHERE g.event_id=e.id AND g.user_id=$1))
                AND ($5='' OR e.title ILIKE $2 OR e.location ILIKE $2 OR e.description ILIKE $2)
            ORDER BY (lower(e.title)=lower($5)) DESC, (e.title ILIKE $2) DESC,
                abs(e.start_date-current_date), e.start_date DESC,e.id"#
        }
        Source::Calendar => {
            r#"
            SELECT jsonb_build_object('type','calendar','path','sem://calendar/users/'||u.id,
                'name',coalesce(nullif(left(trim(u.display_name),120),''),u.id),
                'detail',concat_ws(' · ',u.id,nullif(left(p.title,80),'')),
                'personId',u.id,'avatarUrl',u.avatar_url) AS item
            FROM workspace_users u LEFT JOIN org_people p ON p.user_id=u.id
            WHERE $5='' OR u.display_name ILIKE $2 OR u.id ILIKE $2
            ORDER BY (u.id=lower($5)) DESC,(lower(u.display_name)=lower($5)) DESC,(u.id=$1) DESC,
              lower(u.display_name),u.id"#
        }
        Source::Person => {
            r#"
            SELECT jsonb_build_object('type','person','path','sem://people/users/'||u.id,
                'name',coalesce(nullif(left(trim(u.display_name),120),''),u.id),
                'revision',coalesce(p.revision,0)::text,'detail',concat_ws(' · ',u.id,nullif(left(p.title,80),'')),
                'personId',u.id,'avatarUrl',u.avatar_url) AS item
            FROM workspace_users u LEFT JOIN org_people p ON p.user_id=u.id
            WHERE $5='' OR u.display_name ILIKE $2 OR u.id ILIKE $2
            ORDER BY (u.id=lower($5)) DESC,(lower(u.display_name)=lower($5)) DESC,lower(u.display_name),u.id"#
        }
        Source::Candidate => {
            r#"
            SELECT jsonb_build_object('type','candidate','path','sem://ats/candidates/'||t.id,
                'name',left(t.name,120),'detail',left(concat_ws(' · ',nullif(t.company,''),nullif(t.headline,'')),140)) AS item
            FROM talents t
            WHERE $5='' OR t.name ILIKE $2 OR t.company ILIKE $2 OR t.headline ILIKE $2
            ORDER BY (lower(t.name)=lower($5)) DESC,lower(t.name),t.id"#
        }
        Source::Job => {
            r#"
            SELECT jsonb_build_object('type','job','path','sem://ats/jobs/'||j.id,
                'name',left(j.title,180),'detail',left(concat_ws(' · ',nullif(j.department,''),nullif(j.location,'')),140)) AS item
            FROM jobs j
            WHERE ($1 IN (j.owner_id,j.hiring_manager_id) OR $1=ANY(j.collaborator_ids))
                AND ($5='' OR j.title ILIKE $2 OR j.department ILIKE $2 OR j.location ILIKE $2)
            ORDER BY (lower(j.title)=lower($5)) DESC,j.created_at DESC,j.id"#
        }
        Source::Application => {
            r#"
            SELECT jsonb_build_object('type','application','path','sem://ats/applications/'||a.id,
                'name',left(t.name,90)||' · '||left(j.title,90),'detail',a.stage||' · '||a.status) AS item
            FROM applications a JOIN talents t ON t.id=a.talent_id JOIN jobs j ON j.id=a.job_id
            WHERE EXISTS(SELECT 1 FROM ats_application_readers r WHERE r.application_id=a.id AND r.subject_id=$1)
                AND ($5='' OR t.name ILIKE $2 OR j.title ILIKE $2)
            ORDER BY a.updated_at DESC,a.id"#
        }
    }
}

pub(super) async fn search(
    pool: &PgPool,
    actor: UserId,
    sources: &[Source],
    term: &str,
    offset: u32,
    limit: u32,
) -> sqlx::Result<(Vec<Value>, bool)> {
    if sources.is_empty() {
        return Ok((Vec::new(), false));
    }
    // Only the fixed Source enum supplies SQL. Treat wildcard characters
    // literally and preserve the trigram indexes used by message search.
    let pattern = format!(
        "%{}%",
        term.replace('\\', "\\\\")
            .replace('%', "\\%")
            .replace('_', "\\_")
    );
    let groups = sources.iter().enumerate().map(|(n,source)|format!(
        "SELECT {n} AS priority,jsonb_agg(rows.item) AS items FROM ({} LIMIT $3 OFFSET $4) rows",query(*source)
    )).collect::<Vec<_>>().join(" UNION ALL ");
    let sql =
        format!("SELECT items FROM ({groups}) hits WHERE items IS NOT NULL ORDER BY priority");
    let pages = sqlx::query_scalar::<_, Value>(&sql)
        .bind(actor)
        .bind(pattern)
        .bind(i64::from(limit) + 1)
        .bind(i64::from(offset))
        .bind(term)
        .fetch_all(pool)
        .await?;
    let mut items = Vec::new();
    let mut more = false;
    for page in pages {
        if let Value::Array(rows) = page {
            more |= rows.len() > limit as usize;
            items.extend(rows.into_iter().take(limit as usize));
        }
    }
    Ok((items, more))
}
