# EduFlow хөгжүүлэлтийн task жагсаалт

Хэрэглэгчийн заавар: өөртөө task үүсгээд түүний дагуу хөгжүүлэлт дуустал ажиллах. Task бүр төгсгөлдөө батлах шалгууртай. S01–S10 хүрээнд.

## Төлөв тэмдэглэгээ: [ ] хийгээгүй | [~] хийж байна | [x] тэнцсэн

## 0. Суурь (дууссан)

- [x] Docker орчин (Postgres 16 :5434, Redis, MinIO, Mailpit)
- [x] 9 migration + RLS fail-closed батлагдсан
- [x] Seed: 1 сургууль, 6 дүр, 1 журам, 1 админ урилга
- [x] NestJS API ажиллаж байгаа (:3000), health OK
- [x] Identity модуль (Argon2id, JWT, refresh rotation, invite)
- [x] Next.js web build тэнцсэн (:3001)

## 1. Админ самбар S09–S10 (одоо эхэлж байна)

- [x] 1.1 Org модуль backend: unit_types/units CRUD + closure table + positions + reporting_lines + resolve-manager API
  - Батлах: POST /org/units үүсгээд GET /org/tree-д харагдана; move үед цикл 422; RLS tenant тусгаарлалт — БАТЛАГДСАН 2026-12-25: tree + cycle 422 + RLS тэнцсэн
- [x] 1.2 Админ хэрэглэгч удирдах API: урих (нэг удаагийн token), эрх оноох, идэвхгүй болгох, сүүлчийн админ хориг
  - Батлах: POST /admin/users invite token буцаана; давтан урихад өмнөхийг цуцална — БАТЛАГДСАН: invite/accept/deactivate/session-kill/last-admin-guard тэнцсэн
- [x] 1.3 Org changes preview/apply: /org/changes/preview + /org/changes/apply (version, client_id, affected_members)
  - Батлах: preview бичилтгүй; apply 409 хуучирсан version — БАТЛАГДСАН: rollback OK, 409 VERSION_CONFLICT, apply + new_version тэнцсэн
- [x] 1.4 Web: login page + invite accept page
  - Батлах: seed token-оор админ үүсгэж нэвтэрч болно — БАТЛАГДСАН: /login, /invite?token=, /dashboard бүгд 200, API proxy ажиллава
- [~] 1.5 Web: /admin/org бүтцийн редактор (мод, нэгж, албан тушаал, бүлэг, холбоос)
  - Нэгж үүсгэх/зөөх, албан тушаал үүсгэх, шууд харьяалал оноох UI ажиллаж байна. Бүлэг, холбоосын UI үлдсэн (түр бүлэг backend дараагийн алхам)
- [x] 1.6 Web: админ самбар нүүр (эзэнгүй нэгж, дуусах эрх, дутуу гишүүнчлэл тоолуур)
  - Батлах: тоон дээр дарахад жагсаалт нээгдэнэ — БАТЛАГДСАН: /admin тоолуур + эзэнгүй жагсаалт, build 200

## 2. Ажил, батлах урсгал S03–S05

- [x] 2.1 Tasks модуль backend: үүсгэх (targets, original_due_at), submit -> approval_request, SR-14 concealment
  - Батлах: PENDING үед assignee 0 мэдэгдэл, GET /tasks/:id 404 — БАТЛАГДСАН: create->PENDING->inbox->APPROVE->assignee, assigned_to_me SR-14 тэнцсэн. 2026-12-26 дутуу зүйлс нэмэгдэв: POST /tasks/:id/submit (DRAFT->SUBMIT, Idempotency-Key replay: ижил хариу, өөр payload 409), PATCH /tasks/:id (updateTaskSchema), workload_snapshot_on_submit одоо computeSnapshot-ийн үр дүн (TSK-0007: peak 125.875% бичигдсэн), IdempotencyInterceptor decide/respond-counter-д холбогдов (2 удаа илгээхэд 1 action)
