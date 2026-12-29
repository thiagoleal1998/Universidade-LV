-- Sistema de Pontos #TamoJuntoLV (docs/specs/sistema-de-pontos-tamojunto.md).
-- Toda mutação passa por Server Action (guard + service_role): as tabelas NÃO
-- têm policy de INSERT/UPDATE/DELETE para "authenticated", nem para admin.

CREATE TABLE IF NOT EXISTS points_campaigns (
  id                  UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  name                TEXT        NOT NULL,
  start_date          DATE        NOT NULL,
  end_date            DATE        NOT NULL,
  rules               TEXT        NOT NULL DEFAULT '',
  banner_url          TEXT        NOT NULL DEFAULT '',
  is_active           BOOLEAN     NOT NULL DEFAULT false,
  -- Desligado: o agente não vê menu, página, avisos nem dados.
  visible_to_agents   BOOLEAN     NOT NULL DEFAULT false,
  show_ranking        BOOLEAN     NOT NULL DEFAULT false,
  allow_self_approval BOOLEAN     NOT NULL DEFAULT false,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date)
);

-- Uma campanha ativa por vez.
CREATE UNIQUE INDEX IF NOT EXISTS points_campaigns_one_active
  ON points_campaigns (is_active) WHERE is_active;

CREATE TABLE IF NOT EXISTS points_goals (
  id                UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id       UUID        NOT NULL REFERENCES points_campaigns(id) ON DELETE CASCADE,
  points            INTEGER     NOT NULL CHECK (points > 0),
  prize_name        TEXT        NOT NULL,
  prize_description TEXT        NOT NULL DEFAULT '',
  image_url         TEXT        NOT NULL DEFAULT '',
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS points_goals_campaign_idx ON points_goals (campaign_id, points);

CREATE TABLE IF NOT EXISTS points_entries (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id      UUID        NOT NULL REFERENCES points_campaigns(id) ON DELETE RESTRICT,
  member_id        UUID        NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  points           INTEGER     NOT NULL,
  reference_date   DATE        NOT NULL,
  description      TEXT        NOT NULL,
  -- Retrato da agência na época do lançamento (permite somar por agência).
  agency           TEXT        NOT NULL DEFAULT '',
  cnpj             TEXT        NOT NULL DEFAULT '',
  status           TEXT        NOT NULL DEFAULT 'pending'
                     CHECK (status IN ('pending', 'approved', 'rejected')),
  rejection_reason TEXT        NOT NULL DEFAULT '',
  reversal_of      UUID        REFERENCES points_entries(id) ON DELETE CASCADE,
  created_by       UUID        REFERENCES profiles(id) ON DELETE SET NULL,
  decided_by       UUID        REFERENCES profiles(id) ON DELETE SET NULL,
  decided_at       TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Lançamento comum é positivo; negativo só como estorno.
  CHECK ((reversal_of IS NULL AND points > 0) OR (reversal_of IS NOT NULL AND points < 0))
);
CREATE INDEX IF NOT EXISTS points_entries_campaign_status_idx ON points_entries (campaign_id, status);
CREATE INDEX IF NOT EXISTS points_entries_member_idx ON points_entries (member_id, campaign_id);
-- Um estorno vivo por lançamento.
CREATE UNIQUE INDEX IF NOT EXISTS points_entries_one_reversal
  ON points_entries (reversal_of) WHERE status <> 'rejected';

-- Prêmios conquistados (controle de entrega).
CREATE TABLE IF NOT EXISTS points_awards (
  id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id  UUID        NOT NULL REFERENCES points_campaigns(id) ON DELETE CASCADE,
  member_id    UUID        NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  goal_id      UUID        NOT NULL REFERENCES points_goals(id) ON DELETE CASCADE,
  achieved_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  delivered_at TIMESTAMPTZ,
  delivered_by UUID        REFERENCES profiles(id) ON DELETE SET NULL,
  UNIQUE (member_id, goal_id)
);

-- Lançamento aprovado é imutável, inclusive para a service_role.
CREATE OR REPLACE FUNCTION public.protect_approved_points_entry()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF OLD.status <> 'approved' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    -- A exclusão em cascata do próprio membro continua permitida.
    IF EXISTS (SELECT 1 FROM public.profiles WHERE id = OLD.member_id) THEN
      RAISE EXCEPTION 'Lançamento aprovado não pode ser excluído. Use um estorno.';
    END IF;
    RETURN OLD;
  END IF;

  IF (NEW.campaign_id, NEW.member_id, NEW.points, NEW.reference_date, NEW.description, NEW.agency, NEW.cnpj, NEW.status, NEW.reversal_of)
     IS DISTINCT FROM
     (OLD.campaign_id, OLD.member_id, OLD.points, OLD.reference_date, OLD.description, OLD.agency, OLD.cnpj, OLD.status, OLD.reversal_of)
  THEN
    RAISE EXCEPTION 'Lançamento aprovado não pode ser alterado. Use um estorno.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trigger_protect_approved_points_entry ON points_entries;
CREATE TRIGGER trigger_protect_approved_points_entry
  BEFORE UPDATE OR DELETE ON points_entries
  FOR EACH ROW EXECUTE FUNCTION public.protect_approved_points_entry();

ALTER TABLE points_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE points_goals     ENABLE ROW LEVEL SECURITY;
ALTER TABLE points_entries   ENABLE ROW LEVEL SECURITY;
ALTER TABLE points_awards    ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Read active points campaign" ON points_campaigns;
CREATE POLICY "Read active points campaign" ON points_campaigns
  FOR SELECT TO authenticated USING (is_active AND visible_to_agents);

DROP POLICY IF EXISTS "Read goals of active campaign" ON points_goals;
CREATE POLICY "Read goals of active campaign" ON points_goals
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM points_campaigns c WHERE c.id = campaign_id AND c.is_active AND c.visible_to_agents));

DROP POLICY IF EXISTS "Read own approved points" ON points_entries;
CREATE POLICY "Read own approved points" ON points_entries
  FOR SELECT TO authenticated
  USING (member_id = auth.uid() AND status = 'approved'
    AND EXISTS (SELECT 1 FROM points_campaigns c WHERE c.id = campaign_id AND c.visible_to_agents));

DROP POLICY IF EXISTS "Read own awards" ON points_awards;
CREATE POLICY "Read own awards" ON points_awards
  FOR SELECT TO authenticated
  USING (member_id = auth.uid()
    AND EXISTS (SELECT 1 FROM points_campaigns c WHERE c.id = campaign_id AND c.visible_to_agents));

-- Permissões das áreas de colaborador.
INSERT INTO collaborator_areas (name, capabilities)
VALUES ('Financeiro', ARRAY['pontos_lancar'])
ON CONFLICT (name) DO NOTHING;

UPDATE collaborator_areas
SET capabilities = array_append(capabilities, 'pontos_gerir')
WHERE name IN ('Comercial', 'Marketing') AND NOT ('pontos_gerir' = ANY (capabilities));
