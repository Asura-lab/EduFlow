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
- [x] 1.5 Web: /admin/org бүтцийн редактор (мод, нэгж, албан тушаал, бүлэг, холбоос)
  - Батлах: түр бүлэг үүсгээд холбоос хаагдана — БАТЛАГДСАН 2026-12-28: бүлэг үүсгэх/архивлах, бүлгийн холбоос үүсгэх/хаах UI нэмэгдэв. Smoke: бүлэг 201, холбоос 201, archive 200, archived list-ээс нуугдана, self-link/valid_to==valid_from/temp-no-end → 400 VALIDATION_ERROR. updateGroupLink Date→::text засвар (pg date-ийг локал Date болгодог), хаах UI өчигдрийг ашиглана (DB CHECK valid_from < valid_to). matrix 52/52 PASS (TC-TGT-02 reason нэмэгдсэн)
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

- [x] 4.0 S02 цагийн эх үүсвэр: profile, base duties, leaves, calendars, holidays, intervals
  - Батлах: ажилтан өөрийн leave үүсгэж дарга батална, баяр/чөлөө/үүрэг нэг өдөрт давхар хасахгүй — БАТЛАГДСАН 2026-12-28: GET/PUT /workload/profiles/:id (default calendar fallback), GET/POST/DELETE /workload/base-duties, GET/POST/PATCH /workload/leaves (leave:approve gate), GET/POST /calendars + POST /calendars/:id/holidays, POST /workload/intervals + confirm (double 409). Manager subtree access (reporting_lines recursive), cross-member 403. Calculator: calendar holidays + workdays_mask, өдөр бүр max(duty, leave, holiday). Матриц 80/80 PASS (S02 + TC-WRK-04 + TC-WRK-05 нэмэгдсэн)

- [x] 4.1 S01–S10 тестийн матриц гүйлгэх
  - Батлах: S01–S10 + TC-WRK/TC-TGT шалгуурууд API түвшинд — БАТЛАГДСАН 2026-12-28: scripts/e2e/matrix.mjs 52/52 PASS. S06 checklist gate, S07 original vs current due, S08 handover 6h/4h, S09 permission walls, S10 cycle 422 + apply stale 409, TC-TGT-01 unit-head routing, TC-TGT-02 SELECT_MEMBERS 3+2 assignee, TC-TGT-04 reject нэг нэгж → нөгөө хэвээр
- [x] 4.2 DEV01–DEV08 шалгалт бүгд тэнцэх
  - Батлах: DEV01 migration+seed idempotent, DEV02 revoked/used invite 409, DEV03 idempotency replay, DEV04 resolve-manager, DEV05 overlapping lines exclusion constraint, DEV06 SR-14 404, DEV07 group membership activate, DEV08 403 + band-only — БАТЛАГДСАН 2026-12-28
- [x] 4.3 E2E: хоосон системээс 2 нэгж + түр бүлэг + өөр нэгжийн гишүүн батлуулах урсгал
  - Батлах: бүрэн урсгал (login → org → task create → submit → inbox → approve → assignee → checklist → review → report) — БАТЛАГДСАН 2026-12-28: matrix.mjs дотор S06/S08/TC-TGT-02/DEV07 урсгалууд бүгд тэнцсэн. TC-TGT-04-ийн алдаа (нэг л approval_request үүсэх) засагдсан: target бүрд тусдаа request + step (api-spec §3.1)

## 5. Хэрэглээнд гаргах (dev / prod тусдаа)

- [~] 5.1 Орчны тусгаарлалт: dev, prod хоёр тусдаа орчин
  - Хийх: docker-compose.prod.yml (эсвэл тусдаа VPS/кластер), тусдаа DB (eduflow_dev / eduflow_prod), тусдаа Redis/MinIO/Mailpit (prod-д бодит SMTP+S3), тусдаа .env (JWT_SECRET, DB credentials хоёр орчинд өөр), dev-д seed/E2E test data, prod-д цэвэр tenant
  - Батлах: dev орчинд E2E матриц ажиллана; prod-д seed/test data байхгүй; хоёр орчны портын хаяг, домэйн тусдаа
  - ХИЙСЭН 2026-12-30: docker-compose.prod.yml (тусдаа container/volume, зөвхөн Caddy 80/443 нийтэд нээлттэй, API/web зөвхөн дотоод сүлжээ), .env.prod.example (secret-ууд `${VAR:?}` шаардлага), apps/web/Dockerfile (non-root), next.config.ts `API_INTERNAL_URL` env. Config validate PASS. **Үлдсэн: бодит сервер дээр босгож, prod-д migrate+seed гүйлгэх.**
