// ---------------------------------------------------------------------------
// Time eliminado: perde a pontuação, cai para o fim da tabela e, no mata-mata,
// é substituído (src/lib/eliminacao.ts → planejarEliminacao; standings.ts).
// ---------------------------------------------------------------------------
import { planejarEliminacao } from '../src/lib/eliminacao'
import { computeStandings } from '../src/lib/standings'
import { resolveBracketTeams } from '../src/lib/knockout'
import { generateRoundRobin } from '../src/lib/fixtures'
import { ok } from './ajuda'

const ids = ['a', 'b', 'c', 'd', 'e', 'f']
const times: any[] = ids.map((id) => ({ id, name: id.toUpperCase(), championshipId: 'c' }))
const camp: any = {
  id: 'c', format: 'league', leagueQualifiers: 4, thirdPlace: true, autoKnockout: true,
  pointsWin: 3, pointsDraw: 1, categories: [], eliminatedTeams: [],
}
let n = 0
const J = (o: any) => ({ id: 'm' + n++, championshipId: 'c', round: 1, status: 'scheduled', homeScore: null, awayScore: null, ...o })
// Todos contra todos, encerrados: a letra menor vence (a 1º, b 2º, ...).
const liga = generateRoundRobin(ids).map((f) => {
  const [h, a] = [f.homeTeamId!, f.awayTeamId!]
  return J({ phase: 'group', round: f.round, homeTeamId: h, awayTeamId: a, homeScore: h < a ? 2 : 0, awayScore: h < a ? 0 : 2, status: 'finished' })
})

// 1) Classificação: o eliminado fica com 0 ponto e vai para o fim.
const comA = { ...camp, eliminatedTeams: [{ teamId: 'a' }] }
const tab = computeStandings(times, liga, comA)
ok('eliminado: 0 ponto', tab.find((r) => r.teamId === 'a')!.points === 0)
ok('eliminado: último da tabela, marcado', tab[tab.length - 1].teamId === 'a' && tab[tab.length - 1].eliminated === true)
ok('resultados permanecem (jogos e gols dele seguem contados)', tab.find((r) => r.teamId === 'a')!.played === 5 && tab.find((r) => r.teamId === 'a')!.goalsFor === 10)
ok('adversários mantêm os pontos', tab[0].teamId === 'b' && tab[0].points === 12)
ok('eliminação de outra categoria não conta', computeStandings(times, liga, { ...camp, eliminatedTeams: [{ teamId: 'a', categoryId: 'x' }], eliminados: [] })[0].teamId === 'a')

// 2) Mata-mata criado e não iniciado: refeito com a nova classificação.
const pares = resolveBracketTeams(camp, times, liga)
ok('chaveamento original: a, b, c, d', pares.flatMap((p) => [p.home, p.away]).sort().join('') === 'abcd')
const semis = pares.map((p, i) => J({ phase: 'semi', round: 1000, bracketPos: i, homeTeamId: p.home, awayTeamId: p.away }))
const p1 = planejarEliminacao(camp, times[0], times, [...liga, ...semis])
ok('modo reorganizar', p1.modo === 'reorganizar' && p1.criar.length === 0)
const novos = semis.map((m) => {
  const u = p1.atualizar.find((x) => x.match.id === m.id)
  return u ? { ...m, ...u.patch } : m
})
const nos = novos.flatMap((m) => [m.homeTeamId, m.awayTeamId])
ok('o próximo colocado (e) entra e o eliminado sai', nos.includes('e') && !nos.includes('a'))
ok('ninguém ganha W.O.', p1.atualizar.every((x) => x.patch.status !== 'finished'))

// 3) Mata-mata em andamento: o último adversário que ele venceu passa.
const s1 = J({ phase: 'semi', round: 1000, bracketPos: 0, homeTeamId: 'a', awayTeamId: 'd', homeScore: 2, awayScore: 0, status: 'finished' })
const s2 = J({ phase: 'semi', round: 1000, bracketPos: 1, homeTeamId: 'b', awayTeamId: 'c', homeScore: 1, awayScore: 0, status: 'finished' })
const fin = J({ phase: 'final', round: 1001, bracketPos: 0, homeTeamId: 'a', awayTeamId: 'b' })
const ter = J({ phase: 'third_place', round: 1001, bracketPos: 0, homeTeamId: 'd', awayTeamId: 'c' })
const p2 = planejarEliminacao(camp, times[0], times, [...liga, s1, s2, fin, ter])
const pat = (m: any) => p2.atualizar.find((x) => x.match.id === m.id)?.patch ?? {}
ok('modo substituir, substituto = d', p2.modo === 'substituir' && p2.substitutoId === 'd')
ok('semifinal: placar mantido, classificado passa a ser d', pat(s1).winnerTeamId === 'd' && pat(s1).homeScore === undefined)
ok('final: d no lugar de a', pat(fin).homeTeamId === 'd' && pat(fin).awayTeamId === undefined)
ok('3º lugar: a ocupa a vaga de d e perde por W.O.', pat(ter).homeTeamId === 'a' && pat(ter).homeScore === 0 && pat(ter).awayScore === 3 && pat(ter).winnerTeamId === 'c')

// 4) Já tinha perdido depois: não reescreve jogo encerrado.
const s3 = { ...s1, homeScore: 0, awayScore: 1 }
const p3 = planejarEliminacao(camp, times[0], times, [...liga, s3, s2, J({ phase: 'final', round: 1001, homeTeamId: 'd', awayTeamId: 'b' }), J({ phase: 'third_place', round: 1001, homeTeamId: 'a', awayTeamId: 'c' })])
ok('perdeu a semifinal: não há substituição', p3.modo === 'wo' && !p3.atualizar.some((x) => x.patch.winnerTeamId === 'd'))
ok('  e o 3º lugar dele vira W.O.', p3.atualizar.some((x) => x.match.phase === 'third_place' && x.patch.winnerTeamId === 'c'))
