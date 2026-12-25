# Өгөгдлийн Сангийн Схем (Database Schema: PostgreSQL 16)

> [ШМТК-ийн нэгдсэн шаардлага](../01-product/prd.md) болон [шийдвэрийн дараалал](../02-domain/approval-policy-engine.md) мөрдөнө. Техникийн лавлах дахь tenant нь ганц сургуулийн дотоод бүртгэл. Нэмэлт модулиудыг эхний шатанд идэвхжүүлэхгүй.


> **Зорилт:** Хөгжүүлэгч шууд migration болгон бичих боломжтой бүрэн ERD, хүснэгтүүдийн загвар, constraint, индекс болон Row-Level Security (RLS) тодорхойлолт.

---

## 1. Дизайны ерөнхий конвенци

- **Engine:** `PostgreSQL 16` (`pgcrypto` эсвэл app-side `UUIDv7` ашиглана: цагийн дарааллаар индекслэгдэж fragmentation багасна).
- **Нэршил:** `snake_case`, олон тоот хүснэгтийн нэр (`tasks`, `approval_steps`).
- **Цагийн төрөл:** Бүх timestamp нь **`TIMESTAMPTZ` (UTC)**. Зөвхөн баяр, чөлөөний бүртгэлийн огноо, snapshot-ийн долоо хоногт **`DATE`** ашиглана.
- **Tenant тусгаарлалт:** Платформын болон global user хүснэгтээс бусад **бүх хүснэгтэд** `tenant_id UUID NOT NULL REFERENCES tenants(id)` заавал байх бөгөөд RLS policy идэвхтэй байна.
- **Soft Delete vs Hard Delete:** Бизнес бичлэгт `archived_at` / `is_active` ашиглана. `audit_logs`, `approval_actions`, `task_status_history` нь **append-only** (UPDATE/DELETE хориотой).
- **Concurrency:** `tasks`, `approval_requests`, `approval_steps`, `org_units` хүснэгтэд `version INTEGER NOT NULL DEFAULT 1` (optimistic locking).

---

## 2. Гол ERD диаграм (Entity-Relationship)

```mermaid
erDiagram
    TENANTS ||--o{ TENANT_MEMBERSHIPS : has
    USERS ||--o{ TENANT_MEMBERSHIPS : belongs
    TENANTS ||--o{ ORG_UNIT_TYPES : defines
    TENANTS ||--o{ ORG_UNITS : contains
    ORG_UNITS ||--o{ ORG_UNIT_CLOSURE : hierarchy
    ORG_UNITS ||--o{ POSITIONS : owns
    POSITIONS ||--o{ POSITION_ASSIGNMENTS : filled_by
    TENANT_MEMBERSHIPS ||--o{ POSITION_ASSIGNMENTS : holds
    TENANT_MEMBERSHIPS ||--o{ REPORTING_LINES : reports_to
    TENANT_MEMBERSHIPS ||--o{ DELEGATION_RULES : delegates

    TENANTS ||--o{ APPROVAL_POLICIES : configures
    APPROVAL_POLICIES ||--o{ APPROVAL_POLICY_VERSIONS : versions
    APPROVAL_POLICY_VERSIONS ||--o{ APPROVAL_POLICY_RULES : contains

    TENANTS ||--o{ TASKS : owns
    TASKS ||--o{ TASK_ASSIGNEES : assigned_to
    TASK_ASSIGNEES ||--o{ APPROVAL_REQUESTS : requires
    APPROVAL_POLICY_VERSIONS ||--o{ APPROVAL_REQUESTS : snapshot
    APPROVAL_REQUESTS ||--o{ APPROVAL_STEPS : has
    APPROVAL_STEPS ||--o{ APPROVAL_ACTIONS : logs
    APPROVAL_STEPS ||--o{ COUNTER_PROPOSALS : proposes
    TASK_ASSIGNEES ||--o{ TASK_TIME_LOGS : tracks

    TENANT_MEMBERSHIPS ||--o| EMPLOYEE_WORK_PROFILES : configures
    TENANT_MEMBERSHIPS ||--o{ EMPLOYEE_BASE_DUTIES : has_duties
    TENANT_MEMBERSHIPS ||--o{ EMPLOYEE_LEAVES : takes
    TENANT_MEMBERSHIPS ||--o{ WORKLOAD_SNAPSHOTS : cached_load
```

---

## 3. Enum төрлүүд (Canonical Enums)

```sql
CREATE TYPE tenant_status AS ENUM ('TRIAL', 'ACTIVE', 'SUSPENDED', 'ARCHIVED');
CREATE TYPE membership_status AS ENUM ('INVITED', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED');
CREATE TYPE reporting_line_type AS ENUM ('PRIMARY', 'MATRIX');
CREATE TYPE delegation_scope AS ENUM ('ALL_APPROVALS', 'SPECIFIC_UNIT', 'BELOW_PRIORITY');
CREATE TYPE policy_version_status AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

CREATE TYPE task_priority AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');
CREATE TYPE task_assignment_kind AS ENUM ('DIRECTIVE', 'REQUEST'); -- ТУШААЛ (доош, заавал) vs ХҮСЭЛТ (хаашаа ч, татгалзаж болно)
CREATE TYPE task_target_type AS ENUM ('PERSON', 'ORG_UNIT', 'WORKING_GROUP');
CREATE TYPE task_distribution_mode AS ENUM ('DIRECT', 'SELECT_MEMBERS', 'ALL_MEMBERS', 'LEADER_SELF', 'FORWARD_TO_SUBUNIT');
CREATE TYPE task_dependency_type AS ENUM ('FS', 'SS', 'FF', 'SF'); -- Finish-Start, Start-Start, Finish-Finish, Start-Finish
CREATE TYPE task_status AS ENUM (
  'DRAFT', 'PENDING_APPROVAL', 'COUNTER_PROPOSED', 'REJECTED', 'CANCELLED',
  'APPROVED', 'IN_PROGRESS', 'BLOCKED', 'IN_REVIEW', 'CHANGES_REQUESTED',
  'COMPLETED', 'ARCHIVED'
);
CREATE TYPE approval_request_status AS ENUM (
  'PENDING', 'COUNTER_PROPOSED', 'APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED'
);
CREATE TYPE approval_step_status AS ENUM (
  'WAITING', 'PENDING', 'APPROVED', 'REJECTED', 'DELEGATED',
  'COUNTER_PROPOSED', 'ESCALATED', 'AUTO_APPROVED', 'AUTO_REJECTED',
  'SKIPPED', 'EXPIRED'
);
CREATE TYPE approval_action_type AS ENUM (
  'APPROVE', 'REJECT', 'ACKNOWLEDGE_DISPATCH', 'REQUEST_ADJUSTMENT',
  'DELEGATE', 'COUNTER_PROPOSE', 'ACCEPT_COUNTER',
  'REJECT_COUNTER', 'ESCALATE', 'OVERRIDE_APPROVE', 'OVERRIDE_REJECT',
  'REQUEST_INFO', 'PROVIDE_INFO', 'WITHDRAW'
);
CREATE TYPE workload_band AS ENUM (
  'UNDERLOADED', 'AVAILABLE', 'OPTIMAL', 'WARNING', 'OVERLOADED', 'NO_CAPACITY'
);
CREATE TYPE workload_visibility_mode AS ENUM ('BAND_ONLY', 'PERCENT_ONLY', 'FULL_TRANSPARENT');
CREATE TYPE leave_status AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');
CREATE TYPE activity_type AS ENUM (
  'MEETING', 'ONE_ON_ONE', 'SEMINAR', 'TRAINING', 'OPEN_LESSON',
  'EXAM_COMMITTEE', 'DUTY_ROSTER', 'SCHOOL_EVENT', 'COMMITTEE_SESSION'
);
CREATE TYPE activity_status AS ENUM ('DRAFT', 'SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');
CREATE TYPE participant_approval_status AS ENUM ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'CANCELLED');
CREATE TYPE rsvp_status AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED', 'TENTATIVE');
CREATE TYPE attendance_status AS ENUM ('UNMARKED', 'PRESENT', 'ABSENT', 'EXCUSED', 'LATE');
CREATE TYPE group_lifespan AS ENUM ('PERMANENT', 'TEMPORARY');
CREATE TYPE group_category AS ENUM (
  'ETHICS_COMMITTEE', 'ACADEMIC_COUNCIL', 'DISCIPLINARY_BOARD', 'QUALITY_ASSURANCE',
  'ACCREDITATION_TEAM', 'EVENT_ORGANIZING_TEAM', 'EXAM_COMMISSION', 'AD_HOC_TASK_FORCE'
);
CREATE TYPE group_privacy_level AS ENUM ('PUBLIC_LIST', 'RESTRICTED_MEMBERS');
CREATE TYPE ethics_case_status AS ENUM (
  'SUBMITTED', 'TRIAGED', 'UNDER_REVIEW', 'HEARING_SCHEDULED', 'DECIDED', 'DISMISSED', 'APPEALED', 'CLOSED'
);
```

