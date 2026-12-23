CREATE EXTENSION IF NOT EXISTS vector;

-- 1. Hybrid Runbook Knowledge Base (768-dim Gemini Embedding 2 + Native FTS)
CREATE TABLE IF NOT EXISTS runbook_chunks (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  doc_id          TEXT NOT NULL,
  title           TEXT NOT NULL,
  section_heading TEXT NOT NULL,
  service_tag     TEXT NOT NULL,
  content         TEXT NOT NULL,
  token_count     INT NOT NULL,
  embedding       VECTOR(768) NOT NULL,
  fts             TSVECTOR GENERATED ALWAYS AS (
                    setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
                    setweight(to_tsvector('english', coalesce(section_heading, '')), 'B') ||
                    setweight(to_tsvector('english', coalesce(content, '')), 'C')
                  ) STORED,
  created_at      TIMESTAMPTZ DEFAULT now(),
  UNIQUE (doc_id, section_heading)
);

CREATE INDEX IF NOT EXISTS idx_runbook_embedding
  ON runbook_chunks USING hnsw (embedding vector_cosine_ops);
CREATE INDEX IF NOT EXISTS idx_runbook_fts
  ON runbook_chunks USING gin (fts);
CREATE INDEX IF NOT EXISTS idx_runbook_service
  ON runbook_chunks (service_tag);

-- 2. Triage Runs & Cost/Latency Telemetry
CREATE TABLE IF NOT EXISTS triage_runs (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  thread_id          TEXT UNIQUE NOT NULL,
  alert_input        TEXT NOT NULL,
  status             TEXT NOT NULL,
  diagnosis_json     JSONB,
  proposed_action    JSONB,
  approval_decision  TEXT,
  total_tokens       INT DEFAULT 0,
  estimated_cost_usd NUMERIC(10, 6) DEFAULT 0,
  latency_ms         INT,
  created_at         TIMESTAMPTZ DEFAULT now()
);

-- 3. Immutable Audit Trail
CREATE TABLE IF NOT EXISTS audit_logs (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id      UUID REFERENCES triage_runs(id) ON DELETE CASCADE,
  event_type  TEXT NOT NULL,
  payload     JSONB NOT NULL,
  duration_ms INT,
  created_at  TIMESTAMPTZ DEFAULT now()
);
