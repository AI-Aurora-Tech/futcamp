// ---------------------------------------------------------------------------
// Eliminação de um time (desclassificação).
//
//  • O time NÃO é apagado: os jogos já disputados continuam valendo.
//  • Todo jogo ainda não encerrado dele vira derrota por W.O. — 3 × 0 para o
//    adversário.
//  • Opcionalmente, os jogos que ele ainda deveria disputar na fase de grupos
//    em curso (ou nos pontos corridos) são criados já com o W.O. aplicado, para
//    a classificação dos adversários ficar completa.
// ---------------------------------------------------------------------------
import type { Championship, Match, MatchEvent, MatchPhase, Team } from '../types'
import { groupStagesOf, matchStage } from './groupStages'
import { KNOCKOUT_ORDER, KNOCKOUT_ROUND_BASE, loserOf, resolveBracketTeams, usesStaggeredEntry, winnerOf } from './knockout'

import { WO_ELIMINACAO, WO_GOLS, eliminadosDaCompeticao, timesEliminados } from './eliminados'
export { WO_ELIMINACAO, WO_GOLS, eliminadosDaCompeticao, timesEliminados }

export interface PlanoEliminacao {
  /** Jogos existentes que mudam (W.O., troca de classificado, novo chaveamento). */
  atualizar: { match: Match; patch: Partial<Match> }[]
  /** Jogos que faltavam, já com o W.O. aplicado. */
  criar: Omit<Match, 'id' | 'createdAt'>[]
  /**
   * O que a eliminação faz, para a tela explicar:
   *  • 'grupos'        — fase de classificação: W.O. nos jogos que faltam;
   *  • 'reorganizar'   — mata-mata montado e não começado: refeito com a nova
   *                      classificação (o próximo colocado entra);
   *  • 'substituir'    — mata-mata em andamento: o último adversário que ele
   *                      venceu passa no lugar dele;
   *  • 'wo'            — mata-mata sem como substituir: W.O. para o adversário.
   */
  modo: 'grupos' | 'reorganizar' | 'substituir' | 'wo'
  /** Quem passa no lugar dele ('substituir'). */
  substitutoId?: string
}

/** Placar do W.O. com o time eliminado de um dos lados. */
function placarWo(match: Pick<Match, 'homeTeamId' | 'awayTeamId'>, eliminadoId: string) {
  const eliminadoEmCasa = match.homeTeamId === eliminadoId
  return {
    homeScore: eliminadoEmCasa ? 0 : WO_GOLS,
    awayScore: eliminadoEmCasa ? WO_GOLS : 0,
  }
}

function relatoWo(nome: string, anterior?: string): string {
  const linha = `${WO_ELIMINACAO}: ${nome} (derrota por ${WO_GOLS} × 0).`
  return anterior?.trim() ? `${anterior.trim()}\n${linha}` : linha
}

/** W.O. num jogo ainda não encerrado, com `eliminado` de um dos lados. */
function patchWo(m: Match, eliminado: Team): { match: Match; patch: Partial<Match> } {
  const adversario = m.homeTeamId === eliminado.id ? m.awayTeamId : m.homeTeamId
  const patch: Partial<Match> = {
    ...placarWo(m, eliminado.id),
    status: 'finished',
    incidents: relatoWo(eliminado.name, m.incidents),
  }
  // No mata-mata, o classificado fica explícito (vale sobre o placar).
  if (m.phase !== 'group' && adversario) patch.winnerTeamId = adversario
  return { match: m, patch }
}

const ordemDaFase = (p: MatchPhase) => KNOCKOUT_ORDER.indexOf(p)

/**
 * Monta o que muda ao eliminar `team`.
 *
 * `teams` e `matches` são os DA CATEGORIA (com o grupo da categoria em
 * `team.group`); `championship` é a competição da categoria.
 *
 * Em qualquer caso os resultados já disputados ficam como estão; a pontuação
 * do eliminado zera na classificação (standings, pela lista de eliminados).
 *
 *  1. Fase de classificação (ainda sem mata-mata): W.O. 3 × 0 nos jogos que ele
 *     ainda faria, criando os que faltam.
 *  2. Mata-mata montado e nenhum jogo dele disputado ainda: se nenhum jogo do
 *     mata-mata terminou, o chaveamento é refeito com a nova classificação —
 *     o próximo colocado entra no lugar dele. (Se já começou, W.O.)
 *  3. Mata-mata em andamento e ele já venceu um confronto: o adversário desse
 *     último confronto vencido passa no lugar dele (o placar fica; só o
 *     classificado muda). Na disputa de 3º lugar que receberia esse
 *     adversário, o eliminado ocupa a vaga e perde por W.O.
 */
