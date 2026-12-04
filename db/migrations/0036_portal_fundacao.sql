-- NAUTILUS · Portal do cliente (M1, fundação): clientes, usuários, sessões, convites, MFA, projetos,
-- embarcações e documentos, notificações e auditoria. Acessos internos do Comercial e do Berço.
-- Condições gerais e auditoria só aceitam inclusão.
SET LOCAL lock_timeout='15s';

ALTER TABLE members DROP CONSTRAINT IF EXISTS member_capabilities;
ALTER TABLE members ADD CONSTRAINT member_capabilities CHECK (capabilities <@ ARRAY['abastecimento','planejamento','operacao','manutencao','cadastros','acompanhamento','financeiro','ferramentaria','avaliacoes','comercial','comercial_resp','berco']::text[]);

CREATE OR REPLACE FUNCTION nautilus_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Registro somente de inclusão';
END $$;

CREATE TABLE IF NOT EXISTS portal_terms (
  version int PRIMARY KEY,
  body text NOT NULL CHECK (length(body) BETWEEN 20 AND 50000),
  created_at text NOT NULL,
  created_by text REFERENCES members(id),
  created_by_name text NOT NULL DEFAULT ''
);
CREATE OR REPLACE TRIGGER portal_terms_append_only BEFORE UPDATE OR DELETE ON portal_terms
  FOR EACH ROW EXECUTE FUNCTION nautilus_append_only();