---

## 4. Хүснэгтүүдийн бүрэн SQL DDL загвар

### 4.1 Platform, Tenancy & Identity

```sql
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE tenants (
  id                UUID PRIMARY KEY,
  slug              VARCHAR(63) NOT NULL UNIQUE,          -- URL slug: "num-it", "school-1"
  name              VARCHAR(200) NOT NULL,
  org_category      VARCHAR(50) NOT NULL DEFAULT 'GENERAL', -- 'UNIVERSITY', 'K12', 'TRAINING_CENTER', 'GENERAL'
  status            tenant_status NOT NULL DEFAULT 'ACTIVE',
  default_locale    VARCHAR(10) NOT NULL DEFAULT 'mn',
  timezone          VARCHAR(64) NOT NULL DEFAULT 'Asia/Ulaanbaatar',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX one_school_only ON tenants ((1));

CREATE TABLE tenant_settings (
  tenant_id                 UUID PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  workload_visibility_mode  workload_visibility_mode NOT NULL DEFAULT 'BAND_ONLY',
  workload_config           JSONB NOT NULL,               -- alpha, w_p, N_max, overdue_multiplier, thresholds, in_review_weight
  task_config               JSONB NOT NULL,               -- require_estimate, default_allow_employee_create, auto_archive_days
  approval_config           JSONB NOT NULL,               -- top_of_tree_behavior, manager_self_assign_mode, max_delegation_depth, max_escalations
  security_config           JSONB NOT NULL DEFAULT '{}'::jsonb, -- require_mfa_for_admins, session_ttl_hours
  updated_by                UUID NULL,
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id                UUID PRIMARY KEY,
  email             CITEXT NOT NULL UNIQUE,               -- case-insensitive extension `citext`
  password_hash     TEXT NULL,                            -- Argon2id (NULL if SSO-only)
  full_name         VARCHAR(150) NOT NULL,
  avatar_url        TEXT NULL,
  locale            VARCHAR(10) NOT NULL DEFAULT 'mn',
  mfa_enabled       BOOLEAN NOT NULL DEFAULT false,
  mfa_secret_enc    BYTEA NULL,                           -- AES-256-GCM encrypted TOTP secret
  email_verified_at TIMESTAMPTZ NULL,
  last_login_at     TIMESTAMPTZ NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE auth_sessions (
  id                  UUID PRIMARY KEY,
  user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  refresh_token_hash  BYTEA NOT NULL UNIQUE,              -- SHA-256 of opaque token
  device_info         VARCHAR(255) NULL,
  ip_address          INET NULL,
  expires_at          TIMESTAMPTZ NOT NULL,
  revoked_at          TIMESTAMPTZ NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE tenant_memberships (
  id                UUID PRIMARY KEY,
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  employee_code     VARCHAR(50) NULL,
  display_name      VARCHAR(150) NOT NULL,
  phone             VARCHAR(30) NULL,
  status            membership_status NOT NULL DEFAULT 'INVITED',
  invited_at        TIMESTAMPTZ NULL,
  joined_at         TIMESTAMPTZ NULL,
  deactivated_at    TIMESTAMPTZ NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, user_id),
  UNIQUE (tenant_id, id)                                  -- enables composite tenant-safe FK
);

ALTER TABLE tenant_memberships ADD COLUMN is_top_manager BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX one_top_manager ON tenant_memberships (tenant_id)
  WHERE is_top_manager AND status = 'ACTIVE';

CREATE TABLE membership_invites (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  membership_id UUID NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  FOREIGN KEY (tenant_id,membership_id) REFERENCES tenant_memberships(tenant_id,id)
);

CREATE TABLE roles (
  id          UUID PRIMARY KEY,
  tenant_id   UUID NULL REFERENCES tenants(id) ON DELETE CASCADE, -- NULL = global built-in role
  code        VARCHAR(50) NOT NULL,                       -- 'TENANT_OWNER', 'TENANT_ADMIN', 'EXECUTIVE', 'MANAGER', 'EMPLOYEE', 'OBSERVER'
  name        VARCHAR(100) NOT NULL,
  is_system   BOOLEAN NOT NULL DEFAULT false,
  UNIQUE NULLS NOT DISTINCT (tenant_id, code)             -- NULL tenant_id давхардлыг мөн хориглоно
);

CREATE TABLE permissions (
  key         VARCHAR(80) PRIMARY KEY,                    -- e.g. 'approval:decide'
  description TEXT NOT NULL
);

CREATE TABLE role_permissions (
  role_id        UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_key VARCHAR(80) NOT NULL REFERENCES permissions(key) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_key)
);

CREATE TABLE membership_roles (
  tenant_id     UUID NOT NULL,
  membership_id UUID NOT NULL,
  role_id       UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  scope_unit_id UUID NULL,                                -- NULL = tenant-wide; set = scoped to unit subtree
  granted_by    UUID NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, membership_id, role_id),
  FOREIGN KEY (tenant_id, membership_id) REFERENCES tenant_memberships(tenant_id, id) ON DELETE CASCADE
);
```

### 4.2 Governance & Organizational Structure

