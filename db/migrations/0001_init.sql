-- 0001_init.sql — extensions, enums, tenants, identity, roles (source: docs/03-architecture/database-schema.md §3, §4.1)
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TYPE tenant_status AS ENUM ('TRIAL', 'ACTIVE', 'SUSPENDED', 'ARCHIVED');
CREATE TYPE membership_status AS ENUM ('INVITED', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED');
CREATE TYPE reporting_line_type AS ENUM ('PRIMARY', 'MATRIX');
CREATE TYPE delegation_scope AS ENUM ('ALL_APPROVALS', 'SPECIFIC_UNIT', 'BELOW_PRIORITY');
CREATE TYPE policy_version_status AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

CREATE TYPE task_priority AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');
CREATE TYPE task_assignment_kind AS ENUM ('DIRECTIVE', 'REQUEST');
CREATE TYPE task_target_type AS ENUM ('PERSON', 'ORG_UNIT', 'WORKING_GROUP');
CREATE TYPE task_distribution_mode AS ENUM ('DIRECT', 'SELECT_MEMBERS', 'ALL_MEMBERS', 'LEADER_SELF', 'FORWARD_TO_SUBUNIT');
CREATE TYPE task_dependency_type AS ENUM ('FS', 'SS', 'FF', 'SF');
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

CREATE TABLE tenants (
  id                UUID PRIMARY KEY,
  slug              VARCHAR(63) NOT NULL UNIQUE,
  name              VARCHAR(200) NOT NULL,
  org_category      VARCHAR(50) NOT NULL DEFAULT 'GENERAL',
  status            tenant_status NOT NULL DEFAULT 'ACTIVE',
  default_locale    VARCHAR(10) NOT NULL DEFAULT 'mn',
  timezone          VARCHAR(64) NOT NULL DEFAULT 'Asia/Ulaanbaatar',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ADR-001: one school per installation
CREATE UNIQUE INDEX one_school_only ON tenants ((1));

CREATE TABLE tenant_settings (
  tenant_id                 UUID PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  workload_visibility_mode  workload_visibility_mode NOT NULL DEFAULT 'BAND_ONLY',
  workload_config           JSONB NOT NULL,
  task_config               JSONB NOT NULL,
  approval_config           JSONB NOT NULL,
  security_config           JSONB NOT NULL DEFAULT '{}'::jsonb,
  org_version               BIGINT NOT NULL DEFAULT 1,
  updated_by                UUID NULL,
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id                UUID PRIMARY KEY,
  email             CITEXT NOT NULL UNIQUE,
  password_hash     TEXT NULL,
  full_name         VARCHAR(150) NOT NULL,
  avatar_url        TEXT NULL,
  locale            VARCHAR(10) NOT NULL DEFAULT 'mn',
  mfa_enabled       BOOLEAN NOT NULL DEFAULT false,
  mfa_secret_enc    BYTEA NULL,
  email_verified_at TIMESTAMPTZ NULL,
  last_login_at     TIMESTAMPTZ NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE auth_sessions (
  id                  UUID PRIMARY KEY,
  user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  refresh_token_hash  BYTEA NOT NULL UNIQUE,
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
  is_top_manager    BOOLEAN NOT NULL DEFAULT false,
  invited_at        TIMESTAMPTZ NULL,
  joined_at         TIMESTAMPTZ NULL,
  deactivated_at    TIMESTAMPTZ NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, user_id),
  UNIQUE (tenant_id, id)
);

CREATE UNIQUE INDEX one_top_manager ON tenant_memberships (tenant_id)
  WHERE is_top_manager AND status = 'ACTIVE';

CREATE TABLE membership_invites (
  id            UUID PRIMARY KEY,
  tenant_id     UUID NOT NULL,
  membership_id UUID NOT NULL,
  token_hash    TEXT NOT NULL UNIQUE,
  expires_at    TIMESTAMPTZ NOT NULL,
  used_at       TIMESTAMPTZ NULL,
  revoked_at    TIMESTAMPTZ NULL,
  FOREIGN KEY (tenant_id, membership_id) REFERENCES tenant_memberships(tenant_id, id)
);

CREATE TABLE roles (
  id        UUID PRIMARY KEY,
  tenant_id UUID NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code      VARCHAR(50) NOT NULL,
  name      VARCHAR(100) NOT NULL,
  is_system BOOLEAN NOT NULL DEFAULT false,
  UNIQUE NULLS NOT DISTINCT (tenant_id, code)
);

CREATE TABLE permissions (
  key         VARCHAR(80) PRIMARY KEY,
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
  scope_unit_id UUID NULL,
  granted_by    UUID NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, membership_id, role_id),
  FOREIGN KEY (tenant_id, membership_id) REFERENCES tenant_memberships(tenant_id, id) ON DELETE CASCADE
);
