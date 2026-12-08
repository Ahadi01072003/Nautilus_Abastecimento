-- NAUTILUS · Manutenção (Entrega 1, base): tipo macro e valor/hora no tipo de equipamento; checklist do equipamento
-- fora da OS, com horímetro e leitura; corretiva com origem, parada, custos e lucro cessante; tratamento das não
-- conformidades comuns. Só estrutura: não classifica tipos, não define valor/hora e não cria modelos de checklist.
SET LOCAL lock_timeout='15s';

-- Tipo macro (lista fixa) e valor/hora em centavos (base do lucro cessante). Os dois são opcionais: o tipo fica
-- "sem tipo macro" até alguém classificar.
ALTER TABLE equipment_types ADD COLUMN IF NOT EXISTS macro_type text;
ALTER TABLE equipment_types ADD COLUMN IF NOT EXISTS hourly_cents integer;
ALTER TABLE equipment_types DROP CONSTRAINT IF EXISTS equipment_types_macro_type_check;
ALTER TABLE equipment_types ADD CONSTRAINT equipment_types_macro_type_check
  CHECK (macro_type IS NULL OR macro_type IN ('empilhadeira','guindaste_trelicado','guindaste_apoio','ponte_rolante','pemt','pta'));
ALTER TABLE equipment_types DROP CONSTRAINT IF EXISTS equipment_types_hourly_cents_check;
ALTER TABLE equipment_types ADD CONSTRAINT equipment_types_hourly_cents_check CHECK (hourly_cents IS NULL OR hourly_cents BETWEEN 0 AND 100000000);