```sql
CREATE TABLE org_unit_types (
  id             UUID PRIMARY KEY,
  tenant_id      UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code           VARCHAR(50) NOT NULL,                    -- 'FACULTY', 'DEPARTMENT', 'METHOD_GROUP', 'OFFICE'
  name           VARCHAR(100) NOT NULL,
  default_level  SMALLINT NOT NULL DEFAULT 1,
  color_hex      VARCHAR(7) NULL,
  UNIQUE (tenant_id, code),
  UNIQUE (tenant_id, id)
);

CREATE TABLE org_units (
  id                UUID PRIMARY KEY,
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  unit_type_id      UUID NOT NULL,
  parent_id         UUID NULL,
  code              VARCHAR(50) NULL,
  name              VARCHAR(200) NOT NULL,
  head_position_id  UUID NULL,                            -- nullable; FK added after `positions`
  sort_order        INT NOT NULL DEFAULT 0,
  is_active         BOOLEAN NOT NULL DEFAULT true,
  archived_at       TIMESTAMPTZ NULL,
  version           INT NOT NULL DEFAULT 1,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, code),
  FOREIGN KEY (tenant_id, unit_type_id) REFERENCES org_unit_types(tenant_id, id),
  FOREIGN KEY (tenant_id, parent_id) REFERENCES org_units(tenant_id, id),
  CHECK (parent_id IS DISTINCT FROM id)
);

CREATE TABLE org_unit_closure (
  tenant_id     UUID NOT NULL,
  ancestor_id   UUID NOT NULL,
  descendant_id UUID NOT NULL,
  depth         SMALLINT NOT NULL CHECK (depth >= 0),
  PRIMARY KEY (tenant_id, ancestor_id, descendant_id),
  FOREIGN KEY (tenant_id, ancestor_id) REFERENCES org_units(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, descendant_id) REFERENCES org_units(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_org_closure_desc ON org_unit_closure (tenant_id, descendant_id, depth);

CREATE TABLE positions (
  id              UUID PRIMARY KEY,
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  org_unit_id     UUID NOT NULL,
  code            VARCHAR(50) NULL,
  title           VARCHAR(150) NOT NULL,
  rank_level      SMALLINT NOT NULL DEFAULT 10,           -- 0=top executive, higher=lower rank
  is_managerial   BOOLEAN NOT NULL DEFAULT false,
  is_active       BOOLEAN NOT NULL DEFAULT true,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, org_unit_id) REFERENCES org_units(tenant_id, id)
);

ALTER TABLE org_units
  ADD CONSTRAINT fk_org_units_head_pos
  FOREIGN KEY (tenant_id, head_position_id) REFERENCES positions(tenant_id, id);

CREATE TABLE position_assignments (
  id              UUID PRIMARY KEY,
  tenant_id       UUID NOT NULL,
  membership_id   UUID NOT NULL,
  position_id     UUID NOT NULL,
  is_primary      BOOLEAN NOT NULL DEFAULT true,
  fte_ratio       NUMERIC(4,2) NOT NULL DEFAULT 1.00 CHECK (fte_ratio > 0 AND fte_ratio <= 1.00),
  effective_from  DATE NOT NULL,
  effective_to    DATE NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, membership_id) REFERENCES tenant_memberships(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, position_id) REFERENCES positions(tenant_id, id),
  CHECK (effective_to IS NULL OR effective_to > effective_from)
);
CREATE INDEX idx_pos_assign_active ON position_assignments (tenant_id, membership_id)
  WHERE effective_to IS NULL;

CREATE TABLE reporting_lines (
  id                          UUID PRIMARY KEY,
  tenant_id                   UUID NOT NULL,
  subordinate_membership_id   UUID NOT NULL,
  subordinate_position_id     UUID NULL,
  manager_membership_id       UUID NULL,                  -- direct person link OR
  manager_position_id         UUID NULL,                  -- position-based link (preferred!)
  line_type                   reporting_line_type NOT NULL,
  effective_from              DATE NOT NULL,
  effective_to                DATE NULL,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, subordinate_membership_id) REFERENCES tenant_memberships(tenant_id, id),
  FOREIGN KEY (tenant_id, manager_membership_id) REFERENCES tenant_memberships(tenant_id, id),
  FOREIGN KEY (tenant_id, manager_position_id) REFERENCES positions(tenant_id, id),
  CHECK (num_nonnulls(manager_membership_id, manager_position_id) = 1),
  CHECK (subordinate_membership_id IS DISTINCT FROM manager_membership_id),
  CHECK (effective_to IS NULL OR effective_to > effective_from)
);
ALTER TABLE reporting_lines
  ADD CHECK (line_type <> 'PRIMARY' OR subordinate_position_id IS NULL),
  ADD CONSTRAINT one_primary_manager EXCLUDE USING gist (
    tenant_id WITH =, subordinate_membership_id WITH =,
    daterange(effective_from,effective_to,'[)') WITH &&
  ) WHERE (line_type = 'PRIMARY');

CREATE TABLE delegation_rules (
  id                      UUID PRIMARY KEY,
  tenant_id               UUID NOT NULL,
  delegator_membership_id UUID NOT NULL,
  delegate_membership_id  UUID NOT NULL,
  scope_type              delegation_scope NOT NULL DEFAULT 'ALL_APPROVALS',
  scope_unit_id           UUID NULL,
  max_priority            task_priority NULL,
  reason                  TEXT NULL,
  valid_from              TIMESTAMPTZ NOT NULL,
  valid_to                TIMESTAMPTZ NOT NULL,
  is_active               BOOLEAN NOT NULL DEFAULT true,
  created_by              UUID NOT NULL,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, delegator_membership_id) REFERENCES tenant_memberships(tenant_id, id),
  FOREIGN KEY (tenant_id, delegate_membership_id) REFERENCES tenant_memberships(tenant_id, id),
  CHECK (delegator_membership_id <> delegate_membership_id),
  CHECK (valid_to > valid_from)
);
```

### 4.3 Approval Policy Engine

```sql
CREATE TABLE policy_presets (
  id            UUID PRIMARY KEY,
  code          VARCHAR(60) NOT NULL UNIQUE,              -- 'STRICT_DIRECT_MANAGER_DEFAULT', 'K12_STRICT_TWO_STEP', 'OPTIONAL_EXEC_BYPASS'
  name          VARCHAR(150) NOT NULL,
  description   TEXT NOT NULL,
  org_category  VARCHAR(50) NOT NULL,
  definition    JSONB NOT NULL,                           -- rules + default_fallback_effect + workload_config preset
  is_active     BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE approval_policies (
  id                  UUID PRIMARY KEY,
  tenant_id           UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name                VARCHAR(150) NOT NULL,
  description         TEXT NULL,
  is_default          BOOLEAN NOT NULL DEFAULT true,
  active_version_id   UUID NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

CREATE TABLE approval_policy_versions (
  id                      UUID PRIMARY KEY,
  tenant_id               UUID NOT NULL,
  policy_id               UUID NOT NULL,
  version_no              INT NOT NULL,
  status                  policy_version_status NOT NULL DEFAULT 'DRAFT',
  default_fallback_effect JSONB NOT NULL,
  change_summary          TEXT NULL,
  published_by            UUID NULL,
  published_at            TIMESTAMPTZ NULL,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (policy_id, version_no),
  FOREIGN KEY (tenant_id, policy_id) REFERENCES approval_policies(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE approval_policy_rules (
  id                 UUID PRIMARY KEY,
  tenant_id          UUID NOT NULL,
  policy_version_id  UUID NOT NULL,
  rule_code          VARCHAR(80) NOT NULL,
  name               VARCHAR(200) NOT NULL,
  priority           INT NOT NULL,                        -- ASC, first-match wins
  is_active          BOOLEAN NOT NULL DEFAULT true,
  conditions_json    JSONB NOT NULL,
  effect_json        JSONB NOT NULL,
  UNIQUE (policy_version_id, rule_code),
  FOREIGN KEY (tenant_id, policy_version_id) REFERENCES approval_policy_versions(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_policy_rules_order ON approval_policy_rules (tenant_id, policy_version_id, priority)
  WHERE is_active = true;
```

### 4.4 Tasks, Progress & Approval Execution