- [~] 5.2 Prod deploy: HTTPS + reverse proxy + backup
  - Батлах: https://<домэйн> дээр login → task → approve урсгал ажиллана; backup file сэргээгдэж үзсэн
  - ХИЙСЭН 2026-12-30: Caddyfile (auto HTTPS, /api/* → api:3000, бусад → web:5000, HSTS/XFO/XCTO), scripts/backup-db.sh (pg_dump|gzip + gzip -t + 14 хоногийн хадгалалт), README deploy хэсэг. **Үлдсэн: VPS дээр босгож, restore туршиж баталгаажуулах.**
- [~] 5.3 Prod аюулгүй байдлын эхний шалгалт
  - Батлах: /admin эрхгүй 403, хуучин token 401, audit log prod-д бичигдэж байна
  - ХИЙСЭН 2026-12-30: `NODE_ENV=production` үед JWT_SECRET <32 тэмдэгт эсвэл placeholder байвал API эхлэхгүй; `COOKIE_SECURE=true` prod compose-д; **audit WRITE path бүрэн нэмэгдэв** (AuditService, same-transaction): task create/submit/update/cancel/progress/checklist/review/handover, approval decide/respondCounter, admin invite/update/cancelInvite, org.changes_applied, workload leave/base-duty/interval. Request ALS интерцептор (actorRole, IP, UUID request_id onRequest hook). AUDIT section матрицад: 86/86 PASS, RLS 3/3 PASS. **Үлдсэн: prod орчинд шалгах.**

## 6. UI/UX бүрэн дахин зохион байгуулалт + мобайл апп (2026-12-31)

Суурь: `docs/04-ux/design-direction.md` (дизайны чиглэл), `docs/04-ux/ui-wireframes-and-screens.md`.
Зарчим: **web нь үндсэн бүтээгдэхүүн хэвээр**; мобайл бол тусдаа native companion апп. Хоёулаа ижил дизайн токен + ижил NestJS API-г хэрэглэнэ. Вэбын дизайныг мобайлд тааруулах гэж алдагдуулахгүй. Домэйн логик (SR-14, policy, workload тооцоо) өөрчлөхгүй.

- [ ] 6.1 UI/UX шалгалтын олдворууд (2026-12-31)
  - Хийх:
    - `AppShell.tsx` `/admin` exact match (засагдсан 12-31, баталгаажсан: /admin/org дээр зөвхөн Бүтэц идэвхтэй)
    - admin dashboard 390px overflow (`min-w-0` 2 картад, засагдсан 12-31)
    - `/admin/org` бүлгийн огноо mn-MN формат (засагдсан 12-31)
    - Gantt chip `min-width 76px` (засагдсан 12-31)
    - `apps/web/src/app/icon.png` favicon (нэмэгдсэн 12-31)
    - **Үлдсэн (6.4-т орох):** `/workload/heatmap` snapshot таблицад бичилт алга → 4 долоо хоногийн хүснэгт хоосон. Task submit-д snapshot бичих эсвэл heatmap-ыг шууд тооцоолох
    - **Үлдсэн (6.2-т орох):** гейтүүдийн `11px`/`10px` hardcode (AppShell 71/94/129/156, dashboard 189/212) → токен болгох
    - **Үлдсэн (6.6-т орох):** em-dash `—` dashboard:46,150 + org:365 (гейт анхааруулга)
  - Батлах: шалгалтын бүх олдвор хаагдсан, гейтүүд PASS

- [ ] 6.2 Дизайн систем суурь (токен нэг эх үүсвэр)
  - Хийх:
    - `packages/design-tokens/` (JSON): өнгө (Норм-хөх, Цаас, Бэх, шарал `0.72 0.16 70`, улаан, ногоон `0.55 0.11 158`), band hatch хээ, зай, радиус, фонт гурвал (Onest display / Golos Text body / Geist Mono data — Cyrillic Ө/Ү шалгах; байхгүй бол Inter бууна). `globals.css` + ирээдүйн мобайл апп хоёулаа энэ файлыг уншина
    - `apps/web/src/lib/labels.ts`: band-ийг тоо + шошго + хээ болгох (дан өнгө хоригтой, WCAG)
    - shadcn/ui бүрэлдэхүүн хэсгүүдийн бүрэн бүртгэл + жишээ хуудас (товчоо/карт/хүснэгт/select/modal)
  - Батлах: contrast gate PASS (light + dark), `validate_tokens` PASS, Cyrillic глиф хоёр сэдэвт зөв, hardcode 11px/10px алга (6.1)

- [ ] 6.3 Навигация шинэчлэл
  - Хийх:
    - Desktop: sidebar дахин зохион байгуулалт (Самбар / Батлах / Миний ачаалал / Тохиргоо + Удирдлага бүлэг хэвээр, эрхээр шүүнэ; идэвхтэй төлөв зөвхөн нэг — 6.1)
    - Web mobile (< 768px): дээд icon бар → доод tab bar (Самбар / Батлах / Ажил / Өгсөн / Цэс, PRD §4), safe-area padding, /approvals modal шийдвэр
  - Батлах: 1440 + 390 дээр бүх хуудас overflow 0, идэвхтэй tab зөв, focus ring харагдана

- [ ] 6.4 Бүх хуудсыг дахин зохион байгуулах
  - Хийх:
    - `/dashboard`: ролийн самбар (admin: stats/audit/heatmap; ажилтан: өөрийн сүлжээ). `EmployeeHome` Gantt → норм-цагийн сүлжээ (өнөөдөр тэмдэг, саатал улаан)
    - `/approvals`: master-detail (жагсаалт зүүн + шийдвэрийн карт баруун) + stacked bar + шатны тэмдэг (1/1, 1/2); ТУШААЛ/ХҮСЭЛТ ялгаа хэвээр (ТУШААЛ дээр Татгалзах товчгүй)
    - `/tasks/new`: урьдчилан харахыг сүлжээгээр (хүн бүрийн нөөц жишээ), илгээх явц
    - `/workload` (signature): норм-цагийн сүлжээ — хүн × долоо хоног, нүдэнд `%` + нимгэн stacked bar (Идэвхтэй/Хүлээгдэж/Илгээгдсэн), 100%+ улаан налуу зураастай + `!`, нүд дархад тайлбар drawer (тухайн долоо хоногийн ажил + суурь үүрэг). Даргын харагдац хүн бүрийн мөр; heatmap snapshot бичилтийг хамт засаж (6.1)
    - `/admin`, `/admin/org`, `/settings`, `/login`, `/invite`, `/change-password`: толгойн хэв (гарчиг + тайлбар + үндсэн үйлдэл), хоосон/алдааны төлөв нэг жишиг, мастер-детайль бүтцийн редактор
  - Батлах: Доржийн жишээ 64.3/82.4/109.0 гурван давхарга нүдэнд зөв; 10 батлах хүсэлтийг хуудас солихгүй шийдэх; ADR/policy дүрэм зөрчөөгүй; 390px overflow 0

- [ ] 6.5 Мобайл companion апп (Expo React Native)
  - Хийх:
    - `apps/mobile/` scaffold (Expo + TypeScript, pnpm workspace), ижил токенуудыг `packages/design-tokens`-оос уншина
    - Auth: login → JWT; refresh token SecureStore-д, access token санах ойд; `/auth/me` эрхээр nav шүүнэ (вэбтэй ижил)
    - API client: `/api/v1` суурь URL тохируулж болох (dev `:3000`, prod домэйн)
    - V1 дэлгэц: Самбар, Батлах (master-detail → mobайлд карт + доороос drawer), Миний ачаалал (сүлжээ), Ажил (жагсаалт + дэлгэрэнгүй), Тохиргоо (гэрэл/харанхуй/систем). Бүтцийн редактор, тайлангийн хүснэгт вэб-д үлдэнэ
    - Push: Expo Push токен бүртгэх API endpoint (`POST /auth/push-token`, хэрэглэгчийн өөрийн токеныг бичих/устгах) + даалгавар оноогдсон/шийдвэр гарсан үед илгээх
    - Offline: унших үйлдэл React Query cache + AsyncStorage persistence; бичилт сүлжээгүй үед дараалал
  - Батлах: emulator/Expo Go дээр login → Самбар → Батлах шийдвэр → Ажил харагдана; токен өнгө вэбтэй ижил (screenshot харьцуулалт); push токен бүртгэгдэж, туршилтын мэдэгдэл ирнэ

- [ ] 6.6 Баталгаажуулалт (design gate + regression)
  - Хийх: `ux-ui-agent-skills` gate бүх өөрчлөлтөд (lint_hardcodes, check_no_emoji, validate_theme_refs, validate_tokens, validate_contrast); em-dash цэвэрлэх (6.1); screenshot: web 1440 + 390 гэрэл/харанхуй, мобайл апп дэлгэцүүд → `docs/04-ux/screenshots/`
  - Батлах: бүх gate PASS; web `typecheck` + мобайл `typecheck` цэвэр; E2E матриц 86/86 хэвээр (API зөвхөн push endpoint нэмэгдсэн); SR-14/RLS шалгалт дахин тэнцсэн

## Дүрэм

- Хэрэглэгчээс өөр хүн commit-д гарахгүй; авто commit/push хориглото
- SR-14, SR-15, advisory lock, first-match policy зөрчихгүй
- Ажил бүрийн дараа төлөв шинэчилнэ
