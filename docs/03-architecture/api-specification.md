# ШМТК-ийн дотоод API

> [ШМТК-ийн нэгдсэн шаардлага](../01-product/prd.md) болон [шийдвэрийн дараалал](../02-domain/approval-policy-engine.md) мөрдөнө. Техникийн лавлах дахь tenant нь ганц сургуулийн дотоод бүртгэл. Нэмэлт модулиудыг эхний шатанд идэвхжүүлэхгүй.


Нэг сургуулийн хүрээг сервер тогтооно. Хэрэглэгч байгууллага солихгүй. Бүх зам /api/v1 угтвартай. Дараах үйлдэлд эрх, харьяалал, хувилбар, давтан хүсэлтийн түлхүүр шалгаж түүх бичнэ.

| Үйлдэл | Эрх ба өгөгдөл | Үр дүн |
|---|---|---|
| POST /workload/intervals | Хуваарь хариуцагч, ажилтан, төрөл, эхлэл, төгсгөл, эх баримт | Ноорог үүснэ |
| POST /workload/intervals/:id/confirm | Харьяа удирдлага | Хугацааг шалгаад дахин тооцно |
| POST /tasks/assignees/:id/adjustments | Гүйцэтгэгч, шалтгаан, шинэ хугацаа, үлдэх цаг | Захиалагчид санал хүрнэ |
| POST /time-logs/:id/review | Удирдлага, батлах эсвэл тайлбартай буцаах | Баталсан цаг тусдаа тайлагнана |
| POST /tasks/assignees/:id/handover | Эрхлэгч, шинэ хүн, үлдэгдэл, огноо | Шинэ зөвшөөрөл нээнэ |
| GET /reports/performance | Өөрийн эсвэл харьяаны хүрээ, from, to, unit_id | Сар, улирлын нэгтгэл |
 
Батлах хүсэлт subject_kind = TASK, ACTIVITY эсвэл GROUP байна. Тушаалын шийдвэрт REQUEST_ADJUSTMENT зөвшөөрнө. Давхардал 409 TIME_CONFLICT, баталгаагүй мэдээлэл 422 DATA_INCOMPLETE, нөөцгүй 422 NO_CAPACITY, хэтрэлтийн тайлбар дутуу 422 OVERLOAD_REASON_REQUIRED. Өөрчлөлттэй хувилбар 409, шинэ тооцоог харуулна.

### 1.1 Нэгдсэн алдааны формат (RFC 9457 хэв маяг)

```json
{
  "error": {
    "code": "OVERLOAD_REASON_REQUIRED",
    "message": "Ажилтан 109.0% хэт ачаалалтай тул зөвшөөрөх шалтгаан бичих шаардлагатай.",
    "details": {
      "projected_pct": 109.0,
      "min_reason_length": 15
    },
    "request_id": "0194f1a0-7b23-7c4e-9d1a-3b5d7f8e9a01"
  }
}
```

### 1.2 Түгээмэл алдааны кодууд
| HTTP | `error.code` | Тайлбар |
| --- | --- | --- |
| `400` | `VALIDATION_ERROR` | Zod schema шалгалт унасан |
| `401` | `UNAUTHORIZED` / `TOKEN_EXPIRED` | Нэвтрээгүй эсвэл token дууссан |
| `403` | `FORBIDDEN` / `TENANT_MISMATCH` / `NOT_ASSIGNED_APPROVER` / `DIRECTIVE_DOWNWARD_ONLY` / `INDEPENDENT_BODY_PROTECTED` / `INDEPENDENT_BODY_NO_OVERRIDE` | Эрх хүрэлцэхгүй, тушаалын чиглэл буруу эсвэл хараат бус хороонд нөлөөлөхийг завдсан |
| `404` | `NOT_FOUND` | Бичлэг олдоогүй (өөр tenant-ийн бичлэг мөн `404` буцаана!) |
| `409` | `VERSION_CONFLICT` / `DELEGATION_OVERLAP` / `INVALID_STATE_TRANSITION` / `ROOM_TIME_CONFLICT` | Зэрэг өөрчлөлт, буруу төлөв эсвэл өрөөний давхцал |
| `422` | `ORG_CYCLE_DETECTED` / `OVERLOAD_HARD_BLOCKED` / `OVERLOAD_REASON_REQUIRED` / `POLICY_BLOCKED` / `DIRECTIVE_CANNOT_BE_REJECTED` | Бизнес дүрмийн зөрчил (тушаалаас татгалзахыг хориглох г.м.) |
| `429` | `RATE_LIMITED` | Хүсэлтийн хязгаар давсан (`Retry-After` header-тай) |