```sql
CREATE TABLE task_categories (
  id          UUID PRIMARY KEY,
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code        VARCHAR(50) NOT NULL,
  name        VARCHAR(120) NOT NULL,
  color_hex   VARCHAR(7) NULL,
  is_active   BOOLEAN NOT NULL DEFAULT true,
  UNIQUE (tenant_id, code),
  UNIQUE (tenant_id, id)
);

CREATE TABLE tasks (
  id                       UUID PRIMARY KEY,
  tenant_id                UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  task_code                VARCHAR(30) NOT NULL,          -- human readable e.g. 'TSK-2026-0042'
  title                    VARCHAR(250) NOT NULL,
  description              TEXT NULL,
  category_id              UUID NULL,
  requester_membership_id  UUID NOT NULL,
  origin_unit_id           UUID NULL,
  assignment_kind          task_assignment_kind NOT NULL DEFAULT 'REQUEST', -- DIRECTIVE = зөвхөн доош, татгалзахгүй
  directive_ref_no         VARCHAR(60) NULL,              -- жнь: "А/104" (тушаалын дугаар)
  allow_unit_reassignment  BOOLEAN NOT NULL DEFAULT true, -- DIRECTIVE үед нэгж дотор өөр хүнд шилжүүлж болох эсэх
  legal_basis_attachment_id UUID NULL,                    -- PDF тушаалын хавсралт
  priority                 task_priority NOT NULL DEFAULT 'MEDIUM',
  status                   task_status NOT NULL DEFAULT 'DRAFT', -- rollup status across assignees
  start_at                 TIMESTAMPTZ NULL,
  due_at                   TIMESTAMPTZ NOT NULL,
  original_due_at          TIMESTAMPTZ NOT NULL,             -- PRD S07: анхны хугацаа, хэзээ ч өөрчлөгдөхгүй
  original_estimated_hours NUMERIC(6,2) NULL,                -- анхны тооцоот цаг, түүхэн тайланд
  estimated_hours          NUMERIC(6,2) NULL CHECK (estimated_hours IS NULL OR estimated_hours > 0),
  is_milestone             BOOLEAN NOT NULL DEFAULT false, -- Gantt дээр ◆ хэлбэрээр харагдана
  is_private               BOOLEAN NOT NULL DEFAULT false,
  blocked_reason           TEXT NULL,
  completed_at             TIMESTAMPTZ NULL,
  archived_at              TIMESTAMPTZ NULL,
  version                  INT NOT NULL DEFAULT 1,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, task_code),
  FOREIGN KEY (tenant_id, requester_membership_id) REFERENCES tenant_memberships(tenant_id, id),
  FOREIGN KEY (tenant_id, category_id) REFERENCES task_categories(tenant_id, id),
  CHECK (start_at IS NULL OR due_at >= start_at)
);
CREATE INDEX idx_tasks_requester ON tasks (tenant_id, requester_membership_id, status, due_at);
CREATE INDEX idx_tasks_due ON tasks (tenant_id, due_at) WHERE status IN ('APPROVED', 'IN_PROGRESS', 'BLOCKED', 'CHANGES_REQUESTED');
CREATE INDEX idx_tasks_timeline ON tasks (tenant_id, start_at, due_at) WHERE archived_at IS NULL;

-- Gantt Chart даалгаврын хамаарал (цикл үүсэхээс backend DFS/BFS шалгалтаар хамгаална)
CREATE TABLE task_dependencies (
  id                   UUID PRIMARY KEY,
  tenant_id            UUID NOT NULL,
  predecessor_task_id  UUID NOT NULL,
  successor_task_id    UUID NOT NULL,
  dependency_type      task_dependency_type NOT NULL DEFAULT 'FS',
  lag_days             SMALLINT NOT NULL DEFAULT 0,
  created_by           UUID NOT NULL,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, predecessor_task_id, successor_task_id),
  FOREIGN KEY (tenant_id, predecessor_task_id) REFERENCES tasks(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, successor_task_id) REFERENCES tasks(tenant_id, id) ON DELETE CASCADE,
  CHECK (predecessor_task_id <> successor_task_id)
);
CREATE INDEX idx_task_deps_succ ON task_dependencies (tenant_id, successor_task_id);

-- Даалгавар чиглэсэн бай: ганц ажилтан (PERSON), бүтэн алба/нэгж (ORG_UNIT), хороо/бүлэг (WORKING_GROUP)
CREATE TABLE task_targets (
  id                       UUID PRIMARY KEY,
  tenant_id                UUID NOT NULL,
  task_id                  UUID NOT NULL,
  target_type              task_target_type NOT NULL,
  target_membership_id     UUID NULL,                     -- PERSON
  target_position_id       UUID NULL,                     -- PERSON (optional specific position)
  target_org_unit_id       UUID NULL,                     -- ORG_UNIT (head_position_id шийднэ)
  target_working_group_id  UUID NULL,                     -- WORKING_GROUP (chair_id шийднэ)
  forwarded_from_target_id UUID NULL,                     -- FORWARD_TO_SUBUNIT үед эх target
  decider_membership_id    UUID NULL,                     -- шийдвэр гаргах эрх бүхий удирдлага/дарга/ахлагч
  status                   task_status NOT NULL DEFAULT 'DRAFT',
  distribution_mode        task_distribution_mode NULL,   -- батлах үед сонгосон хуваарилалт
  requested_hours          NUMERIC(6,2) NULL CHECK (requested_hours IS NULL OR requested_hours > 0),
  effective_due_at         TIMESTAMPTZ NOT NULL,
  effective_priority       task_priority NOT NULL,
  distributed_at           TIMESTAMPTZ NULL,
  version                  INT NOT NULL DEFAULT 1,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, task_id) REFERENCES tasks(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, target_membership_id) REFERENCES tenant_memberships(tenant_id, id),
  FOREIGN KEY (tenant_id, target_org_unit_id) REFERENCES org_units(tenant_id, id),
  FOREIGN KEY (tenant_id, forwarded_from_target_id) REFERENCES task_targets(tenant_id, id),
  CHECK (
    (target_type = 'PERSON'        AND target_membership_id IS NOT NULL AND target_org_unit_id IS NULL AND target_working_group_id IS NULL) OR
    (target_type = 'ORG_UNIT'      AND target_org_unit_id IS NOT NULL AND target_membership_id IS NULL AND target_working_group_id IS NULL) OR
    (target_type = 'WORKING_GROUP' AND target_working_group_id IS NOT NULL AND target_membership_id IS NULL AND target_org_unit_id IS NULL)
  )
);
CREATE INDEX idx_task_targets_decider ON task_targets (tenant_id, decider_membership_id, status);

-- Батлагдаж ХУВААРИЛАГДСАН ажилтан бүрийн гүйцэтгэлийн мөр (SR-14: ORG_UNIT/WORKING_GROUP батлахаас өмнө үүсэхгүй!)
CREATE TABLE task_assignees (
  id                       UUID PRIMARY KEY,
  tenant_id                UUID NOT NULL,
  task_id                  UUID NOT NULL,
  task_target_id           UUID NOT NULL,                 -- аль target-аас хуваарилагдсан
  assignee_membership_id   UUID NOT NULL,
  target_position_id       UUID NULL,
  status                   task_status NOT NULL DEFAULT 'DRAFT',
  allocated_hours          NUMERIC(6,2) NULL CHECK (allocated_hours IS NULL OR allocated_hours > 0),
  logged_hours_total       NUMERIC(7,2) NOT NULL DEFAULT 0 CHECK (logged_hours_total >= 0),
  progress_pct             SMALLINT NOT NULL DEFAULT 0 CHECK (progress_pct BETWEEN 0 AND 100),
  effective_due_at         TIMESTAMPTZ NOT NULL,          -- updated if counter-proposal accepted
  effective_priority       task_priority NOT NULL,
  blocked_reason           TEXT NULL,
  started_at               TIMESTAMPTZ NULL,
  submitted_review_at      TIMESTAMPTZ NULL,
  completed_at             TIMESTAMPTZ NULL,
  assigned_unit_id         UUID NULL,                      -- PRD S07: тухайн үеийн нэгж (тайлангийн snapshot)
  version                  INT NOT NULL DEFAULT 1,
  UNIQUE (tenant_id, id),
  UNIQUE (task_id, assignee_membership_id),
  FOREIGN KEY (tenant_id, task_id) REFERENCES tasks(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, task_target_id) REFERENCES task_targets(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, assignee_membership_id) REFERENCES tenant_memberships(tenant_id, id)
);
CREATE INDEX idx_task_assignees_member ON task_assignees (tenant_id, assignee_membership_id, status, effective_due_at);

CREATE TABLE task_watchers (
  tenant_id       UUID NOT NULL,
  task_id         UUID NOT NULL,
  membership_id   UUID NOT NULL,
  PRIMARY KEY (tenant_id, task_id, membership_id),
  FOREIGN KEY (tenant_id, task_id) REFERENCES tasks(tenant_id, id) ON DELETE CASCADE
);

ALTER TABLE tasks ADD COLUMN estimate_basis TEXT;
ALTER TABLE tasks ADD COLUMN expected_result TEXT;
ALTER TABLE task_assignees ADD COLUMN transferred_at TIMESTAMPTZ;

ALTER TABLE task_targets ADD FOREIGN KEY (tenant_id,target_position_id)
  REFERENCES positions(tenant_id,id);
ALTER TABLE task_assignees ADD FOREIGN KEY (tenant_id,target_position_id)
  REFERENCES positions(tenant_id,id);

CREATE TABLE task_checklists (
  id          UUID PRIMARY KEY,
  tenant_id   UUID NOT NULL,
  task_id     UUID NOT NULL,
  title       VARCHAR(250) NOT NULL,
  is_done     BOOLEAN NOT NULL DEFAULT false,
  done_by     UUID NULL,
  done_at     TIMESTAMPTZ NULL,
  sort_order  INT NOT NULL DEFAULT 0,
  FOREIGN KEY (tenant_id, task_id) REFERENCES tasks(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE task_comments (
  id             UUID PRIMARY KEY,
  tenant_id      UUID NOT NULL,
  task_id        UUID NOT NULL,
  author_id      UUID NOT NULL,
  parent_id      UUID NULL REFERENCES task_comments(id),
  body           TEXT NOT NULL,
  is_internal    BOOLEAN NOT NULL DEFAULT false,          -- e.g. manager-only approval note
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NULL,
  deleted_at     TIMESTAMPTZ NULL,
  FOREIGN KEY (tenant_id, task_id) REFERENCES tasks(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE task_attachments (
  id              UUID PRIMARY KEY,
  tenant_id       UUID NOT NULL,
  task_id         UUID NOT NULL,
  uploaded_by     UUID NOT NULL,
  file_name       VARCHAR(255) NOT NULL,
  mime_type       VARCHAR(120) NOT NULL,
  size_bytes      BIGINT NOT NULL CHECK (size_bytes > 0),
  storage_key     TEXT NOT NULL,                          -- S3 object key (never public URL)
  sha256_hex      CHAR(64) NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, task_id) REFERENCES tasks(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE task_time_logs (
  id                UUID PRIMARY KEY,
  tenant_id         UUID NOT NULL,
  task_assignee_id  UUID NOT NULL,
  membership_id     UUID NOT NULL,
  work_date         DATE NOT NULL,
  hours             NUMERIC(5,2) NOT NULL CHECK (hours > 0 AND hours <= 24),
  review_state TEXT NOT NULL DEFAULT 'PENDING' CHECK (review_state IN ('PENDING','APPROVED','RETURNED')),
  reviewed_by UUID,
  review_reason TEXT,
  CHECK (review_state <> 'RETURNED' OR NULLIF(trim(review_reason),'') IS NOT NULL),
  CHECK (review_state = 'PENDING' OR reviewed_by IS NOT NULL),
  FOREIGN KEY (tenant_id,reviewed_by) REFERENCES tenant_memberships(tenant_id,id),
  note              TEXT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, task_assignee_id) REFERENCES task_assignees(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE task_status_history (
  id                UUID PRIMARY KEY,
  tenant_id         UUID NOT NULL,
  task_assignee_id  UUID NOT NULL,
  from_status       task_status NULL,
  to_status         task_status NOT NULL,
  changed_by        UUID NOT NULL,
  reason            TEXT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, task_assignee_id) REFERENCES task_assignees(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE approval_requests (
  id                          UUID PRIMARY KEY,
  tenant_id                   UUID NOT NULL,
  task_target_id UUID NULL,
  subject_kind TEXT NOT NULL CHECK (subject_kind IN ('TASK','ACTIVITY','GROUP')),
  CHECK ((subject_kind = 'TASK') = (task_target_id IS NOT NULL)),
  UNIQUE (tenant_id,id,subject_kind),
  policy_version_id           UUID NOT NULL,
  matched_rule_code           VARCHAR(80) NOT NULL,
  decision_mode               VARCHAR(40) NOT NULL CHECK (decision_mode IN ('AUTO_APPROVE', 'AUTO_APPROVE_WITH_NOTIFY', 'REQUIRE_APPROVAL')),
  overload_guard              VARCHAR(30) NOT NULL DEFAULT 'REQUIRE_REASON',
  status                      approval_request_status NOT NULL DEFAULT 'PENDING',
  submitted_by                UUID NOT NULL,
  submitted_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at                 TIMESTAMPTZ NULL,
  workload_snapshot_on_submit JSONB NOT NULL,
  version                     INT NOT NULL DEFAULT 1,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, task_target_id) REFERENCES task_targets(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, policy_version_id) REFERENCES approval_policy_versions(tenant_id, id)
);

CREATE TABLE approval_steps (
  id                      UUID PRIMARY KEY,
  tenant_id               UUID NOT NULL,
  approval_request_id     UUID NOT NULL,
  step_order              SMALLINT NOT NULL,
  approver_strategy       VARCHAR(50) NOT NULL,
  approver_membership_id  UUID NOT NULL,                  -- effective approver (incl. delegation)
  original_approver_id    UUID NULL,                      -- set when delegated/escalated
  allowed_actions         JSONB NOT NULL,
  status                  approval_step_status NOT NULL DEFAULT 'WAITING',
  sla_due_at              TIMESTAMPTZ NULL,
  reminded_at             TIMESTAMPTZ NULL,
  escalation_count        SMALLINT NOT NULL DEFAULT 0,
  on_sla_breach           VARCHAR(40) NOT NULL DEFAULT 'NOTIFY_ONLY' CHECK (on_sla_breach IN ('NOTIFY_ONLY', 'ESCALATE', 'AUTO_REJECT')),
  decided_at              TIMESTAMPTZ NULL,
  version                 INT NOT NULL DEFAULT 1,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, approval_request_id) REFERENCES approval_requests(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, approver_membership_id) REFERENCES tenant_memberships(tenant_id, id)
);
CREATE INDEX idx_approval_inbox ON approval_steps (tenant_id, approver_membership_id, status, sla_due_at)
  WHERE status = 'PENDING';

CREATE TABLE approval_actions (
  id                      UUID PRIMARY KEY,
  tenant_id               UUID NOT NULL,
  approval_request_id     UUID NOT NULL,
  approval_step_id        UUID NULL,
  action_type             approval_action_type NOT NULL,
  actor_membership_id     UUID NOT NULL,
  acted_on_behalf_of_id   UUID NULL,                      -- delegation audit
  reason                  TEXT NULL,
  workload_snapshot_json  JSONB NULL,                     -- fresh calculation at decision instant
  metadata_json           JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, approval_request_id) REFERENCES approval_requests(tenant_id, id)
);

CREATE TABLE counter_proposals (
  id                       UUID PRIMARY KEY,
  tenant_id                UUID NOT NULL,
  approval_request_id      UUID NOT NULL,
  approval_step_id         UUID NOT NULL,
  proposed_by              UUID NOT NULL,
  proposed_due_at          TIMESTAMPTZ NULL,
  proposed_hours           NUMERIC(6,2) NULL CHECK (proposed_hours IS NULL OR proposed_hours > 0),
  proposed_priority        task_priority NULL,
  rationale                TEXT NOT NULL,
  status                   VARCHAR(20) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'ACCEPTED', 'REJECTED', 'WITHDRAWN')),
  responded_by             UUID NULL,
  responded_at             TIMESTAMPTZ NULL,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, approval_request_id) REFERENCES approval_requests(tenant_id, id)
);
```

