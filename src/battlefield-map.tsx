import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { actNames, type GameState } from './game-view'
import type { BattlefieldState, Landmark, mountBattlefield } from './battlefield-canvas'
import { makeFormations, unitAppearance } from './battlefield-units'
import './battlefield.css'

type Engine = ReturnType<typeof mountBattlefield>
type RendererStatus = 'loading' | 'ready' | 'illustrated'
const locations = { overview: 'Overview', sun: 'Sun Keep', moon: 'Moon Keep', center: 'Central bridge' } as const
type MapLocation = keyof typeof locations
const mapLocations = Object.keys(locations) as MapLocation[]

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

interface BattlefieldMapProps {
  game: GameState
  strike: number
  onAttack?: () => void
  pending?: boolean
  reward?: string
  actionError?: string
  onBattleCommands?: () => void
}

export function BattlefieldMap({ game, strike, onAttack, pending, reward, actionError, onBattleCommands }: BattlefieldMapProps) {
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
  const [location, setLocation] = useState<MapLocation>('overview')
  const bossVisible = (game.act === 'cooperation' || game.act === 'sacrifice' || game.act === 'eclipse') && game.boss.health > 0 && !game.finished
  const landmark: Landmark = location === 'center' ? (bossVisible ? 'boss' : 'bridge') : location
  const dialogId = useId()
  const inline = useRef<HTMLDivElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const expanded = useRef<HTMLDivElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const returnToCommands = useRef(false)
  const [content] = useState(() => {
    const element = document.createElement('div')
    element.className = 'field-content'
    return element
  })

  // Move the portal host between views so the same canvas and GPU context stay alive.
  useLayoutEffect(() => {
    inline.current?.append(content)
    return () => { content.remove() }
  }, [content])

  function openMap() {
    if (!inline.current || !dialog.current || !expanded.current || dialog.current.open) return
    // Reserve the original inline height while the page is inert.
    inline.current.style.height = inline.current.getBoundingClientRect().height + 'px'
    dialog.current.showModal()
    expanded.current.append(content)
  }

  function restoreMap() {
    if (!inline.current || dialog.current?.open) return
    engine.current?.focus('overview', true)
    setLocation('overview')
    inline.current.append(content)
    inline.current.style.removeProperty('height')
    const focusCommands = returnToCommands.current && onBattleCommands
    returnToCommands.current = false
    if (focusCommands) focusCommands()
    else opener.current?.focus({ preventScroll: true })
  }

  const canvas = useRef<HTMLCanvasElement>(null)
  const engine = useRef<Engine | null>(null)
  const latest = useRef(snapshot)
  const [status, setStatus] = useState<RendererStatus>('loading')

  useLayoutEffect(() => {
    engine.current?.focus(landmark)
  }, [landmark])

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
    <div ref={inline} />
    <dialog ref={dialog} id={dialogId} className="field-dialog" aria-label="Battlefield map" onClose={restoreMap}>
      <header className="field-dialog-heading">
        <div><span>{actNames[game.act]}</span><strong>Battlefield</strong></div>
        <button className="field-close" type="button" onClick={() => dialog.current?.close()}>Close map</button>
      </header>
      {status === 'ready' && <div className="field-landmarks" role="group" aria-label="Map locations">
        {mapLocations.map(place => <button key={place} type="button" data-place={place}
          aria-pressed={location === place} onClick={() => setLocation(place)}>
          {place === 'center' && bossVisible ? 'Boss' : locations[place]}
        </button>)}
      </div>}
      <div className="field-dialog-content" ref={expanded} />
      {(onAttack || onBattleCommands || reward) && <div className="field-map-commands">
        {onAttack && <button className="primary field-attack" type="button" aria-label={pending ? 'Attacking…' : 'Attack'}
          disabled={pending} onClick={onAttack}>{pending ? 'Attacking…' : game.player?.faction === 'moon' ? 'Attack · Crescent slash' : 'Attack · Solar cleave'}</button>}
        {onAttack && actionError && <span role="alert">{actionError}</span>}
        {(onAttack || reward) && <span role="status" aria-atomic="true">{reward}</span>}
        {onBattleCommands && <button className="field-command-return" type="button" onClick={() => {
          returnToCommands.current = true
          dialog.current?.close()
        }}>Battle commands</button>}
      </div>}
    </dialog>
    {createPortal(<>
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
      <div className="field-toolbar">
        {game.player && (page !== ownPage ? <button onClick={() => setSelection(null)}>Find my unit</button> : <span className="own-unit-name">Your unit · <strong>{game.player.name}</strong></span>)}
        {formations.length > 1 && <div className="field-pages">
          <button aria-label="Previous formation" disabled={!page} onClick={() => setSelection({ page: page - 1, strike })}>‹</button>
          <span aria-live="polite">Formation {page + 1}/{formations.length}</span>
          <button aria-label="Next formation" disabled={page + 1 >= formations.length} onClick={() => setSelection({ page: page + 1, strike })}>›</button>
        </div>}
        <button ref={opener} className="field-open" type="button" aria-haspopup="dialog" aria-controls={dialogId} onClick={openMap}><span aria-hidden="true">⛶</span> Open map</button>
      </div>
    </>, content)}
  </div>
}