---

## 2. Endpoint-ийн бүрэн жагсаалт

### 2.1 Auth & Identity (`/auth`)
| Method | Path | Permission | Тайлбар |
| --- | --- | --- | --- |
| `POST` | `/auth/login` | Public | Имэйл/нууц үг → Access JWT + Refresh cookie (MFA шаардлагатай бол `mfa_required`) |
| `POST` | `/auth/mfa/verify` | Temp token | TOTP код баталгаажуулж сесс үүсгэх |
| `POST` | `/auth/refresh` | Cookie | Rotating refresh token → шинэ access JWT |
| `POST` | `/auth/logout` | Auth | Сесс хүчингүй болгох |
| `GET` | `/auth/me` | Auth | Одоогийн хэрэглэгч, бүх `tenant_memberships`, идэвхтэй `permissions` |
| `POST` | `/auth/accept-invite` | Public (token) | Урилгаар бүртгэлээ идэвхжүүлж нууц үг үүсгэх |

### 2.3 Governance & Org Structure (`/org`, `/delegations`)
| Method | Path | Permission | Тайлбар |
| --- | --- | --- | --- |
| `GET` | `/org/unit-types` | `org:read` | Нэгжийн төрлүүд |
| `POST` / `PATCH` | `/org/unit-types` / `/:id` | `org:write` | Нэгжийн төрөл үүсгэх/засах |
| `GET` | `/org/tree` | `org:read` | Бүх мод (`units` + `head` + `member_count` + optional `avg_workload_band`) |
| `POST` | `/org/units` | `org:write` | Шинэ нэгж үүсгэх |
| `PATCH` | `/org/units/:id/move` | `org:write` | Нэгжийг өөр эцэг нэгж рүү зөөх (`org_unit_closure` rebuild, цикл шалгана) |
| `POST` | `/org/units/:id/archive` | `org:write` | Нэгж архивлах (идэвхтэй дэд нэгж/даалгавар шалгана) |
| `GET` / `POST` | `/org/positions` | `org:read` / `org:write` | Албан тушаал авах/үүсгэх |
| `POST` | `/org/position-assignments` | `org:assign_position` | Хүнийг албан тушаалд хугацаатай томилох / шилжүүлэх |
| `GET` / `POST` / `DELETE` | `/org/reporting-lines` | `org:read` / `org:manage_reporting` | `PRIMARY` ба `MATRIX` харьяалал удирдах |
| `GET` | `/org/resolve-manager/:membershipId` | `org:read` | `ManagerResolver`-ийн одоогийн бодит үр дүнг (delegation-тай) харах |
| `GET` / `POST` / `DELETE` | `/delegations` | `approval:delegate_self` / `any` | Орлон гүйцэтгэгч тохируулах |

