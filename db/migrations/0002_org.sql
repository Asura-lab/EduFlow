-- 0002_org.sql — governance: org units, closure table, positions, reporting lines, delegation (schema §4.2)
CREATE TABLE org_unit_types (
  id             UUID PRIMARY KEY,
  tenant_id      UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  code           VARCHAR(50) NOT NULL,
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
  head_position_id  UUID NULL,                            -- FK added after positions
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

-- ADR-002: closure table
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
  rank_level      SMALLINT NOT NULL DEFAULT 10,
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
  manager_membership_id       UUID NULL,
  manager_position_id         UUID NULL,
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
