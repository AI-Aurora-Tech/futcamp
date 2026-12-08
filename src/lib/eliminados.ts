// ---------------------------------------------------------------------------
// Quem está eliminado (desclassificado) numa competição.
//
// Duas fontes, somadas:
//  • a lista gravada no campeonato (`eliminatedTeams`, migration 0067) — é o
//    registro oficial, e vale mesmo quando não há jogo de W.O. (eliminação
//    durante o mata-mata, em que o adversário é que passa de fase);
//  • os jogos marcados com o W.O. de eliminação — como era antes da lista, e
//    continua valendo para quem foi eliminado antes dela existir.
//
// Sem dependências de outros módulos de regras: a classificação (standings)
// usa isto, e a eliminação (eliminacao.ts) usa a classificação.
// ---------------------------------------------------------------------------
import type { Championship, Match } from '../types'

/** Placar do W.O.: gols do vencedor. */
export const WO_GOLS = 3

/** Marca gravada no relato da partida — é o que identifica o W.O. por eliminação. */
export const WO_ELIMINACAO = 'W.O. — equipe eliminada'

/** Times eliminados pelos jogos: quem perdeu algum jogo marcado com o W.O. de eliminação. */
export function timesEliminados(matches: Match[]): Set<string> {
  const ids = new Set<string>()
  for (const m of matches) {
    if (!m.incidents?.includes(WO_ELIMINACAO)) continue
    if (m.homeScore === 0 && m.awayScore === WO_GOLS && m.homeTeamId) ids.add(m.homeTeamId)
    if (m.awayScore === 0 && m.homeScore === WO_GOLS && m.awayTeamId) ids.add(m.awayTeamId)
  }
  return ids
}

/**
 * Times eliminados DESTA competição (categoria): a lista do campeonato + os
 * jogos de W.O. `championship.eliminados` já vem filtrado pela categoria
 * (competicaoDaCategoria); sem ele, vale a lista inteira (uma categoria só).
 */
export function eliminadosDaCompeticao(
  championship: Partial<Pick<Championship, 'eliminados' | 'eliminatedTeams'>> | null | undefined,
  matches: Match[] = [],
): Set<string> {
  const ids = timesEliminados(matches)
  const lista = championship?.eliminados ?? championship?.eliminatedTeams?.map((e) => e.teamId) ?? []
  for (const id of lista) ids.add(id)
  return ids
}