### 2.5 Tasks (`/tasks`)
| Method | Path | Permission | Тайлбар |
| --- | --- | --- | --- |
| `GET` | `/tasks` | `task:read_*` | Шүүлт: `scope=assigned_to_me\|created_by_me\|watching\|team\|org`, `assignment_kind=DIRECTIVE\|REQUEST`, `view=todo\|kanban\|gantt`, `status`, `unit_id`, `risk=due_soon\|overdue`, `q`. *`SR-14`: `assigned_to_me` дээр зөвхөн `APPROVED+` төлөвтэй даалгавар буцна!* |
| `GET` | `/tasks/timeline` | `task:read_*` | **Gantt Chart өгөгдөл**: `from`, `to`, `scope`, `unit_id`, `include_pending=true` → `items`, `dependencies`, `holidays`. *`SR-14`: `include_pending` зөвхөн `requester`/`manager`-т үйлчилнэ, хариуцагчид хэзээ ч буцахгүй!* |
| `POST` | `/tasks` | `task:create` | Шинэ даалгавар үүсгэх (`assignment_kind=DIRECTIVE\|REQUEST`, `targets[]`: `PERSON`/`ORG_UNIT`/`WORKING_GROUP`, `directive_ref_no`, `allow_unit_reassignment`, `mode=DRAFT\|SUBMIT`: `DIRECTIVE`-ийг доош бус чиглэлд илгээвэл `403 DIRECTIVE_DOWNWARD_ONLY`) |
| `GET` | `/tasks/:id` | `task:read_*` | Даалгаврын дэлгэрэнгүй, `assignees`, `approval_summary`, `checklists`, `attachments`, `dependencies` |
| `PATCH` | `/tasks/:id` | `task:create` / owner | Гарчиг, тайлбар, шалгах жагсаалт засах (батлагдсан даалгаврын `start_at`/`due_at`/`hours` өөрчлөлт бодлого дахин шалгаж болно) |
| `POST` | `/tasks/:id/dependencies` | `task:create` / `task:update` | Gantt хамаарал нэмэх (`predecessor_task_id`, `dependency_type`, `lag_days`: цикл шалгана → `422 DEPENDENCY_CYCLE_DETECTED`) |
| `DELETE` | `/tasks/:id/dependencies/:depId` | `task:create` / `task:update` | Хамаарал устгах |
| `POST` | `/tasks/:id/submit` | `task:create` | Ноорог даалгаврыг илгээх (`Idempotency-Key`) |
| `POST` | `/tasks/:id/cancel` | `task:cancel` | Даалгавар цуцлах (шалтгаан заавал) |
| `POST` | `/tasks/assignees/:assigneeId/progress` | `task:update_progress` | Явц (`0-100%`), төлөв (`IN_PROGRESS`/`BLOCKED`/`IN_REVIEW`), саатлын шалтгаан шинэчлэх |
| `POST` | `/tasks/assignees/:assigneeId/time-logs` | `task:update_progress` | Зарцуулсан цаг бүртгэх (`workload` автоматаар дахин бодогдоно) |
| `POST` | `/tasks/assignees/:assigneeId/review` | `task:close` | `APPROVE_COMPLETION` (`COMPLETED`) эсвэл `REQUEST_CHANGES` (`CHANGES_REQUESTED`) |
| `GET` / `POST` | `/tasks/:id/comments` | `task:read_*` | Сэтгэгдэл (`@mention`, `is_internal`) |
| `POST` | `/tasks/:id/attachments/presign` | `task:read_*` | S3 upload pre-signed URL авах (`mime`, `size ≤ 25MB` шалгана) |
| `POST` | `/tasks/:id/attachments/confirm` | `task:read_*` | Upload дуусч `sha256` баталгаажуулан DB-д бүртгэх |

