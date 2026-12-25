-- 0003_policy.sql — approval policy engine tables (schema §4.3)
CREATE TABLE policy_presets (
  id            UUID PRIMARY KEY,
  code          VARCHAR(60) NOT NULL UNIQUE,
  name          VARCHAR(150) NOT NULL,
  description   TEXT NOT NULL,
  org_category  VARCHAR(50) NOT NULL,
  definition    JSONB NOT NULL,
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
  priority           INT NOT NULL,
  is_active          BOOLEAN NOT NULL DEFAULT true,
  conditions_json    JSONB NOT NULL,
  effect_json        JSONB NOT NULL,
  UNIQUE (policy_version_id, rule_code),
  FOREIGN KEY (tenant_id, policy_version_id) REFERENCES approval_policy_versions(tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_policy_rules_order ON approval_policy_rules (tenant_id, policy_version_id, priority)
  WHERE is_active = true;

ALTER TABLE approval_policies
  ADD CONSTRAINT fk_policy_active_version
  FOREIGN KEY (tenant_id, active_version_id) REFERENCES approval_policy_versions(tenant_id, id);
