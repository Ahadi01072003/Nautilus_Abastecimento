-- NAUTILUS · Notificações por perfil (Entrega 3): avisos gravados na mesma transação da ação, um recibo por pessoa
-- (lido ou não), padrão de tipos por perfil e ajuste por pessoa no cadastro. A rotina das 08h guarda o dia em que
-- rodou e quais preventivas já avisou. As sementes são iguais a DEFAULT_PROFILE_TYPES (lib/alert-types.ts).
SET LOCAL lock_timeout='15s';

CREATE TABLE IF NOT EXISTS alert_profile_defaults (
  profile text PRIMARY KEY,
  types text[] NOT NULL,
  updated_at text NOT NULL,
  updated_by text
);
INSERT INTO alert_profile_defaults (profile, types, updated_at) VALUES
  ('manager', ARRAY['nc_critica','corretiva_aberta','equipamento_liberado','preventiva_atrasada','os_cancelada','os_impacto','abast_solicitacao','estoque_minimo'], to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  ('planner', ARRAY['nc_critica','equipamento_liberado','os_cancelada','os_impacto','abast_solicitacao'], to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  ('operator', ARRAY['nc_critica','equipamento_liberado','os_lancada','os_cancelada'], to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  ('maintainer', ARRAY['nc_critica','corretiva_aberta','equipamento_liberado','preventiva_atrasada'], to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  ('fueler', ARRAY['abast_agendado'], to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  ('almoxarife', ARRAY[]::text[], to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
  ON CONFLICT (profile) DO NOTHING;

-- Nulo = a pessoa segue o padrão do perfil.
ALTER TABLE members ADD COLUMN IF NOT EXISTS alert_types text[];

CREATE TABLE IF NOT EXISTS alerts (
  id text PRIMARY KEY,
  type text NOT NULL,
  severity text NOT NULL,
  title text NOT NULL,
  detail text NOT NULL DEFAULT '',
  refs jsonb NOT NULL DEFAULT '{}',
  org_id text,
  dedupe_key text NOT NULL UNIQUE,
  actor_id text,
  created_at text NOT NULL,
  -- Lembretes (7.9): só avisos que repetem. Preenchido quando a causa deixa de estar aberta; nulo = ainda repete.
  resolved_at text
);
CREATE INDEX IF NOT EXISTS alerts_created_idx ON alerts (created_at);

CREATE TABLE IF NOT EXISTS alert_receipts (
  alert_id text NOT NULL REFERENCES alerts(id) ON DELETE CASCADE,
  member_id text NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  created_at text NOT NULL,
  read_at text,
  -- Última vez que o pop-up foi mostrado à pessoa: o lembrete volta 1 h depois.
  shown_at text,
  -- Recibo do autor que resolve a causa: nasce já lido, fora do sino e do pop-up, até o primeiro lembrete (que o torna visível).
  hidden boolean NOT NULL DEFAULT false,
  PRIMARY KEY (alert_id, member_id)
);
CREATE INDEX IF NOT EXISTS alert_receipts_member_idx ON alert_receipts (member_id, created_at DESC);
CREATE INDEX IF NOT EXISTS alert_receipts_unread_idx ON alert_receipts (member_id) WHERE read_at IS NULL;

-- Rotina diária: o dia (São Paulo) em que já rodou, e as preventivas (plano + ciclo) que já avisou.
CREATE TABLE IF NOT EXISTS alert_sweeps (
  day text PRIMARY KEY,
  ran_at text NOT NULL
);
CREATE TABLE IF NOT EXISTS alert_preventive_seen (
  plan_id text NOT NULL,
  cycle integer NOT NULL,
  alert_id text,
  created_at text NOT NULL,
  PRIMARY KEY (plan_id, cycle)
);

-- Defesa: um ambiente que tenha recebido uma versão anterior desta migração ganha as colunas sem erro.
ALTER TABLE alerts ADD COLUMN IF NOT EXISTS resolved_at text;
ALTER TABLE alert_receipts ADD COLUMN IF NOT EXISTS shown_at text;
ALTER TABLE alert_receipts ADD COLUMN IF NOT EXISTS hidden boolean NOT NULL DEFAULT false;
ALTER TABLE alert_preventive_seen ADD COLUMN IF NOT EXISTS alert_id text;
-- A página de corretivas e o aviso de NC crítica / liberação procuram a corretiva pelo impedimento.
CREATE INDEX IF NOT EXISTS maintenance_records_impediment_idx ON maintenance_records (impediment_id);

DO $$ DECLARE t text; r text; BEGIN
  FOREACH t IN ARRAY ARRAY['alert_profile_defaults','alerts','alert_receipts','alert_sweeps','alert_preventive_seen'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON TABLE %I FROM %I', t, r); END IF;
    END LOOP;
  END LOOP;
END $$;
