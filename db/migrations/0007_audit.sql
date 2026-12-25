-- 0007_audit.sql — notifications, outbox, idempotency, audit log (schema §4.6)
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

-- Partitioned append-only audit log (SR-07)
CREATE TABLE audit_logs (
  id             UUID NOT NULL,
  tenant_id      UUID NOT NULL,
  actor_id       UUID NULL,
  actor_role     VARCHAR(50) NULL,
  action         VARCHAR(100) NOT NULL,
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

-- Initial partitions (quarterly, extend as needed)
CREATE TABLE audit_logs_2026q4 PARTITION OF audit_logs
  FOR VALUES FROM ('2026-10-01') TO ('2027-01-01');
CREATE TABLE audit_logs_2027q1 PARTITION OF audit_logs
  FOR VALUES FROM ('2027-01-01') TO ('2027-04-01');
