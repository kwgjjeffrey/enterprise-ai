\set ON_ERROR_STOP on
-- Run as database administrator in the ATS database, with
-- psql -v application_role=recruitment < configure-sql-reader.sql.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ats_sql_reader') THEN
    CREATE ROLE ats_sql_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
END $$;
ALTER ROLE ats_sql_reader NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT USAGE ON SCHEMA public, ats_visible TO ats_sql_reader;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname='user_data') THEN
    GRANT USAGE ON SCHEMA user_data TO ats_sql_reader;
  END IF;
END $$;
GRANT SELECT ON public.talents, public.leads TO ats_sql_reader;
GRANT SELECT ON ats_visible.jobs, ats_visible.applications,
  ats_visible.resume_evaluations, ats_visible.assessments,
  ats_visible.interview_arrangements, ats_visible.interview_feedback,
  ats_visible.offers, ats_visible.application_stage_changes,
  ats_visible.application_status_changes, ats_visible.resume_evaluation_tasks,
  ats_visible.application_funnel_events, ats_visible.channel_sources TO ats_sql_reader;
GRANT ats_sql_reader TO :"application_role";
DO $$ BEGIN
  IF to_regnamespace('semantic_permissions') IS NOT NULL THEN
    GRANT USAGE ON SCHEMA semantic_permissions TO ats_sql_reader;
    GRANT SELECT ON semantic_permissions.applications, semantic_permissions.jobs TO ats_sql_reader;
  END IF;
END $$;