-- terms_accepted_by referencia portal_users, que depende desta tabela: a chave é criada depois.
CREATE TABLE IF NOT EXISTS portal_clients (
  org_id text PRIMARY KEY REFERENCES requester_orgs(id),
  status text NOT NULL DEFAULT 'em_analise' CHECK (status IN ('em_analise','aprovado','suspenso')),
  suspended_reason text NOT NULL DEFAULT '',
  created_at text NOT NULL,
  created_by text REFERENCES members(id),
  created_by_name text NOT NULL DEFAULT '',
  approved_at text,
  approved_by text REFERENCES members(id),
  approved_by_name text,
  terms_version int REFERENCES portal_terms(version),
  terms_accepted_at text,
  terms_accepted_by text,
  version int NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS portal_users (
  id text PRIMARY KEY,
  org_id text NOT NULL REFERENCES portal_clients(org_id),
  name text NOT NULL,
  email text NOT NULL UNIQUE CHECK (email = lower(email)),
  role text NOT NULL CHECK (role IN ('solicitante','aprovador','financeiro','leitor')),
  password_hash text,
  mfa_method text NOT NULL DEFAULT 'email' CHECK (mfa_method IN ('email','totp')),
  totp_secret text,
  totp_confirmed int NOT NULL DEFAULT 0 CHECK (totp_confirmed IN (0,1)),
  totp_last_step bigint,
  totp_enroll_ok int NOT NULL DEFAULT 0 CHECK (totp_enroll_ok IN (0,1)),  -- o Comercial redefiniu o MFA: pode cadastrar o app sem e-mail
  failed_attempts int NOT NULL DEFAULT 0,
  mfa_failed int NOT NULL DEFAULT 0,
  locked_until text,
  active int NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at text NOT NULL,
  created_by text REFERENCES members(id),
  password_changed_at text,
  last_login_at text
);
CREATE INDEX IF NOT EXISTS portal_users_org_idx ON portal_users (org_id);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'portal_clients_terms_accepted_by_fkey' AND conrelid = 'portal_clients'::regclass) THEN
    ALTER TABLE portal_clients ADD CONSTRAINT portal_clients_terms_accepted_by_fkey FOREIGN KEY (terms_accepted_by) REFERENCES portal_users(id);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS portal_sessions (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES portal_users(id) ON DELETE CASCADE,
  created_at text NOT NULL,
  expires_at text NOT NULL,
  last_seen_at text NOT NULL,
  mfa_ok int NOT NULL DEFAULT 0 CHECK (mfa_ok IN (0,1)),
  mfa_at text,
  mfa_sends int NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS portal_sessions_user_idx ON portal_sessions (user_id);
CREATE INDEX IF NOT EXISTS portal_sessions_expires_idx ON portal_sessions (expires_at);

CREATE TABLE IF NOT EXISTS portal_invites (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES portal_users(id),
  purpose text NOT NULL CHECK (purpose IN ('convite','senha')),
  expires_at text NOT NULL,
  used_at text,
  created_at text NOT NULL,
  created_by text REFERENCES members(id)
);
CREATE INDEX IF NOT EXISTS portal_invites_user_idx ON portal_invites (user_id);

CREATE TABLE IF NOT EXISTS portal_mfa_codes (
  session_id text PRIMARY KEY REFERENCES portal_sessions(id) ON DELETE CASCADE,
  code_hash text NOT NULL,
  expires_at text NOT NULL,
  attempts int NOT NULL DEFAULT 0,
  used_at text,
  created_at text NOT NULL
);

CREATE TABLE IF NOT EXISTS client_projects (
  id text PRIMARY KEY,
  org_id text NOT NULL REFERENCES portal_clients(org_id),
  name text NOT NULL,
  cost_center text NOT NULL DEFAULT '',
  client_ref text NOT NULL DEFAULT '',
  active int NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at text NOT NULL,
  created_by text,
  created_by_name text NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX IF NOT EXISTS client_projects_org_name_key ON client_projects (org_id, lower(name));

CREATE TABLE IF NOT EXISTS vessels (
  id text PRIMARY KEY,
  org_id text NOT NULL REFERENCES portal_clients(org_id),
  name text NOT NULL,
  imo char(7) NOT NULL CHECK (imo ~ '^\d{7}$'),
  mmsi text CHECK (mmsi ~ '^\d{9}$'),
  flag text NOT NULL DEFAULT '',
  loa_m numeric(6,2) NOT NULL CHECK (loa_m > 0),
  beam_m numeric(5,2) NOT NULL CHECK (beam_m > 0),
  draft_m numeric(5,2) NOT NULL CHECK (draft_m > 0),
  vessel_type text NOT NULL DEFAULT '',
  agency text NOT NULL DEFAULT '',
  active int NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version int NOT NULL DEFAULT 0,
  UNIQUE (org_id, imo)
);

CREATE TABLE IF NOT EXISTS vessel_documents (
  id text PRIMARY KEY,
  vessel_id text NOT NULL REFERENCES vessels(id),
  doc_type text NOT NULL,
  number text NOT NULL DEFAULT '',
  valid_until text CHECK (valid_until ~ '^\d{4}-\d{2}-\d{2}$'),
  file_name text,
  content_type text CHECK (content_type IN ('application/pdf','image/jpeg','image/png')),
  size_bytes int,
  content bytea,
  active int NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at text NOT NULL
);
CREATE INDEX IF NOT EXISTS vessel_documents_vessel_idx ON vessel_documents (vessel_id);

CREATE TABLE IF NOT EXISTS portal_notifications (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES portal_users(id) ON DELETE CASCADE,
  kind text NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  link text NOT NULL DEFAULT '',
  created_at text NOT NULL,
  read_at text
);
CREATE INDEX IF NOT EXISTS portal_notifications_user_read_idx ON portal_notifications (user_id, read_at);

CREATE TABLE IF NOT EXISTS portal_audits (
  id text PRIMARY KEY,
  actor_kind text NOT NULL CHECK (actor_kind IN ('membro','portal','sistema')),
  actor_id text,
  actor_name text NOT NULL,
  org_id text,
  entity text NOT NULL,
  entity_id text NOT NULL,
  action text NOT NULL,
  before jsonb,
  after jsonb,
  ip text,
  created_at text NOT NULL
);
CREATE INDEX IF NOT EXISTS portal_audits_org_idx ON portal_audits (org_id, created_at);
CREATE OR REPLACE TRIGGER portal_audits_append_only BEFORE UPDATE OR DELETE ON portal_audits
  FOR EACH ROW EXECUTE FUNCTION nautilus_append_only();

DO $$ DECLARE f regprocedure; BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = current_schema() AND p.proname LIKE 'nautilus\_%' LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path TO %I', f, current_schema());
  END LOOP;
END $$;
