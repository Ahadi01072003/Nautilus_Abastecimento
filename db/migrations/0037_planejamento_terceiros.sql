-- NAUTILUS · Planejamento: OS executada por terceiros (não consome HH nem a barra de duração).
SET LOCAL lock_timeout='15s';

ALTER TABLE plans ADD COLUMN IF NOT EXISTS third_party smallint NOT NULL DEFAULT 0 CHECK (third_party IN (0,1));

DO $$ DECLARE f regprocedure; BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = current_schema() AND p.proname LIKE 'nautilus\_%' LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path TO %I', f, current_schema());
  END LOOP;
END $$;