### 4.5 Workload, Calendar & Base Duties

```sql
CREATE TABLE work_calendars (
  id              UUID PRIMARY KEY,
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name            VARCHAR(120) NOT NULL,
  workdays_mask   SMALLINT NOT NULL DEFAULT 31,           -- bitmask Mon=1..Sun=64 (31 = Mon–Fri)
  work_start_time TIME NOT NULL DEFAULT '09:00',
  work_end_time   TIME NOT NULL DEFAULT '18:00',
  hours_per_day   NUMERIC(4,2) NOT NULL DEFAULT 8.00,
  is_default      BOOLEAN NOT NULL DEFAULT false,
  UNIQUE (tenant_id, id)
);

CREATE TABLE calendar_holidays (
  id           UUID PRIMARY KEY,
  tenant_id    UUID NOT NULL,
  calendar_id  UUID NOT NULL,
  holiday_date DATE NOT NULL,
  name         VARCHAR(150) NOT NULL,
  hours_off    NUMERIC(4,2) NOT NULL DEFAULT 8.00,
  UNIQUE (calendar_id, holiday_date),
  FOREIGN KEY (tenant_id, calendar_id) REFERENCES work_calendars(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE employee_work_profiles (
  tenant_id             UUID NOT NULL,
  membership_id         UUID NOT NULL,
  calendar_id           UUID NOT NULL,
  weekly_contract_hours NUMERIC(5,2) NOT NULL DEFAULT 40.00 CHECK (weekly_contract_hours > 0 AND weekly_contract_hours <= 80),
  max_concurrent_tasks  SMALLINT NULL CHECK (max_concurrent_tasks IS NULL OR max_concurrent_tasks BETWEEN 1 AND 50),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, membership_id),
  FOREIGN KEY (tenant_id, membership_id) REFERENCES tenant_memberships(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, calendar_id) REFERENCES work_calendars(tenant_id, id)
);

CREATE TABLE work_intervals (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  membership_id UUID NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('WORK','TEACHING','PREP','MEETING','OTHER')), -- LEAVE, HOLIDAY нь employee_leaves, calendar_holidays-д (дабхар эх сурвалжгүй)
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL CHECK (ends_at > starts_at),
  source_ref TEXT NOT NULL,
  confirmed_by UUID,
  confirmed_at TIMESTAMPTZ,
  CHECK ((confirmed_by IS NULL) = (confirmed_at IS NULL)),
  UNIQUE (tenant_id,membership_id,source_ref,starts_at),
  FOREIGN KEY (tenant_id,membership_id) REFERENCES tenant_memberships(tenant_id,id),
  FOREIGN KEY (tenant_id,confirmed_by) REFERENCES tenant_memberships(tenant_id,id)
);

-- Долоо хоногийн дүнг тулгахад хэрэглэнэ. Интервал дээр дахин нэмэхгүй.
CREATE TABLE employee_base_duties (
  id              UUID PRIMARY KEY,
  tenant_id       UUID NOT NULL,
  membership_id   UUID NOT NULL,
  title           VARCHAR(200) NOT NULL,                  -- жнь: "Програмчлалын үндэс лекц/лаб"
  duty_type       VARCHAR(40) NOT NULL,                   -- 'TEACHING', 'COMMITTEE', 'ADMIN_ROUTINE', 'OTHER'
  hours_per_week  NUMERIC(5,2) NOT NULL CHECK (hours_per_week > 0),
  effective_from  DATE NOT NULL,
  effective_to    DATE NULL,
  notes           TEXT NULL,
  FOREIGN KEY (tenant_id, membership_id) REFERENCES tenant_memberships(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE employee_leaves (
  id              UUID PRIMARY KEY,
  tenant_id       UUID NOT NULL,
  membership_id   UUID NOT NULL,
  leave_type      VARCHAR(40) NOT NULL,                   -- 'VACATION', 'SICK', 'BUSINESS_TRIP', 'UNPAID'
  start_date      DATE NOT NULL,
  end_date        DATE NOT NULL,
  hours_per_day   NUMERIC(4,2) NULL,                      -- NULL = full working day
  status          leave_status NOT NULL DEFAULT 'APPROVED',
  approved_by     UUID NULL,
  note            TEXT NULL,
  FOREIGN KEY (tenant_id, membership_id) REFERENCES tenant_memberships(tenant_id, id) ON DELETE CASCADE,
  CHECK (end_date >= start_date)
);
CREATE INDEX idx_leaves_range ON employee_leaves (tenant_id, membership_id, start_date, end_date)
  WHERE status = 'APPROVED';

CREATE TABLE workload_snapshots (
  tenant_id            UUID NOT NULL,
  membership_id        UUID NOT NULL,
  period_start         DATE NOT NULL,                     -- ISO week Monday
  period_end           DATE NOT NULL,
  capacity_hours       NUMERIC(6,2) NOT NULL,
  active_hours_raw     NUMERIC(6,2) NOT NULL,
  active_hours_weighted NUMERIC(6,2) NOT NULL,
  reserved_hours_weighted NUMERIC(6,2) NOT NULL,
  active_task_count    SMALLINT NOT NULL,
  reserved_task_count  SMALLINT NOT NULL,
  active_pct           NUMERIC(6,2) NULL,                 -- NULL when NO_CAPACITY
  reserved_pct         NUMERIC(6,2) NULL,
  band                 workload_band NOT NULL,
  breakdown_json       JSONB NOT NULL,                    -- per-task contribution details
  computed_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, membership_id, period_start),
  FOREIGN KEY (tenant_id, membership_id) REFERENCES tenant_memberships(tenant_id, id) ON DELETE CASCADE
);
```

