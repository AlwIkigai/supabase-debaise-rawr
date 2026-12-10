import { CanvasTexture, Scene, Sprite, SpriteMaterial, SRGBColorSpace, Vector3 } from 'three'
import type { Player } from './game-view'
import type { BattlefieldState } from './battlefield-canvas'
import { createBattlefieldSpells } from './battlefield-spells'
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
  fromX: number
  fromZ: number
  moveAt: number
  diveAt: number
  diveTarget: Vector3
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
  const spells = createBattlefieldSpells(scene, invalidate)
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
    spells.charge(actor.player.id, null, actor.token.position, 0, 0)
    scene.remove(actor.token, actor.impact)
    actor.token.material.map?.dispose()
    actor.token.material.dispose()
    actor.impact.material.dispose()
  }

  const position = new Vector3()
  function groundPosition(actor: Actor, time: number, reduced: boolean) {
    const t = reduced ? 1 : Math.max(0, Math.min(1, (time - actor.moveAt) / .62))
    const blend = t * t * (3 - 2 * t)
    const x = actor.fromX + (actor.x - actor.fromX) * blend
    const z = actor.fromZ + (actor.z - actor.fromZ) * blend
    // Carry the units over the physical bridge deck, then fan back out on the grass.
    const onDeck = 1 - Math.max(0, Math.min(1, (Math.abs(x) - 1.5) / .58))
    const deckZ = Math.max(-.19, Math.min(.43, z))
    position.set(x, .17 + onDeck * .11, z + (deckZ - z) * onDeck)
    if (t < 1) position.y += Math.abs(Math.sin(t * Math.PI * 2)) * .19
    return position
  }

  function update(state: BattlefieldState) {
    const visible = new Set(state.players.map(p => p.id))
    for (const [id, actor] of actors) {
      if (!visible.has(id)) { remove(actor); actors.delete(id) }
    }
    const nextSlot = { sun: 0, moon: 0 }
    const now = performance.now() / 1000
    const wallNow = Date.now()
    const sameAct = lastState?.act === state.act && !state.finished
    if (!sameAct) spells.clear()
    for (const p of state.players) {
      const side = unitAppearance(p).side
      const sign = side === 'sun' ? -1 : 1
      const slot = nextSlot[side]++ % 3
      const combat = p.combat
      const lane = combat?.lane ?? 0
      const homeZ = side === 'sun' ? [1.8, .16, 2.04][slot] : [.32, 1.95, 2.04][slot]
      // Lead units hold the deck. The other two ranks stage at each physical bridgehead.
      const x = sign * (lane === 2 ? -[2.15, 3.85, 2.95][slot]
        : lane === 1 ? [.78, 1.93, 2.4][slot] : [2.2, 4.35, 3.4][slot])
      const bridgeZ = side === 'sun' ? [.42, -.35, 1.68][slot] : [-.19, .95, 1.72][slot]
      const farZ = side === 'sun' ? [.38, 1.65, 2.04][slot] : [1.66, .28, 2.02][slot]
      const z = lane === 1 ? bridgeZ : lane === 2 ? farZ : homeZ
      const own = state.player?.id === p.id
      let actor = actors.get(p.id)
      if (!actor) {
        const token = new Sprite(new SpriteMaterial({ transparent: true, depthTest: false, depthWrite: false, toneMapped: false }))
        token.center.set(.5, .015)
        const impact = new Sprite(new SpriteMaterial({ map: spark, transparent: true, depthTest: false, depthWrite: false, toneMapped: false }))
        impact.renderOrder = 10
        impact.visible = false
        scene.add(token, impact)
        actor = { player: p, own, token, impact, x, z, direction: -sign, fromX: x, fromZ: z, moveAt: -100,
          swingAt: -100, hitAt: -100, diveAt: -100, diveTarget: new Vector3() }
        actors.set(p.id, actor)
        paint(actor)
      } else {
        const previous = actor.player.combat
        const origin = groundPosition(actor, now, false)
        if (x !== actor.x || z !== actor.z) {
          actor.fromX = origin.x
          actor.fromZ = origin.z
          actor.x = x
          actor.z = z
          actor.moveAt = sameAct ? now : -100
        }
        if (sameAct && combat?.lastSkill && previous && combat.sequence > previous.sequence) {
          const skill = combat.lastSkill
          const target = skill === 'heal' ? new Vector3(sign * 3.68, 1.45, -.91)
            : state.act === 'rivalry' ? new Vector3(-sign * 3.68, 1.45, -.91) : new Vector3(0, 1.53, -1.47)
          spells.release(skill, origin, target, now)
          if (skill === 'rising_phoenix') {
            actor.diveAt = now
            actor.diveTarget.copy(target)
          }
        } else if (sameAct && state.act === 'rivalry' && !combat?.sequence && p.xp > actor.player.xp) {
          actor.swingAt = actor.hitAt = now
        }
        if (!sameAct) actor.swingAt = actor.hitAt = actor.diveAt = -100
        const refresh = actor.own !== own || actor.player.name !== p.name || actor.player.faction !== p.faction || actor.player.status !== p.status
        actor.player = p
        actor.own = own
        if (refresh) paint(actor)
      }
      const ready = combat?.castReadyAt
      const casting = combat?.castSkill && combat.castPhase === state.act && !state.finished && ready != null && ready + 20_000 > wallNow
      position.set(x - sign * .25, 1.44, z)
      spells.charge(p.id, casting ? combat.castSkill + ':' + ready : null, position, now + ((ready ?? wallNow) - wallNow) / 1000, now)
      actor.direction = -sign
      actor.token.name = p.name
      actor.token.renderOrder = own ? 30 : 15 + slot
    }
    lastState = state
  }

  function animate(time: number, reducedMotion: boolean, pixelsPerUnit: number) {
    let active = spells.animate(time, reducedMotion)
    const unitWidth = Math.max(2.0, Math.min(3.45, 76 / pixelsPerUnit))
    for (const actor of actors.values()) {
      const swing = (time - actor.swingAt) / .46
      const hit = (time - actor.hitAt) / .64
      const swinging = !reducedMotion && swing >= 0 && swing < 1
      const impacting = !reducedMotion && hit >= 0 && hit < 1
      const step = swinging ? Math.sin(Math.PI * swing) : 0
      const base = groundPosition(actor, time, reducedMotion)
      actor.token.position.copy(base)
      actor.token.position.x += actor.direction * step * 1.25
      actor.token.position.y += step * .36
      const dive = (time - actor.diveAt) / 1.04
      const diving = !reducedMotion && dive >= 0 && dive < 1
      if (diving) {
        const t = dive < .58 ? dive / .58 : (1 - dive) / .42
        const blend = t * t * (3 - 2 * t)
        actor.token.position.lerp(actor.diveTarget, blend * .89)
        actor.token.position.y += Math.sin(t * Math.PI) * .93
      }
      // Nameplates travel with their unit and remain upright through every technique.
      active ||= diving || (!reducedMotion && time < actor.moveAt + .62)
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
    spells.dispose()
    spark.dispose()
  } }
}