export function planejarEliminacao(
  championship: Championship,
  team: Team,
  teams: Team[],
  matches: Match[],
  categoryId?: string,
  events: MatchEvent[] = [],
): PlanoEliminacao {
  const doTime = (m: Match) => m.homeTeamId === team.id || m.awayTeamId === team.id
  const mataMata = matches.filter((m) => m.phase !== 'group')
  const pendentes = (m: Match) => doTime(m) && m.status !== 'finished'

  // 1) Ainda sem mata-mata: fase de classificação.
  if (mataMata.length === 0) {
    const atualizar = matches.filter((m) => pendentes(m) && m.homeTeamId && m.awayTeamId).map((m) => patchWo(m, team))
    return { atualizar, criar: jogosQueFaltam(championship, team, teams, matches, categoryId), modo: 'grupos' }
  }

  // Jogos de grupo dele ainda pendentes (raro com o mata-mata montado): W.O.
  const atualizar = matches
    .filter((m) => m.phase === 'group' && pendentes(m) && m.homeTeamId && m.awayTeamId)
    .map((m) => patchWo(m, team))

  // 3) Último confronto de mata-mata que ele VENCEU.
  //    Se ele já perdeu um confronto depois disso, já estava fora: mexer no
  //    classificado daquele jogo reescreveria um jogo encerrado adiante.
  const vitorias = mataMata
    .filter(
      (m) =>
        m.phase !== 'third_place' &&
        m.status === 'finished' &&
        m.homeTeamId &&
        m.awayTeamId &&
        doTime(m) &&
        winnerOf(m) === team.id,
    )
    .sort((a, b) => ordemDaFase(b.phase) - ordemDaFase(a.phase))
  const jaPerdeu = mataMata.some(
    (m) => m.phase !== 'third_place' && m.status === 'finished' && doTime(m) && loserOf(m) === team.id,
  )
  const ultima = jaPerdeu ? undefined : vitorias[0]
  const substituto = ultima ? (ultima.homeTeamId === team.id ? ultima.awayTeamId : ultima.homeTeamId) : null

  if (ultima && substituto) {
    // O placar fica; o classificado passa a ser o adversário.
    atualizar.push({
      match: ultima,
      patch: {
        winnerTeamId: substituto,
        incidents: [ultima.incidents?.trim(), `Classificado no lugar de ${team.name} (equipe eliminada).`]
          .filter(Boolean)
          .join('\n'),
      },
    })
    for (const m of mataMata) {
      if (m.status === 'finished') continue
      if (m.phase === 'third_place') {
        // Na disputa de 3º, o adversário que subiu seria o "perdedor da
        // semifinal" — a vaga é do eliminado, que perde por W.O.
        if (ultima.phase !== 'semi') continue
        const lado = m.homeTeamId === substituto ? 'homeTeamId' : m.awayTeamId === substituto ? 'awayTeamId' : null
        if (!lado) continue
        const comEliminado: Match = { ...m, [lado]: team.id }
        const wo = patchWo(comEliminado, team)
        atualizar.push({ match: m, patch: { [lado]: team.id, ...wo.patch } })
        continue
      }
      if (!doTime(m)) continue
      atualizar.push({
        match: m,
        patch: m.homeTeamId === team.id ? { homeTeamId: substituto } : { awayTeamId: substituto },
      })
    }
    return { atualizar, criar: [], modo: 'substituir', substitutoId: substituto }
  }

  // 2) Nenhum confronto de mata-mata vencido. Se o mata-mata ainda não
  //    começou, refaz o chaveamento com a nova classificação.
  const comecou = mataMata.some((m) => m.status === 'finished' && m.homeTeamId && m.awayTeamId)
  if (!comecou) {
    const comp = { ...championship, eliminados: [...(championship.eliminados ?? []), team.id] }
    const pares = resolveBracketTeams(comp, teams, matches, events)
    const primeira = Math.min(...mataMata.map((m) => ordemDaFase(m.phase)).filter((i) => i >= 0))
    const daPrimeira = mataMata
      .filter((m) => ordemDaFase(m.phase) === primeira)
      .sort((a, b) => (a.bracketPos ?? 0) - (b.bracketPos ?? 0))
    if (pares.length === daPrimeira.length && pares.length > 0) {
      daPrimeira.forEach((m, i) => {
        const p = pares[i]
        if ((m.homeTeamId ?? null) === p.home && (m.awayTeamId ?? null) === p.away) return
        atualizar.push({ match: m, patch: { homeTeamId: p.home, awayTeamId: p.away } })
      })
      return { atualizar, criar: [], modo: 'reorganizar' }
    }
  }

  // Sem como substituir: W.O. para o adversário nos jogos dele.
  for (const m of mataMata) {
    if (pendentes(m) && m.homeTeamId && m.awayTeamId) atualizar.push(patchWo(m, team))
  }
  return { atualizar, criar: [], modo: 'wo' }
}

