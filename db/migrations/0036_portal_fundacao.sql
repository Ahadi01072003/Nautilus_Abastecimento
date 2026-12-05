-- NAUTILUS · Portal do cliente enxuto: reserva de berços. Clientes e usuários do portal, embarcações,
-- berços, bloqueios, serviços, pedidos e ocupação. Acesso interno único do Comercial ('comercial').
SET LOCAL lock_timeout='15s';

-- Banco onde o Portal M1 (a 0036 antiga) já rodou: os CREATE TABLE IF NOT EXISTS abaixo passariam só com NOTICE e as
-- tabelas ficariam no formato do M1. Recusa a migração inteira até as tabelas do M1 serem apagadas. Banco novo ou
-- já migrado por esta 0036 não tem nenhum destes sinais (rodar de novo segue idempotente).
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema()
              AND table_name IN ('portal_terms','portal_mfa_codes','client_projects','vessel_documents','portal_notifications','portal_audits'))
     OR EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND (
              (table_name = 'portal_clients' AND column_name IN ('status','approved_at','terms_version'))
           OR (table_name = 'portal_users' AND column_name IN ('role','mfa_method','totp_secret'))
           OR (table_name = 'portal_sessions' AND column_name IN ('mfa_ok','mfa_at'))
           OR (table_name = 'vessels' AND column_name IN ('loa_m','beam_m','draft_m','mmsi'))))
     OR (EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'portal_clients')
         AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'portal_clients' AND column_name = 'active'))
  THEN
    RAISE EXCEPTION 'Portal do M1 ainda presente: apague as tabelas antes da 0036';
  END IF;
END $$;

ALTER TABLE members DROP CONSTRAINT IF EXISTS member_capabilities;
-- Sobras do M1: quem tinha 'comercial_resp' passa a ter 'comercial' (sem repetir); 'comercial_resp' e 'berco' saem de todos.
UPDATE members SET capabilities=array_remove(array_remove(
  CASE WHEN 'comercial_resp'=ANY(capabilities) AND NOT 'comercial'=ANY(capabilities) THEN array_append(capabilities,'comercial') ELSE capabilities END,
  'comercial_resp'),'berco')
 WHERE capabilities && ARRAY['comercial_resp','berco']::text[];
ALTER TABLE members ADD CONSTRAINT member_capabilities CHECK (capabilities <@ ARRAY['abastecimento','planejamento','operacao','manutencao','cadastros','acompanhamento','financeiro','ferramentaria','avaliacoes','comercial']::text[]);


-- Portal enxuto: reserva de berços. Clientes, usuários, embarcações, berços, serviços, pedidos e ocupação.
-- A sobreposição de períodos no mesmo berço é barrada por gatilho (btree_gist não está disponível).

