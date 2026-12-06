// ---------------------------------------------------------------------------
// Campeão do campeonato.
//
//  • Com mata-mata: quem venceu a FINAL. O perdedor é o vice e, havendo
//    disputa de 3º lugar, o vencedor dela fecha o pódio.
//  • Pontos corridos (sem mata-mata): o líder da tabela quando TODOS os jogos
//    terminam — 2º e 3º completam o pódio.
//
// O título sai do resultado, não do status do campeonato: assim que a decisão
// acontece, o campeão aparece.
// ---------------------------------------------------------------------------
import type { Championship, Match, MatchEvent, Team } from '../types'
import { computeStandings } from './standings'
import { decidedOnPenalties, loserOf, winnerOf } from './knockout'
import {
  categoriaPadrao,
  competicaoDaCategoria,
  elencoDeTimes,
  partidasDaCategoria,
  temVariasCategorias,
} from './categorias'

export interface Podium {
  championId?: string
  runnerUpId?: string
  thirdId?: string
  /** Como o título foi decidido — muda o texto exibido. */
  decidedBy: 'final' | 'league' | null
  /** Placar da final, com os pênaltis quando houver ("1 × 1 (4-2 nos pênaltis)"). */
  finalScore?: string
  /** Placar da final só com números, para espaços curtos ("1 × 1 · pên. 2 × 4"). */
  placarCurto?: string
  /** Pontos do campeão e jogos disputados (pontos corridos). */
  points?: number
  played?: number
}

const EMPTY: Podium = { decidedBy: null }

export function computePodium(
  champ: Pick<Championship, 'format' | 'pointsWin' | 'pointsDraw' | 'tiebreakers'> &
    Partial<Pick<Championship, 'status'>>,
  teams: Team[],
  matches: Match[],
  events: MatchEvent[] = [],
): Podium {
  // 1. Mata-mata: a final decide.
  const raw = matches.find((m) => m.phase === 'final')
  if (raw) {
    // Com o campeonato encerrado pelo organizador, o placar da final vale
    // mesmo que a partida tenha ficado sem o status "encerrada".
    if (raw.status !== 'finished' && champ.status !== 'finished') return EMPTY
    const final: Match = raw.status === 'finished' ? raw : { ...raw, status: 'finished' }
    const championId = winnerOf(final) ?? undefined
    if (!championId) return EMPTY
    const third = matches.find((m) => m.phase === 'third_place' && m.status === 'finished')
    // Placar da final na ordem mandante × visitante, com os nomes dos times.
    const nameOf = (id?: string | null) => teams.find((t) => t.id === id)?.name ?? '—'
    const score =
      final.homeScore != null && final.awayScore != null
        ? `${nameOf(final.homeTeamId)} ${final.homeScore} × ${final.awayScore} ${nameOf(final.awayTeamId)}`
        : undefined
    const pens = decidedOnPenalties(final)
      ? `${final.penaltyHome} × ${final.penaltyAway} nos pênaltis`
      : undefined
    return {
      championId,
      runnerUpId: loserOf(final) ?? undefined,
      thirdId: third ? (winnerOf(third) ?? undefined) : undefined,
      decidedBy: 'final',
      finalScore: [score, pens].filter(Boolean).join(' · ') || undefined,
      placarCurto:
        [
          final.homeScore != null && final.awayScore != null ? `${final.homeScore} × ${final.awayScore}` : '',
          decidedOnPenalties(final) ? `pên. ${final.penaltyHome} × ${final.penaltyAway}` : '',
        ]
          .filter(Boolean)
          .join(' · ') || undefined,
    }
  }

  // 2. Pontos corridos: campeão é o líder, com a competição toda encerrada —
  //    ou quando o organizador encerra o campeonato manualmente.
  if (champ.format !== 'league') return EMPTY
  const played = matches.filter((m) => m.phase === 'group')
  if (played.length === 0) return EMPTY
  if (champ.status !== 'finished' && played.some((m) => m.status !== 'finished')) return EMPTY

  const table = computeStandings(teams, matches, champ, { events })
  if (table.length === 0) return EMPTY
  return {
    championId: table[0]?.teamId,
    runnerUpId: table[1]?.teamId,
    thirdId: table[2]?.teamId,
    decidedBy: 'league',
    points: table[0]?.points,
    played: table[0]?.played,
  }
}

export interface CampeaoDaCategoria {
  /** Categoria (indefinida quando o campeonato tem uma só). */
  categoryId?: string
  categoryName?: string
  team: Team
  podium: Podium
}

/**
 * O campeão de CADA categoria que já tem campeão — mesmo com outras ainda em
 * disputa. Cada categoria é uma competição: o título sai da final (ou da
 * tabela) dela, com os times e as regras dela.
 */
export function campeoesPorCategoria(
  champ: Championship,
  teams: Team[],
  matches: Match[],
  events: MatchEvent[] = [],
): CampeaoDaCategoria[] {
  const varias = temVariasCategorias(champ)
  const padrao = categoriaPadrao(champ)
  const categorias = varias ? champ.categories.map((c) => c.id) : [undefined]
  const out: CampeaoDaCategoria[] = []
  for (const cat of categorias) {
    const comp = competicaoDaCategoria(champ, cat ?? padrao)
    const tms = elencoDeTimes(teams, cat)
    const ms = partidasDaCategoria(matches, cat, padrao)
    const ids = new Set(ms.map((m) => m.id))
    const podium = computePodium(comp, tms, ms, events.filter((e) => ids.has(e.matchId)))
    const team = tms.find((t) => t.id === podium.championId)
    if (!team) continue
    out.push({
      categoryId: cat,
      categoryName: cat ? champ.categories.find((c) => c.id === cat)?.name : undefined,
      team,
      podium,
    })
  }
  return out
}

/** "Campeão Sub10" (ou só "Campeão", com uma categoria). */
export function tituloDoCampeao(c: Pick<CampeaoDaCategoria, 'categoryName'>): string {
  return c.categoryName ? `Campeão ${c.categoryName}` : 'Campeão'
}
