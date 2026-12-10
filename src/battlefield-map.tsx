import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { GameState } from './game-view'
import type { BattlefieldState, mountBattlefield } from './battlefield-canvas'
import { makeFormations, unitAppearance } from './battlefield-units'
import './battlefield.css'

type Engine = ReturnType<typeof mountBattlefield>
type RendererStatus = 'loading' | 'ready' | 'illustrated'

function useWideMap() {
  const [wide, setWide] = useState(() => window.matchMedia('(min-width: 800px)').matches)
  useEffect(() => {
    const query = window.matchMedia('(min-width: 800px)')
    const change = () => setWide(query.matches)
    query.addEventListener('change', change)
    return () => query.removeEventListener('change', change)
  }, [])
  return wide
}

export function BattlefieldMap({ game, strike }: { game: GameState; strike: number }) {
  const wide = useWideMap()
  const formations = useMemo(() => makeFormations(game.players, game.player, wide ? 3 : 2), [game.players, game.player, wide])
  const [selection, setSelection] = useState<{ page: number; strike: number } | null>(null)
  const ownPage = Math.max(0, formations.findIndex(group => group.some(player => player.id === game.player?.id)))
  const page = selection?.strike === strike ? Math.min(selection.page, Math.max(0, formations.length - 1)) : ownPage
  const players = formations[page]
  const snapshot = useMemo<BattlefieldState>(() => ({
    act: game.act, finished: game.finished,
    sunHealth: game.factions.find(f => f.faction === 'sun')?.health ?? 0,
    moonHealth: game.factions.find(f => f.faction === 'moon')?.health ?? 0,
    bossHealth: game.boss.health, bossMaxHealth: game.boss.maxHealth,
    players: players ?? [], player: game.player, strike,
  }), [game, players, strike])
  const canvas = useRef<HTMLCanvasElement>(null)
  const engine = useRef<Engine | null>(null)
  const latest = useRef(snapshot)
  const [status, setStatus] = useState<RendererStatus>('loading')

  useLayoutEffect(() => {
    latest.current = snapshot
    engine.current?.update(snapshot)
  }, [snapshot])
  useEffect(() => {
    let active = true
    const fallback = () => { if (active) setStatus('illustrated') }
    void import('./battlefield-canvas').then(({ mountBattlefield }) => {
      if (!active || !canvas.current) return
      engine.current = mountBattlefield(canvas.current, latest.current, fallback)
      setStatus('ready')
    }).catch(fallback)
    return () => {
      active = false
      engine.current?.dispose()
      engine.current = null
    }
  }, [])

  const names = snapshot.players.map(p => p.name).join(', ')
  return <div className="battle-map" data-renderer={status} aria-label="Battlefield">
    <div className="field-stage">
      <canvas ref={canvas} role="img" aria-label={names ? 'Battlefield units: ' + names : 'Isometric battlefield with Sun and Moon keeps'} />
      {status !== 'ready' && <div className="field-illustrated-units" aria-label="Battlefield units">
        {snapshot.players.map(player => {
          const { tile, hue, side } = unitAppearance(player)
          const own = player.id === game.player?.id
          return <span className="field-unit" data-side={side} data-own={own || undefined} key={player.id}>
            <b>{player.name}</b><i aria-hidden="true" className={own && strike ? 'field-striking' : ''} key={own ? strike : player.id}
              style={{ backgroundPositionX: String(tile * 100 / 3) + '%', filter: 'hue-rotate(' + hue + 'deg)' }} />
          </span>
        })}
      </div>}
    </div>
    {(game.player || formations.length > 1) && <div className="field-toolbar">
      {game.player && (page !== ownPage ? <button onClick={() => setSelection(null)}>Find my unit</button> : <span className="own-unit-name">Your unit · <strong>{game.player.name}</strong></span>)}
      {formations.length > 1 && <div className="field-pages">
        <button aria-label="Previous formation" disabled={!page} onClick={() => setSelection({ page: page - 1, strike })}>‹</button>
        <span aria-live="polite">Formation {page + 1}/{formations.length}</span>
        <button aria-label="Next formation" disabled={page + 1 >= formations.length} onClick={() => setSelection({ page: page + 1, strike })}>›</button>
      </div>}
    </div>}
  </div>
}
