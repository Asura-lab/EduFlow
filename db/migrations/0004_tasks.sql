-- 0004_tasks.sql — tasks, targets, assignees, approvals, time logs (schema §4.4)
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
  task_code                VARCHAR(30) NOT NULL,
  title                    VARCHAR(250) NOT NULL,
  description              TEXT NULL,
  category_id              UUID NULL,
  requester_membership_id  UUID NOT NULL,
  origin_unit_id           UUID NULL,
  assignment_kind          task_assignment_kind NOT NULL DEFAULT 'REQUEST',
  directive_ref_no         VARCHAR(60) NULL,
  allow_unit_reassignment  BOOLEAN NOT NULL DEFAULT true,
  legal_basis_attachment_id UUID NULL,
  priority                 task_priority NOT NULL DEFAULT 'MEDIUM',
  status                   task_status NOT NULL DEFAULT 'DRAFT',
  start_at                 TIMESTAMPTZ NULL,
  due_at                   TIMESTAMPTZ NOT NULL,
  original_due_at          TIMESTAMPTZ NOT NULL,             -- PRD S07
  original_estimated_hours NUMERIC(6,2) NULL,
  estimated_hours          NUMERIC(6,2) NULL CHECK (estimated_hours IS NULL OR estimated_hours > 0),
  estimate_basis           TEXT NULL,
  expected_result          TEXT NULL,
  is_milestone             BOOLEAN NOT NULL DEFAULT false,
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

CREATE TABLE task_targets (
  id                       UUID PRIMARY KEY,
  tenant_id                UUID NOT NULL,
  task_id                  UUID NOT NULL,
  target_type              task_target_type NOT NULL,
  target_membership_id     UUID NULL,
  target_position_id       UUID NULL,
  target_org_unit_id       UUID NULL,
  target_working_group_id  UUID NULL,
  forwarded_from_target_id UUID NULL,
  decider_membership_id    UUID NULL,
  status                   task_status NOT NULL DEFAULT 'DRAFT',
  distribution_mode        task_distribution_mode NULL,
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
ALTER TABLE task_targets ADD FOREIGN KEY (tenant_id, target_position_id)
  REFERENCES positions(tenant_id, id);

CREATE TABLE task_assignees (
  id                       UUID PRIMARY KEY,
  tenant_id                UUID NOT NULL,
  task_id                  UUID NOT NULL,
  task_target_id           UUID NOT NULL,
  assignee_membership_id   UUID NOT NULL,
  target_position_id       UUID NULL,
  status                   task_status NOT NULL DEFAULT 'DRAFT',
  allocated_hours          NUMERIC(6,2) NULL CHECK (allocated_hours IS NULL OR allocated_hours > 0),
  logged_hours_total       NUMERIC(7,2) NOT NULL DEFAULT 0 CHECK (logged_hours_total >= 0),
  progress_pct             SMALLINT NOT NULL DEFAULT 0 CHECK (progress_pct BETWEEN 0 AND 100),
  effective_due_at         TIMESTAMPTZ NOT NULL,
  effective_priority       task_priority NOT NULL,
  blocked_reason           TEXT NULL,
  started_at               TIMESTAMPTZ NULL,
  submitted_review_at      TIMESTAMPTZ NULL,
  completed_at             TIMESTAMPTZ NULL,
  assigned_unit_id         UUID NULL,                      -- PRD S07: unit snapshot
  transferred_at           TIMESTAMPTZ NULL,
  version                  INT NOT NULL DEFAULT 1,
  UNIQUE (tenant_id, id),
  UNIQUE (task_id, assignee_membership_id),
  FOREIGN KEY (tenant_id, task_id) REFERENCES tasks(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, task_target_id) REFERENCES task_targets(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, assignee_membership_id) REFERENCES tenant_memberships(tenant_id, id),
  FOREIGN KEY (tenant_id, assigned_unit_id) REFERENCES org_units(tenant_id, id)
);
CREATE INDEX idx_task_assignees_member ON task_assignees (tenant_id, assignee_membership_id, status, effective_due_at);
ALTER TABLE task_assignees ADD FOREIGN KEY (tenant_id, target_position_id)
  REFERENCES positions(tenant_id, id);

CREATE TABLE task_watchers (
  tenant_id       UUID NOT NULL,
  task_id         UUID NOT NULL,
  membership_id   UUID NOT NULL,
  PRIMARY KEY (tenant_id, task_id, membership_id),
  FOREIGN KEY (tenant_id, task_id) REFERENCES tasks(tenant_id, id) ON DELETE CASCADE
);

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
  is_internal    BOOLEAN NOT NULL DEFAULT false,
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
  storage_key     TEXT NOT NULL,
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
  review_state      TEXT NOT NULL DEFAULT 'PENDING' CHECK (review_state IN ('PENDING','APPROVED','RETURNED')),
  reviewed_by       UUID NULL,
  review_reason     TEXT NULL,
  note              TEXT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (review_state <> 'RETURNED' OR NULLIF(trim(review_reason),'') IS NOT NULL),
  CHECK (review_state = 'PENDING' OR reviewed_by IS NOT NULL),
  FOREIGN KEY (tenant_id, reviewed_by) REFERENCES tenant_memberships(tenant_id, id),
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
  task_target_id              UUID NULL,
  subject_kind                TEXT NOT NULL CHECK (subject_kind IN ('TASK','ACTIVITY','GROUP')),
  CHECK ((subject_kind = 'TASK') = (task_target_id IS NOT NULL)),
  UNIQUE (tenant_id, id, subject_kind),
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
  approver_membership_id  UUID NOT NULL,
  original_approver_id    UUID NULL,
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
  acted_on_behalf_of_id   UUID NULL,
  reason                  TEXT NULL,
  workload_snapshot_json  JSONB NULL,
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
