-- 0005_workload.sql — workload, calendar, base duties, leaves, intervals, snapshots (schema §4.5)
CREATE TABLE work_calendars (
  id              UUID PRIMARY KEY,
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name            VARCHAR(120) NOT NULL,
  workdays_mask   SMALLINT NOT NULL DEFAULT 31,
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

-- Canonical leave/holiday source = employee_leaves + calendar_holidays; no LEAVE/HOLIDAY kind here.
CREATE TABLE work_intervals (
  id UUID PRIMARY KEY,
  tenant_id UUID NOT NULL,
  membership_id UUID NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('WORK','TEACHING','PREP','MEETING','OTHER')),
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL CHECK (ends_at > starts_at),
  source_ref TEXT NOT NULL,
  confirmed_by UUID NULL,
  confirmed_at TIMESTAMPTZ NULL,
  CHECK ((confirmed_by IS NULL) = (confirmed_at IS NULL)),
  UNIQUE (tenant_id, membership_id, source_ref, starts_at),
  FOREIGN KEY (tenant_id, membership_id) REFERENCES tenant_memberships(tenant_id, id),
  FOREIGN KEY (tenant_id, confirmed_by) REFERENCES tenant_memberships(tenant_id, id)
);

CREATE TABLE employee_base_duties (
  id              UUID PRIMARY KEY,
  tenant_id       UUID NOT NULL,
  membership_id   UUID NOT NULL,
  title           VARCHAR(200) NOT NULL,
  duty_type       VARCHAR(40) NOT NULL,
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
  leave_type      VARCHAR(40) NOT NULL,
  start_date      DATE NOT NULL,
  end_date        DATE NOT NULL,
  hours_per_day   NUMERIC(4,2) NULL,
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
  period_start         DATE NOT NULL,
  period_end           DATE NOT NULL,
  capacity_hours       NUMERIC(6,2) NOT NULL,
  active_hours_raw     NUMERIC(6,2) NOT NULL,
  active_hours_weighted NUMERIC(6,2) NOT NULL,
  reserved_hours_weighted NUMERIC(6,2) NOT NULL,
  active_task_count    SMALLINT NOT NULL,
  reserved_task_count  SMALLINT NOT NULL,
  active_pct           NUMERIC(6,2) NULL,
  reserved_pct         NUMERIC(6,2) NULL,
  band                 workload_band NOT NULL,
  breakdown_json       JSONB NOT NULL,
  computed_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, membership_id, period_start),
  FOREIGN KEY (tenant_id, membership_id) REFERENCES tenant_memberships(tenant_id, id) ON DELETE CASCADE
);
