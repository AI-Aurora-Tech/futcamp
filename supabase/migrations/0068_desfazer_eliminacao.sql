-- 0068 — Desfazer a eliminação de uma equipe: só o administrador master.
--
-- A eliminação fica em championships.eliminated_teams (0067). O organizador
-- pode ACRESCENTAR equipes a essa lista (eliminar), mas tirar uma equipe dela
-- (desfazer a eliminação) é exclusivo do master.

create or replace function public.championships_desfazer_eliminacao()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.is_master() or public.chamada_do_servidor() then
    return new;
  end if;
  if exists (
    select 1
      from jsonb_array_elements(coalesce(old.eliminated_teams, '[]'::jsonb)) e
     where not coalesce(new.eliminated_teams, '[]'::jsonb) @> jsonb_build_array(e)
  ) then
    raise exception 'Só o administrador master pode desfazer a eliminação de uma equipe.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists championships_desfazer_eliminacao on public.championships;
create trigger championships_desfazer_eliminacao
  before update of eliminated_teams on public.championships
  for each row execute function public.championships_desfazer_eliminacao();
