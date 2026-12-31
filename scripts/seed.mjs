#!/usr/bin/env node
// Initial seed: one school, one admin invite, one policy version, default settings.
// Idempotent: re-running creates no duplicates (PRD §6, DEV01).
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID, createHash, randomBytes } from "node:crypto";
import pg from "pg";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
try {
  const envFile = readFileSync(join(root, ".env"), "utf8");
  for (const line of envFile.split("\n")) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
  }
} catch {}

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();

const DEFAULT_WORKLOAD_CONFIG = {
  hours_weight_alpha: 0.75,
  max_concurrent_tasks: 8,
  task_count_cap: 1.5,
  priority_weights: { LOW: 0.8, MEDIUM: 1.0, HIGH: 1.25, CRITICAL: 1.5 },
  overdue_multiplier: 1.2,
  unestimated_default_hours: 2.0,
  default_weekly_hours: 40.0,
  count_mode: "REMAINING_LOGGED",
  in_review_weight: 0.2,
};
const DEFAULT_TASK_CONFIG = {
  require_estimate: false,
  default_allow_employee_create: false,
  auto_archive_days: 90,
};
const DEFAULT_APPROVAL_CONFIG = {
  top_of_tree_behavior: "TOP_OF_TREE",
  manager_self_assign_mode: "SKIP",
  max_delegation_depth: 3,
  max_escalations: 2,
};

// Non-admin role permissions. Exported by convention only; the tenant that
// already exists gets these reconciled on every seed run.
const ROLE_PERMS = {
  EXECUTIVE: ['org:read', 'task:create', 'task:cancel', 'workload:read_self', 'workload:read_org',
    'report:read_self', 'report:read_org'],
  MANAGER: ['org:read', 'task:create', 'task:cancel', 'task:update_progress', 'task:close',
    'approval:read_inbox', 'approval:decide', 'workload:read_self', 'workload:read_team',
    'report:read_self', 'report:read_team', 'duty:read', 'duty:write', 'leave:read',
    'leave:write', 'leave:approve'],
  EMPLOYEE: ['task:create', 'task:update_progress', 'approval:delegate_self',
    'workload:read_self', 'report:read_self', 'duty:read', 'duty:write', 'leave:read',
    'leave:write'],
  OBSERVER: ['workload:read_self'],
};

async function reconcileRolePermissions(client) {
  const tenant = (await client.query("SELECT id FROM tenants LIMIT 1")).rows[0];
  for (const [code, keys] of Object.entries(ROLE_PERMS)) {
    const role = (await client.query("SELECT id FROM roles WHERE code = $1 AND tenant_id = $2", [code, tenant.id])).rows[0];
    if (!role) continue;
    for (const k of keys) {
      await client.query(
        "INSERT INTO role_permissions (role_id, permission_key) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        [role.id, k],
      );
    }
  }
}

