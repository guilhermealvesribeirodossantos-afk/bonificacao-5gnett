CREATE TABLE IF NOT EXISTS public.atendimentos_pontos_arquivados (
  atendimento_id text PRIMARY KEY,
  atendente text NOT NULL,
  data date NOT NULL,
  pontos numeric NOT NULL DEFAULT 0,
  penalizacao numeric NOT NULL DEFAULT 0,
  arquivado_em timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS atendimentos_pontos_arquivados_data_idx
ON public.atendimentos_pontos_arquivados (data, atendente);

ALTER TABLE public.atendimentos_pontos_arquivados
ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.atendimentos_pontos_arquivados
FROM anon, PUBLIC;

GRANT SELECT ON TABLE public.atendimentos_pontos_arquivados
TO anon, authenticated;

GRANT INSERT ON TABLE public.atendimentos_pontos_arquivados
TO authenticated;

DROP POLICY IF EXISTS "Historico de pontos visivel"
ON public.atendimentos_pontos_arquivados;

DROP POLICY IF EXISTS "Gerencia pode arquivar pontos"
ON public.atendimentos_pontos_arquivados;

CREATE POLICY "Historico de pontos visivel"
ON public.atendimentos_pontos_arquivados
FOR SELECT
TO anon, authenticated
USING (true);

CREATE POLICY "Gerencia pode arquivar pontos"
ON public.atendimentos_pontos_arquivados
FOR INSERT
TO authenticated
WITH CHECK (
  (SELECT auth.uid()) = 'f29980e0-5fbd-4d35-a374-945ed68e99fd'::uuid
);
