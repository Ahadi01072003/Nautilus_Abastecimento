-- NAUTILUS · Comercial v2, Entrega 2 (pedido livre): documentos do serviço, linhas do pedido (serviço + equipamentos), ciência dos documentos,
-- responsável a bordo, período pedido x período proposto. O pedido original nunca é sobrescrito: a proposta mora nas colunas `proposed_*`.
-- Idempotente: reaplicar não muda nada (IF NOT EXISTS, preenchimento só onde falta).
SET LOCAL lock_timeout='15s';

-- Documentos que o cliente deve providenciar (lista de {name, description}, validada pela aplicação) e se já foi sugerida a lista.
ALTER TABLE portal_services ADD COLUMN IF NOT EXISTS documents jsonb NOT NULL DEFAULT '[]';
ALTER TABLE portal_services DROP CONSTRAINT IF EXISTS portal_services_documents_check;
ALTER TABLE portal_services ADD CONSTRAINT portal_services_documents_check CHECK (jsonb_typeof(documents) = 'array');
ALTER TABLE portal_services ADD COLUMN IF NOT EXISTS documents_suggested smallint NOT NULL DEFAULT 0;
ALTER TABLE portal_services DROP CONSTRAINT IF EXISTS portal_services_documents_suggested_check;
ALTER TABLE portal_services ADD CONSTRAINT portal_services_documents_suggested_check CHECK (documents_suggested IN (0,1));

-- Pedido: ciência dos documentos (lista que o cliente viu), responsável a bordo, período proposto e período pedido (congelado no envio).
ALTER TABLE berth_bookings ADD COLUMN IF NOT EXISTS documents_ack jsonb;
ALTER TABLE berth_bookings DROP CONSTRAINT IF EXISTS berth_bookings_documents_ack_check;
ALTER TABLE berth_bookings ADD CONSTRAINT berth_bookings_documents_ack_check CHECK (documents_ack IS NULL OR jsonb_typeof(documents_ack) = 'array');
ALTER TABLE berth_bookings ADD COLUMN IF NOT EXISTS documents_ack_at text;
ALTER TABLE berth_bookings ADD COLUMN IF NOT EXISTS onboard_name text NOT NULL DEFAULT '';
ALTER TABLE berth_bookings ADD COLUMN IF NOT EXISTS onboard_phone text NOT NULL DEFAULT '';
ALTER TABLE berth_bookings ADD COLUMN IF NOT EXISTS proposed_starts_at timestamptz;
ALTER TABLE berth_bookings ADD COLUMN IF NOT EXISTS proposed_ends_at timestamptz;
ALTER TABLE berth_bookings DROP CONSTRAINT IF EXISTS berth_bookings_proposed_period_check;
ALTER TABLE berth_bookings ADD CONSTRAINT berth_bookings_proposed_period_check CHECK (
  (proposed_starts_at IS NULL AND proposed_ends_at IS NULL)
  OR (proposed_starts_at IS NOT NULL AND proposed_ends_at IS NOT NULL AND date_trunc('hour', proposed_starts_at) = proposed_starts_at
      AND date_trunc('hour', proposed_ends_at) = proposed_ends_at AND proposed_ends_at > proposed_starts_at));
ALTER TABLE berth_bookings ADD COLUMN IF NOT EXISTS requested_starts_at timestamptz;
ALTER TABLE berth_bookings ADD COLUMN IF NOT EXISTS requested_ends_at timestamptz;
ALTER TABLE berth_bookings DROP CONSTRAINT IF EXISTS berth_bookings_requested_period_check;
ALTER TABLE berth_bookings ADD CONSTRAINT berth_bookings_requested_period_check CHECK (
  (requested_starts_at IS NULL AND requested_ends_at IS NULL)
  OR (requested_starts_at IS NOT NULL AND requested_ends_at IS NOT NULL AND date_trunc('hour', requested_starts_at) = requested_starts_at
      AND date_trunc('hour', requested_ends_at) = requested_ends_at AND requested_ends_at > requested_starts_at));