try {
  await client.query("BEGIN");

  const existing = await client.query("SELECT id FROM tenants LIMIT 1");
  if (existing.rows.length > 0) {
    // Reconcile role permissions even when the tenant already exists, so seed
    // updates (e.g. OBSERVER grant) reach databases seeded by an older seed.mjs.
    await reconcileRolePermissions(client);
    console.log("seed already applied; role permissions reconciled");
    await client.query("COMMIT");
    process.exit(0);
  }

  const tenantId = randomUUID();
  await client.query(
    "INSERT INTO tenants (id, slug, name, org_category) VALUES ($1, $2, $3, $4)",
    [tenantId, "shmtk", "Шинэ Монгол Технологийн Коллеж", 'K12'],
  );
  await client.query(
    `INSERT INTO tenant_settings (tenant_id, workload_config, task_config, approval_config)
     VALUES ($1, $2::jsonb, $3::jsonb, $4::jsonb)`,
    [tenantId, JSON.stringify(DEFAULT_WORKLOAD_CONFIG), JSON.stringify(DEFAULT_TASK_CONFIG), JSON.stringify(DEFAULT_APPROVAL_CONFIG)],
  );

  // Permission catalog + admin role bindings
  const perms = [
    ['org:read'], ['org:write'], ['org:assign_position'], ['org:manage_reporting'],
    ['task:create'], ['task:update'], ['task:cancel'], ['task:update_progress'], ['task:close'],
    ['approval:read_inbox'], ['approval:decide'], ['approval:delegate_self'],
    ['workload:read_self'], ['workload:read_team'], ['workload:read_org'],
    ['duty:read'], ['duty:write'], ['leave:read'], ['leave:write'], ['leave:approve'],
    ['tenant:read'], ['tenant:update'], ['admin:users'], ['admin:settings'],
    ['report:read_self'], ['report:read_team'], ['report:read_org'], ['report:export'], ['audit:read'],
  ];
  for (const [k] of perms) {
    await client.query('INSERT INTO permissions (key, description) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING', [k, k]);
  }

  // Built-in roles (must exist before permission grants below)
  const roleDefs = [
    ["TENANT_OWNER", "Эзэн"],
    ["TENANT_ADMIN", "Системийн админ"],
    ["EXECUTIVE", "Захирал"],
    ["MANAGER", "Нэгжийн удирдлага"],
    ["EMPLOYEE", "Ажилтан"],
    ["OBSERVER", "Ажиглагч"],
  ];
  for (const [code, name] of roleDefs) {
    await client.query("INSERT INTO roles (id, tenant_id, code, name, is_system) VALUES ($1, $2, $3, $4, true)", [randomUUID(), tenantId, code, name]);
  }

  for (const code of ['TENANT_ADMIN', 'TENANT_OWNER']) {
    const r = await client.query('SELECT id FROM roles WHERE code = $1 AND tenant_id = $2', [code, tenantId]);
    for (const [k] of perms) {
      await client.query('INSERT INTO role_permissions (role_id, permission_key) VALUES ($1, $2) ON CONFLICT DO NOTHING', [r.rows[0].id, k]);
    }
  }

  // Manager: inbox + decide + team workload; Employee: self-service basics
  // (glossary-and-roles.md: manager distributes/decides, employee self + requests).
  for (const [code, keys] of Object.entries(ROLE_PERMS)) {
    const r = await client.query('SELECT id FROM roles WHERE code = $1 AND tenant_id = $2', [code, tenantId]);
    for (const k of keys) {
      await client.query('INSERT INTO role_permissions (role_id, permission_key) VALUES ($1, $2) ON CONFLICT DO NOTHING', [r.rows[0].id, k]);
    }
  }

  // Default policy + version v1
  const policyId = randomUUID();
  await client.query(
    "INSERT INTO approval_policies (id, tenant_id, name, is_default) VALUES ($1, $2, $3, true)",
    [policyId, tenantId, "Суурь батлах журам"],
  );
  const versionId = randomUUID();
  await client.query(
    `INSERT INTO approval_policy_versions (id, tenant_id, policy_id, version_no, status, default_fallback_effect, published_at)
     VALUES ($1, $2, $3, 1, 'PUBLISHED', $4::jsonb, now())`,
    [versionId, tenantId, policyId, JSON.stringify({ effect: "REQUIRE_APPROVAL", approver: "DIRECT_MANAGER" })],
  );
  await client.query("UPDATE approval_policies SET active_version_id = $1 WHERE id = $2", [versionId, policyId]);

  // Default work calendar
  await client.query(
    `INSERT INTO work_calendars (id, tenant_id, name, workdays_mask, hours_per_day, is_default)
     VALUES ($1, $2, $3, 31, 8.0, true)`,
    [randomUUID(), tenantId, "Суурь ажлын хуваарь"],
  );

  // One-time admin invite (membership needs a user row; password set on accept)
  const adminUserId = randomUUID();
  await client.query(
    `INSERT INTO users (id, email, full_name) VALUES ($1, $2, $3)`,
    [adminUserId, "admin@shmtk.edu.mn", "Админ"],
  );
  const membershipId = randomUUID();
  await client.query(
    `INSERT INTO tenant_memberships (id, tenant_id, user_id, display_name, status, invited_at)
     VALUES ($1, $2, $3, $4, 'INVITED', now())`,
    [membershipId, tenantId, adminUserId, "Админ"],
  );
  const token = randomBytes(32).toString("hex");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  await client.query(
    `INSERT INTO membership_invites (id, tenant_id, membership_id, token_hash, expires_at)
     VALUES ($1, $2, $3, $4, now() + interval '7 days')`,
    [randomUUID(), tenantId, membershipId, tokenHash],
  );

  await client.query("COMMIT");
  console.log("seeded: tenant, settings, roles, policy v1, calendar, admin invite");
  console.log("ADMIN INVITE TOKEN (one-time, 7 days):", token);
} catch (err) {
  await client.query("ROLLBACK");
  console.error("seed failed:", err.message);
  process.exit(1);
} finally {
  await client.end();
}