### 2.6 Approvals (`/approvals`)
| Method | Path | Permission | Тайлбар |
| --- | --- | --- | --- |
| `GET` | `/approvals/inbox` | `approval:read_inbox` | Надад (ба миний орлож буй) ирсэн хүлээгдэж буй хүсэлтүүд (`sla_due_at ASC`) |
| `GET` | `/approvals/requests/:id` | `approval:read_inbox` / requester | Бүх шатлал, түүх, `counter_proposals`, одоогийн **шинэхэн ачааллын задаргаа** |
| `POST` | `/approvals/steps/:stepId/actions` | `approval:decide` | `REQUEST`: `APPROVE` / `REJECT` / `DELEGATE` / `COUNTER_PROPOSE`. `DIRECTIVE`: `ACKNOWLEDGE_DISPATCH` / `DELEGATE` *(allowed бол)* / `REQUEST_ADJUSTMENT` (`REJECT` → `422 DIRECTIVE_CANNOT_BE_REJECTED`). **`ORG_UNIT`/`WORKING_GROUP` target бол** `distribution`: `{ mode: "SELECT_MEMBERS\|ALL_MEMBERS\|LEADER_SELF\|FORWARD_TO_SUBUNIT", members[], hours_split_mode, sub_unit_id }` заавал! |
| `POST` | `/approvals/requests/:id/respond-counter` | Requester | `ACCEPT_COUNTER` эсвэл `REJECT_COUNTER` |


### 2.7 Workload & Calendars (`/workload`, `/calendars`)
| Method | Path | Permission | Тайлбар |
| --- | --- | --- | --- |
| `POST` | `/workload/preview` | `task:create` / `approval:decide` | Даалгавар өгөх/батлахын өмнөх `Active + Reserved + Proposed` ачааллын preview (DB-д бичихгүй) |
| `GET` | `/workload/me` | `workload:read_self` | Миний долоо хоногуудын ачааллын задаргаа |
| `GET` | `/workload/members/:membershipId` | `workload:read_*` | Тухайн ажилтны ачаалал (`workload_visibility_mode`-оор шүүгдэнэ!) |
| `GET` | `/workload/heatmap` | `workload:read_team\|org` | Нэгж × ISO долоо хоног матриц (`from`, `weeks=4..12`, `unit_id`) |
| `GET` / `PUT` | `/workload/profiles/:membershipId` | `duty:read` / `duty:write` | Гэрээт цаг, `calendar_id`, `max_concurrent_tasks` |
| `GET` / `POST` / `DELETE` | `/workload/base-duties` | `duty:read` / `duty:write` | Багшийн заах цаг болон тогтмол суурь үүргүүд |
| `GET` / `POST` / `PATCH` | `/workload/leaves` | `leave:read` / `leave:write` / `leave:approve` | Амралт, өвчтэй, томилолт |
| `GET` / `POST` | `/calendars` / `/:id/holidays` | `tenant:read` / `tenant:update` | Ажлын өдөр, цаг, албан ёсны баяр |

## Хэрэгжилтийн зааг

- PENDING_APPROVAL хариунд targets байна. Батлагдахаас өмнө task_assignees мөр, ажилтанд зориулсан мэдэгдэл үүсэхгүй. requested_hours нийлбэр estimated_hours-той тэнцэнэ. Захиалагчийг сессээс авна.
- Эхний шатанд /tasks/timeline, dependencies, давуу эрхээр шийдэх зам болон II шатны үйлдлийг нээхгүй.
- POST /tasks/assignees/:id/adjustments/:requestId/decision замд захиалагч ACCEPT эсвэл REJECT, шалтгаан илгээнэ. Зөвшөөрвөл шинэ төлөвлөгөөг удирдлага хянана. Хуучин цагийг шинэ цагтай давхар тооцохгүй.
- POST /org/changes/preview, /org/changes/apply нь ижил version, changes[] авна. Мөр бүр client_id, operation, data агуулна. Нөлөөллийн хариу affected_members, pending_steps, warnings, errors буцаана. Амжилттай хадгалалт шинэ version ба client_id → id харгалзааг өгнө.
- Хүсэлт илгээх, шийдвэр болон багц хадгалалтад Idempotency-Key шаардана. Ижил хэрэглэгч, зам, түлхүүр, агуулгатай давталтад анхны хариуг өгнө. Агуулга зөрвөл 409. Хэрэглэгчид алдаатай талбар, засах шалтгаан харагдана.

