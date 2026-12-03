REVOKE DELETE ON TABLE public.atendimentos FROM anon, PUBLIC;
GRANT DELETE ON TABLE public.atendimentos TO authenticated;

DROP POLICY IF EXISTS "Gerencia pode excluir atendimentos"
ON public.atendimentos;
DROP POLICY IF EXISTS "Somente gerencia pode excluir atendimentos"
ON public.atendimentos;

CREATE POLICY "Gerencia pode excluir atendimentos"
ON public.atendimentos
FOR DELETE
TO authenticated
USING ((SELECT auth.uid()) = 'f29980e0-5fbd-4d35-a374-945ed68e99fd'::uuid);

CREATE POLICY "Somente gerencia pode excluir atendimentos"
ON public.atendimentos
AS RESTRICTIVE
FOR DELETE
TO authenticated
USING ((SELECT auth.uid()) = 'f29980e0-5fbd-4d35-a374-945ed68e99fd'::uuid);
