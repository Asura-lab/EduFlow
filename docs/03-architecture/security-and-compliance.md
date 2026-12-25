# Аюулгүй Байдал, Эрхийн Хяналт ба Нийцэл (Security & Compliance)

> [ШМТК-ийн нэгдсэн шаардлага](../01-product/prd.md) болон [шийдвэрийн дараалал](../02-domain/approval-policy-engine.md) мөрдөнө. Техникийн лавлах дахь tenant нь ганц сургуулийн дотоод бүртгэл. Нэмэлт модулиудыг эхний шатанд идэвхжүүлэхгүй.


ШМТК-ийн дотоод системийн хандалт, мэдээллийн хамгаалалт.

Аюулгүй байдал нь энэ төслийн хамгийн өндөр приоритет. Систем байгууллагын дотоод, зарим тохиолдолд нууц мэдээлэл (харьяалал, ачаалал, гомдол, ёс зүйн хэрэг) дамжуулна. Дараах зарчмууд бүх шийдвэрд давуу:

- **Default-deny:** эрхгүй хандалт 403 эсвэл 404. Хориглолт үргэлж ил тод бус, харин зөвшөөрөл тодорхой.
- **Хамгийн бага эрх:** хэрэглэгч, модуль, worker бүр зөвхөн хэрэгтэй хандалттай.
- **Гүн хамгаалалт:** RLS + API эрх + DTO шүүлт + UI нууцлал давхар давхаргаар.
- **Бүрэн аудит:** хүн, хэзээ, юу, яагаад гэдэг устгагдахгүй бүртгэгдэнэ.
- **Нууцлал: encrypt at rest + in transit.** Мэдээллийн хамгийн бага цуглуулалт.
- **Аюулгүй байдал хөгжүүлэлттэй зэрэгцэнэ:** SR-01–SR-15 шалгуур тесттэй, CI-д ажиллана.

Аюулгүй байдлын шаардлага хангагдахгүй бол систем нэвтрүүлэхгүй. Энэ зарчим functions эсвэл хугацаанаас давуу.

---

## 1. Аюул заналхийллийн загвар (STRIDE Threat Model)

| Threat ID | STRIDE | Аюул / Эрсдэл | Нөлөө |
| --- | --- | --- | --- |
| `T-01` | Information Disclosure | **Cross-tenant data leak:** Tenant A-ийн хэрэглэгч ID таах эсвэл API parameter өөрчилж Tenant B-ийн даалгавар/ажилтныг унших | **Критик** |
| `T-02` | Elevation of Privilege | **Approval bypass:** Энгийн ажилтан өөрийн даалгаврыг `APPROVED` болгох, эсвэл шууд удирдлага биш хүн `APPROVE` дуудах | **Критик** |
| `T-03` | Spoofing / Session Hijack | JWT/refresh token хулгайлагдах, сул нууц үгээр удирдах албан тушаалтны бүртгэлд нэвтрэх | **Өндөр** |
| `T-04` | Tampering | Батлагдсан даалгаврын хугацаа/ачаалал эсвэл аудитын бүртгэлийг өөрчилж ул мөрөө баллах | **Өндөр** |
| `T-05` | Information Disclosure | `BAND_ONLY` нууцлалтай үед өөр нэгжийн ажилтны даалгаврын нууц нэр, цагийн задаргааг API-аар сэмээр унших | **Дунд–Өндөр** |
| `T-06` | Repudiation | Удирдлага батлах шийдвэр гаргачихаад дараа нь "Би зөвшөөрөөгүй" эсвэл орлон гүйцэтгэгчийн шийдвэрийг үгүйсгэх | **Дунд–Өндөр** |
| `T-07` | Denial of Service (DoS) | Хэт гүн/нарийн бодлогын JSON (`regex` / гүн nesting) эсвэл том файл upload хийж серверийг гацаах | **Дунд** |
| `T-08` | Malicious File Upload | Даалгаврын хавсралтаар HTML/SVG XSS эсвэл хортой executable байршуулж өөр хэрэглэгчийн төхөөрөмжид нээгдэх | **Дунд** |
| `T-09` | Information Disclosure | **Pre-approval leakage:** Шууд удирдлага зөвшөөрөл олгоогүй байхад хариуцагч ажилтан `/tasks/mine`, `/tasks/:id`, `/tasks/timeline` (Gantt), `/workload/me`, SSE эсвэл имэйлээр даалгавар/урилгын мэдээлэл олж харах | **Өндөр** |
| `T-10` | Elevation of Privilege / Disclosure | **Ethics Committee interference & retaliation:** `EXECUTIVE`, `TENANT_OWNER`, `TENANT_ADMIN` эсвэл шууд удирдлага Ёс зүйн хорооны гомдол/шийдвэр/аудит лог руу нэвтрэх, `OVERRIDE` хийх, `DIRECTIVE` өгөх эсвэл нэргүй гомдол гаргагчийн хэн болохыг илрүүлэх | **Критик** |