CREATE TABLE IF NOT EXISTS portal_clients (
  org_id text PRIMARY KEY REFERENCES requester_orgs(id),
  active int NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at text NOT NULL,
  created_by text REFERENCES members(id),
  created_by_name text NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS portal_users (
  id text PRIMARY KEY,
  org_id text NOT NULL REFERENCES portal_clients(org_id),
  name text NOT NULL,
  email text NOT NULL CHECK (email = lower(email)),
  password_hash text,
  failed_attempts int NOT NULL DEFAULT 0,
  locked_until text,
  active int NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at text NOT NULL,
  created_by text REFERENCES members(id),
  password_changed_at text,
  last_login_at text
);
CREATE UNIQUE INDEX IF NOT EXISTS portal_users_email_key ON portal_users (lower(email));
CREATE INDEX IF NOT EXISTS portal_users_org_idx ON portal_users (org_id);

CREATE TABLE IF NOT EXISTS portal_sessions (
  id text PRIMARY KEY,
  user_id text NOT NULL REFERENCES portal_users(id) ON DELETE CASCADE,
  created_at text NOT NULL,
  expires_at text NOT NULL,
  last_seen_at text NOT NULL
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

CREATE TABLE IF NOT EXISTS vessels (
  id text PRIMARY KEY,
  org_id text NOT NULL REFERENCES portal_clients(org_id),
  name text NOT NULL,
  imo char(7) CHECK (imo ~ '^\d{7}$'),
  flag text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  active int NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version int NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS vessels_org_name_key ON vessels (org_id, lower(name));

CREATE TABLE IF NOT EXISTS berths (
  id text PRIMARY KEY,
  name text NOT NULL,
  location_id text NOT NULL REFERENCES locations(id),
  active int NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  position int NOT NULL DEFAULT 0,
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version int NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS berths_name_key ON berths (lower(name));

CREATE TABLE IF NOT EXISTS berth_blocks (
  id text PRIMARY KEY,
  berth_id text NOT NULL REFERENCES berths(id),
  starts_at timestamptz NOT NULL CHECK (date_trunc('hour', starts_at) = starts_at),
  ends_at timestamptz NOT NULL CHECK (date_trunc('hour', ends_at) = ends_at),
  reason text NOT NULL DEFAULT '',
  created_at text NOT NULL,
  created_by text REFERENCES members(id),
  created_by_name text NOT NULL DEFAULT '',
  removed_at text,
  removed_by text REFERENCES members(id),
  CHECK (ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS berth_blocks_berth_idx ON berth_blocks (berth_id, starts_at);

CREATE TABLE IF NOT EXISTS portal_services (
  id text PRIMARY KEY,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  hourly_cents int NOT NULL CHECK (hourly_cents BETWEEN 0 AND 100000000),
  activity_type_id text NOT NULL REFERENCES activity_types(id),
  active int NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at text NOT NULL,
  updated_at text NOT NULL,
  version int NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS portal_services_name_key ON portal_services (lower(name));

CREATE TABLE IF NOT EXISTS berth_bookings (
  id text PRIMARY KEY,
  os_number int NOT NULL UNIQUE,
  org_id text NOT NULL REFERENCES portal_clients(org_id),
  user_id text NOT NULL REFERENCES portal_users(id),
  service_id text NOT NULL REFERENCES portal_services(id),
  vessel_id text NOT NULL REFERENCES vessels(id),
  starts_at timestamptz NOT NULL CHECK (date_trunc('hour', starts_at) = starts_at),
  ends_at timestamptz NOT NULL CHECK (date_trunc('hour', ends_at) = ends_at),
  hours int NOT NULL CHECK (hours > 0),
  hourly_cents int NOT NULL CHECK (hourly_cents BETWEEN 0 AND 100000000),
  computed_cents bigint NOT NULL CHECK (computed_cents >= 0),
  proposed_cents bigint CHECK (proposed_cents >= 0),
  proposal_text text NOT NULL DEFAULT '',
  internal_note text NOT NULL DEFAULT '',
  proposal_version int NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'em_validacao' CHECK (status IN ('em_validacao','proposta_enviada','aceita','confirmada','recusada','recusada_cliente','cancelada')),
  berth_id text REFERENCES berths(id),
  work_order_id text REFERENCES work_orders(id),
  refuse_reason text NOT NULL DEFAULT '',
  client_reason text NOT NULL DEFAULT '',
  cancel_reason text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  created_at text NOT NULL,
  proposed_at text,
  proposed_by text REFERENCES members(id),
  proposed_by_name text,
  answered_at text,
  confirmed_at text,
  confirmed_by text REFERENCES members(id),
  confirmed_by_name text,
  closed_at text,
  closed_by text REFERENCES members(id),
  closed_by_name text,
  version int NOT NULL DEFAULT 0,
  CHECK (ends_at > starts_at)
);
CREATE INDEX IF NOT EXISTS berth_bookings_org_idx ON berth_bookings (org_id, created_at);
CREATE INDEX IF NOT EXISTS berth_bookings_status_idx ON berth_bookings (status);
-- cancelOrder trava o pedido da OS (WHERE work_order_id=?) antes da OS.
CREATE INDEX IF NOT EXISTS berth_bookings_work_order_idx ON berth_bookings (work_order_id);

CREATE TABLE IF NOT EXISTS berth_occupancy (
  id text PRIMARY KEY,
  berth_id text NOT NULL REFERENCES berths(id),
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  booking_id text UNIQUE REFERENCES berth_bookings(id),
  block_id text UNIQUE REFERENCES berth_blocks(id),
  CHECK (ends_at > starts_at),
  CHECK ((booking_id IS NULL) <> (block_id IS NULL))
);
CREATE INDEX IF NOT EXISTS berth_occupancy_berth_idx ON berth_occupancy (berth_id, starts_at);

-- Trava a linha do berço e recusa período sobreposto no mesmo berço (períodos encostados são válidos).
CREATE OR REPLACE FUNCTION nautilus_berth_occupancy_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM berths WHERE id = NEW.berth_id FOR NO KEY UPDATE;
  IF EXISTS (SELECT 1 FROM berth_occupancy o WHERE o.berth_id = NEW.berth_id AND o.id <> NEW.id
             AND o.starts_at < NEW.ends_at AND o.ends_at > NEW.starts_at) THEN
    RAISE EXCEPTION 'Berço ocupado no período' USING ERRCODE = '23P01';
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER berth_occupancy_guard BEFORE INSERT OR UPDATE ON berth_occupancy
  FOR EACH ROW EXECUTE FUNCTION nautilus_berth_occupancy_guard();

-- Auditoria: o Comercial confirma e cancela pedidos do portal sem o acesso de planejamento (spec §12.10).
-- Corpo igual ao da 0026, mais a cláusula 'comercial', limitada às duas ações que a confirmação e o cancelamento gravam
-- (launchDraft: 'Planejamento: OS lançada'; cancelOrderInTx: 'Planejamento: OS cancelada'), e só para OS de pedido do portal:
-- a OS tem o número reservado no pedido (na confirmação a OS já existe quando a auditoria entra e o pedido já tem o número).
-- Mais 'Comercial: empresa cliente cadastrada' (commercial/clients/create com empresa nova), só para a empresa cujo portal
-- o próprio autor abriu na mesma transação: o Comercial não ganha as ações de 'Cadastros gerais:%'.
CREATE OR REPLACE FUNCTION nautilus_audit_actor_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM members WHERE id = NEW.author_id AND active = 1 AND (
      profile = 'manager'
      OR (NEW.action = 'Senha definida pelo usuário' AND NEW.entity_id = NEW.author_id)
      OR (profile = 'planner' AND 'abastecimento' = ANY(capabilities) AND NEW.action IN ('Abastecimento agendado','Abastecimento reagendado','Solicitação de abastecimento cancelada'))
      OR (profile = 'fueler' AND NEW.action = 'Abastecimento registrado')
      OR ('abastecimento' = ANY(capabilities) AND NEW.action IN ('Abastecimento solicitado','Solicitação de abastecimento cancelada')
          AND EXISTS (SELECT 1 FROM appointments WHERE id = NEW.entity_id AND requester_id = NEW.author_id))
      OR ('cadastros' = ANY(capabilities) AND NEW.action LIKE 'Cadastros gerais:%')
      OR ('planejamento' = ANY(capabilities) AND (NEW.action LIKE 'Fluxo:%' OR NEW.action LIKE 'Planejamento:%'))
      OR (('cadastros' = ANY(capabilities) OR 'manutencao' = ANY(capabilities)) AND NEW.action = 'Condição técnica: impedimento registrado')
      OR ('manutencao' = ANY(capabilities) AND (NEW.action = 'Condição técnica: liberação técnica' OR NEW.action LIKE 'Manutenção:%'))
      OR ('operacao' = ANY(capabilities) AND (NEW.action LIKE 'Operação:%' OR NEW.action = 'Condição técnica: NC crítica' OR NEW.action = 'Manutenção: leitura registrada'))
      OR ('financeiro' = ANY(capabilities) AND NEW.action LIKE 'Financeiro:%')
      OR ('ferramentaria' = ANY(capabilities) AND NEW.action LIKE 'Ferramentaria:%')
      OR ('comercial' = ANY(capabilities) AND NEW.action IN ('Planejamento: OS lançada','Planejamento: OS cancelada')
          AND EXISTS (SELECT 1 FROM berth_bookings k JOIN work_orders w ON w.number = k.os_number WHERE w.id = NEW.entity_id))
      OR ('comercial' = ANY(capabilities) AND NEW.action = 'Comercial: empresa cliente cadastrada'
          AND EXISTS (SELECT 1 FROM portal_clients WHERE org_id = NEW.entity_id AND created_by = NEW.author_id))
      OR (NEW.action LIKE 'Exportação:%' AND NEW.entity_id IS NOT NULL
          AND ('planejamento' = ANY(capabilities) OR 'acompanhamento' = ANY(capabilities) OR 'operacao' = ANY(capabilities) OR 'financeiro' = ANY(capabilities) OR 'ferramentaria' = ANY(capabilities)))
    )) THEN
    RAISE EXCEPTION 'Auditoria sem autorização';
  END IF;
  RETURN NEW;
END $$;

DO $$ DECLARE f regprocedure; BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = current_schema() AND p.proname LIKE 'nautilus\_%' LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path TO %I', f, current_schema());
  END LOOP;
END $$;