/**
 * Jogos que o time ainda deveria disputar na fase de classificação em curso
 * (fase de grupos ou pontos corridos) e que não existem na tabela.
 */
function jogosQueFaltam(
  championship: Championship,
  team: Team,
  teams: Team[],
  matches: Match[],
  categoryId?: string,
): Omit<Match, 'id' | 'createdAt'>[] {
  if (championship.format === 'knockout') return []
  // Pontos corridos com número fixo de jogos por time: a tabela não é "todos
  // contra todos", então não há como saber quais confrontos faltam.
  if (championship.format === 'league' && championship.leagueMatchesPerTeam) return []

  const deGrupo = matches.filter((m) => m.phase === 'group')
  // Já existe mata-mata: a fase de classificação acabou.
  if (matches.some((m) => m.phase !== 'group')) return []

  const doTime = deGrupo.filter((m) => m.homeTeamId === team.id || m.awayTeamId === team.id)
  const stage = Math.max(1, ...doTime.map(matchStage))
  const daFase = deGrupo.filter((m) => matchStage(m) === stage)

  // Adversários: na 1ª fase, o grupo da inscrição; nas seguintes, o grupo em
  // que o time foi redistribuído (tirado dos próprios jogos da fase).
  let grupo: string | undefined
  let adversarios: string[]
  if (stage === 1) {
    grupo = championship.format === 'groups_knockout' ? team.group || undefined : undefined
    adversarios = teams
      .filter((t) => t.id !== team.id && (!grupo || t.group === grupo))
      .map((t) => t.id)
  } else {
    grupo = doTime.find((m) => matchStage(m) === stage)?.group
    const ids = new Set<string>()
    for (const m of daFase) {
      if (m.group !== grupo) continue
      if (m.homeTeamId) ids.add(m.homeTeamId)
      if (m.awayTeamId) ids.add(m.awayTeamId)
    }
    ids.delete(team.id)
    adversarios = [...ids]
  }

  const cfg = groupStagesOf(championship)[stage - 1]
  const turnoEReturno = stage === 1 ? !!championship.doubleRound : !!cfg?.doubleRound

  // Rodada: cada confronto novo entra na próxima rodada livre dos dois times.
  const jogos = new Map<string, number>()
  for (const m of daFase) {
    for (const id of [m.homeTeamId, m.awayTeamId]) if (id) jogos.set(id, (jogos.get(id) ?? 0) + 1)
  }
  const rodadasDaFase = daFase.map((m) => m.round).filter((r) => r < KNOCKOUT_ROUND_BASE)
  const base = stage === 1 || rodadasDaFase.length === 0 ? 0 : Math.min(...rodadasDaFase) - 1

  const criar: Omit<Match, 'id' | 'createdAt'>[] = []
  for (const adv of adversarios) {
    const entre = daFase.filter(
      (m) =>
        (m.homeTeamId === team.id && m.awayTeamId === adv) ||
        (m.homeTeamId === adv && m.awayTeamId === team.id),
    )
    // Mandos que faltam: o adversário em casa primeiro; no returno, o inverso.
    const mandos: [string, string][] = []
    const temAdvEmCasa = entre.some((m) => m.homeTeamId === adv)
    const temTimeEmCasa = entre.some((m) => m.homeTeamId === team.id)
    if (turnoEReturno) {
      if (!temAdvEmCasa) mandos.push([adv, team.id])
      if (!temTimeEmCasa) mandos.push([team.id, adv])
    } else if (entre.length === 0) {
      mandos.push([adv, team.id])
    }

    for (const [home, away] of mandos) {
      const jh = jogos.get(home) ?? 0
      const ja = jogos.get(away) ?? 0
      jogos.set(home, jh + 1)
      jogos.set(away, ja + 1)
      const match = { homeTeamId: home, awayTeamId: away }
      criar.push({
        championshipId: championship.id,
        categoryId,
        round: base + Math.max(jh, ja) + 1,
        phase: 'group',
        stage,
        group: grupo,
        ...match,
        ...placarWo(match, team.id),
        status: 'finished',
        incidents: relatoWo(team.name),
      })
    }
  }
  return criar
}


