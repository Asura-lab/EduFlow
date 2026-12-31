-- 0010_security_hardening.sql — close audit findings (2026-12-28)
-- 1) FORCE RLS on the two global identity tables that lack it: roles (tenant_id NULL = system)
--    and role_permissions (via its roles row). partitions inherit parent policy; enable theirs too.
ALTER TABLE roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE roles FORCE ROW LEVEL SECURITY;
CREATE POLICY roles_tenant_isolation ON roles
  USING (tenant_id IS NULL OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id IS NULL OR tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

ALTER TABLE role_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE role_permissions FORCE ROW LEVEL SECURITY;
CREATE POLICY role_permissions_tenant_isolation ON role_permissions
  USING (EXISTS (SELECT 1 FROM roles r WHERE r.id = role_id
                 AND (r.tenant_id IS NULL OR r.tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)))
  WITH CHECK (EXISTS (SELECT 1 FROM roles r WHERE r.id = role_id
                 AND (r.tenant_id IS NULL OR r.tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)));

ALTER TABLE audit_logs_2026q4 ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs_2026q4 FORCE ROW LEVEL SECURITY;
CREATE POLICY audit_logs_2026q4_isolation ON audit_logs_2026q4
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

ALTER TABLE audit_logs_2027q1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs_2027q1 FORCE ROW LEVEL SECURITY;
CREATE POLICY audit_logs_2027q1_isolation ON audit_logs_2027q1
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

-- Global identity tables: RLS via the user's tenant membership (users/auth_sessions have no
-- tenant_id; join through tenant_memberships). Login/refresh paths set the GUC before touching them.
ALTER TABLE auth_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE auth_sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY auth_sessions_tenant_isolation ON auth_sessions
  USING (EXISTS (SELECT 1 FROM tenant_memberships tm
                 WHERE tm.user_id = auth_sessions.user_id
                   AND tm.tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid))
  WITH CHECK (EXISTS (SELECT 1 FROM tenant_memberships tm
                 WHERE tm.user_id = auth_sessions.user_id
                   AND tm.tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid));

ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
CREATE POLICY users_tenant_isolation ON users
  USING (EXISTS (SELECT 1 FROM tenant_memberships tm
                 WHERE tm.user_id = users.id
                   AND tm.tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid))
  WITH CHECK (EXISTS (SELECT 1 FROM tenant_memberships tm
                 WHERE tm.user_id = users.id
                   AND tm.tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid));

-- 2) Least privilege for app_user: role catalogs are read-only at runtime (seeded by the owner);
--    identity/session tables must never be deleted by the app; default privileges no longer
--    auto-grant DELETE on future tables.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON roles, role_permissions, permissions FROM app_user;
REVOKE DELETE, TRUNCATE ON users, auth_sessions FROM app_user;
REVOKE UPDATE ON membership_roles FROM app_user;

ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE ON TABLES TO app_user;
