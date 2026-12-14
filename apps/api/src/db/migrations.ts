/**
 * 数据库迁移：同一份 SQL 同时适用于本地 PGlite 与线上 PostgreSQL。
 * __EMBED_DIM__ 会在执行前替换为配置的向量维度（HNSW 索引要求固定维度）。
 */
export interface Migration {
  id: string
  sql: string
}

export const MIGRATIONS: Migration[] = [
  {
    id: '001_init',
    sql: `
create extension if not exists vector;
create extension if not exists pg_trgm;

/* ------------------------------ 租户与身份 ------------------------------ */

create table if not exists orgs (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  plan text not null default 'enterprise',
  created_at timestamptz not null default now()
);

create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  password_hash text not null,
  display_name text not null,
  status text not null default 'active',
  last_login_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists memberships (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  role text not null check (role in ('owner', 'admin', 'editor', 'viewer')),
  created_at timestamptz not null default now(),
  unique (org_id, user_id)
);
create index if not exists memberships_user_idx on memberships (user_id);

create table if not exists refresh_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists api_keys (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  name text not null,
  prefix text not null,
  key_hash text not null unique,
  scopes text[] not null default '{}',
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists audit_logs (
  id bigserial primary key,
  org_id uuid,
  actor_id uuid,
  actor_email text,
  action text not null,
  resource_type text not null,
  resource_id text,
  method text,
  path text,
  status_code int,
  ip text,
  duration_ms int,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists audit_logs_org_idx on audit_logs (org_id, created_at desc);

/* ------------------------------ 异步任务队列 ------------------------------ */

create table if not exists jobs (
  id bigserial primary key,
  org_id uuid,
  type text not null,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'queued',
  attempts int not null default 0,
  max_attempts int not null default 3,
  run_at timestamptz not null default now(),
  locked_at timestamptz,
  locked_by text,
  last_error text,
  result jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists jobs_queue_idx on jobs (status, run_at);

/* ------------------------------- 知识库 ------------------------------- */

create table if not exists documents (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  name text not null,
  mime text not null default 'text/plain',
  size int not null default 0,
  pages int not null default 0,
  text_length int not null default 0,
  chunk_count int not null default 0,
  status text not null default 'queued',
  stage text not null default '排队中',
  progress int not null default 0,
  error text,
  object_key text,
  source text not null default 'upload',
  embed_model text,
  embed_dim int,
  metadata jsonb not null default '{}'::jsonb,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists documents_org_idx on documents (org_id, created_at desc);

create table if not exists chunks (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  document_id uuid not null references documents(id) on delete cascade,
  idx int not null,
  page int not null default 1,
  content text not null,
  token_len int not null default 0,
  tsv tsvector generated always as (to_tsvector('simple', content)) stored,
  created_at timestamptz not null default now()
);
create index if not exists chunks_doc_idx on chunks (document_id, idx);
create index if not exists chunks_tsv_idx on chunks using gin (tsv);
create index if not exists chunks_trgm_idx on chunks using gin (content gin_trgm_ops);

create table if not exists embeddings (
  id bigserial primary key,
  org_id uuid not null references orgs(id) on delete cascade,
  chunk_id uuid not null references chunks(id) on delete cascade,
  document_id uuid not null references documents(id) on delete cascade,
  model text not null,
  dim int not null,
  vec vector(__EMBED_DIM__) not null,
  created_at timestamptz not null default now()
);
create index if not exists embeddings_vec_idx on embeddings using hnsw (vec vector_cosine_ops);
create index if not exists embeddings_chunk_idx on embeddings (chunk_id);
create index if not exists embeddings_doc_idx on embeddings (document_id);

create table if not exists eval_datasets (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  name text not null,
  cases jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists eval_runs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  dataset_id uuid references eval_datasets(id) on delete set null,
  name text not null,
  config jsonb not null default '{}'::jsonb,
  metrics jsonb not null default '{}'::jsonb,
  status text not null default 'running',
  created_by uuid,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);

create table if not exists eval_results (
  id bigserial primary key,
  org_id uuid not null references orgs(id) on delete cascade,
  eval_run_id uuid not null references eval_runs(id) on delete cascade,
  case_id text not null,
  question text not null,
  hit boolean not null default false,
  mrr numeric(6, 4) not null default 0,
  keyword_coverage numeric(6, 4) not null default 0,
  citation_rate numeric(6, 4) not null default 0,
  answer_coverage numeric(6, 4) not null default 0,
  judge_score numeric(4, 1),
  latency_ms int not null default 0,
  detail jsonb not null default '{}'::jsonb
);
create index if not exists eval_results_run_idx on eval_results (eval_run_id);

/* ------------------------------- 工作流 ------------------------------- */

create table if not exists workflow_definitions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  key text not null,
  name text not null,
  description text not null default '',
  steps jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, key)
);

create table if not exists workflow_runs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  definition_id uuid references workflow_definitions(id) on delete set null,
  definition_key text not null,
  title text not null,
  status text not null default 'queued',
  inputs jsonb not null default '{}'::jsonb,
  context jsonb not null default '{}'::jsonb,
  logs jsonb not null default '[]'::jsonb,
  dead_letter jsonb not null default '[]'::jsonb,
  rev int not null default 0,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  finished_at timestamptz
);
create index if not exists workflow_runs_org_idx on workflow_runs (org_id, created_at desc);

create table if not exists workflow_steps (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  run_id uuid not null references workflow_runs(id) on delete cascade,
  seq int not null,
  step_key text not null,
  name text not null,
  kind text not null default 'tool',
  tool text,
  input jsonb not null default '{}'::jsonb,
  status text not null default 'pending',
  attempts int not null default 0,
  max_attempts int not null default 2,
  timeout_ms int not null default 30000,
  output jsonb,
  error text,
  approval jsonb,
  started_at timestamptz,
  ended_at timestamptz,
  duration_ms int,
  unique (run_id, step_key)
);
create index if not exists workflow_steps_run_idx on workflow_steps (run_id, seq);

create table if not exists approvals (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  run_id uuid not null references workflow_runs(id) on delete cascade,
  step_id uuid not null references workflow_steps(id) on delete cascade,
  decision text not null check (decision in ('approve', 'reject')),
  note text not null default '',
  decided_by uuid,
  decided_at timestamptz not null default now()
);

/* ------------------------------- 多模态 ------------------------------- */

create table if not exists vision_assets (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  name text not null,
  mime text not null default 'image/png',
  size int not null default 0,
  object_key text not null,
  mode text not null default 'general',
  status text not null default 'queued',
  progress int not null default 0,
  text text,
  json jsonb,
  error text,
  job_id bigint,
  document_id uuid references documents(id) on delete set null,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists vision_assets_org_idx on vision_assets (org_id, created_at desc);
`
  }
]
