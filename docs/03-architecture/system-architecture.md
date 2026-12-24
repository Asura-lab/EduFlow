# Системийн Архитектур (System Architecture)

> [ШМТК-ийн нэгдсэн шаардлага](../01-product/prd.md) болон [шийдвэрийн дараалал](../02-domain/approval-policy-engine.md) мөрдөнө. Техникийн лавлах дахь tenant нь ганц сургуулийн дотоод бүртгэл. Нэмэлт модулиудыг эхний шатанд идэвхжүүлэхгүй.


ШМТК-ийн дотоод хэрэглээний нэг систем, нэг батлах журам.

---

## 1. Архитектурын ерөнхий сонголт

**Modular Monolith + Asynchronous Worker** загвараар эхэлнэ (үндэслэлийг [decisions-adr.md](../05-delivery/decisions-adr.md) дахь `ADR-005`-аас харна уу).

Яагаад microservices биш гэж?
- Захиргааны бүтэц (`Org`), бодлогын хөдөлгүүр (`Policy`), даалгавар (`Task`), ачаалал (`Workload`) дөрөв нь **ACID transaction** дотор хатуу уялдаж ажилладаг (жишээ нь: батлах шийдвэрийн үед яг шинэ ачааллыг шалгаж, төлөв өөрчилж, `outbox_events` бичих).
- Жижиг–дунд хөгжүүлэлтийн багт нэвтрүүлэх, дибаг хийх, тестлэх хурд хамаагүй өндөр.
- Домэйн модулиудыг тодорхой интерфэйсээр (Port/Adapter) тусгаарласнаар ирээдүйд `Workload` эсвэл `Notification` модулийг тусдаа сервис болгон салгах боломжтой.

---

## 2. Системийн контекст ба Контейнер диаграм (C4)

```mermaid
flowchart TB
    subgraph Users["Хэрэглэгчид"]
        U1["Удирдах албан тушаалтан\n(EXECUTIVE / OWNER)"]
        U2["Шууд удирдлага\n(MANAGER)"]
        U3["Багш / Ажилтан\n(EMPLOYEE)"]
    end

    subgraph Edge["Edge / Gateway"]
        CDN["CDN + WAF + TLS 1.3\n(Cloudflare / ALB)"]
    end

    subgraph App["Application Tier"]
        FE["Web Client\nNext.js (App Router, TS)\nTailwind + shadcn/ui + React Flow"]
        API["API Server (Modular Monolith)\nNestJS (TypeScript)\nREST /api/v1 + SSE"]
        WRK["Background Worker\nBullMQ Consumer\n(SLA, Escalation, Workload, Email, Outbox)"]
    end

    subgraph Data["Data & Storage Tier"]
        PG[("PostgreSQL 16\nRLS\nClosure Table + JSONB")]
        RD[("Redis 7\nCache + BullMQ + Rate Limit")]
        S3[("Object Storage (S3/R2/MinIO)\nAttachments & Exports")]
    end

    subgraph Ext["External Services"]
        MAIL["Email Provider\n(Resend / AWS SES / SMTP)"]
        SSO["OIDC / SSO\n(Google / Entra ID: Phase 2)"]
        CHAT["Chat Bots\n(Slack/Teams/Telegram: Phase 2)"]
        OBS["Observability\nOpenTelemetry + Prometheus + Grafana + Sentry"]
    end

    U1 & U2 & U3 --> CDN
    CDN --> FE
    CDN --> API
    FE -->|HTTPS / JSON + SSE| API
    API --> PG
    API --> RD
    API --> S3
    WRK --> PG
    WRK --> RD
    WRK --> S3
    WRK --> MAIL
    API -.-> SSO
    WRK -.-> CHAT
    API & WRK -.-> OBS
```

---

## 3. Санал болгож буй технологийн стек

