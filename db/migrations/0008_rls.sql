-- 0008_rls.sql — Row-Level Security on all tenant-scoped tables (SR-01, schema §5)
-- Fail-closed: unset app.current_tenant_id returns 0 rows, never all rows.
-- tenants table: policy key is id (the tenant row itself), not tenant_id.
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenants_tenant_isolation ON tenants
  USING (id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
  WITH CHECK (id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);

DO $$
DECLARE
  t TEXT;
  tables TEXT[] := ARRAY[
    'tenant_settings','tenant_memberships','membership_invites','membership_roles',
    'org_unit_types','org_units','org_unit_closure','positions','position_assignments',
    'reporting_lines','delegation_rules',
    'approval_policies','approval_policy_versions','approval_policy_rules',
    'task_categories','tasks','task_dependencies','task_targets','task_assignees',
    'task_watchers','task_checklists','task_comments','task_attachments',
    'task_time_logs','task_status_history',
    'approval_requests','approval_steps','approval_actions','counter_proposals',
    'work_calendars','calendar_holidays','employee_work_profiles','work_intervals',
    'employee_base_duties','employee_leaves','workload_snapshots',
    'rooms_resources','working_groups','group_links','working_group_members',
    'school_activities','activity_participants','meeting_minutes','meeting_action_items',
    'peer_observations','announcements','announcement_reads','polls','poll_options','poll_votes',
    'notifications','outbox_events','idempotency_keys','audit_logs'
  ];
BEGIN
  FOREACH t IN ARRAY tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY %I_tenant_isolation ON %I USING (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid) WITH CHECK (tenant_id = NULLIF(current_setting(''app.current_tenant_id'', true), '''')::uuid)',
      t, t
    );
  END LOOP;
END $$;
