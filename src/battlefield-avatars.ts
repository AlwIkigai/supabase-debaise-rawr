import { CanvasTexture, Scene, Sprite, SpriteMaterial, SRGBColorSpace } from 'three'
import type { Player } from './game-view'
import type { BattlefieldState } from './battlefield-canvas'
import { unitAppearance } from './battlefield-units'
import sheetUrl from './assets/field-units.webp'

const width = 240
const height = 192
type Actor = {
  player: Player
  own: boolean
  token: Sprite
  impact: Sprite
  x: number
  z: number
  direction: number
  swingAt: number
  hitAt: number
}

function tokenTexture(player: Player, own: boolean, sheet: HTMLImageElement) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  const { side, tile, hue } = unitAppearance(player)
  const teamColor = side === 'sun' ? '#ffca72' : '#ddc9ff'
  ctx.fillStyle = '#0a1025ef'
  ctx.font = 'bold 30px system-ui, sans-serif'
  const plaque = Math.min(width - 4, ctx.measureText(player.name).width + 18)
  ctx.fillRect((width - plaque) / 2, 1, plaque, 40)
  ctx.fillStyle = own ? '#b6ffdf' : teamColor
  ctx.fillRect((width - plaque) / 2, 38, plaque, own ? 5 : 2)
  ctx.textAlign = 'center'
  ctx.fillStyle = '#fff8ec'
  ctx.fillText(player.name, width / 2, 31, plaque - 9)
  if (own) {
    ctx.strokeStyle = '#a6ffdc'
    ctx.lineWidth = 4
    ctx.beginPath()
    ctx.ellipse(120, 179, 46, 9, 0, 0, 2 * Math.PI)
    ctx.stroke()
  }
  if (sheet.naturalWidth) {
    ctx.save()
    ctx.filter = player.status === 'ghost' || !player.faction ? 'saturate(.35)' : 'hue-rotate(' + hue + 'deg)'
    ctx.globalAlpha = player.status === 'ghost' ? .72 : 1
    ctx.drawImage(sheet, tile * 128, 0, 128, 128, 47, 43, 146, 142)
    ctx.restore()
  } else {
    ctx.fillStyle = teamColor
    ctx.beginPath()
    ctx.arc(120, 132, 24, 0, Math.PI * 2)
    ctx.fill()
  }
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  return texture
}

function impactTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 96
  const ctx = canvas.getContext('2d')!
  ctx.translate(48, 48)
  ctx.fillStyle = '#fff0b2'
  ctx.beginPath()
  for (let i = 0; i < 16; i++) {
    const r = i % 2 ? 9 : i % 4 ? 28 : 45
    const a = i * Math.PI / 8
    ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r)
  }
  ctx.fill()
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  return texture
}

export function createBattlefieldAvatars(scene: Scene, invalidate: () => void) {
  const actors = new Map<string, Actor>()
  const spark = impactTexture()
  const sheet = new Image()
  let lastState: BattlefieldState | null = null

  function paint(actor: Actor) {
    actor.token.material.map?.dispose()
    actor.token.material.map = tokenTexture(actor.player, actor.own, sheet)
    actor.token.material.needsUpdate = true
  }

  sheet.onload = () => {
    for (const actor of actors.values()) paint(actor)
    invalidate()
  }
  sheet.src = sheetUrl

  function remove(actor: Actor) {
    scene.remove(actor.token, actor.impact)
    actor.token.material.map?.dispose()
    actor.token.material.dispose()
    actor.impact.material.dispose()
  }

  function update(state: BattlefieldState) {
    const visible = new Set(state.players.map(p => p.id))
    for (const [id, actor] of actors) {
      if (!visible.has(id)) { remove(actor); actors.delete(id) }
    }
    const nextSlot = { sun: 0, moon: 0 }
    const now = performance.now() / 1000
    for (const p of state.players) {
      const own = state.player?.id === p.id
      let actor = actors.get(p.id)
      const side = unitAppearance(p).side
      if (!actor) {
        const token = new Sprite(new SpriteMaterial({ transparent: true, depthTest: false, depthWrite: false, toneMapped: false }))
        token.center.set(.5, .015)
        const impact = new Sprite(new SpriteMaterial({ map: spark, transparent: true, depthTest: false, depthWrite: false, toneMapped: false }))
        impact.renderOrder = 40
        impact.visible = false
        scene.add(token, impact)
        actor = { player: p, own, token, impact, x: 0, z: 0, direction: 1, swingAt: -100, hitAt: -100 }
        actors.set(p.id, actor)
        paint(actor)
      } else {
        if (state.act === 'rivalry' && lastState?.act === state.act && p.xp > actor.player.xp) {
          actor.hitAt = now
          if (!own) actor.swingAt = now
        }
        const refresh = actor.own !== own || actor.player.name !== p.name || actor.player.faction !== p.faction || actor.player.status !== p.status
        actor.player = p
        actor.own = own
        if (refresh) paint(actor)
      }
      if (own && state.act === 'rivalry' && lastState?.act === state.act && state.strike !== lastState.strike) actor.swingAt = now
      if (state.act !== 'rivalry') { actor.swingAt = -100; actor.hitAt = -100 }
      const slot = nextSlot[side]++
      const sign = side === 'sun' ? -1 : 1
      actor.direction = -sign
      // Stagger ranks in depth so adjacent nameplates land on separate screen rows.
      actor.x = sign * [2.2, 4.35, 3.4][slot % 3]
      actor.z = side === 'sun' ? [1.8, .16, 3.0][slot % 3] : [.32, 1.95, 3.0][slot % 3]
      actor.token.renderOrder = own ? 30 : 15 + slot
    }
    lastState = state
  }

  function animate(time: number, reducedMotion: boolean, pixelsPerUnit: number) {
    let active = false
    const unitWidth = Math.max(2.0, Math.min(3.45, 76 / pixelsPerUnit))
    for (const actor of actors.values()) {
      const swing = (time - actor.swingAt) / .46
      const hit = (time - actor.hitAt) / .64
      const swinging = !reducedMotion && swing >= 0 && swing < 1
      const impacting = !reducedMotion && hit >= 0 && hit < 1
      const step = swinging ? Math.sin(Math.PI * swing) : 0
      actor.token.position.set(actor.x + actor.direction * step * 1.25, .17 + step * .36, actor.z)
      actor.token.material.rotation = step * -.13 * actor.direction
      actor.token.scale.set(unitWidth, unitWidth * height / width, 1)
      actor.impact.visible = impacting
      if (impacting) {
        const travel = Math.min(1, hit / .56)
        const burst = Math.max(0, (hit - .56) / .44)
        actor.impact.position.set(actor.x + (actor.direction * 3.7 - actor.x) * travel, 1 + .6 * Math.sin(travel * Math.PI), actor.z + (-.9 - actor.z) * travel)
        actor.impact.scale.set(.5 + burst * 1.6, .42 + burst * 1.75, 1)
        actor.impact.material.color.setHex(actor.direction === 1 ? 0xffc66b : 0xe5c4ff)
        actor.impact.material.opacity = 1 - burst
        actor.impact.material.rotation = actor.direction * (.5 + 1.8 * hit)
      }
      active ||= swinging || impacting
    }
    return active
  }

  return { update, animate, dispose() {
    sheet.onload = null
    for (const actor of actors.values()) remove(actor)
    actors.clear()
    spark.dispose()
  } }
}
