-- 0067 — Eliminação registrada no campeonato.
--
-- Até aqui o time eliminado era reconhecido só pelos jogos marcados com
-- "W.O. — equipe eliminada". Agora a eliminação fica registrada em
-- championships.eliminated_teams ([{ "teamId": "...", "categoryId": "..." }]),
-- porque no mata-mata o time pode sair sem W.O. (o último adversário que ele
-- venceu passa no lugar dele). A classificação zera os pontos dele no app.
--
-- O gatilho de W.O. automático (0063) passa a considerar também essa lista.

alter table public.championships
  add column if not exists eliminated_teams jsonb not null default '[]'::jsonb;

create or replace function public.time_eliminado_na_categoria(
  p_champ uuid, p_cat text, p_team uuid, p_ignorar uuid
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.championships c,
           jsonb_array_elements(coalesce(c.eliminated_teams, '[]'::jsonb)) e
     where c.id = p_champ
       and e->>'teamId' = p_team::text
       and (p_cat is null or coalesce(e->>'categoryId', '') in ('', p_cat))
  )
  or exists (
    select 1
      from public.matches x
     where x.championship_id = p_champ
       and coalesce(x.category_id, '') = coalesce(p_cat, '')
       and x.id is distinct from p_ignorar
       and x.status = 'finished'
       and position('W.O. — equipe eliminada' in coalesce(x.incidents, '')) > 0
       and (
         (x.home_team_id = p_team and x.home_score = 0 and x.away_score = 3)
         or (x.away_team_id = p_team and x.away_score = 0 and x.home_score = 3)
       )
  );
$$;