### 4.5b School Activities, Meetings, Committees, Rooms & Announcements

> *PostgreSQL extension шаардлага:* Өрөөний давхцлыг DB түвшинд хатуу хамгаалахын тулд `CREATE EXTENSION IF NOT EXISTS btree_gist;` идэвхжүүлнэ.

```sql
CREATE TABLE rooms_resources (
  id             UUID PRIMARY KEY,
  tenant_id      UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name           VARCHAR(150) NOT NULL,                   -- жнь: "Хурлын заал 301", "Зөөврийн проектор #2"
  resource_type  VARCHAR(40) NOT NULL,                    -- 'ROOM', 'HALL', 'LAB', 'EQUIPMENT'
  location       VARCHAR(200) NULL,
  capacity       INT NULL CHECK (capacity IS NULL OR capacity > 0),
  equipment_tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_active      BOOLEAN NOT NULL DEFAULT true,
  UNIQUE (tenant_id, id)
);

CREATE TABLE working_groups (
  id                    UUID PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name                  VARCHAR(200) NOT NULL,            -- жнь: "Ёс зүйн хороо" эсвэл "ЭШ хурал зохион байгуулах баг"
  body_category         group_category NOT NULL DEFAULT 'AD_HOC_TASK_FORCE',
  lifespan_type         group_lifespan NOT NULL DEFAULT 'TEMPORARY',
  is_independent        BOOLEAN NOT NULL DEFAULT false,   -- true = Ёс зүйн хороо (parent=NULL, no DIRECTIVE, no OVERRIDE, SR-15)
  privacy_level         group_privacy_level NOT NULL DEFAULT 'PUBLIC_LIST', -- ETHICS_COMMITTEE → RESTRICTED_MEMBERS
  parent_org_unit_id    UUID NULL,
  charter_ref_no        VARCHAR(80) NULL,                 -- байгуулсан тушаал/шийдвэрийн дугаар
  charter_attachment_id UUID NULL,                        -- тушаал/журмын PDF
  purpose               TEXT NULL,
  chair_id              UUID NOT NULL,
  secretary_id          UUID NULL,
  start_date            DATE NOT NULL DEFAULT CURRENT_DATE,
  end_date              DATE NULL,
  status                VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'EXPIRED', 'COMPLETED', 'ARCHIVED')),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, chair_id) REFERENCES tenant_memberships(tenant_id, id),
  FOREIGN KEY (tenant_id, parent_org_unit_id) REFERENCES org_units(tenant_id, id),
  CHECK (lifespan_type <> 'TEMPORARY' OR end_date IS NOT NULL),
  CHECK (end_date IS NULL OR end_date >= start_date),
  -- Хараат бус хороо (SR-15): аль ч алба нэгжид харьяалагдахгүй, байнгын, хаалттай нууцлалтай!
  CHECK (NOT is_independent OR (parent_org_unit_id IS NULL AND lifespan_type = 'PERMANENT' AND privacy_level = 'RESTRICTED_MEMBERS'))
);

ALTER TABLE task_targets
  ADD CONSTRAINT fk_task_targets_working_group
  FOREIGN KEY (tenant_id, target_working_group_id) REFERENCES working_groups(tenant_id, id);

ALTER TABLE working_groups ADD COLUMN archived_at TIMESTAMPTZ;
ALTER TABLE tenant_settings ADD COLUMN org_version BIGINT NOT NULL DEFAULT 1;

CREATE TABLE group_links (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  group_a UUID NOT NULL,
  group_b UUID NOT NULL,
  valid_from DATE NOT NULL,
  valid_to DATE,
  CHECK (group_a < group_b),
  CHECK (valid_to IS NULL OR valid_from < valid_to),
  UNIQUE (tenant_id, group_a, group_b, valid_from),
  FOREIGN KEY (tenant_id, group_a) REFERENCES working_groups(tenant_id, id),
  FOREIGN KEY (tenant_id, group_b) REFERENCES working_groups(tenant_id, id)
);

CREATE TABLE working_group_members (
  tenant_id          UUID NOT NULL,
  working_group_id   UUID NOT NULL,
  membership_id      UUID NOT NULL,
  group_role         VARCHAR(30) NOT NULL DEFAULT 'MEMBER', -- 'CHAIR', 'SECRETARY', 'MEMBER'
  membership_origin  task_assignment_kind NOT NULL DEFAULT 'REQUEST', -- DIRECTIVE (заавал) vs REQUEST (татгалзаж болно)
  weekly_hours       NUMERIC(4,2) NOT NULL DEFAULT 0 CHECK (weekly_hours >= 0),
  effective_from     DATE NOT NULL DEFAULT CURRENT_DATE,
  effective_to       DATE NULL,
  approval_status    participant_approval_status NOT NULL DEFAULT 'PENDING_APPROVAL',
  approval_req_id UUID NOT NULL UNIQUE,
  subject_kind TEXT GENERATED ALWAYS AS ('GROUP'::text) STORED,
  FOREIGN KEY (tenant_id,approval_req_id,subject_kind)
    REFERENCES approval_requests(tenant_id,id,subject_kind),
  joined_at          TIMESTAMPTZ NULL,
  PRIMARY KEY (tenant_id, working_group_id, membership_id, effective_from),
  FOREIGN KEY (tenant_id, working_group_id) REFERENCES working_groups(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, membership_id) REFERENCES tenant_memberships(tenant_id, id)
);

CREATE TABLE school_activities (
  id                     UUID PRIMARY KEY,
  tenant_id              UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  activity_code          VARCHAR(30) NOT NULL,            -- e.g. 'MTG-2026-0018'
  activity_type          activity_type NOT NULL,
  title                  VARCHAR(250) NOT NULL,
  description            TEXT NULL,
  agenda_json            JSONB NOT NULL DEFAULT '[]'::jsonb,
  organizer_id           UUID NOT NULL,
  org_unit_id            UUID NULL,
  working_group_id       UUID NULL,
  room_id                UUID NULL,
  online_meeting_url     TEXT NULL,
  start_at               TIMESTAMPTZ NOT NULL,
  end_at                 TIMESTAMPTZ NOT NULL,
  status                 activity_status NOT NULL DEFAULT 'SCHEDULED',
  counts_toward_workload BOOLEAN NOT NULL DEFAULT true,
  is_school_wide         BOOLEAN NOT NULL DEFAULT false,
  is_private             BOOLEAN NOT NULL DEFAULT false,
  version                INT NOT NULL DEFAULT 1,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, activity_code),
  FOREIGN KEY (tenant_id, organizer_id) REFERENCES tenant_memberships(tenant_id, id),
  FOREIGN KEY (tenant_id, room_id) REFERENCES rooms_resources(tenant_id, id),
  FOREIGN KEY (tenant_id, working_group_id) REFERENCES working_groups(tenant_id, id),
  CHECK (end_at > start_at),
  -- Өрөө/танхим давхцахаас DB түвшинд хатуу хамгаална:
  EXCLUDE USING gist (
    tenant_id WITH =,
    room_id WITH =,
    tstzrange(start_at, end_at, '[)') WITH &&
  ) WHERE (room_id IS NOT NULL AND status IN ('SCHEDULED', 'IN_PROGRESS'))
);
CREATE INDEX idx_activities_range ON school_activities (tenant_id, start_at, end_at);

CREATE TABLE activity_participants (
  id                UUID PRIMARY KEY,
  tenant_id         UUID NOT NULL,
  activity_id       UUID NOT NULL,
  membership_id     UUID NOT NULL,
  participant_role  VARCHAR(40) NOT NULL DEFAULT 'ATTENDEE', -- 'HOST', 'SECRETARY', 'SPEAKER', 'CHAIR', 'JUDGE', 'DUTY', 'ATTENDEE'
  approval_status   participant_approval_status NOT NULL DEFAULT 'PENDING_APPROVAL', -- SR-14!
  approval_req_id UUID NOT NULL UNIQUE,
  subject_kind TEXT GENERATED ALWAYS AS ('ACTIVITY'::text) STORED,
  FOREIGN KEY (tenant_id,approval_req_id,subject_kind)
    REFERENCES approval_requests(tenant_id,id,subject_kind),
  rsvp_status       rsvp_status NOT NULL DEFAULT 'PENDING',
  attendance_status attendance_status NOT NULL DEFAULT 'UNMARKED',
  workload_minutes  INT NOT NULL DEFAULT 0 CHECK (workload_minutes >= 0),
  UNIQUE (activity_id, membership_id),
  FOREIGN KEY (tenant_id, activity_id) REFERENCES school_activities(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, membership_id) REFERENCES tenant_memberships(tenant_id, id)
);

CREATE TABLE meeting_minutes (
  id              UUID PRIMARY KEY,
  tenant_id       UUID NOT NULL,
  activity_id     UUID NOT NULL UNIQUE,
  recorded_by     UUID NOT NULL,
  summary         TEXT NOT NULL,
  decisions_json  JSONB NOT NULL DEFAULT '[]'::jsonb,
  status          VARCHAR(20) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'FINALIZED')),
  finalized_at    TIMESTAMPTZ NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, activity_id) REFERENCES school_activities(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE meeting_action_items (
  id                 UUID PRIMARY KEY,
  tenant_id          UUID NOT NULL,
  meeting_minutes_id UUID NOT NULL,
  description        TEXT NOT NULL,
  proposed_assignee  UUID NOT NULL,
  due_at             TIMESTAMPTZ NOT NULL,
  estimated_hours    NUMERIC(6,2) NULL,
  spawned_task_id    UUID NULL,                            -- tasks.id (PENDING_APPROVAL хаалгаар орно!)
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, meeting_minutes_id) REFERENCES meeting_minutes(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, spawned_task_id) REFERENCES tasks(tenant_id, id)
);

CREATE TABLE peer_observations (
  id                UUID PRIMARY KEY,
  tenant_id         UUID NOT NULL,
  activity_id       UUID NOT NULL,                         -- OPEN_LESSON
  teacher_id        UUID NOT NULL,
  observer_id       UUID NOT NULL,
  rubric_scores     JSONB NOT NULL DEFAULT '{}'::jsonb,
  strengths         TEXT NULL,
  suggestions       TEXT NULL,
  is_shared_with_mgr BOOLEAN NOT NULL DEFAULT false,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, activity_id) REFERENCES school_activities(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE announcements (
  id             UUID PRIMARY KEY,
  tenant_id      UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  author_id      UUID NOT NULL,
  target_unit_id UUID NULL,                                -- NULL = нийт сургууль
  title          VARCHAR(250) NOT NULL,
  body           TEXT NOT NULL,
  require_ack    BOOLEAN NOT NULL DEFAULT false,           -- "Уншиж танилцлаа" хяналт
  is_pinned      BOOLEAN NOT NULL DEFAULT false,
  publish_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at     TIMESTAMPTZ NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

CREATE TABLE announcement_reads (
  tenant_id       UUID NOT NULL,
  announcement_id UUID NOT NULL,
  membership_id   UUID NOT NULL,
  read_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  acknowledged_at TIMESTAMPTZ NULL,
  PRIMARY KEY (tenant_id, announcement_id, membership_id),
  FOREIGN KEY (tenant_id, announcement_id) REFERENCES announcements(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE polls (
  id            UUID PRIMARY KEY,
  tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  author_id     UUID NOT NULL,
  target_unit_id UUID NULL,
  question      VARCHAR(300) NOT NULL,
  multi_select  BOOLEAN NOT NULL DEFAULT false,
  is_anonymous  BOOLEAN NOT NULL DEFAULT false,
  closes_at     TIMESTAMPTZ NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id)
);

CREATE TABLE poll_options (
  id         UUID PRIMARY KEY,
  tenant_id  UUID NOT NULL,
  poll_id    UUID NOT NULL,
  label      VARCHAR(200) NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, poll_id) REFERENCES polls(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE poll_votes (
  tenant_id     UUID NOT NULL,
  poll_id       UUID NOT NULL,
  option_id     UUID NOT NULL,
  membership_id UUID NOT NULL,
  voted_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, poll_id, option_id, membership_id),
  FOREIGN KEY (tenant_id, poll_id) REFERENCES polls(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, option_id) REFERENCES poll_options(tenant_id, id) ON DELETE CASCADE
);

-- ============================================================
-- Хараат бус Ёс зүйн хорооны тусгаарлагдсан хүснэгтүүд (SR-15)
-- RLS нь OWNER/ADMIN/EXECUTIVE/OBSERVER-т ХААЛТТАЙ: зөвхөн
-- active, non-recused хорооны гишүүдэд л уншигдана!
-- ============================================================
CREATE TABLE ethics_cases (
  id                       UUID PRIMARY KEY,
  tenant_id                UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  case_code                VARCHAR(30) NOT NULL,          -- жнь: 'ETH-2026-0007'
  working_group_id         UUID NOT NULL,                 -- is_independent = true хороо
  is_anonymous             BOOLEAN NOT NULL DEFAULT false,
  reporter_membership_id   UUID NULL,                     -- ANONYMOUS үед ЗААВАЛ NULL (IP/UA/req_id хадгалахгүй!)
  receipt_code_hash        CHAR(64) NULL,                 -- SHA-256 hash of anonymous tracking code
  subject_membership_id    UUID NULL,                     -- ашиг сонирхлын зөрчил (recusal) шалгахад
  category                 VARCHAR(60) NOT NULL,          -- 'ETHICS_VIOLATION', 'HARASSMENT', 'CONFLICT_OF_INTEREST', 'APPEAL', 'OTHER'
  title                    VARCHAR(250) NOT NULL,
  description_enc          BYTEA NOT NULL,                -- AES-256-GCM encrypted body
  status                   ethics_case_status NOT NULL DEFAULT 'SUBMITTED',
  resolution_summary_enc   BYTEA NULL,
  decided_at               TIMESTAMPTZ NULL,
  closed_at                TIMESTAMPTZ NULL,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  UNIQUE (tenant_id, case_code),
  FOREIGN KEY (tenant_id, working_group_id) REFERENCES working_groups(tenant_id, id),
  CHECK (
    (is_anonymous = true  AND reporter_membership_id IS NULL AND receipt_code_hash IS NOT NULL) OR
    (is_anonymous = false AND reporter_membership_id IS NOT NULL)
  )
);

CREATE TABLE ethics_case_recusals (
  tenant_id        UUID NOT NULL,
  ethics_case_id   UUID NOT NULL,
  membership_id    UUID NOT NULL,
  reason           VARCHAR(120) NOT NULL,                 -- 'NAMED_SUBJECT', 'SELF_DECLARED_CONFLICT'
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, ethics_case_id, membership_id),
  FOREIGN KEY (tenant_id, ethics_case_id) REFERENCES ethics_cases(tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE ethics_case_messages (
  id               UUID PRIMARY KEY,
  tenant_id        UUID NOT NULL,
  ethics_case_id   UUID NOT NULL,
  sender_kind      VARCHAR(20) NOT NULL,                  -- 'REPORTER', 'COMMITTEE_MEMBER'
  sender_member_id UUID NULL,                             -- anonymous reporter үед NULL
  body_enc         BYTEA NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, ethics_case_id) REFERENCES ethics_cases(tenant_id, id) ON DELETE CASCADE
);

-- Тусдаа append-only аудит лог (үндсэн audit_logs-аас тусгаарлаж OWNER/ADMIN/EXECUTIVE-ээс нууна!)
CREATE TABLE ethics_audit_logs (
  id               UUID PRIMARY KEY,
  tenant_id        UUID NOT NULL,
  ethics_case_id   UUID NOT NULL,
  actor_member_id  UUID NULL,                             -- anonymous reporter action бол NULL
  action           VARCHAR(80) NOT NULL,
  metadata_json    JSONB NOT NULL DEFAULT '{}'::jsonb,    -- IP / User-Agent хэзээ ч бичихгүй!
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
```