-- Checklist do equipamento: vale a OS (como hoje) ou o equipamento com o horímetro. Sem OS, só conclui com a leitura
-- que o horímetro gerou. Sem OS, a chave composta (OS, etapa) tem coluna nula e não é conferida.
ALTER TABLE checklist_instances ALTER COLUMN work_order_id DROP NOT NULL;
ALTER TABLE checklist_instances ADD COLUMN IF NOT EXISTS hourmeter numeric(12,1);
ALTER TABLE checklist_instances ADD COLUMN IF NOT EXISTS reading_id text REFERENCES equipment_readings(id);
ALTER TABLE checklist_instances DROP CONSTRAINT IF EXISTS checklist_instances_hourmeter_check;
ALTER TABLE checklist_instances ADD CONSTRAINT checklist_instances_hourmeter_check CHECK (hourmeter IS NULL OR hourmeter BETWEEN 0 AND 100000000);
ALTER TABLE checklist_instances DROP CONSTRAINT IF EXISTS instance_scope;
ALTER TABLE checklist_instances ADD CONSTRAINT instance_scope CHECK (work_order_id IS NOT NULL OR (equipment_id IS NOT NULL AND hourmeter IS NOT NULL));
ALTER TABLE checklist_instances DROP CONSTRAINT IF EXISTS instance_reading;
ALTER TABLE checklist_instances ADD CONSTRAINT instance_reading CHECK (work_order_id IS NOT NULL OR status = 'rascunho' OR reading_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_checklist_instances_equipment ON checklist_instances (equipment_id, completed_at) WHERE work_order_id IS NULL;

-- Leitura de horímetro que vem do checklist do equipamento.
ALTER TABLE equipment_readings DROP CONSTRAINT IF EXISTS equipment_readings_source_check;
ALTER TABLE equipment_readings ADD CONSTRAINT equipment_readings_source_check CHECK (source IN ('manual','manutencao','checklist'));

-- Corretiva: origem (ligada ao checklist e à pergunta quando vem de checklist), parada própria (separada do
-- trabalho), custos de peças e de mão de obra e lucro cessante congelado, tudo em centavos.
ALTER TABLE maintenance_records ADD COLUMN IF NOT EXISTS origin text NOT NULL DEFAULT 'outro';
ALTER TABLE maintenance_records ADD COLUMN IF NOT EXISTS checklist_instance_id text REFERENCES checklist_instances(id);
ALTER TABLE maintenance_records ADD COLUMN IF NOT EXISTS checklist_question_id text;
ALTER TABLE maintenance_records ADD COLUMN IF NOT EXISTS downtime_start text;
ALTER TABLE maintenance_records ADD COLUMN IF NOT EXISTS downtime_end text;
ALTER TABLE maintenance_records ADD COLUMN IF NOT EXISTS parts_cents integer;
ALTER TABLE maintenance_records ADD COLUMN IF NOT EXISTS labor_cents integer;
ALTER TABLE maintenance_records ADD COLUMN IF NOT EXISTS lost_hours numeric(10,2);
ALTER TABLE maintenance_records ADD COLUMN IF NOT EXISTS lost_cents integer;
ALTER TABLE maintenance_records DROP CONSTRAINT IF EXISTS maintenance_records_origin_check;
ALTER TABLE maintenance_records ADD CONSTRAINT maintenance_records_origin_check CHECK (origin IN ('checklist','operacao','inspecao','outro'));
ALTER TABLE maintenance_records DROP CONSTRAINT IF EXISTS maintenance_records_parts_cents_check;
ALTER TABLE maintenance_records ADD CONSTRAINT maintenance_records_parts_cents_check CHECK (parts_cents IS NULL OR parts_cents >= 0);
ALTER TABLE maintenance_records DROP CONSTRAINT IF EXISTS maintenance_records_labor_cents_check;
ALTER TABLE maintenance_records ADD CONSTRAINT maintenance_records_labor_cents_check CHECK (labor_cents IS NULL OR labor_cents >= 0);
ALTER TABLE maintenance_records DROP CONSTRAINT IF EXISTS maintenance_records_lost_check;
ALTER TABLE maintenance_records ADD CONSTRAINT maintenance_records_lost_check CHECK ((lost_hours IS NULL OR lost_hours >= 0) AND (lost_cents IS NULL OR lost_cents >= 0));
ALTER TABLE maintenance_records DROP CONSTRAINT IF EXISTS record_downtime;
ALTER TABLE maintenance_records ADD CONSTRAINT record_downtime
  CHECK (downtime_end IS NULL OR (downtime_start IS NOT NULL AND downtime_end::timestamptz > downtime_start::timestamptz));
ALTER TABLE maintenance_records DROP CONSTRAINT IF EXISTS record_origin;
ALTER TABLE maintenance_records ADD CONSTRAINT record_origin CHECK ((origin = 'checklist') = (checklist_instance_id IS NOT NULL));

-- Corretivas paradas já registradas: a parada começa no início da corretiva e termina quando o equipamento voltou a
-- operar, na conclusão ou na liberação técnica do impedimento dela, o que veio primeiro (least ignora o que é nulo).
-- Aberta com o impedimento ainda aberto, a parada continua aberta. Uma liberação anterior ao início (o início pode ser
-- informado até 5 minutos à frente) não conta: a parada não termina antes de começar. Compara como instante e grava
-- o texto original. A trava não deixa mexer em registro concluído, então fica desligada só durante este preenchimento.
ALTER TABLE maintenance_records DISABLE TRIGGER maintenance_guard;
WITH stop AS (
  SELECT r.id, r.ended_at,
         CASE WHEN i.released_at::timestamptz > r.started_at::timestamptz THEN i.released_at END AS released_at
    FROM maintenance_records r LEFT JOIN equipment_impediments i ON i.id = r.impediment_id
   WHERE r.kind = 'corretiva' AND r.stopped = 1 AND r.downtime_start IS NULL)
UPDATE maintenance_records r SET downtime_start = r.started_at,
  downtime_end = CASE WHEN least(stop.ended_at::timestamptz, stop.released_at::timestamptz) = stop.released_at::timestamptz
                      THEN stop.released_at ELSE stop.ended_at END
  FROM stop WHERE stop.id = r.id;
ALTER TABLE maintenance_records ENABLE TRIGGER maintenance_guard;

-- Registro em andamento pode ser completado; concluído só pode ser anulado pelo gestor, com motivo, ou receber os
-- custos de peças e de mão de obra lançados depois (só eles). Origem, ligação ao checklist e início da parada não
-- mudam depois do registro.
CREATE OR REPLACE FUNCTION nautilus_maintenance_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Registro de manutenção não pode ser apagado'; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.started_at::timestamptz > now() + interval '5 minutes' THEN RAISE EXCEPTION 'Manutenção com início no futuro'; END IF;
  ELSE
    IF NEW.kind <> OLD.kind OR NEW.equipment_id <> OLD.equipment_id OR NEW.plan_id IS DISTINCT FROM OLD.plan_id OR NEW.cycle IS DISTINCT FROM OLD.cycle
       OR NEW.started_at <> OLD.started_at OR NEW.created_by <> OLD.created_by OR NEW.operation_key <> OLD.operation_key
       OR NEW.origin <> OLD.origin OR NEW.checklist_instance_id IS DISTINCT FROM OLD.checklist_instance_id
       OR NEW.checklist_question_id IS DISTINCT FROM OLD.checklist_question_id OR NEW.downtime_start IS DISTINCT FROM OLD.downtime_start THEN
      RAISE EXCEPTION 'Registro de manutenção não pode ser alterado';
    END IF;
    IF OLD.status = 'anulada' THEN RAISE EXCEPTION 'Registro de manutenção não pode ser alterado'; END IF;
    IF OLD.status = 'concluida' AND NOT (
         (NEW.status = 'anulada' AND NEW.ended_at IS NOT DISTINCT FROM OLD.ended_at
          AND NEW.items = OLD.items AND NEW.nonconformities = OLD.nonconformities AND NEW.notes = OLD.notes AND NEW.reading IS NOT DISTINCT FROM OLD.reading)
         OR (to_jsonb(NEW) - 'parts_cents' - 'labor_cents') = (to_jsonb(OLD) - 'parts_cents' - 'labor_cents')) THEN
      RAISE EXCEPTION 'Registro de manutenção concluído não pode ser alterado';
    END IF;
    IF NEW.status = 'anulada' THEN
      IF NOT EXISTS (SELECT 1 FROM members WHERE id = NEW.voided_by AND active = 1 AND profile = 'manager') THEN RAISE EXCEPTION 'Anulação de manutenção exige gestor'; END IF;
      IF length(trim(coalesce(NEW.void_reason,''))) = 0 THEN RAISE EXCEPTION 'Anulação de manutenção exige motivo'; END IF;
    END IF;
  END IF;
  IF NEW.ended_at IS NOT NULL THEN
    IF NEW.ended_at::timestamptz <= NEW.started_at::timestamptz THEN RAISE EXCEPTION 'Fim da manutenção deve ser depois do início'; END IF;
    IF NEW.ended_at::timestamptz > now() + interval '5 minutes' THEN RAISE EXCEPTION 'Manutenção com fim no futuro'; END IF;
  END IF;
  RETURN NEW;
END $$;

-- Tratamento de uma não conformidade comum do checklist do equipamento: encerra o grupo equipamento + modelo + item
-- (texto da pergunta em minúsculas, sem espaços nas pontas) até aquele instante, com uma corretiva ou "sem ação" e
-- motivo. Fica registrado e não muda mais.
CREATE TABLE IF NOT EXISTS checklist_nc_closures (
  id text PRIMARY KEY,
  equipment_id text NOT NULL REFERENCES equipment(id),
  template_id text NOT NULL REFERENCES checklist_templates(id),
  item_key text NOT NULL CHECK (length(item_key) BETWEEN 1 AND 500),
  action text NOT NULL CHECK (action IN ('corretiva','sem_acao')),
  reason text NOT NULL DEFAULT '',
  record_id text REFERENCES maintenance_records(id),
  closed_at text NOT NULL,
  closed_by text NOT NULL REFERENCES members(id),
  closed_by_name text NOT NULL,
  operation_key text NOT NULL UNIQUE,
  CONSTRAINT closure_record CHECK ((action = 'corretiva') = (record_id IS NOT NULL)),
  CONSTRAINT closure_reason CHECK (action <> 'sem_acao' OR length(trim(reason)) > 0)
);
CREATE INDEX IF NOT EXISTS idx_checklist_nc_closures_item ON checklist_nc_closures (equipment_id, template_id, item_key, closed_at);

CREATE OR REPLACE FUNCTION nautilus_nc_closure_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Tratamento de não conformidade não pode ser alterado'; END $$;
CREATE OR REPLACE TRIGGER nc_closure_immutable BEFORE UPDATE OR DELETE ON checklist_nc_closures FOR EACH ROW EXECUTE FUNCTION nautilus_nc_closure_immutable();

DO $$ DECLARE r text; BEGIN
  EXECUTE 'ALTER TABLE checklist_nc_closures ENABLE ROW LEVEL SECURITY';
  FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON TABLE checklist_nc_closures FROM %I', r); END IF;
  END LOOP;
END $$;

-- Auditoria: corpo igual ao da 0036, mais as ações do checklist do equipamento (fora da OS). Quem tem Operação
-- conclui o checklist e a NC crítica abre a corretiva na mesma transação; quem tem Manutenção também preenche o
-- checklist e registra a NC crítica que impede o equipamento.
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
