-- Telas por pessoa: lista das telas RETIRADAS do padrão do perfil (o padrão vem do perfil e dos
-- acessos adicionais, calculado na aplicação). Tela nova criada no futuro aparece pelo padrão, sem
-- precisar marcar ninguém. O gestor vê tudo e grava sempre a lista vazia.
-- As travas por tela ficam no servidor da aplicação; os gatilhos do banco seguem por módulo.
-- O CHECK confere o formato (identificadores de tela; Painel central e Exportação não podem ser
-- retirados; gestor sem retiradas) e não a lista exata, para valer igual em produção e no teste.
-- A lista exata (telas existentes e dos módulos da pessoa) é conferida pela aplicação ao gravar.
ALTER TABLE members ADD COLUMN IF NOT EXISTS hidden_screens text[] NOT NULL DEFAULT '{}';

ALTER TABLE members DROP CONSTRAINT IF EXISTS members_hidden_screens_check;
ALTER TABLE members ADD CONSTRAINT members_hidden_screens_check CHECK (
  cardinality(hidden_screens) <= 64
  AND array_position(hidden_screens, NULL) IS NULL
  AND (cardinality(hidden_screens) = 0
       OR array_to_string(hidden_screens, ',') ~ '^[a-z][a-z0-9-]{1,39}(,[a-z][a-z0-9-]{1,39})*$')
  AND NOT (hidden_screens && ARRAY['painel','exportacao']::text[])
  AND (profile <> 'manager' OR cardinality(hidden_screens) = 0)
);