UPDATE berth_bookings SET requested_starts_at = starts_at, requested_ends_at = ends_at WHERE requested_starts_at IS NULL;

-- Linhas do pedido: exatamente uma de serviço (quantidade 1) e no máximo uma por tipo de equipamento. `quantity`/`hours`/`hourly_cents`/`computed_cents`
-- são o pedido do cliente (não mudam depois do envio); a proposta do Comercial mora em `in_proposal` e `proposed_*`.
CREATE TABLE IF NOT EXISTS berth_booking_lines (
  id text PRIMARY KEY,
  booking_id text NOT NULL REFERENCES berth_bookings(id),
  position int NOT NULL,
  kind text NOT NULL CHECK (kind IN ('servico','equipamento')),
  origin text NOT NULL DEFAULT 'cliente' CHECK (origin IN ('cliente','comercial')),
  equipment_type_id text REFERENCES equipment_types(id),
  quantity int NOT NULL CHECK (quantity BETWEEN 1 AND 10),
  hours int NOT NULL CHECK (hours > 0),
  hourly_cents int NOT NULL CHECK (hourly_cents BETWEEN 0 AND 100000000),
  price_source text NOT NULL DEFAULT 'classe' CHECK (price_source IN ('classe','especial')),
  computed_cents bigint NOT NULL CHECK (computed_cents >= 0),
  in_proposal smallint CHECK (in_proposal IN (0,1)),
  proposed_quantity int CHECK (proposed_quantity BETWEEN 1 AND 10),
  proposed_hours int CHECK (proposed_hours > 0),
  proposed_cents bigint CHECK (proposed_cents >= 0),
  created_at text NOT NULL,
  CHECK ((kind = 'servico') = (equipment_type_id IS NULL)),
  CHECK (kind = 'equipamento' OR quantity = 1),
  CHECK (kind = 'equipamento' OR origin = 'cliente')
);
CREATE UNIQUE INDEX IF NOT EXISTS berth_booking_lines_servico_key ON berth_booking_lines (booking_id) WHERE kind = 'servico';
CREATE UNIQUE INDEX IF NOT EXISTS berth_booking_lines_type_key ON berth_booking_lines (booking_id, equipment_type_id);
CREATE INDEX IF NOT EXISTS berth_booking_lines_booking_idx ON berth_booking_lines (booking_id, position);

-- Pedidos antigos ganham a linha do serviço (a proposta já enviada, se houver, vira a proposta da linha).
INSERT INTO berth_booking_lines (id, booking_id, position, kind, origin, quantity, hours, hourly_cents, computed_cents, in_proposal, proposed_quantity, proposed_hours, proposed_cents, created_at)
SELECT gen_random_uuid()::text, b.id, 0, 'servico', 'cliente', 1, b.hours, b.hourly_cents, b.computed_cents,
       CASE WHEN b.proposal_version > 0 THEN 1 END, CASE WHEN b.proposal_version > 0 THEN 1 END,
       CASE WHEN b.proposal_version > 0 THEN b.hours END, CASE WHEN b.proposal_version > 0 THEN b.proposed_cents END, b.created_at
FROM berth_bookings b WHERE NOT EXISTS (SELECT 1 FROM berth_booking_lines l WHERE l.booking_id = b.id AND l.kind = 'servico');

DO $$ DECLARE t text; r text; BEGIN
  FOREACH t IN ARRAY ARRAY['berth_booking_lines'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON TABLE %I FROM %I', t, r); END IF;
    END LOOP;
  END LOOP;
END $$;

DO $$ DECLARE f regprocedure; BEGIN
  FOR f IN SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = current_schema() AND p.proname LIKE 'nautilus\_%' LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path TO %I', f, current_schema());
  END LOOP;
END $$;
