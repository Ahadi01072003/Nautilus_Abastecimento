-- NAUTILUS · Documentações dos equipamentos com vencimento (Entrega 4): catálogo de tipos, exigência por tipo de
-- equipamento, documento por equipamento e versões do arquivo (imutáveis). Nada é apagado: documento encerrado não volta.
SET LOCAL lock_timeout='15s';

CREATE TABLE IF NOT EXISTS document_types (
  id text PRIMARY KEY,
  name text NOT NULL,
  has_expiry boolean NOT NULL DEFAULT true,
  alert_days integer NOT NULL DEFAULT 3 CHECK (alert_days BETWEEN 0 AND 365),
  active integer NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at text NOT NULL,
  updated_at text NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS document_types_name_key ON document_types (lower(name));

CREATE TABLE IF NOT EXISTS document_type_requirements (
  document_type_id text NOT NULL REFERENCES document_types(id),
  equipment_type_id text NOT NULL REFERENCES equipment_types(id),
  PRIMARY KEY (document_type_id, equipment_type_id)
);
CREATE INDEX IF NOT EXISTS document_type_requirements_equipment_type_idx ON document_type_requirements (equipment_type_id);

CREATE TABLE IF NOT EXISTS equipment_documents (
  id text PRIMARY KEY,
  equipment_id text NOT NULL REFERENCES equipment(id),
  document_type_id text NOT NULL REFERENCES document_types(id),
  status text NOT NULL DEFAULT 'ativo' CHECK (status IN ('ativo','encerrado')),
  created_at text NOT NULL,
  created_by text REFERENCES members(id),
  created_by_name text NOT NULL DEFAULT '',
  closed_at text,
  closed_by text REFERENCES members(id),
  closed_by_name text,
  close_reason text,
  -- Os campos de encerramento só existem quando o documento está encerrado; quem encerrou (closed_by) é obrigatório.
  -- Membros são desativados, não apagados, então closed_by não some depois de gravado.
  CONSTRAINT equipment_documents_closure CHECK (
    (status = 'ativo' AND closed_at IS NULL AND closed_by IS NULL AND closed_by_name IS NULL AND close_reason IS NULL)
    OR (status = 'encerrado' AND closed_at IS NOT NULL AND closed_by IS NOT NULL AND closed_by_name IS NOT NULL AND close_reason IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS equipment_documents_active_key ON equipment_documents (equipment_id, document_type_id) WHERE status = 'ativo';
CREATE INDEX IF NOT EXISTS equipment_documents_equipment_idx ON equipment_documents (equipment_id);

CREATE TABLE IF NOT EXISTS equipment_document_versions (
  id text PRIMARY KEY,
  document_id text NOT NULL REFERENCES equipment_documents(id),
  expires_on text CHECK (expires_on IS NULL OR expires_on ~ '^\d{4}-\d{2}-\d{2}$'),
  notes text NOT NULL DEFAULT '',
  file_name text NOT NULL,
  content_type text NOT NULL CHECK (content_type IN ('application/pdf','image/jpeg','image/png')),
  size_bytes integer NOT NULL CHECK (size_bytes BETWEEN 1 AND 4194304),
  content bytea NOT NULL,
  created_at text NOT NULL,
  created_by text REFERENCES members(id),
  created_by_name text NOT NULL
);
CREATE INDEX IF NOT EXISTS equipment_document_versions_document_idx ON equipment_document_versions (document_id, created_at DESC);

-- Guardas no banco (barram também o dono das tabelas): versão não muda nem some; documento não é apagado e só
-- passa de ativo para encerrado, sem mexer em identidade nem em quem criou.
CREATE OR REPLACE FUNCTION nautilus_document_version_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Versão de documento não pode ser alterada nem apagada'; END $$;
CREATE OR REPLACE TRIGGER document_version_immutable BEFORE UPDATE OR DELETE ON equipment_document_versions FOR EACH ROW EXECUTE FUNCTION nautilus_document_version_immutable();

CREATE OR REPLACE FUNCTION nautilus_document_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Documento não pode ser apagado'; END IF;
  IF OLD.status <> 'ativo' OR NEW.status <> 'encerrado' THEN RAISE EXCEPTION 'Documento só pode passar de ativo para encerrado'; END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.equipment_id IS DISTINCT FROM OLD.equipment_id
     OR NEW.document_type_id IS DISTINCT FROM OLD.document_type_id OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_by_name IS DISTINCT FROM OLD.created_by_name THEN
    RAISE EXCEPTION 'Identidade e autoria do documento não podem ser alteradas';
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER document_guard BEFORE UPDATE OR DELETE ON equipment_documents FOR EACH ROW EXECUTE FUNCTION nautilus_document_guard();

DO $$ DECLARE t text; r text; BEGIN
  FOREACH t IN ARRAY ARRAY['document_types','document_type_requirements','equipment_documents','equipment_document_versions'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON TABLE %I FROM %I', t, r); END IF;
    END LOOP;
  END LOOP;
END $$;

-- Avisos de documento: acrescenta aos padrões de Gestão e Manutenção e às listas personalizadas desses perfis,
-- só quando ainda faltam (reaplicar não repete).
UPDATE alert_profile_defaults SET types = types || ARRAY['doc_vencendo'] WHERE profile IN ('manager','maintainer') AND NOT ('doc_vencendo' = ANY(types));
UPDATE alert_profile_defaults SET types = types || ARRAY['doc_vencido'] WHERE profile IN ('manager','maintainer') AND NOT ('doc_vencido' = ANY(types));
UPDATE members SET alert_types = alert_types || ARRAY['doc_vencendo'] WHERE alert_types IS NOT NULL AND profile IN ('manager','maintainer') AND NOT ('doc_vencendo' = ANY(alert_types));
UPDATE members SET alert_types = alert_types || ARRAY['doc_vencido'] WHERE alert_types IS NOT NULL AND profile IN ('manager','maintainer') AND NOT ('doc_vencido' = ANY(alert_types));
