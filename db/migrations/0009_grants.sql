-- 0009_grants.sql — application role privileges (SR-01, SR-07)
-- App connects as app_user; owner/migrations run as eduflow (superuser in dev).
DO $$ BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_user') THEN
    CREATE ROLE app_user LOGIN PASSWORD 'app_pw';
  END IF;
END $$;
GRANT USAGE ON SCHEMA public TO app_user;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_user;

-- SR-07: audit & approval history are append-only for the app role
REVOKE UPDATE, DELETE, TRUNCATE ON audit_logs, audit_logs_2026q4, audit_logs_2027q1 FROM app_user;
REVOKE UPDATE, DELETE, TRUNCATE ON approval_actions, task_status_history FROM app_user;

ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_user;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO app_user;