---

## 2. Аюулгүй байдлын шаардлагууд (Security Requirements: Traceable & Testable)

| SR ID | Холбоотой Threat | Төрөл | Шаардлага ба Техникийн хяналт | Шалгах шалгуур (Acceptance Criteria) | Эрсдэл |
| --- | --- | --- | --- | --- | --- |
| `SR-01` | `T-01` | Functional | Бүх tenant-scoped хүснэгтэд PostgreSQL **RLS (`ENABLE + FORCE`)** идэвхжүүлж, DB холболт бүр `NOBYPASSRLS` ролээр, `SET LOCAL app.current_tenant_id`-тай ажиллана. | Tenant A JWT + Tenant B `task_id` дуудахад **`404 NOT_FOUND`**; SQL тестээр RLS идэвхгүй хүснэгт **0**. | Critical |
| SR-02 | T-01 | Functional | Сургуулийн хүрээг сервер тогтоож, идэвхтэй харьяалал, эрхийг хүсэлт бүрд шалгана. | Бусдын нэгжийн дэлгэрэнгүй мэдээллийг хориглоно. | Critical |
| SR-03 | T-02 | Functional | Зөвхөн одоогийн батлагч эсвэл хүчинтэй орлогч шийдвэр гаргана. | Эрхгүй шийдвэр 403 NOT_ASSIGNED_APPROVER. | Critical |
| `SR-04` | `T-02` | Functional | Даалгаврын төлөвийг client-аас шууд `status` талбараар `PATCH` хийхийг хориглоно; зөвхөн state-machine action endpoint-ээр шилжинэ. | `PATCH /tasks/:id` body-д `status: "APPROVED"` илгээхэд игнордох эсвэл `400` буцаах. | Critical |
| `SR-05` | `T-03` | Functional | Нууц үгийг **Argon2id** (`m=65536, t=3, p=1`) хэшлэнэ. Access JWT `15 min` (EdDSA/RS256), Refresh token opaque 256-bit, SHA-256 hash DB-д хадгалж **rotation + reuse detection** хийнэ. | Хуучин refresh token дахин ашиглахад тухайн `auth_session` гинж бүхэлдээ хүчингүй болно. | High |
| `SR-06` | `T-03` | Constraint | `TENANT_OWNER`, `TENANT_ADMIN`, `EXECUTIVE` дүртэй хэрэглэгчид MFA (TOTP) идэвхжүүлэхийг байгууллагын тохиргоогоор албадаж болно (`require_mfa_for_admins`). | Login хамгаалалт: IP + имэйлээр `5 удаа / 15 мин` brute-force lockout / rate limit. | High |
| `SR-07` | `T-04`, `T-06` | Constraint | `audit_logs`, `approval_actions`, `task_status_history` нь **append-only**: application DB user-ээс `UPDATE`, `DELETE`, `TRUNCATE` эрхийг `REVOKE` хийнэ. | App role-оор `DELETE FROM audit_logs` хийхэд PostgreSQL `permission denied` буцаана. | High |
| `SR-08` | `T-05` | Functional | `workload_visibility_mode` (`BAND_ONLY` / `PERCENT_ONLY`) шүүлтийг **backend response DTO дээр** хэрэгжүүлнэ (frontend-д нуух нь хангалтгүй!). | `BAND_ONLY` горимд өөр нэгжийн ажилтан `/workload/members/:id` дуудахад JSON-д `pct`, `tasks` талбар огт байхгүй. | High |
| `SR-09` | `T-04` | Functional | Бүх `approval.*`, `policy.published`, `role.changed`, `delegation.created`, `task.cancelled` үйлдэл дээр `before_json`, `after_json`, `reason`, `ip`, `request_id` заавал логлогдоно. | `OVERRIDE_APPROVE`-ийг шалтгаангүй илгээхэд `400 VALIDATION_ERROR`. | High |
| `SR-10` | `T-07` | Non-functional | Policy rule JSON validation: max rule count `100 / version`, max nesting depth `3`, regex/eval хориотой, зөвхөн allow-list талбар/оператор. | Depth `4` JSON илгээхэд `400`. | Medium |
| `SR-11` | `T-08` | Functional | Файл хавсралт: allow-list MIME (`pdf`, `docx`, `xlsx`, `pptx`, `png`, `jpg`, `webp`, `txt`, `csv`), max `25 MB`, magic-byte шалгалт, download үед `Content-Disposition: attachment` + `X-Content-Type-Options: nosniff` + богино хугацаатай pre-signed URL (`5 min`). | `.html`/`.svg`/`.exe` байршуулах үед `415 Unsupported Media Type`. | Medium |
| `SR-12` | All | Constraint | **Transport & Storage Encryption:** TLS 1.3 (HSTS), DB encryption at rest (AES-256), S3 SSE-KMS, MFA secrets (`mfa_secret_enc`) app-level AES-256-GCM envelope encryption (key rotation дэмжих). | SSL Labs `A` үнэлгээ; DB dump-аас MFA secret plaintext-ээр уншигдахгүй. | High |
| `SR-13` | All | Constraint | **OWASP Web Headers & CSRF:** Strict CSP, `SameSite=Lax; HttpOnly; Secure` cookie, CSRF token / Origin check, `parameterized queries` (SQLi хамгаалалт), output escaping (XSS). | OWASP ZAP baseline scan-д High/Critical олдвор `0`. | High |
| `SR-14` | `T-09` | Functional | **Strict Pre-Approval Concealment (Шууд удирдлагын хатуу хаалт):** `task_targets.status`, `working_group_members.approval_status` эсвэл `activity_participants.approval_status` нь `PENDING_APPROVAL`, `COUNTER_PROPOSED`, `REJECTED`, `DRAFT` байх хугацаанд хариуцагч/уригдагч хэрэглэгчид: (1) notification/email/SSE **огт илгээхгүй**, (2) `/tasks/mine`, `/tasks/timeline`, `/calendar`, `/workload/me` жагсаалтад **оруулахгүй**, (3) `GET /tasks/:id` шууд дуудахад **`404 NOT_FOUND`** буцаана. | Захирал (`EXECUTIVE`) ч байсан даалгавар өгсний дараа, шууд удирдлага батлахаас өмнө ажилтан `0` мэдэгдэл авч, `GET /tasks/:id` → `404` буцаана. | High |
| `SR-15` | `T-10` | Functional | **Independent Ethics Committee Isolation (Хараат бус байдлын хамгаалалт):** `is_independent = true` хороо (`ETHICS_COMMITTEE`) нь: (1) `parent_org_unit_id = NULL`, `privacy_level = 'RESTRICTED_MEMBERS'`, `lifespan_type = 'PERMANENT'` (DB `CHECK`), (2) `OWNER`/`ADMIN`/`EXECUTIVE`/`OBSERVER` ч гишүүн биш бол хэрэг, протокол, **`ethics_audit_logs`**-ыг уншиж чадахгүй (**тусад нь PostgreSQL RLS policy → `404`**), (3) `DIRECTIVE` илгээх → `403 INDEPENDENT_BODY_PROTECTED`, `OVERRIDE` → `403 INDEPENDENT_BODY_NO_OVERRIDE`, (4) Ашиг сонирхлын зөрчилтэй (хэрэгт нэр нь орсон) гишүүн автоматаар **`recused`** болж харах/санал өгөх эрхгүй, (5) `ANONYMOUS` өргөдөлд **`reporter_id`, `IP`, `User-Agent`, `request_id` огт хадгалахгүй** (зөвхөн `SHA-256` hash-тай нэг удаагийн `receipt_code`). **Хамрах хүрээ: II шат** (эхний хувилбарт ethics хүснэгт, RLS, 404 логик хэрэгжихгүй). | `TENANT_OWNER` / `EXECUTIVE` / `TENANT_ADMIN` өргөдлийн API болон `ethics_audit_logs` дуудахад `404`; `DIRECTIVE` → `403`; `ANONYMOUS` мөрөнд `IP`/`user_id` = `NULL`. | Critical |