## Админ самбар · S09–S10

Өмнөх /org, /delegations, /calendars, /workload, /audit-logs үйлдлийг дахин ашиглана. Нэмэлт замууд /api/v1 угтвартай.

| Арга ба зам | Эрх | Үүрэг |
|---|---|---|
| GET, POST /admin/users · PATCH /admin/users/:id | admin:users | Жагсаах, урих, дүр оноох, идэвх өөрчлөх |
| GET, PUT /admin/workload-settings | admin:settings | Эх баримт, огноо бүхий баталсан норм, улирал, жинг хадгалах |
| PATCH /org/units/:id · PATCH /org/positions/:id | org:write | Нэр, төрөл, удирдах албан тушаал засах |
| GET, POST /working-groups · PATCH /working-groups/:id | org:read / org:write | Бүлэг, ахлагч, харьяалал, хугацаа удирдах, архивлах |
| POST /working-groups/:id/members · PATCH /working-groups/:id/members/:memberId | org:write | Гишүүн нэмэх, үүрэг засах, гишүүнчлэл дуусгах |
| GET, POST /org/group-links · PATCH /org/group-links/:id | org:read / org:write | Хамтран ажиллах холбоо үүсгэх, үзэх, хугацаа засах, дуусгах |
| POST /org/changes/preview · POST /org/changes/apply | org:write ба үйлдэл бүрийн эрх | changes[], version авч нөлөөг тооцох эсвэл ижил багцыг нэг гүйлгээгээр хадгалах |

Урьдчилан харах үед бичилт, мэдэгдэл үүсэхгүй. Хадгалахдаа эрх, хувилбар, огноо, мөчлөг, давхардал, эзэнгүй болох хүсэлтийг сервер дахин шалгана. Шууд замууд ч ижил шалгалттай. 403 эрхгүй, 409 хуучирсан хувилбар, 422 дүрмийн зөрчил үед мөрийн дугаар, шалтгааныг буцаана.

## II шатны үйлдэл
### 2.7b School Activities, Rooms, Committees, Announcements & Polls (`/activities`, `/rooms`, `/calendar`)
| Method | Path | Permission | Тайлбар |
| --- | --- | --- | --- |
| `GET` | `/calendar` | `activity:read` | Нэгдсэн хуанли: батлагдсан даалгавар + хурал/сургалт/комисс/жижүүр + чөлөө + баяр (`SR-14` дагана) |
| `GET` / `POST` | `/activities` | `activity:read` / `activity:create` | Хурал, уулзалт, сургалт, нээлттэй хичээл, комисс, жижүүр, өдөрлөг (`ROOM_CONFLICT` → `409`, `PERSON_CONFLICT` warning) |
| `GET` / `PATCH` | `/activities/:id` | `activity:read` / `activity:manage` | Дэлгэрэнгүй, оролцогчид, ирц бүртгэх *(зөвшөөрөгдөөгүй уригдагчид `404`!)* |
| `POST` | `/activities/:id/rsvp` | Participant (`APPROVED`) | `ACCEPTED` / `DECLINED` / `TENTATIVE` |
| `PUT` | `/activities/:id/minutes` | `minutes:write` | Хурлын протокол, шийдвэр бүртгэх (`DRAFT` → `FINALIZED`) |
| `POST` | `/activities/:id/minutes/spawn-tasks` | `minutes:write` + `task:create` | `meeting_action_items`-аас даалгаврууд үүсгэж тус бүрийн **шууд удирдлагын `PENDING_APPROVAL`** руу илгээх |
| `POST` | `/activities/:id/observations` | `observation:write` | Нээлттэй хичээлийн ажиглалтын үнэлгээ/зөвлөмж (`peer_observations`) |
| `GET` / `POST` / `PATCH` | `/rooms` | `activity:read` / `room:manage` | Хурлын заал, танхим, тоног төхөөрөмж ба сул цагийн шалгалт |

