-- NAUTILUS · Documentos dos equipamentos: o download do arquivo entra na auditoria como 'Exportação: documento de equipamento'.
-- Corpo igual ao da 0039, mais essa única ação para quem tem Manutenção (as demais exportações seguem como estavam).
SET LOCAL lock_timeout='15s';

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
      OR ('manutencao' = ANY(capabilities) AND NEW.action = 'Exportação: documento de equipamento' AND NEW.entity_id IS NOT NULL)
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
