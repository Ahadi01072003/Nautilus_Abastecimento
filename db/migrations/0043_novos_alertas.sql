-- NAUTILUS · Novos alertas (equipamento bloqueado, etapa ou OS em atraso, impacto apontado na OS): tabela das etapas
-- atrasadas já vistas e os três tipos nos padrões de perfil e nas listas personalizadas.
SET LOCAL lock_timeout='15s';

-- Uma linha por etapa e fim planejado já visto pela checagem do atraso: com o aviso (`alert_id`) ou sem ele (atraso antigo na estreia).
-- A revisão da OS troca `plan_step_id`; um novo fim planejado que também vence é outra linha e avisa de novo.
CREATE TABLE IF NOT EXISTS alert_step_late_seen (
  os_step_id text NOT NULL REFERENCES os_steps(id),
  planned_end text NOT NULL,
  alert_id text,
  created_at text NOT NULL,
  PRIMARY KEY (os_step_id, planned_end)
);

DO $$ DECLARE r text; BEGIN
  ALTER TABLE alert_step_late_seen ENABLE ROW LEVEL SECURITY;
  FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN EXECUTE format('REVOKE ALL ON TABLE alert_step_late_seen FROM %I', r); END IF;
  END LOOP;
END $$;

-- Padrões por perfil: acrescenta os tipos novos e reordena pelo catálogo (o banco fica igual a DEFAULT_PROFILE_TYPES).
-- Gestão e Planejamento recebem os três; Operação, o bloqueado e o atraso; os outros perfis não mudam.
UPDATE alert_profile_defaults SET types = ARRAY(SELECT c.t FROM unnest(ARRAY['nc_critica','corretiva_aberta','equipamento_bloqueado','equipamento_liberado','preventiva_atrasada','os_lancada','os_cancelada','os_impacto','os_atraso','os_impacto_apontado','abast_solicitacao','abast_agendado','estoque_minimo','doc_vencendo','doc_vencido']::text[]) WITH ORDINALITY c(t,o) WHERE c.t = ANY(types || ARRAY['equipamento_bloqueado','os_atraso','os_impacto_apontado']::text[]) ORDER BY c.o) WHERE profile = 'manager';
UPDATE alert_profile_defaults SET types = ARRAY(SELECT c.t FROM unnest(ARRAY['nc_critica','corretiva_aberta','equipamento_bloqueado','equipamento_liberado','preventiva_atrasada','os_lancada','os_cancelada','os_impacto','os_atraso','os_impacto_apontado','abast_solicitacao','abast_agendado','estoque_minimo','doc_vencendo','doc_vencido']::text[]) WITH ORDINALITY c(t,o) WHERE c.t = ANY(types || ARRAY['equipamento_bloqueado','os_atraso','os_impacto_apontado']::text[]) ORDER BY c.o) WHERE profile = 'planner';
UPDATE alert_profile_defaults SET types = ARRAY(SELECT c.t FROM unnest(ARRAY['nc_critica','corretiva_aberta','equipamento_bloqueado','equipamento_liberado','preventiva_atrasada','os_lancada','os_cancelada','os_impacto','os_atraso','os_impacto_apontado','abast_solicitacao','abast_agendado','estoque_minimo','doc_vencendo','doc_vencido']::text[]) WITH ORDINALITY c(t,o) WHERE c.t = ANY(types || ARRAY['equipamento_bloqueado','os_atraso']::text[]) ORDER BY c.o) WHERE profile = 'operator';

-- Listas personalizadas não vazias desses perfis ganham os tipos novos do perfil, só quando ainda faltam (reaplicar não repete).
-- Lista vazia ('{}') é "não recebo nada" e não ganha aviso; nulo segue o perfil.
UPDATE members SET alert_types = alert_types || ARRAY['equipamento_bloqueado'] WHERE alert_types IS NOT NULL AND cardinality(alert_types) > 0 AND profile IN ('manager','planner','operator') AND NOT ('equipamento_bloqueado' = ANY(alert_types));
UPDATE members SET alert_types = alert_types || ARRAY['os_atraso'] WHERE alert_types IS NOT NULL AND cardinality(alert_types) > 0 AND profile IN ('manager','planner','operator') AND NOT ('os_atraso' = ANY(alert_types));
UPDATE members SET alert_types = alert_types || ARRAY['os_impacto_apontado'] WHERE alert_types IS NOT NULL AND cardinality(alert_types) > 0 AND profile IN ('manager','planner') AND NOT ('os_impacto_apontado' = ANY(alert_types));