/**
 * Equipes que NÃO podem ser escolhidas para um jogo da fase eliminatória `fase`:
 * as que já estão eliminadas do campeonato.
 *
 * Está eliminada a equipe que:
 *  1. foi eliminada pelo organizador (W.O. — `timesEliminados`);
 *  2. perdeu um jogo de mata-mata já encerrado. Os perdedores das SEMIFINAIS
 *     seguem valendo para a disputa de 3º lugar — e, nela, só eles valem;
 *  3. ficou de fora do mata-mata montado a partir da classificação: com a
 *     criação automática ligada, o chaveamento sai completo da tabela da
 *     primeira fase, então quem não aparece em nenhum jogo dele não se
 *     classificou. Só vale quando isso é certo: com a montagem à mão, ou com
 *     entrada escalonada por colocação, o chaveamento pode estar incompleto e
 *     "não aparecer" não prova nada — bloquear uma equipe que devia entrar é
 *     pior do que deixar passar.
 *
 * `teams` e `matches` são os DA CATEGORIA (cada categoria tem o seu chaveamento).
 */
export function timesForaDaDisputa(params: {
  championship: Championship
  teams: Team[]
  matches: Match[]
  fase: MatchPhase
}): Set<string> {
  const { championship, teams, matches, fase } = params
  if (fase === 'group') return new Set() // a regra é só para as fases seguintes

  const fora = new Set<string>(eliminadosDaCompeticao(championship, matches))
  const mataMata = matches.filter((m) => m.phase !== 'group')

  // Disputa de 3º lugar: só os perdedores das semifinais, quando já se sabe quem são.
  if (fase === 'third_place') {
    const semis = mataMata.filter((m) => m.phase === 'semi')
    const perdedores = semis.map(loserOf)
    if (semis.length > 0 && perdedores.every((id): id is string => !!id)) {
      const podem = new Set(perdedores)
      for (const t of teams) if (!podem.has(t.id)) fora.add(t.id)
    }
  }

  // Perdeu um jogo de mata-mata encerrado (as semifinais só eliminam da final).
  for (const m of mataMata) {
    if (m.status !== 'finished') continue
    if (fase === 'third_place' && m.phase === 'semi') continue
    const perdedor = loserOf(m)
    if (perdedor) fora.add(perdedor)
  }

  // Ficou de fora do chaveamento montado pela classificação.
  if (championship.autoKnockout !== false && !usesStaggeredEntry(championship) && mataMata.length > 0) {
    const noChaveamento = new Set<string>()
    for (const m of mataMata) {
      if (m.homeTeamId) noChaveamento.add(m.homeTeamId)
      if (m.awayTeamId) noChaveamento.add(m.awayTeamId)
    }
    for (const t of teams) if (!noChaveamento.has(t.id)) fora.add(t.id)
  }

  return fora
}

/**
 * Jogo NOVO (ou vaga de mata-mata preenchida) com um time já eliminado da
 * categoria: nasce com o W.O. — 3 × 0 para o adversário. Mesma regra do
 * gatilho `matches_wo_eliminado` (migration 0063); aqui só para o modo demo.
 *
 * Devolve o jogo como está quando nenhum (ou os dois) times estão eliminados,
 * ou quando ele já está encerrado.
 */
export function aplicarWoSeEliminado<M extends Omit<Match, 'id' | 'createdAt'>>(
  match: M,
  existentes: Match[],
  nomeDoTime: (id: string) => string | undefined,
): M {
  if (match.status === 'finished' || !match.homeTeamId || !match.awayTeamId) return match
  const daCategoria = existentes.filter(
    (m) => m.championshipId === match.championshipId && (m.categoryId ?? '') === (match.categoryId ?? ''),
  )
  const fora = timesEliminados(daCategoria)
  const casaFora = fora.has(match.homeTeamId)
  const visitanteFora = fora.has(match.awayTeamId)
  if (casaFora === visitanteFora) return match
  const eliminado = casaFora ? match.homeTeamId : match.awayTeamId
  const adversario = casaFora ? match.awayTeamId : match.homeTeamId
  const out: M = {
    ...match,
    ...placarWo(match, eliminado),
    status: 'finished',
    incidents: relatoWo(nomeDoTime(eliminado) ?? 'equipe', match.incidents),
  }
  if (match.phase !== 'group') out.winnerTeamId = adversario
  return out
}
