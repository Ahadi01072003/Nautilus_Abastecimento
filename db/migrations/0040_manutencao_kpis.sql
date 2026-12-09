-- NAUTILUS · Manutenção (Entrega 2, KPIs): a jornada de trabalho da frota (janela diária, horário de São Paulo) vira
-- configuração guardada. O lucro cessante congelado de uma corretiva concluída conta só as horas dentro dela.
-- Uma linha só ('frota'), 08:00–20:00 de início; o fim pode ser 24:00 (meia-noite).
SET LOCAL lock_timeout='15s';

CREATE TABLE IF NOT EXISTS maintenance_settings (
  id text PRIMARY KEY CHECK (id = 'frota'),
  jornada_start text NOT NULL,
  jornada_end text NOT NULL,
  updated_at text NOT NULL,
  updated_by text REFERENCES members(id),
  updated_by_name text,
  CONSTRAINT maintenance_settings_format_check
    CHECK (jornada_start ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND jornada_end ~ '^(([01][0-9]|2[0-3]):[0-5][0-9]|24:00)$'),
  CONSTRAINT maintenance_settings_order_check CHECK (jornada_end > jornada_start)
);
INSERT INTO maintenance_settings (id, jornada_start, jornada_end, updated_at)
  VALUES ('frota', '08:00', '20:00', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
  ON CONFLICT (id) DO NOTHING;

DO $$ DECLARE r text; BEGIN
  EXECUTE 'ALTER TABLE maintenance_settings ENABLE ROW LEVEL SECURITY';
  FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON TABLE maintenance_settings FROM %I', r); END IF;
  END LOOP;
END $$;

DO $$ DECLARE f regprocedure; BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = current_schema() AND p.proname LIKE 'nautilus\_%' LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path TO %I', f, current_schema());
  END LOOP;
END $$;
