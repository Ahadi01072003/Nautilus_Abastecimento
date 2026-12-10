-- NAUTILUS · Comercial v2, Entrega 1: CNPJs da empresa, classe do cliente (Spot, Recorrente, Fixo) e histórico, cadastro do portal em análise,
-- preços por classe (serviços e tipos de equipamento), preço especial por cliente, classe congelada no pedido, auditoria e avisos novos.
-- Idempotente: reaplicar não muda nada (IF NOT EXISTS, preenchimento só onde falta).
SET LOCAL lock_timeout='15s';

-- Uma empresa pode ter vários CNPJs; um CNPJ é de uma empresa só. A raiz (8 primeiros caracteres) liga matriz e filiais.
CREATE TABLE IF NOT EXISTS org_cnpjs (
  cnpj char(14) PRIMARY KEY CHECK (cnpj ~ '^[0-9A-Z]{12}[0-9]{2}$'),
  org_id text NOT NULL REFERENCES requester_orgs(id),
  created_at text NOT NULL,
  created_by text REFERENCES members(id),
  created_by_name text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS org_cnpjs_org_idx ON org_cnpjs (org_id);
CREATE INDEX IF NOT EXISTS org_cnpjs_root_idx ON org_cnpjs (substr(cnpj, 1, 8));

-- Classe do cliente. `from_class` nulo no histórico = classe dada na abertura do portal.
ALTER TABLE portal_clients ADD COLUMN IF NOT EXISTS client_class text NOT NULL DEFAULT 'spot';
ALTER TABLE portal_clients DROP CONSTRAINT IF EXISTS portal_clients_client_class_check;
ALTER TABLE portal_clients ADD CONSTRAINT portal_clients_client_class_check CHECK (client_class IN ('spot','recorrente','fixo'));

CREATE TABLE IF NOT EXISTS portal_client_class_history (
  id text PRIMARY KEY,
  org_id text NOT NULL REFERENCES portal_clients(org_id),
  from_class text CHECK (from_class IN ('spot','recorrente','fixo')),
  to_class text NOT NULL CHECK (to_class IN ('spot','recorrente','fixo')),
  reason text NOT NULL DEFAULT '',
  changed_at text NOT NULL,
  changed_by text REFERENCES members(id),
  changed_by_name text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS portal_client_class_history_org_idx ON portal_client_class_history (org_id, changed_at);

-- Cadastro feito pelo próprio cliente, sem senha: o Comercial aprova ou recusa. `target_org_id` é a empresa do pedido de acesso
-- ou, na empresa nova, a sugestão (CNPJ exato ou raiz) para vincular.
CREATE TABLE IF NOT EXISTS portal_signups (
  id text PRIMARY KEY,
  kind text NOT NULL CHECK (kind IN ('empresa_nova','acesso')),
  cnpj char(14) NOT NULL CHECK (cnpj ~ '^[0-9A-Z]{12}[0-9]{2}$'),
  legal_name text NOT NULL,
  trade_name text NOT NULL DEFAULT '',
  company_phone text NOT NULL,
  city text NOT NULL,
  uf char(2) NOT NULL,
  person_name text NOT NULL,
  email text NOT NULL CHECK (email = lower(email)),
  person_phone text NOT NULL,
  job_title text NOT NULL,
  terms_version int NOT NULL,
  terms_accepted_at text NOT NULL,
  target_org_id text REFERENCES requester_orgs(id),
  status text NOT NULL DEFAULT 'em_analise' CHECK (status IN ('em_analise','aprovado','recusado')),
  refuse_reason text NOT NULL DEFAULT '',
  decided_at text,
  decided_by text REFERENCES members(id),
  decided_by_name text NOT NULL DEFAULT '',
  result_org_id text REFERENCES requester_orgs(id),
  result_user_id text REFERENCES portal_users(id),
  created_at text NOT NULL,
  version int NOT NULL DEFAULT 0,
  CHECK (kind = 'empresa_nova' OR target_org_id IS NOT NULL)
);
-- Um e-mail só tem um cadastro aberto (em análise ou recusado): o segundo envio simultâneo falha aqui (23505).
CREATE UNIQUE INDEX IF NOT EXISTS portal_signups_email_open_key ON portal_signups (email) WHERE status IN ('em_analise','recusado');
CREATE INDEX IF NOT EXISTS portal_signups_status_idx ON portal_signups (status, created_at);
CREATE INDEX IF NOT EXISTS portal_signups_cnpj_open_idx ON portal_signups (cnpj) WHERE status = 'em_analise';

-- Preços por classe: o Spot continua em `hourly_cents`; Recorrente = Spot × 0,9 e Fixo = Spot × 0,8 na dezena de reais
-- (mesma regra de `derivedPrices`, em `lib/commercial-pricing.ts`; o teste da migração confere os dois).
ALTER TABLE portal_services ADD COLUMN IF NOT EXISTS recorrente_cents int;
ALTER TABLE portal_services ADD COLUMN IF NOT EXISTS fixo_cents int;
UPDATE portal_services SET recorrente_cents = round(hourly_cents * 0.9 / 1000.0) * 1000, fixo_cents = round(hourly_cents * 0.8 / 1000.0) * 1000 WHERE recorrente_cents IS NULL;
UPDATE portal_services SET fixo_cents = round(hourly_cents * 0.8 / 1000.0) * 1000 WHERE fixo_cents IS NULL;
ALTER TABLE portal_services ALTER COLUMN recorrente_cents SET NOT NULL;
ALTER TABLE portal_services ALTER COLUMN fixo_cents SET NOT NULL;
ALTER TABLE portal_services DROP CONSTRAINT IF EXISTS portal_services_recorrente_cents_check;
ALTER TABLE portal_services ADD CONSTRAINT portal_services_recorrente_cents_check CHECK (recorrente_cents BETWEEN 0 AND 100000000);
ALTER TABLE portal_services DROP CONSTRAINT IF EXISTS portal_services_fixo_cents_check;
ALTER TABLE portal_services ADD CONSTRAINT portal_services_fixo_cents_check CHECK (fixo_cents BETWEEN 0 AND 100000000);

-- Tipo sem Spot fica sem os três (a tela mostra "Sem preço"); com Spot, tem os três.
ALTER TABLE equipment_types ADD COLUMN IF NOT EXISTS recorrente_cents int;
ALTER TABLE equipment_types ADD COLUMN IF NOT EXISTS fixo_cents int;
UPDATE equipment_types SET recorrente_cents = round(hourly_cents * 0.9 / 1000.0) * 1000, fixo_cents = round(hourly_cents * 0.8 / 1000.0) * 1000 WHERE recorrente_cents IS NULL AND hourly_cents IS NOT NULL;
UPDATE equipment_types SET fixo_cents = round(hourly_cents * 0.8 / 1000.0) * 1000 WHERE fixo_cents IS NULL AND hourly_cents IS NOT NULL;
ALTER TABLE equipment_types DROP CONSTRAINT IF EXISTS equipment_types_recorrente_cents_check;
ALTER TABLE equipment_types ADD CONSTRAINT equipment_types_recorrente_cents_check CHECK (recorrente_cents IS NULL OR recorrente_cents BETWEEN 0 AND 100000000);
ALTER TABLE equipment_types DROP CONSTRAINT IF EXISTS equipment_types_fixo_cents_check;
ALTER TABLE equipment_types ADD CONSTRAINT equipment_types_fixo_cents_check CHECK (fixo_cents IS NULL OR fixo_cents BETWEEN 0 AND 100000000);
ALTER TABLE equipment_types DROP CONSTRAINT IF EXISTS equipment_types_prices_all_or_none;
ALTER TABLE equipment_types ADD CONSTRAINT equipment_types_prices_all_or_none CHECK ((hourly_cents IS NULL) = (recorrente_cents IS NULL) AND (hourly_cents IS NULL) = (fixo_cents IS NULL));

-- Preço especial por cliente: sobrescreve a tabela da classe para um serviço ou um tipo de equipamento (um deles, nunca os dois).
CREATE TABLE IF NOT EXISTS portal_client_prices (
  id text PRIMARY KEY,
  org_id text NOT NULL REFERENCES portal_clients(org_id),
  service_id text REFERENCES portal_services(id),
  equipment_type_id text REFERENCES equipment_types(id),
  hourly_cents int NOT NULL CHECK (hourly_cents BETWEEN 0 AND 100000000),
  updated_at text NOT NULL,
  updated_by text REFERENCES members(id),
  updated_by_name text NOT NULL DEFAULT '',
  CHECK ((service_id IS NULL) <> (equipment_type_id IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS portal_client_prices_service_key ON portal_client_prices (org_id, service_id) WHERE service_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS portal_client_prices_type_key ON portal_client_prices (org_id, equipment_type_id) WHERE equipment_type_id IS NOT NULL;

-- Classe do cliente no momento do pedido (a fila usa Fixo > Recorrente > Spot, depois quem pediu primeiro). Os pedidos antigos
-- ficam Spot (DEFAULT); a classe congelada nunca é reescrita numa reaplicação.
ALTER TABLE berth_bookings ADD COLUMN IF NOT EXISTS client_class text NOT NULL DEFAULT 'spot';
ALTER TABLE berth_bookings DROP CONSTRAINT IF EXISTS berth_bookings_client_class_check;
ALTER TABLE berth_bookings ADD CONSTRAINT berth_bookings_client_class_check CHECK (client_class IN ('spot','recorrente','fixo'));

DO $$ DECLARE t text; r text; BEGIN
  FOREACH t IN ARRAY ARRAY['org_cnpjs','portal_client_class_history','portal_signups','portal_client_prices'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON TABLE %I FROM %I', t, r); END IF;
    END LOOP;
  END LOOP;
END $$;

-- Auditoria: corpo igual ao da 0042, mais as ações do Comercial para quem tem o acesso (lista fechada, não curinga).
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
      OR ('operacao' = ANY(capabilities) AND NEW.action IN ('Manutenção: checklist do equipamento concluído','Manutenção: corretiva aberta por NC crítica'))
      OR ('manutencao' = ANY(capabilities) AND NEW.action = 'Condição técnica: NC crítica')
      OR ('financeiro' = ANY(capabilities) AND NEW.action LIKE 'Financeiro:%')
      OR ('ferramentaria' = ANY(capabilities) AND NEW.action LIKE 'Ferramentaria:%')
      OR ('comercial' = ANY(capabilities) AND NEW.action IN ('Planejamento: OS lançada','Planejamento: OS cancelada')
          AND EXISTS (SELECT 1 FROM berth_bookings k JOIN work_orders w ON w.number = k.os_number WHERE w.id = NEW.entity_id))
      OR ('comercial' = ANY(capabilities) AND NEW.action = 'Comercial: empresa cliente cadastrada'
          AND EXISTS (SELECT 1 FROM portal_clients WHERE org_id = NEW.entity_id AND created_by = NEW.author_id))
      OR ('comercial' = ANY(capabilities) AND NEW.action IN ('Comercial: cadastro aprovado','Comercial: cadastro recusado','Comercial: cadastro reaberto','Comercial: classe do cliente alterada','Comercial: serviço salvo','Comercial: preço do tipo de equipamento alterado','Comercial: preço especial alterado','Comercial: CNPJ vinculado à empresa'))
      OR ('manutencao' = ANY(capabilities) AND NEW.action = 'Exportação: documento de equipamento' AND NEW.entity_id IS NOT NULL)
      OR (NEW.action LIKE 'Exportação:%' AND NEW.entity_id IS NOT NULL
          AND ('planejamento' = ANY(capabilities) OR 'acompanhamento' = ANY(capabilities) OR 'operacao' = ANY(capabilities) OR 'financeiro' = ANY(capabilities) OR 'ferramentaria' = ANY(capabilities)))
    )) THEN
    RAISE EXCEPTION 'Auditoria sem autorização';
  END IF;
  RETURN NEW;
END $$;

-- Avisos do Comercial: entram no padrão da Gestão (no fim, na ordem do catálogo) e nas listas personalizadas de quem tem o acesso Comercial ou é da Gestão (que guarda capabilities vazias),
-- só quando ainda faltam (reaplicar não repete). Lista vazia ('{}') é "não recebo nada" e não ganha aviso; nulo segue o perfil.
UPDATE alert_profile_defaults SET types = types || ARRAY['portal_cadastro'] WHERE profile = 'manager' AND NOT ('portal_cadastro' = ANY(types));
UPDATE alert_profile_defaults SET types = types || ARRAY['portal_pedido'] WHERE profile = 'manager' AND NOT ('portal_pedido' = ANY(types));
UPDATE alert_profile_defaults SET types = types || ARRAY['portal_resposta'] WHERE profile = 'manager' AND NOT ('portal_resposta' = ANY(types));
UPDATE members SET alert_types = alert_types || ARRAY['portal_cadastro'] WHERE alert_types IS NOT NULL AND cardinality(alert_types) > 0 AND ('comercial' = ANY(capabilities) OR profile = 'manager') AND NOT ('portal_cadastro' = ANY(alert_types));
UPDATE members SET alert_types = alert_types || ARRAY['portal_pedido'] WHERE alert_types IS NOT NULL AND cardinality(alert_types) > 0 AND ('comercial' = ANY(capabilities) OR profile = 'manager') AND NOT ('portal_pedido' = ANY(alert_types));
UPDATE members SET alert_types = alert_types || ARRAY['portal_resposta'] WHERE alert_types IS NOT NULL AND cardinality(alert_types) > 0 AND ('comercial' = ANY(capabilities) OR profile = 'manager') AND NOT ('portal_resposta' = ANY(alert_types));

DO $$ DECLARE f regprocedure; BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = current_schema() AND p.proname LIKE 'nautilus\_%' LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path TO %I', f, current_schema());
  END LOOP;
END $$;