| `GET` / `POST` | `/announcements` | `activity:read` / `announcement:publish` | Албан зарлал, тушаал (`require_ack`) |
| `POST` | `/announcements/:id/ack` | Auth | `"Уншиж танилцлаа"` тэмдэглэх; удирдлага `/receipts` + `/remind-unread` дуудна |
| `GET` / `POST` | `/polls` | `activity:read` / `poll:create` | Санал асуулга (`POST /polls/:id/vote`) |

### 2.7c Independent Ethics Committee (`/ethics-cases`: `SR-15`, II шат)
| Method | Path | Permission | Тайлбар |
| --- | --- | --- | --- |
| `POST` | `/ethics-cases` | Auth *эсвэл* Public tenant slug *(anonymous үед)* | Ёс зүйн хороонд өргөдөл/гомдол шууд илгээх (**шууд удирдлагаар дамжихгүй**). `is_anonymous=true` үед нэг удаагийн `receipt_code` буцаана (`IP`/`UA` хадгалахгүй) |
| `POST` | `/ethics-cases/track` | Anonymous (`receipt_code`) | Нэргүй илгээгч нууц кодоор төлөв шалгах, хариу мессеж илгээх |
| `GET` | `/ethics-cases` | Active, non-recused Ethics Member | Зөвхөн хорооны гишүүдэд (`OWNER`/`ADMIN`/`EXECUTIVE`/`OBSERVER` → **`404`**!) |
| `GET` / `PATCH` | `/ethics-cases/:id` | Active, non-recused Ethics Member | Хэрэг хянах, төлөв солих, шийдвэр гаргах (`recused` гишүүн → **`404`**!) |
| `POST` | `/ethics-cases/:id/recuse` | Ethics Member | Ашиг сонирхлын зөрчил мэдүүлж өөрийгөө хэргээс хасах |
| `GET` | `/ethics-cases/stats/public` | Auth | Хувь хүний мэдээлэлгүй тоон хураангуй (нийт гомдол, шийдэгдсэн тоо) |

## Мэдэгдэл ба жишээ
### 2.8 Notifications, Reports, Audit & Real-time
| Method | Path | Permission | Тайлбар |
| --- | --- | --- | --- |
| `GET` | `/notifications` | Auth | Мэдэгдлийн жагсаалт (`unread_only`) |
| `POST` | `/notifications/:id/read` / `/read-all` | Auth | Уншсан болгох |
| `GET` / `PUT` | `/notifications/preferences` | Auth | Суваг, digest, `quiet_hours` |
| `GET` | `/events/stream` | Auth | SSE live stream (`notification.created`, `approval.inbox_updated`, `task.status_changed`) |
| `GET` | `/reports/summary` | `report:read_*` | KPI нэгтгэл (On-time %, Approval TAT, Overloaded count, Top rejection reasons) |
| `GET` | `/reports/export` | `report:export` | CSV экспорт (`stream`) |
| `GET` | `/audit-logs` | `audit:read` | Аудитын бүртгэл (`actor_id`, `action`, `entity_type`, `from`, `to`) |

---

## 3. Гол JSON Хүсэлт/Хариуны Жишээнүүд

### 3.1 Даалгавар үүсгэж илгээх (`POST /api/v1/tasks`)
**Request:**
```json
{
  "mode": "SUBMIT",
  "title": "Оюутны эрдэм шинжилгээний хурлын илтгэлүүд шүүх",
  "description": "МТ-ийн салбарын 8 илтгэлийг рубликийн дагуу үнэлэх.",
  "category_id": "0194f000-0000-7000-8000-000000000010",
  "priority": "HIGH",
  "start_at": "2026-12-28T01:00:00Z",
  "due_at": "2026-12-30T10:00:00Z",
  "estimated_hours": 5.0,
  "estimate_basis": "8 илтгэл тус бүр 30 минут, нэгтгэл 60 минут",
  "expected_result": "8 үнэлгээтэй нэгтгэсэн хүснэгт",
  "is_private": false,
  "targets": [
    {
      "target_type": "PERSON",
      "requested_hours": 5.0,
      "membership_id": "0194f000-0000-7000-8000-000000000105",
      "target_position_id": "0194f000-0000-7000-8000-000000000201"
    }
  ],
  "checklists": [
    { "title": "8 илтгэлтэй танилцах" },
    { "title": "Үнэлгээний хүснэгт илгээх" }
  ]
}
```

