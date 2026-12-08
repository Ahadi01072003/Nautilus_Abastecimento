-- NAUTILUS · Operação: impacto que pausa a OS (todas as etapas em execução) até ser finalizado.
SET LOCAL lock_timeout='15s';

ALTER TABLE occurrences ADD COLUMN IF NOT EXISTS pauses_os smallint NOT NULL DEFAULT 0 CHECK (pauses_os IN (0,1));

-- Apontamento não é apagado nem reescrito: só pode ser resolvido (uma vez). "Pausa a OS" também não muda.
CREATE OR REPLACE FUNCTION nautilus_occurrence_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Apontamento não pode ser apagado'; END IF;
  IF OLD.status = 'resolvido' OR NEW.status <> 'resolvido' OR NEW.description <> OLD.description OR NEW.kind <> OLD.kind
     OR NEW.os_step_id <> OLD.os_step_id OR NEW.occurred_at <> OLD.occurred_at OR NEW.blocking <> OLD.blocking
     OR NEW.pauses_os <> OLD.pauses_os THEN
    RAISE EXCEPTION 'Apontamento não pode ser alterado';
  END IF;
  RETURN NEW;
END $$;

DO $$ DECLARE f regprocedure; BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = current_schema() AND p.proname LIKE 'nautilus\_%' LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path TO %I', f, current_schema());
  END LOOP;
END $$;