---

## 4. Өгөгдлийн нууцлал ба Хууль тогтоомжийн нийцэл

Монгол Улсын **Хувь хүний мэдээлэл хамгаалах тухай хууль (2021)** болон олон улсын сайн туршлагатай (GDPR зарчим) нийцүүлэн:
- **Мэдээллийн хамгийн бага цуглуулалт (Data Minimization):** Регистрийн дугаар, гэрийн хаяг, эрүүл мэндийн онош зэрэг эмзэг мэдээллийг **огт цуглуулахгүй** (өвчтэй чөлөөн дээр зөвхөн `leave_type = 'SICK'`, хугацаа л хадгална).
- **Өгөгдөл хадгалах хугацаа (Retention Policy):**
  - Идэвхтэй даалгавар: гэрээт хугацаанд + архив.
  - `audit_logs`: `3 жил` (tenant-ийн гэрээ цуцалсан тохиолдолд экспорт хийх 30 хоногийн цонх → бүрэн устгал / crypto-shredding).
  - `idempotency_keys`: `24 цаг` (cron cleanup).
  - `auth_sessions`: хүчингүй болсноос хойш `30 хоног`.
- **Өгөгдөл экспорт ба Устгах эрх:** `TENANT_OWNER` байгууллагынхаа бүх өгөгдлийг JSON/CSV хэлбэрээр экспортлох, устгуулах хүсэлт гаргах боломжтой.
- **Лог цэвэрлэгээ (PII Redaction):** Application лог (`Pino` / `Sentry`)-д нууц үг, JWT, cookie, MFA код, хувийн даалгаврын биеийг (`body`) хэзээ ч бичихгүй.

---

## 5. Аюулгүй байдлын үйл ажиллагаа (SecOps / CI Checks)
- **Dependency scanning:** GitHub Dependabot + `npm audit` / `trivy` container scan.
- **Secret scanning:** `gitleaks` pre-commit & CI gate.
- **SAST:** `Semgrep` / ESLint security rules.
- **Cross-tenant leak test suite:** CI pipeline бүрд заавал гүйнэ ([testing-and-qa.md](../05-delivery/testing-and-qa.md)).

## Админ самбарын хүрээ

TENANT_ADMIN нь сургуулийн дотоод админ. Самбар болон өөрчлөх API бүрд эрхийг сервер шалгана. Өөрийн эрхийг өсгөх, сүүлчийн идэвхтэй админыг хасах, бие даасан хорооны нууц мэдээлэлд бүлгийн холбоогоор нэвтрэхийг хориглоно. Эрх цуцлахад хуучин сессийг хүчингүй болгоно. Админ үйлдлийн түүхийг дэлгэцээс устгах, засах боломжгүй.
