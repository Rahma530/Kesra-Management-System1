-- Rollback for 20270271000000_executive_assistant_findings.sql
select cron.unschedule('executive-assistant-hourly-findings');
drop index if exists public.idx_executive_assistant_findings_created_at;
drop table if exists public.executive_assistant_findings;
