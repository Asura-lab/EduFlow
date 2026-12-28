// CI/local E2E seed: creates the three test users (admin/manager/employee), one
// org unit with a head position, and reporting lines. Idempotent on email.
// Run AFTER scripts/seed.mjs (which creates tenant + roles + policy).
// Dev/test environments only.
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
// argon2 lives in the api workspace (pnpm symlink); resolve it from there
const argonPath = new URL("../apps/api/node_modules/@node-rs/argon2/index.js", import.meta.url).href;
const { hash } = await import(argonPath);

const root = dirname(dirname(fileURLToPath(import.meta.url)));
try {
  const envFile = readFileSync(join(root, ".env"), "utf8");
  for (const line of envFile.split("\n")) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
  }
} catch {}

const PASSWORD = process.env.E2E_TEST_PASSWORD;
if (!PASSWORD) {
  console.error("E2E_TEST_PASSWORD not set; refusing to create login credentials");
  process.exit(1);
}

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();

try {
  await client.query("BEGIN");
  const tenant = (await client.query("SELECT id FROM tenants ORDER BY created_at LIMIT 1")).rows[0];
  if (!tenant) throw new Error("run scripts/seed.mjs first");
  const tenantId = tenant.id;

  const passwordHash = await hash(PASSWORD);

  async function upsertUser(email, fullName, roleCode, isTop = false) {
    let u = (await client.query("SELECT id FROM users WHERE email = $1", [email])).rows[0];
    if (!u) {
      u = (await client.query(
        "INSERT INTO users (id, email, full_name, password_hash) VALUES (gen_random_uuid(), $1, $2, $3) RETURNING id",
        [email, fullName, passwordHash],
      )).rows[0];
    } else {
      await client.query("UPDATE users SET password_hash = $2 WHERE id = $1", [u.id, passwordHash]);
    }
    let tm = (await client.query(
      "SELECT id FROM tenant_memberships WHERE tenant_id = $1 AND user_id = $2",
      [tenantId, u.id],
    )).rows[0];
    if (!tm) {
      tm = (await client.query(
        "INSERT INTO tenant_memberships (id, tenant_id, user_id, display_name, status, is_top_manager) VALUES (gen_random_uuid(), $1, $2, $3, 'ACTIVE', $4) RETURNING id",
        [tenantId, u.id, fullName, isTop],
      )).rows[0];
    } else {
      await client.query("UPDATE tenant_memberships SET status = 'ACTIVE', is_top_manager = $2 WHERE id = $1", [tm.id, isTop]);
    }
    const role = (await client.query("SELECT id FROM roles WHERE code = $1 AND tenant_id = $2", [roleCode, tenantId])).rows[0];
    if (role) {
      await client.query(
        "INSERT INTO membership_roles (tenant_id, membership_id, role_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
        [tenantId, tm.id, role.id],
      );
    }
    return tm.id;
  }

  const adminId = await upsertUser("mmdorj08@gmail.com", "E2E Админ", "TENANT_ADMIN", true);
  const managerId = await upsertUser("soronzo@shmtk.edu.mn", "E2E Менежер", "MANAGER");
  const employeeId = await upsertUser("selmaa@shmtk.edu.mn", "E2E Ажилтан", "EMPLOYEE");

  // one unit with a managerial head position held by the manager
  const unitType = (await client.query("SELECT id FROM org_unit_types WHERE tenant_id = $1 LIMIT 1", [tenantId])).rows[0]
    ?? (await client.query(
      "INSERT INTO org_unit_types (id, tenant_id, code, name, default_level) VALUES (gen_random_uuid(), $1, 'DEPT', 'Тэнхим', 1) RETURNING id",
      [tenantId],
    )).rows[0];
  let unit = (await client.query("SELECT id FROM org_units WHERE tenant_id = $1 AND name = 'E2E Тэнхим'", [tenantId])).rows[0];
  if (!unit) {
    unit = (await client.query(
      "INSERT INTO org_units (id, tenant_id, unit_type_id, name, sort_order) VALUES (gen_random_uuid(), $1, $2, 'E2E Тэнхим', 0) RETURNING id",
      [tenantId, unitType.id],
    )).rows[0];
  }
  let pos = (await client.query("SELECT id FROM positions WHERE tenant_id = $1 AND org_unit_id = $2 AND is_managerial = true", [tenantId, unit.id])).rows[0];
  if (!pos) {
    pos = (await client.query(
      "INSERT INTO positions (id, tenant_id, org_unit_id, code, title, rank_level, is_managerial) VALUES (gen_random_uuid(), $1, $2, 'HEAD', 'Эрхлэгч', 10, true) RETURNING id",
      [tenantId, unit.id],
    )).rows[0];
  }
  for (const membershipId of [managerId, employeeId]) {
    await client.query(
      `INSERT INTO position_assignments (id, tenant_id, membership_id, position_id, is_primary, fte_ratio, effective_from)
       VALUES (gen_random_uuid(), $1, $2, $3, true, 1, CURRENT_DATE)`,
      [tenantId, membershipId, pos.id],
    );
  }
  // employee reports to manager; manager reports to admin (top)
  const lines = [
    [employeeId, managerId],
    [managerId, adminId],
  ];
  for (const [sub, mgr] of lines) {
    const existing = (await client.query(
      "SELECT id FROM reporting_lines WHERE tenant_id = $1 AND subordinate_membership_id = $2 AND line_type = 'PRIMARY' AND effective_to IS NULL",
      [tenantId, sub],
    )).rows[0];
    if (!existing) {
      await client.query(
        `INSERT INTO reporting_lines (id, tenant_id, subordinate_membership_id, manager_membership_id, line_type, effective_from)
         VALUES (gen_random_uuid(), $1, $2, $3, 'PRIMARY', CURRENT_DATE)`,
        [tenantId, sub, mgr],
      );
    }
  }

  await client.query("COMMIT");
  console.log("e2e seed ok: users mmdorj08/soronzo/selmaa + unit + head position + lines");
} catch (err) {
  await client.query("ROLLBACK").catch(() => {});
  console.error("e2e seed failed:", err.message);
  process.exit(1);
} finally {
  await client.end();
}