### 4.6 Notifications, Outbox, Idempotency & Audit Log

```sql
CREATE TABLE notifications (
  id             UUID PRIMARY KEY,
  tenant_id      UUID NOT NULL,
  recipient_id   UUID NOT NULL,
  event_type     VARCHAR(80) NOT NULL,
  title          VARCHAR(200) NOT NULL,
  body           TEXT NOT NULL,
  entity_type    VARCHAR(40) NULL,
  entity_id      UUID NULL,
  is_read        BOOLEAN NOT NULL DEFAULT false,
  read_at        TIMESTAMPTZ NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, recipient_id) REFERENCES tenant_memberships(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_notif_unread ON notifications (tenant_id, recipient_id, created_at DESC) WHERE is_read = false;

CREATE TABLE outbox_events (
  id             UUID PRIMARY KEY,
  tenant_id      UUID NOT NULL,
  event_type     VARCHAR(80) NOT NULL,
  aggregate_type VARCHAR(40) NOT NULL,
  aggregate_id   UUID NOT NULL,
  payload        JSONB NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at   TIMESTAMPTZ NULL,
  retry_count    SMALLINT NOT NULL DEFAULT 0
);
CREATE INDEX idx_outbox_unpub ON outbox_events (created_at) WHERE published_at IS NULL;

CREATE TABLE idempotency_keys (
  tenant_id      UUID NOT NULL,
  membership_id  UUID NOT NULL,
  key            VARCHAR(128) NOT NULL,
  request_hash   CHAR(64) NOT NULL,
  response_code  SMALLINT NOT NULL,
  response_body  JSONB NOT NULL,
  expires_at     TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (tenant_id, membership_id, key)
);

-- Partitioned Append-Only Audit Log (сараар partition хийнэ)
CREATE TABLE audit_logs (
  id             UUID NOT NULL,
  tenant_id      UUID NOT NULL,
  actor_id       UUID NULL,                               -- NULL = system/SLA worker
  actor_role     VARCHAR(50) NULL,
  action         VARCHAR(100) NOT NULL,                   -- жнь: 'approval.override_approve', 'policy.published'
  entity_type    VARCHAR(50) NOT NULL,
  entity_id      UUID NOT NULL,
  before_json    JSONB NULL,
  after_json     JSONB NULL,
  reason         TEXT NULL,
  ip_address     INET NULL,
  request_id     UUID NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (created_at, id)
) PARTITION BY RANGE (created_at);
```

