-- 0006_activities.sql — working groups, activities, rooms, minutes, announcements, polls (schema §4.5b)
CREATE TABLE rooms_resources (
  id             UUID PRIMARY KEY,
  tenant_id      UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name           VARCHAR(150) NOT NULL,
  resource_type  VARCHAR(40) NOT NULL,
  location       VARCHAR(200) NULL,
  capacity       INT NULL CHECK (capacity IS NULL OR capacity > 0),
  equipment_tags JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_active      BOOLEAN NOT NULL DEFAULT true,
  UNIQUE (tenant_id, id)
);

CREATE TABLE working_groups (
  id                    UUID PRIMARY KEY,
  tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name                  VARCHAR(200) NOT NULL,
  body_category         group_category NOT NULL DEFAULT 'AD_HOC_TASK_FORCE',
  lifespan_type         group_lifespan NOT NULL DEFAULT 'TEMPORARY',
  is_independent        BOOLEAN NOT NULL DEFAULT false,
  privacy_level         group_privacy_level NOT NULL DEFAULT 'PUBLIC_LIST',
  parent_org_unit_id    UUID NULL,
  charter_ref_no        VARCHAR(80) NULL,
  charter_attachment_id UUID NULL,
  purpose               TEXT NULL,
  chair_id              UUID NOT NULL,
  secretary_id          UUID NULL,
  start_date            DATE NOT NULL DEFAULT CURRENT_DATE,
  end_date              DATE NULL,
  archived_at           TIMESTAMPTZ NULL,
  status                VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'EXPIRED', 'COMPLETED', 'ARCHIVED')),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, chair_id) REFERENCES tenant_memberships(tenant_id, id),
  FOREIGN KEY (tenant_id, parent_org_unit_id) REFERENCES org_units(tenant_id, id),
  CHECK (lifespan_type <> 'TEMPORARY' OR end_date IS NOT NULL),
  CHECK (end_date IS NULL OR end_date >= start_date),
  -- SR-15: independent body = no parent, permanent, restricted
  CHECK (NOT is_independent OR (parent_org_unit_id IS NULL AND lifespan_type = 'PERMANENT' AND privacy_level = 'RESTRICTED_MEMBERS'))
);

ALTER TABLE task_targets
  ADD CONSTRAINT fk_task_targets_working_group
  FOREIGN KEY (tenant_id, target_working_group_id) REFERENCES working_groups(tenant_id, id);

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
  group_role         VARCHAR(30) NOT NULL DEFAULT 'MEMBER' CHECK (group_role IN ('CHAIR','SECRETARY','MEMBER')),
  membership_origin  task_assignment_kind NOT NULL DEFAULT 'REQUEST',
  weekly_hours       NUMERIC(4,2) NOT NULL DEFAULT 0 CHECK (weekly_hours >= 0),
  effective_from     DATE NOT NULL DEFAULT CURRENT_DATE,
  effective_to       DATE NULL,
  approval_status    participant_approval_status NOT NULL DEFAULT 'PENDING_APPROVAL',
  approval_req_id    UUID NOT NULL UNIQUE,
  subject_kind       TEXT GENERATED ALWAYS AS ('GROUP'::text) STORED,
  joined_at          TIMESTAMPTZ NULL,
  PRIMARY KEY (tenant_id, working_group_id, membership_id, effective_from),
  FOREIGN KEY (tenant_id, working_group_id) REFERENCES working_groups(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, membership_id) REFERENCES tenant_memberships(tenant_id, id),
  FOREIGN KEY (tenant_id, approval_req_id, subject_kind)
    REFERENCES approval_requests(tenant_id, id, subject_kind)
);

CREATE TABLE school_activities (
  id                     UUID PRIMARY KEY,
  tenant_id              UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  activity_code          VARCHAR(30) NOT NULL,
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
  participant_role  VARCHAR(40) NOT NULL DEFAULT 'ATTENDEE',
  approval_status   participant_approval_status NOT NULL DEFAULT 'PENDING_APPROVAL',
  approval_req_id   UUID NOT NULL UNIQUE,
  subject_kind      TEXT GENERATED ALWAYS AS ('ACTIVITY'::text) STORED,
  rsvp_status       rsvp_status NOT NULL DEFAULT 'PENDING',
  attendance_status attendance_status NOT NULL DEFAULT 'UNMARKED',
  workload_minutes  INT NOT NULL DEFAULT 0 CHECK (workload_minutes >= 0),
  UNIQUE (activity_id, membership_id),
  FOREIGN KEY (tenant_id, activity_id) REFERENCES school_activities(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, membership_id) REFERENCES tenant_memberships(tenant_id, id),
  FOREIGN KEY (tenant_id, approval_req_id, subject_kind)
    REFERENCES approval_requests(tenant_id, id, subject_kind)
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
  spawned_task_id    UUID NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, meeting_minutes_id) REFERENCES meeting_minutes(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, spawned_task_id) REFERENCES tasks(tenant_id, id)
);

CREATE TABLE peer_observations (
  id                UUID PRIMARY KEY,
  tenant_id         UUID NOT NULL,
  activity_id       UUID NOT NULL,
  teacher_id        UUID NOT NULL,
  observer_id       UUID NOT NULL,
  rubric_scores     JSONB NOT NULL DEFAULT '{}'::jsonb,
  strengths         TEXT NULL,
  suggestions       TEXT NULL,
  is_shared_with_mgr BOOLEAN NOT NULL DEFAULT false,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, activity_id) REFERENCES school_activities(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, teacher_id) REFERENCES tenant_memberships(tenant_id, id),
  FOREIGN KEY (tenant_id, observer_id) REFERENCES tenant_memberships(tenant_id, id)
);

CREATE TABLE announcements (
  id             UUID PRIMARY KEY,
  tenant_id      UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  author_id      UUID NOT NULL,
  target_unit_id UUID NULL,
  title          VARCHAR(250) NOT NULL,
  body           TEXT NOT NULL,
  require_ack    BOOLEAN NOT NULL DEFAULT false,
  is_pinned      BOOLEAN NOT NULL DEFAULT false,
  publish_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at     TIMESTAMPTZ NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, author_id) REFERENCES tenant_memberships(tenant_id, id),
  FOREIGN KEY (tenant_id, target_unit_id) REFERENCES org_units(tenant_id, id)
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
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, author_id) REFERENCES tenant_memberships(tenant_id, id),
  FOREIGN KEY (tenant_id, target_unit_id) REFERENCES org_units(tenant_id, id)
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
  FOREIGN KEY (tenant_id, option_id) REFERENCES poll_options(tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, membership_id) REFERENCES tenant_memberships(tenant_id, id) ON DELETE CASCADE
);