| Давхарга | Сонгосон технологи | Шалтгаан |
| --- | --- | --- |
| **Frontend** | `Next.js` (App Router, TypeScript) | SSR/SPA уян хатан, сайн экосистем, SEO (landing/onboarding) |
| **UI & Styling** | `Tailwind CSS` + `shadcn/ui` (Radix UI) | Хүртээмжтэй (WCAG AA), хурдан хөгжүүлэх, consistent design system |
| **Server State / Forms** | `TanStack Query` + `React Hook Form` + `Zod` | Optimistic UI, cache invalidation, frontend/backend schema давхцуулах |
| **Org Chart Builder** | `React Flow` (`@xyflow/react`) | Засаглалын бүтцийг чирж байрлуулах, zoom/pan, node badge харуулах |
| **Gantt Timeline View** | `SVAR React Gantt` эсвэл `Frappe Gantt` *(эсвэл custom SVG + virtualized grid)* | To-Do + Gantt хосолсон цагийн хуваарь, хамаарлын сум, zoom (өдөр/7 хоног/сар), drag-reschedule |
| **Charts / Heatmaps** | `Apache ECharts` эсвэл `Recharts` | Нэгжийн ачааллын дулааны зураглал (`heatmap`), stacked bar (`Active+Reserved+Proposed`) |
| **i18n** | `next-intl` | Монгол (`mn`, үндсэн) + Англи (`en`) хос хэл |
| **Backend API & Worker** | `NestJS` (TypeScript, Fastify adapter) | Хатуу модуль бүтэц, Dependency Injection, OpenAPI (`@nestjs/swagger`) |
| **ORM / Query Layer** | `Prisma` эсвэл `Drizzle ORM` *(PostgreSQL RLS-д `Drizzle` + raw SQL DDL migration давуу талтай)* | Transaction-scoped `SET LOCAL app.current_tenant_id` тохируулахад тохиромжтой |
| **Database** | `PostgreSQL 16` | RLS, `JSONB` (policy rules), partial index, range partition, ACID найдвартай байдал |
| **Cache / Queue** | `Redis 7` + `BullMQ` | SLA delayed jobs, workload debounce queue, rate limiting |
| **File Storage** | `S3-compatible` (MinIO dev / Cloudflare R2 / AWS S3 prod) | Pre-signed URL upload/download, серверээр дамжуулах ачаалалгүй |
| **Auth** | Argon2id + Short-lived JWT (`15m`) + Rotating opaque refresh cookie + OIDC | Аюулгүй session, revocation дэмжинэ (`ADR-006`) |
| **Observability** | `Pino` (JSON log) + `OpenTelemetry` + `Prometheus`/`Grafana` + `Sentry` | Request ID, tenant ID correlation, алдаа ба latency хянах |
| **Validation / Contracts** | `Zod` / OpenAPI 3.1 (`shared` package) | Backend–Frontend төрлийн зөрүүг багасгана |

> [!TIP]
> **Орлуулах сонголт:** Хэрэв хөгжүүлэлтийн баг Python эсвэл Go дээр илүү туршлагатай бол backend давхаргыг `FastAPI + SQLAlchemy` эсвэл `Go (Fiber/Chi + sqlc)`-ээр сольж болно; доорх бүх өгөгдлийн сан, RLS, Outbox, API гэрээ **хэлээс үл хамаарах** байдлаар бичигдсэн.

---

## 4. Backend Модулиудын хуваарилалт (`Modular Monolith`)

```text
src/
├── modules/
│   ├── identity/         # users, auth_sessions, SSO, MFA, login/logout, password reset
│   ├── tenancy/          # tenants, tenant_settings, memberships, roles/permissions, invites
│   ├── org/              # org_unit_types, org_units, closure table, positions, reporting_lines, delegation, ManagerResolver
│   ├── policy/           # approval_policies, versions, rules, PolicyEvaluator, dry-run simulator
│   ├── tasks/            # tasks, assignees, watchers, dependencies, checklists, comments, attachments, time_logs, state machine
│   ├── approvals/        # approval_requests, steps, actions, counter_proposals, SLA scheduling, override, SR-14 concealment guard
│   ├── activities/       # school_activities, participants, meeting_minutes, action_items, working_groups, peer_observations, rooms, announcements, polls
│   ├── workload/         # work_calendars, holidays, work_profiles, base_duties, leaves, event_hours, HybridCalculator, snapshot worker
│   ├── notifications/    # in-app, email, templates, preferences, SSE broadcaster, quiet hours
│   ├── reporting/        # dashboards, heatmap aggregations, SLA metrics, CSV/XLSX export
│   ├── audit/            # append-only audit_logs writer & query API
│   └── webhooks/         # Phase 2 outbound webhook delivery & retry
├── platform/
│   ├── db/               # PostgreSQL pool + TenantContext transaction wrapper (`SET LOCAL app.current_tenant_id`)
│   ├── outbox/           # Transactional Outbox writer + Relay worker
│   ├── queue/            # BullMQ queue registration, retry & DLQ handling
│   ├── storage/          # S3 pre-signed URL service
│   └── observability/    # OpenTelemetry, Pino logger, Prometheus metrics
```

### 4.1 Модулиудын хамаарлын дүрэм (Boundary Rules)
- Модуль бүр зөвхөн өөрийн `*.service.ts` (public facade) болон **домэйн эвент** (`outbox_events`)-ээр харилцана. Өөр модулийн DB хүснэгтийг шууд `UPDATE`/`INSERT` хийхгүй.
- **`policy`** нь **`org`** ба **`workload`**-ийн read-only facade-ийг дуудна; **`org`** нь **`tasks`**-аас хамаарахгүй (цикл хамаарал хориглоно!).
- **`approvals`** нь `tasks`-ийн state transition facade-ийг ижил DB transaction дотор дуудна.