- [x] 2.2 Approvals модуль backend: inbox, decide (advisory lock), COUNTER_PROPOSE, DIRECTIVE actions
  - Батлах: зэрэг 2 шийдвэр нэг нь 409; DIRECTIVE-д REJECT 422 — БАТЛАГДСАН 2026-12-26: зэрэг 2 ACKNOWLEDGE_DISPATCH → нэг APPROVED, нэг 409 VERSION_CONFLICT; DIRECTIVE REJECT → 422 DIRECTIVE_CANNOT_BE_REJECTED
- [x] 2.3 Workload модуль backend: calculator (C, r_t, bands), preview API, visibility modes
  - Батлах: Доржийн жишээ 64.3/82.4/109.0 ±0.1 — БАТЛАГДСАН 2026-12-26: act 64.31 / act+res 82.44 / proj 109.00. Calculator-д netCapacity (employee_work_profiles.weekly_contract_hours − employee_base_duties − employee_leaves), IN_REVIEW 0.2x жин, count index бүх давхарга (active+reserved+proposed), reserved_pct тусдаа (proposed-оос салгасан) нэмэгдсэн. Preview Zod validation (uuid, positive hours, ISO datetime, priority enum), 401 guards тэнцсэн
- [x] 2.4 Web: Миний ажил + Ажил өгөх + Батлах дэлгэц
  - Батлах: ажил өгөх үед preview 109% харагдаж, батлахад reason шаардана — БАТЛАГДСАН 2026-12-26: /workload (миний ачаалал хүснэгт + band), /tasks/new (preview 109.0% OVERLOADED харагдав, TSK-2026-0005 үүсэв), /approvals (ТУШААЛ/ХҮСЭЛТ шошго, reason-гүй approve → OVERLOAD_REASON_REQUIRED 422, зөв reason → APPROVED). api.ts token sessionStorage-д хадгална (reload дээр guard ажиллана). Decide үед шийдэгдэж буй task-ийн ачааллыг Proposed давхаргаар тооцох болсон (SR-14-ийн учир assignee мөргүй)

## 3. Хяналт, тайлан S06–S08

- [x] 3.1 Хяналт: checklists, хүлээн авах, буцаах (S06)
  - Батлах: S06 явц 100% + checklist дутуу үед хаагдахгүй — БАТЛАГДСАН 2026-12-26: PATCH /tasks/:id/checklists/:itemId (is_done toggle, done_by/done_at), IN_REVIEW → APPROVE_COMPLETION → COMPLETED, checklist буцаагаад → POLICY_BLOCKED, REQUEST_CHANGES reason-тэй → CHANGES_REQUESTED
- [x] 3.2 Тайлан: сар/улирал, original_due_at түүх (S07) — 2 тест нэмэх
  - Батлах: S07 анхны/шинэ хугацаа тусдаа — БАТЛАГДСАН 2026-12-26: GET /reports/performance (from, to, membership_id, unit_id), summary (total/on_time_pct/overdue_open/changes_requested/planned/approved/pending hours) + per-task original vs current due + due_changed flag. Тест: 7 assignment, TSK-0002/0003/0001 due_changed:true, validation from<to
- [x] 3.3 Шилжүүлэг: handover, үлдэгдэл, эрх хаах (S08)
  - Батлах: S08 10ц-аас 6 хийсэн → 4ц шилжинэ — БАТЛАГДСАН 2026-12-26: POST /tasks/assignees/:id/handover (Idempotency-Key), өөрөө өөртөө VALIDATION_ERROR, хуучин мөр CANCELLED+transferred_at+6h үлдэнэ, шинэ мөр PENDING_APPROVAL 4h, шинэ approval_request PENDING, үлдэгдэл хэтрэлт VALIDATION_ERROR

## 4. Туршилт, нэвтрүүлэх

- [ ] 4.1 S01–S10 тестийн матриц гүйлгэх
- [ ] 4.2 DEV01–DEV08 шалгалт бүгд тэнцэх
- [ ] 4.3 E2E: хоосон системээс 2 нэгж + түр бүлэг + өөр нэгжийн гишүүн батлуулах урсгал

## Дүрэм

- Хэрэглэгчээс өөр хүн commit-д гарахгүй; авто commit/push хориглото
- SR-14, SR-15, advisory lock, first-match policy зөрчихгүй
- Ажил бүрийн дараа төлөв шинэчилнэ