**Response (`201 Created`):**
```json
{
  "data": {
    "id": "0194f200-1111-7000-8000-000000000999",
    "task_code": "TSK-2026-0042",
    "status": "PENDING_APPROVAL",
    "targets": [
      {
        "task_target_id": "0194f200-1111-7000-8000-000000001000",
        "membership_id": "0194f000-0000-7000-8000-000000000105",
        "status": "PENDING_APPROVAL",
        "approval_request": {
          "id": "0194f200-2222-7000-8000-000000000555",
          "matched_rule_code": "CROSS_UNIT_STANDARD",
          "decision_mode": "REQUIRE_APPROVAL",
          "current_approver": {
            "membership_id": "0194f000-0000-7000-8000-000000000099",
            "display_name": "Б. Батболд",
            "title": "Програм хангамжийн тэнхимийн эрхлэгч"
          },
          "sla_due_at": "2026-12-29T09:00:00Z"
        },
        "workload_preview": {
          "visibility": "BAND_ONLY",
          "band_before": "OPTIMAL",
          "band_after": "OVERLOADED"
        }
      }
    ]
  }
}
```

### 3.2 Шууд удирдлагын `COUNTER_PROPOSE` үйлдэл (`POST /api/v1/approvals/steps/:stepId/actions`)
**Request:**
```json
{
  "action_type": "COUNTER_PROPOSE",
  "version": 1,
  "counter_proposal": {
    "proposed_due_at": "2027-01-06T10:00:00Z",
    "proposed_hours": 4.0,
    "proposed_priority": "MEDIUM",
    "rationale": "Энэ долоо хоногт Дорж 109% хэт ачаалалтай байгаа тул шинэ жилийн дараах долоо хоногт шилжүүлбэл боломжтой."
  }
}
```

**Response (`200 OK`):**
```json
{
  "data": {
    "approval_request_id": "0194f200-2222-7000-8000-000000000555",
    "request_status": "COUNTER_PROPOSED",
    "step_status": "COUNTER_PROPOSED",
    "counter_proposal_id": "0194f200-3333-7000-8000-000000000777",
    "projected_workload_with_proposal": {
      "peak_week_start": "2027-01-04",
      "projected_pct": 74.5,
      "band_after": "OPTIMAL"
    }
  }
}
```

### 3.3 `POST /api/v1/workload/preview` Response (Шууд удирдлагын эрхтэй үед)
```json
{
  "data": {
    "membership_id": "0194f000-0000-7000-8000-000000000105",
    "peak_week_start": "2026-12-28",
    "capacity_hours": 20.0,
    "active": { "hours_weighted": 14.65, "task_count": 3, "pct": 64.3, "band": "AVAILABLE" },
    "reserved": { "hours_weighted": 4.0, "task_count": 1, "delta_pct": 18.1 },
    "proposed": { "hours_weighted": 6.25, "task_count": 1, "delta_pct": 26.6 },
    "projected": { "total_pct": 109.0, "band": "OVERLOADED", "overload_guard": "REQUIRE_REASON" },
    "weekly_series": [
      { "period_start": "2026-12-28", "capacity_hours": 20.0, "active_pct": 64.3, "reserved_pct": 18.1, "proposed_pct": 26.6 }
    ]
  }
}
```