---

## 5. Сургуулийн хүрээ

Сервер нэг тогтмол сургуулийн ID ашиглана. Байгууллагыг URL, header эсвэл хүсэлтийн биеэс сонгохгүй. Өгөгдлийн сангийн мөрийн хамгаалалтыг хадгалж, хэрэглэгчийн эрх ба харьяаллыг тусад нь шалгана.

## 6. Event-Driven урсгал: `Transactional Outbox Pattern`

Мэдэгдэл, ачааллын snapshot шинэчлэх, SLA timer бүртгэх зэрэг үйлдлийг **бизнесийн transaction амжилттай дууссаны дараа л найдвартай гүйцэтгэх** үүднээс `Transactional Outbox` (`ADR-008`) ашиглана:

1. Жишээ нь: `APPROVE` дарлаа → ганц PostgreSQL transaction дотор:
   - `approval_actions` бичнэ
   - `approval_steps` шинэчилнэ
   - `tasks.status = 'APPROVED'` болгоно
   - `audit_logs` бичнэ
   - `outbox_events` руу `approval.approved` эвент бичнэ
   - `COMMIT`!
2. Background `Outbox Relay Worker` (эсвэл PostgreSQL `LISTEN/NOTIFY` + 500ms poll fallback) шинэ эвентүүдийг уншиж BullMQ-д шилжүүлнэ (`published_at = now()`).
3. Consumers:
   - `NotificationConsumer` → `notifications` бичих + SSE broadcast + имэйл илгээх.
   - `WorkloadConsumer` → `recompute-workload` (`debounce 2s`).
   - `SlaConsumer` → хуучин step-ийн timer-ийг хүчингүй болгох / дараагийн step-ийн timer бүртгэх.
   - `WebhookConsumer` (Phase 2) → гаднын системд HMAC гарын үсэгтэй хүргэх.
4. **Idempotency:** Бүх consumer нь `event_id`-аар idempotent байна (`processed_events` эсвэл status check).

---

## 7. Caching ба Performance стратеги

| Өгөгдөл | Cache газар | TTL / Invalidation |
| --- | --- | --- |
| `org_unit_closure` & бүтцийн мод | Redis (`org:{tenant_id}:tree`) | `10 min` + бүтэц өөрчлөгдөхөд шууд invalidate |
| Active `published policy version` | Redis + in-process LRU | `5 min` + `policy.published` эвентээр invalidate |
| `workload_snapshots` | PostgreSQL хүснэгт + Redis (`wl:{tenant_id}:{member}:{week}`) | Event-driven recompute (`debounce 2s`) |
| `work_calendars` / holidays | Redis | `1 hour` + шинэчлэхэд invalidate |
| Auth user permissions | Redis (`perm:{tenant_id}:{member}`) | `2 min` + role/membership өөрчлөхөд invalidate |

---

## 8. Real-time шинэчлэлт (`SSE`)

Bi-directional WebSocket-ээс хөнгөн бөгөөд HTTP/2, CDN, Proxy-д найдвартай тул **Server-Sent Events (`GET /api/v1/events/stream`)** ашиглана:
- Төрлүүд: `notification.created`, `approval.inbox_updated`, `task.status_changed`, `workload.updated`.
- Олон API instance дээр ажиллах үед Redis Pub/Sub-аар `user:{membership_id}` сувагт тараана.
- Холболт тасарвал browser автоматаар `Last-Event-ID`-тай дахин холбогдож алдсан мэдэгдлийг нөхөж авна.

---

## 9. Орчны архитектур ба Нэвтрүүлэлт (Deployment Topology)

| Орчин | Дэд бүтэц | Тайлбар |
| --- | --- | --- |
| **Local Dev** | `docker-compose.yml` | Next.js, NestJS, Postgres 16, Redis 7, MinIO, Mailpit |
| **Staging** | Single cluster / Managed PaaS | Production-той ижил тохиргоо + synthetic seed data + automated E2E |
| **Production** | Managed Containers (ECS/Cloud Run/K8s) + Managed Postgres (RDS/Cloud SQL, Multi-AZ + PITR) + Managed Redis + R2/S3 | Horizontal autoscale (min `2` API replicas, `2` worker replicas) |

### 9.1 Backup & Disaster Recovery
- Өдөр бүр бүрэн snapshot (`30` хоног хадгална) + continuous WAL archiving (`RPO ≤ 15 мин`).
- Улирал бүр staging орчинд restore тест хийнэ (`RTO ≤ 2 цаг`).
- Object Storage (S3/R2) дээр versioning + lifecycle rule.
