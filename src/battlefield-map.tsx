import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { actNames, type GameState } from './game-view'
import type { BattlefieldState, Landmark, mountBattlefield } from './battlefield-canvas'
import { illustratedUnitPosition, makeFormations, unitAppearance } from './battlefield-units'
import { CombatDeck, FieldHealth, type UseTechnique } from './combat-hud'
import { IllustratedCombatFx } from './battlefield-fallback-fx'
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
  onTechnique?: UseTechnique
  pending?: boolean
  reward?: string
  actionError?: string
  onBattleCommands?: () => void
}

export function BattlefieldMap({ game, onTechnique, pending = false, reward, actionError, onBattleCommands }: BattlefieldMapProps) {
  const wide = useWideMap()
  const strike = game.player?.combat.sequence ?? 0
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
  function handleShortcut(event: KeyboardEvent<HTMLDivElement>) {
    if (!onTechnique || event.repeat || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.nativeEvent.isComposing) return
    if (event.target instanceof HTMLElement && event.target.closest('input, textarea, select, [contenteditable="true"]')) return
    if (!['1', '2', '3', '4', '5', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return
    const command = event.currentTarget.querySelector<HTMLButtonElement>(`button[data-key="${event.key}"]`)
    if (!command) return
    event.preventDefault()
    if (!command.disabled) command.click()
  }
  return <div className="battle-map" data-renderer={status} aria-label="Battlefield" onKeyDown={handleShortcut}>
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
      {onBattleCommands && <div className="field-map-commands">
        <button className="field-command-return" type="button" onClick={() => {
          returnToCommands.current = true
          dialog.current?.close()
        }}>Battle commands</button>
      </div>}
    </dialog>
    {createPortal(<>
      <div className="field-stage">
        <canvas ref={canvas} role="img" aria-label={names ? 'Battlefield units: ' + names : 'Isometric battlefield with Sun and Moon keeps'} />
        <FieldHealth game={game} />
        {status !== 'ready' && <div className="field-illustrated-units" aria-label="Battlefield units">
          {snapshot.players.map((player, index) => {
            const { tile, hue, side } = unitAppearance(player)
            const own = player.id === game.player?.id
            return <span className="field-unit" data-side={side} data-own={own || undefined} key={player.id}
              style={illustratedUnitPosition(snapshot.players, index)}>
            <b>{player.name}</b><i aria-hidden="true"
                style={{ backgroundPositionX: String(tile * 100 / 3) + '%', filter: 'hue-rotate(' + hue + 'deg)' }} />
            </span>
          })}
          <IllustratedCombatFx players={snapshot.players} act={game.act} />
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
      {game.player?.status === 'active' && !game.finished && <CombatDeck key={game.player.id} game={game} player={game.player}
        pending={pending} onTechnique={onTechnique} reward={reward} actionError={actionError} />}
    </>, content)}
  </div>
}
