// edu-plan-tasks.mjs — Insert realistic plan tasks spanning last 2 weeks + next month.
// Run: node scripts/edu-plan-tasks.mjs
// Deletes test leftovers first (tasks/targets/assignees), then seeds plan data.
// NOT for production. Local dev seed only.

import pkg from "pg";
const { Client } = pkg;

const TENANT_ID = "af3d0e99-0232-4dba-a5e4-f95e647daf87";
const CONN = "postgresql://eduflow:eduflow_dev@localhost:5434/eduflow";

const now = new Date();
function d(offsetDays, hour = 9) {
  const x = new Date(now);
  x.setDate(x.getDate() + offsetDays);
  x.setHours(hour, 0, 0, 0);
  return x.toISOString();
}
// today's date: 2027-01-02. Past 2 weeks: -14..0. Next month: +1..+31

const members = {
  selmaa: "69356c1d-51cd-4f90-9d8e-e4ac2a525f9a", // Ерөнхий эрдмийн тэнхимийн эрхлэгч
  soronzo: "2838e118-fb14-47be-b88a-af2f59161d33", // КУ тэнхимийн эрхлэгч
  batbayar: "fca2b9e0-35dd-442a-bc30-04c2d503dbcb",
  tsevelmaa: "8eceb9fc-0021-4d3e-935e-08fff64d0ece",
  enkhjargal: "e800d126-6c51-455d-af7f-0a81cd96397a",
  khongorzul: "d3a6c1a4-85a9-4f7c-8071-f8b51623214f",
  battsetseg: "54e9a722-ccca-497d-ac69-337e504d3b9e",
  munkhbayar: "f15e5d06-53e4-4894-a4bc-f9c33e6e541f",
  delgermaa: "8af8e05f-63c2-42c6-9ee2-56298af9bb23",
  narantuya: "e158ee37-9742-4869-84d2-702efe72c168",
  admin: "32b4d398-6783-4cea-9208-2bd0f9bbe52e",
};

const csTenhim = "9340e693-52fe-46ca-bfb4-e02327a6eadd";
const genTenhim = "260a64ab-7f7e-448e-8879-02fdf238ca3b";
const wgESH = "1175d7fe-729f-4922-b803-8a3e0a6d99f0"; // Түр ажлын хэсэг: 2027 оны ЭШ хурал

