-- ===========================================================================
-- 0066 — Master pausa a competição
-- ===========================================================================
-- O administrador master pode PAUSAR uma competição. Pausada, ninguém além do
-- master altera nada dela — nem o dono, nem co-organizadores, nem os times
-- (portal/link), nem os mesários. Todos continuam vendo tudo (leitura livre).
-- Só o master pausa e retoma.
--
-- A trava fica no banco, num gatilho em cada tabela da competição, então vale
-- para qualquer caminho: telas, links, funções do banco (RPCs). Chamadas do
-- servidor com service role (pagamentos, rotinas) passam.
--
-- Requer a 0062 (`chamada_do_servidor`). Idempotente.
-- ===========================================================================

alter table public.championships add column if not exists paused_at timestamptz;
alter table public.championships add column if not exists paused_by uuid;

create or replace function public.competicao_pausada(p_champ uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.championships where id = p_champ and paused_at is not null);
$$;
grant execute on function public.competicao_pausada(uuid) to anon, authenticated;

-- 1. Só o master pausa/retoma, e com a competição pausada só ele altera.
create or replace function public.championships_pausa()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.is_master() or public.chamada_do_servidor() then
    if new.paused_at is not null and old.paused_at is null then
      new.paused_by := auth.uid();
    elsif new.paused_at is null then
      new.paused_by := null;
    end if;
    return new;
  end if;
  if new.paused_at is distinct from old.paused_at or new.paused_by is distinct from old.paused_by then
    raise exception 'Só o administrador master pode pausar ou retomar a competição.'
      using errcode = '42501';
  end if;
  if old.paused_at is not null then
    raise exception 'A competição está pausada pelo administrador master. Nenhuma alteração pode ser feita até ela ser retomada.'
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

drop trigger if exists championships_pausa on public.championships;
create trigger championships_pausa
  before update on public.championships
  for each row execute function public.championships_pausa();

-- Criar um campeonato já pausado: só o master.
create or replace function public.championships_pausa_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.paused_at is not null and not (public.is_master() or public.chamada_do_servidor()) then
    new.paused_at := null;
    new.paused_by := null;
  end if;
  return new;
end;
$$;

drop trigger if exists championships_pausa_insert on public.championships;
create trigger championships_pausa_insert
  before insert on public.championships
  for each row execute function public.championships_pausa_insert();

-- 2. A trava nas tabelas da competição (todas têm championship_id).
create or replace function public.bloquear_se_pausada()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_champ uuid;
begin
  if public.is_master() or public.chamada_do_servidor() then
    return coalesce(new, old);
  end if;
  v_champ := coalesce(
    (to_jsonb(new) ->> 'championship_id')::uuid,
    (to_jsonb(old) ->> 'championship_id')::uuid
  );
  if v_champ is not null and public.competicao_pausada(v_champ) then
    raise exception 'A competição está pausada pelo administrador master. Nenhuma alteração pode ser feita até ela ser retomada.'
      using errcode = 'check_violation';
  end if;
  return coalesce(new, old);
end;
$$;

do $$
declare t text;
begin
  foreach t in array array[
    'teams', 'team_categories', 'team_invites', 'champ_team_invites',
    'championship_organizers', 'players', 'matches', 'match_events', 'officials'
  ] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists bloquear_se_pausada on public.%I', t);
      execute format(
        'create trigger bloquear_se_pausada before insert or update or delete on public.%I '
        'for each row execute function public.bloquear_se_pausada()', t);
    end if;
  end loop;
end;
$$;

-- 3. Portal do time: igual à 0062 + `paused` (para mostrar o aviso).
create or replace function public.team_registration(p_team uuid, p_token text)
returns jsonb
language plpgsql
security definer
stable
set search_path = public
as $$
declare v jsonb;
begin
  if not public.invite_valid(p_team, p_token) then
    return null;
  end if;

  select jsonb_build_object(
    'team', to_jsonb(t.*),
    'championship_name', c.name,
    'championship_logo', c.logo,
    'audience', c.audience,
    'categories', c.categories,
    'team_categories', coalesce(
      (select jsonb_agg(tc.category_id order by tc.created_at)
         from public.team_categories tc where tc.team_id = p_team),
      '[]'::jsonb),
    'registration_cutoff_hours', c.registration_cutoff_hours,
    'closed_rounds', '[]'::jsonb,
    'closed_categories', coalesce(c.closed_categories, '[]'::jsonb),
    'paused', (c.paused_at is not null),
    'matches', coalesce(
      (select jsonb_agg(to_jsonb(m.*))
         from public.matches m
        where m.home_team_id = p_team or m.away_team_id = p_team),
      '[]'::jsonb),
    'championship', jsonb_build_object(
      'id', c.id,
      'name', c.name,
      'sport', c.sport,
      'audience', c.audience,
      'season', c.season,
      'description', c.description,
      'logo', c.logo,
      'format', c.format,
      'categories', c.categories,
      'double_round', c.double_round,
      'num_groups', c.num_groups,
      'teams_per_group', c.teams_per_group,
      'advance_per_group', c.advance_per_group,
      'league_qualifiers', c.league_qualifiers,
      'third_place', c.third_place,
      'points_win', c.points_win,
      'points_draw', c.points_draw,
      'tiebreakers', c.tiebreakers,
      'registration_cutoff_hours', c.registration_cutoff_hours,
      'bench_size', c.bench_size
    ),
    'has_account', (i.username is not null),
    'managers', to_jsonb(array_remove(array[i.username, i.username2], null)),
    'players', coalesce(
      (select jsonb_agg(to_jsonb(p.*) order by p.number nulls last)
         from public.players p where p.team_id = p_team),
      '[]'::jsonb)
  ) into v
  from public.teams t
  join public.championships c on c.id = t.championship_id
  join public.team_invites i on i.team_id = t.id
  where t.id = p_team;

  return v;
end;
$$;

grant execute on function public.team_registration(uuid, text) to anon, authenticated;
