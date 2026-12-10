import type { Player } from './game-view'

export function unitAppearance(player: Player) {
  let hash = 2166136261
  for (const letter of player.id) hash = Math.imul(hash ^ letter.charCodeAt(0), 16777619) >>> 0
  const moon = player.faction === 'moon' || (!player.faction && (hash & 2) !== 0)
  return {
    side: moon ? 'moon' : 'sun',
    tile: (moon ? 2 : 0) + (hash & 1),
    hue: ((hash >>> 8) % 31) - 15,
  } as const
}

// Keep both armies represented and their nameplates readable on a narrow phone.
export function makeFormations(players: readonly Player[], me: Player | null, perSide: number) {
  const roster = new Map(players.map(player => [player.id, player]))
  if (me && !roster.has(me.id)) roster.set(me.id, me)
  const sun: Player[] = []
  const moon: Player[] = []
  for (const player of roster.values()) {
    const side = unitAppearance(player).side === 'sun' ? sun : moon
    side.push(player)
  }
  return Array.from({ length: Math.ceil(Math.max(sun.length, moon.length) / perSide) }, (_, index) => [
    ...sun.slice(index * perSide, (index + 1) * perSide),
    ...moon.slice(index * perSide, (index + 1) * perSide),
  ])
}

// Relative positions share the 3D map's three banks and leave room for adjacent nameplates.
export function illustratedUnitPosition(players: readonly Player[], index: number) {
  const player = players[index]
  const sun = unitAppearance(player).side === 'sun'
  const slot = players.slice(0, index).filter(other => (unitAppearance(other).side === 'sun') === sun).length % 3
  const lane = player.combat?.lane ?? 0
  const west = lane === 2 ? [65, 77, 69][slot] : lane === 1 ? [43, 34, 38][slot] : [26, 12, 22][slot]
  const bottom = sun ? [4, 35, 58][slot] : [18, 48, 35][slot]
  return { left: (sun ? west : 100 - west) + '%', bottom: bottom + '%' }
}