async function run() {
  const c = new Client({ connectionString: CONN });
  await c.connect();

  // 1) Clean all task-related data
  await c.query("DELETE FROM task_assignees");
  await c.query("DELETE FROM approval_steps");
  await c.query("DELETE FROM approval_requests");
  await c.query("DELETE FROM task_targets");
  await c.query("DELETE FROM tasks");
  console.log("cleaned existing task data");

  // Reset task_code sequence (TSK-YYYY-NNNN uses count, so nothing to reset)

  // 2) Build inserts
  // task: title, desc, requester (admin mostly), targets[], status, due offset, start offset, priority, hours
  const plans = [
    // --- past 2 weeks (completed / in-progress / overdue) ---
    { title: "2026 оны 2-р улирлын сургалтын тайлан", desc: "Тэнхимийн сургалтын үйл ажиллагааны тайлан бэлтгэх.", requester: "admin", targets: [{ type: "PERSON", id: members.soronzo }], status: "COMPLETED", due: -13, start: -16, prio: "HIGH", hours: 8 },
    { title: "Хичээлийн хөтөлбөрийн шинэчлэл — Математик", desc: "Математикийн хичээлийн хөтөлбөрийг 2027 онд шинэчлэх.", requester: "admin", targets: [{ type: "PERSON", id: members.selmaa }], status: "COMPLETED", due: -11, start: -14, prio: "MEDIUM", hours: 12 },
    { title: "Сонгон шалгаруулалтын эмхтгэл", desc: "Элсэлтийн сонгон шалгаруулалтын баримт эмхтгэх.", requester: "admin", targets: [{ type: "PERSON", id: members.batbayar }], status: "COMPLETED", due: -8, start: -10, prio: "MEDIUM", hours: 6 },
    { title: "Төсвийн санал — 2027", desc: "2027 оны төсвийн саналыг боловсруулах.", requester: "admin", targets: [{ type: "ORG_UNIT", id: genTenhim }], status: "IN_PROGRESS", due: -2, start: -12, prio: "HIGH", hours: 16 },
    { title: "Хичээлийн хуваарь e-системд оруулах", desc: "2026-2027 оны хавар семестрт зориулсан хуваарь оруулах.", requester: "admin", targets: [{ type: "PERSON", id: members.tsevelmaa }], status: "BLOCKED", due: -4, start: -9, prio: "HIGH", hours: 20 },
    // --- ongoing / recently approved ---
    { title: "Оюутны практик гэрээний загвар", desc: "Практик гэрээний шинэ загвар бэлтгэх, батлуулах.", requester: "admin", targets: [{ type: "PERSON", id: members.enkhjargal }], status: "IN_PROGRESS", due: 3, start: -2, prio: "MEDIUM", hours: 10 },
    { title: "Сургалтын хяналтын үзүүлэлтүүд", desc: "2026-2027 хичээлийн жилийн КПИ-г тайлагнах.", requester: "admin", targets: [{ type: "ORG_UNIT", id: csTenhim }], status: "IN_PROGRESS", due: 5, start: -4, prio: "HIGH", hours: 14 },
    // --- next month (approved/pending) ---
    { title: "ЭШ хурал төлөвлөгөө батлуулах", desc: "2027 оны 1-р сарын ЭШ хурлын төлөвлөгөө боловсруулах, хэлэлцүүлэх.", requester: "admin", targets: [{ type: "WORKING_GROUP", id: wgESH }], status: "APPROVED", due: 10, start: -3, prio: "CRITICAL", hours: 8 },
    { title: "Аккредитацид бэлтгэх материал", desc: "Аккредитацийн баримт материалыг бэлтгэх.", requester: "admin", targets: [{ type: "PERSON", id: members.khongorzul }], status: "IN_PROGRESS", due: 14, start: -1, prio: "HIGH", hours: 24 },
    { title: "Лабораторийн тоног төхөөрөмж захиалга", desc: "Компьютерийн лабораторийн тоног төхөөрөмжийн захиалгын санал.", requester: "admin", targets: [{ type: "ORG_UNIT", id: csTenhim }], status: "APPROVED", due: 18, start: 1, prio: "MEDIUM", hours: 10 },
    { title: "Шинэ хөтөлбөрийн санал — Мэдээллийн технологи", desc: "Шинэ мэргэжлийн хөтөлбөрийн саналыг тэнхимээр хэлэлцүүлэх.", requester: "admin", targets: [{ type: "PERSON", id: members.batbayar }], status: "APPROVED", due: 20, start: 2, prio: "MEDIUM", hours: 12 },
    { title: "Сургалтын чанарын судалгаа", desc: "Оюутны сэтгэл ханамжийн судалгаа явуулах, дүн гаргах.", requester: "admin", targets: [{ type: "PERSON", id: members.delgermaa }], status: "APPROVED", due: 22, start: 3, prio: "MEDIUM", hours: 16 },
    { title: "Гадаад хамтын ажиллагааны санамж", desc: "Гадаад түншлэлийн санамж бичиг төлөвлөх.", requester: "admin", targets: [{ type: "PERSON", id: members.narantuya }], status: "PENDING_APPROVAL", due: 25, start: 4, prio: "MEDIUM", hours: 8 },
    { title: "Хаврын семестрийн хуваарь", desc: "2027 оны хаврын семестрийн хичээлийн хуваарь боловсруулах.", requester: "admin", targets: [{ type: "ORG_UNIT", id: genTenhim }], status: "PENDING_APPROVAL", due: 28, start: 5, prio: "HIGH", hours: 30 },
    { title: "Оюутны зөвлөлийн сонгууль", desc: "2027 оны 2-р сард явуулах оюутны зөвлөлийн сонгуулийн ажлын хэсэг.", requester: "admin", targets: [{ type: "WORKING_GROUP", id: wgESH }], status: "APPROVED", due: 31, start: 6, prio: "MEDIUM", hours: 20 },
  ];

  let taskCodeSeq = 1;
  for (const p of plans) {
    const code = `TSK-2027-${String(taskCodeSeq++).padStart(4, "0")}`;
    const taskId = (await c.query(
      `INSERT INTO tasks (id, tenant_id, task_code, title, description, requester_membership_id, assignment_kind, priority, status, start_at, due_at, original_due_at, original_estimated_hours, estimated_hours, is_private)
       VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, 'DIRECTIVE', $6, $7, $8, $9, $9, $10, $10, false) RETURNING id`,
      [TENANT_ID, code, p.title, p.desc, members[p.requester], p.prio, p.status, d(p.start), d(p.due), p.hours]
    )).rows[0].id;

    for (const tg of p.targets) {
      const targetType = tg.type;
      const targetMembershipId = targetType === "PERSON" ? tg.id : null;
      const targetOrgUnitId = targetType === "ORG_UNIT" ? tg.id : null;
      const targetWorkingGroupId = targetType === "WORKING_GROUP" ? tg.id : null;
      const targetId = (await c.query(
        `INSERT INTO task_targets (id, tenant_id, task_id, target_type, target_membership_id, target_org_unit_id, target_working_group_id, requested_hours, effective_due_at, effective_priority, status)
         VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
        [TENANT_ID, taskId, targetType, targetMembershipId, targetOrgUnitId, targetWorkingGroupId, p.hours, d(p.due), p.prio, p.status]
      )).rows[0].id;

      if (p.status === "APPROVED" || p.status === "IN_PROGRESS" || p.status === "BLOCKED" || p.status === "COMPLETED") {
        // assignee = the person for PERSON; for ORG_UNIT, assign to the unit head; for GROUP, assign to chair
        let assignee;
        if (targetType === "PERSON") assignee = tg.id;
        else if (targetType === "ORG_UNIT") assignee = tg.id === genTenhim ? members.selmaa : members.soronzo;
        else assignee = members.soronzo; // wg chair
        const assigneeStatus = p.status === "BLOCKED" ? "BLOCKED" : p.status === "COMPLETED" ? "COMPLETED" : p.status === "IN_PROGRESS" ? "IN_PROGRESS" : "APPROVED";
        await c.query(
          `INSERT INTO task_assignees (id, tenant_id, task_id, task_target_id, assignee_membership_id, status, allocated_hours, logged_hours_total, progress_pct, effective_due_at, effective_priority)
           VALUES (gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [TENANT_ID, taskId, targetId, assignee, assigneeStatus, p.hours, p.status === "COMPLETED" ? p.hours : p.status === "IN_PROGRESS" ? Math.round(p.hours / 2) : 0, p.status === "COMPLETED" ? 100 : p.status === "IN_PROGRESS" ? 50 : 0, d(p.due), p.prio]
        );
      }
      // For APPROVED/IN_PROGRESS/PENDING we also add an approval request so history is coherent:
      if (p.status !== "COMPLETED") {
        await c.query(
          `INSERT INTO approval_requests (id, tenant_id, task_target_id, subject_kind, policy_version_id, matched_rule_code, decision_mode, status, submitted_by, workload_snapshot_on_submit)
           SELECT gen_random_uuid(), $1, $2, 'TASK', avp.active_version_id, 'DIRECT_MANAGER_DEFAULT', 'REQUIRE_APPROVAL', $3, $4, '{}'::jsonb
             FROM (SELECT active_version_id FROM approval_policies WHERE tenant_id=$1 AND is_default=true LIMIT 1) avp`,
          [TENANT_ID, targetId, p.status === "APPROVED" || p.status === "IN_PROGRESS" || p.status === "BLOCKED" ? "APPROVED" : "PENDING", members.admin]
        );
      }
    }
  }
  console.log(`inserted ${plans.length} tasks (${plans.reduce((s,p)=>s+p.targets.length,0)} targets)`);

  // Verify
  const count = await c.query("SELECT count(*)::int n FROM tasks");
  const assigneeCount = await c.query("SELECT count(*)::int n FROM task_assignees");
  console.log(`tasks: ${count.rows[0].n}, assignees: ${assigneeCount.rows[0].n}`);
  await c.end();
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
