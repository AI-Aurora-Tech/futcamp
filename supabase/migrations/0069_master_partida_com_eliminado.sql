-- 0069 — Partida com equipe já eliminada: só o administrador master.
--
-- Para os demais usuários, a equipe eliminada some das listas ao criar ou
-- editar um jogo, e qualquer jogo que chegue ao banco com ela continua virando
-- W.O. automático (0063/0067). O master pode montar o jogo normalmente.

create or replace function public.matches_wo_eliminado()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_casa boolean;
  v_fora boolean;
  v_elim uuid;
  v_adv  uuid;
  v_nome text;
  v_linha text;
begin
  -- Só o administrador master pode montar partida com equipe eliminada: o jogo
  -- dele é criado normalmente, sem W.O. automático.
  if public.is_master() then
    return new;
  end if;
  if new.status = 'finished' or new.home_team_id is null or new.away_team_id is null then
    return new;
  end if;
  -- No UPDATE, só quando os times mudam (ex.: vaga do mata-mata preenchida).
  if tg_op = 'UPDATE'
     and new.home_team_id is not distinct from old.home_team_id
     and new.away_team_id is not distinct from old.away_team_id then
    return new;
  end if;

  v_casa := public.time_eliminado_na_categoria(new.championship_id, new.category_id, new.home_team_id, new.id);
  v_fora := public.time_eliminado_na_categoria(new.championship_id, new.category_id, new.away_team_id, new.id);
  if v_casa = v_fora then
    return new;  -- nenhum (jogo normal) ou os dois eliminados
  end if;

  v_elim := case when v_casa then new.home_team_id else new.away_team_id end;
  v_adv  := case when v_casa then new.away_team_id else new.home_team_id end;
  select name into v_nome from public.teams where id = v_elim;
  v_linha := format('W.O. — equipe eliminada: %s (derrota por 3 × 0).', coalesce(v_nome, 'equipe'));

  new.home_score := case when v_casa then 0 else 3 end;
  new.away_score := case when v_casa then 3 else 0 end;
  new.status := 'finished';
  new.incidents := case when coalesce(btrim(new.incidents), '') = '' then v_linha
                        else btrim(new.incidents) || E'\n' || v_linha end;
  if coalesce(new.phase, 'group') <> 'group' then
    new.winner_team_id := v_adv;
  end if;
  return new;
end;
$$;