---

## 5. PostgreSQL Row-Level Security (RLS) Загвар

Бүх tenant-scoped хүснэгт дээр migration бүр дараах макро/template-ийг заавал идэвхжүүлнэ:

```sql
ALTER TABLE tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE tasks FORCE ROW LEVEL SECURITY;

CREATE POLICY tasks_tenant_isolation ON tasks
  USING (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.current_tenant_id', true), '')::uuid);
```

> [!IMPORTANT]
> `NULLIF(..., '')` хэрэглэснээр хэрэв хөгжүүлэгч `app.current_tenant_id`-г тохируулахаа мартвал **бүх өгөгдөл биш `0` мөр буцаж (fail-closed!)** мэдээлэл алдагдахаас хамгаална. Мөн `audit_logs` дээр application role-оос `UPDATE`, `DELETE` эрхийг `REVOKE` хийнэ.

---

## 6. Migration ба Seed стратеги

- Migration хэрэгсэл: timestamp дараалалтай raw SQL (`0001_init.sql`, `0002_rls.sql`, ...): expand-and-contract зарчмаар **zero-downtime** өөрчлөлт хийнэ.
- Seed:
  1. `permissions`, built-in `roles`, `role_permissions`
  2. ШМТК-ийн ганц бүртгэл, тохиргоо, нэг идэвхтэй батлах дүрмийн хувилбар. Идэвхтэй хувилбарын дугаарыг шийдвэр бүрд хадгална.
  3. Анхны админд нэг удаагийн урилга олгоно. Туршилтад л зохиомол хүмүүс, нэгж нэмнэ. Дахин ажиллуулахад давхар бүртгэл үүсгэхгүй.
- CI шалгалт: шинэ хүснэгт нэмэгдэх бүрд RLS идэвхжүүлээгүй эсэхийг шалгах автоматажсан SQL тест ажиллана.

## ШМТК-ийн бүртгэлийн бүрэн бүтэн байдал

Урилга, гишүүнчлэлийн мөрийг хүсэлттэй нь нэг гүйлгээгээр үүсгэнэ. Шийдвэрийн эх нь approval_requests. Оролцогчийн төлөвийг нэг гүйлгээнд шинэчилнэ. work_intervals-д сургуулийн хүрээ, харьяаллын хамгаалалт үйлчилнэ. Баталгаажсан интервалыг засахад баталгааг хүчингүй болгоно. Цаг болон даалгаврын засварын өмнөх ба дараах утга, огноо, шийдвэр гаргагч, тухайн үеийн нэгжийг audit_logs-д хадгална.

## Бүтцийн өөрчлөлт · S10

Бүтцийн бичилт бүрд tenant_settings мөрийг түгжиж org_version шалгана. Хоёр бүлгийн ID-г өсөх дарааллаар хадгална. Нэг хосын [valid_from, valid_to) интервал давхардвал буцаана. Гишүүнчлэл, шууд удирдлага, бүлгийн холбооны давхардлыг багцын эцсийн байдлаар шалгана. Хадгалалт, эрхийн шинэчлэлт, аудит ба хувилбарын өсөлт нэг гүйлгээ байна. group_links нь бусад нэгжтэй ижил хандалтын хамгаалалттай.

## Анхны migration-д заавал шалгах зүйл

- Бүтэц болон бүлэг хамтдаа эхний шатанд орно. working_groups үүссэний дараа task_targets-ийн бүлгийн гадаад түлхүүрийг нэмнэ. Дараагийн шатны модуль руу заах холбоосыг холбогдох хүснэгттэй хамт үүсгэнэ.
- membership_invites-д нэг л хүчинтэй урилга үлдээнэ. Дахин урихдаа өмнөхийг цуцална. Нэг удаагийн хэрэглээг гүйлгээнд түгжиж, хугацаа, ашиглалт, хүчингүй эсэхийг шалгана.
- Шилжүүлсэн хуваарилалтыг ARCHIVED болгож transferred_at тэмдэглэнэ. Бодит цагийг эх мөр дээр хадгалж, шинэ хүнд үлдэгдлийг өгнө. Өмнөх гүйцэтгэгчид буцаахад тухайн task_id, assignee_membership_id мөрийг түүхтэй нь дахин нээж, өмнө баталсан цаг дээр үлдэгдлийг нэмж тооцно.
- Тайлангийн эх сурвалжид анхны хугацаа, батлагдсан өөрчлөлт, хүлээн авсан огноо, тухайн үеийн нэгжийг хадгална. Нээлттэй тохируулгын саналын дугаар, төлөв, өмнөх ба шинэ утгыг шийдвэрийн түүхтэй холбож шалгана.
