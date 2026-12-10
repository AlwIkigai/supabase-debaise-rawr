import { Scene, Sprite, SpriteMaterial, Vector3, type CanvasTexture } from 'three'
import { spellTexture, type SpellArt } from './battlefield-spell-art'

type Track = {
  sprite: Sprite
  from: Vector3
  to: Vector3
  start: number
  duration: number
  width: number
  height: number
  arc: number
  spin: number
  pulse: boolean
  still: boolean
  rotation: number
}

type Charge = { ring: Sprite; ground: Sprite; key: string; start: number; ready: number; expires: number }
const point = (v: Vector3, x = 0, y = 0, z = 0) => new Vector3(v.x + x, v.y + y, v.z + z)

// Each cast uses shared painted textures. Only its short-lived sprites need individual opacity.
export function createBattlefieldSpells(scene: Scene, invalidate: () => void) {
  const textures = new Map<SpellArt, CanvasTexture>()
  const tracks: Track[] = []
  const charges = new Map<string, Charge>()
  let timer: number | undefined

  function sprite(art: SpellArt) {
    let map = textures.get(art)
    if (!map) { map = spellTexture(art); textures.set(art, map) }
    const item = new Sprite(new SpriteMaterial({ map, transparent: true, depthTest: false, depthWrite: false, toneMapped: false }))
    item.name = 'Spell ' + art
    item.renderOrder = 10
    item.visible = false
    scene.add(item)
    return item
  }

  function remove(item: Sprite) {
    scene.remove(item)
    item.material.dispose()
  }

  // Reduced motion draws static emblems. Wake once at their next expiry, including while a spell is primed.
  function scheduleExpiry() {
    window.clearTimeout(timer)
    let next = Infinity
    for (const track of tracks) next = Math.min(next, track.start + track.duration)
    for (const charge of charges.values()) next = Math.min(next, charge.expires)
    if (Number.isFinite(next)) timer = window.setTimeout(invalidate, Math.max(20, next * 1000 - performance.now() + 10))
  }

  function charge(id: string, key: string | null, source: Vector3, ready: number, now: number) {
    const previous = charges.get(id)
    if (previous && key === previous.key) {
      previous.ring.position.copy(source)
      previous.ground.position.set(source.x, .24, source.z)
      return
    }
    if (previous) { remove(previous.ring); remove(previous.ground); charges.delete(id) }
    if (key) {
      const ring = sprite(key.startsWith('meteor_swarm:') ? 'constellation' : 'sigil')
      ring.position.copy(source)
      const ground = sprite('sigil')
      ground.position.set(source.x, .24, source.z)
      charges.set(id, { ring, ground, key, start: now, ready, expires: ready + 20 })
    }
    if (previous || key) scheduleExpiry()
  }

  function release(skill: string, caster: Vector3, target: Vector3, now: number) {
    const hand = point(caster, 0, .96)
    const emblems: Record<string, SpellArt> = { sonic_blade: 'crescent', rising_phoenix: 'phoenix', indignation: 'lightning', meteor_swarm: 'meteor', heal: 'aurora', advance: 'sigil', retreat: 'sigil' }
    let stamped = false
    function add(art: SpellArt, from: Vector3, to: Vector3, delay: number, duration: number,
      width: number, height = width, arc = 0, spin = 0, pulse = false) {
      const item = sprite(art)
      const still = !stamped && art === emblems[skill]
      stamped ||= still
      const rotation = art === 'crescent' && to.x < from.x ? Math.PI : 0
      tracks.push({ sprite: item, from, to, start: now + delay, duration, width, height, arc, spin, pulse, still, rotation })
    }
    function burst(where: Vector3, delay: number, size: number) {
      add('flare', where, where, delay, .52, size, size, 0, .4, true)
    }
    switch (skill) {
      case 'sonic_blade':
        for (let i = 0; i < 2; i++) {
          const start = point(hand, 0, i * .2)
          const end = point(target, 0, i * .22)
          add('crescent', start, end, i * .15, .52, 2.1 - i * .34, 1.85, .25, .24)
        }
        burst(target, .45, 2.1)
        break
      case 'rising_phoenix':
        add('phoenix', hand, target, .04, .62, 3.55, 3.15, 1.15)
        add('flare', hand, target, .12, .54, 1.12, 1.4, .8, .6)
        burst(target, .52, 3)
        break
      case 'indignation': {
        const seal = point(target, 0, -.65)
        add('sigil', seal, seal, 0, 1.15, 2.85, 1.15, 0, .25, true)
        const thunder = point(target, -.22, 1.65)
        add('lightning', thunder, thunder, .12, .82, 2.7, 4.7)
        const fork = point(thunder, .42, .08, -.16)
        add('lightning', fork, fork, .31, .6, 1.35, 3.75)
        burst(target, .22, 2.55)
        break
      }
      case 'meteor_swarm': {
        const seal = point(target, 0, -.8)
        add('sigil', seal, seal, 0, 2.05, 3.9, 1.2, 0, -.3, true)
        const offsets = [[-.67, .15], [.47, -.4], [.95, .14], [-.48, -.48], [0, 0]]
        for (const [i, offset] of offsets.entries()) {
          const end = point(target, offset[0], 0, offset[1])
          add('meteor', point(end, -1.65, 3.75, -.22), end, .2 + i * .25, .56, 1.6 + i * .08)
          burst(end, .67 + i * .25, i === 4 ? 3.1 : 1.53)
        }
        break
      }
      case 'heal':
        add('aurora', hand, target, 0, .66, 1.6, 1.7, .5)
        for (const side of [-1, 0, 1]) {
          const base = point(target, side * .47, -.43, side * .09)
          add('aurora', base, point(base, 0, .8), .32 + Math.abs(side) * .17, 1.25, 2.2, 3.45, 0, 0, true)
        }
        break
      case 'advance':
      case 'retreat': {
        const ground = point(caster, 0, .06)
        add('sigil', ground, ground, 0, .46, 1.3, .43, 0, 0, true)
        break
      }
      default: return
    }
    // Bound the field even if many confirmed actions arrive in one realtime snapshot.
    while (tracks.length > 64) remove(tracks.shift()!.sprite)
    scheduleExpiry()
  }

  function animate(time: number, reduced: boolean) {
    let running = false
    let expired = false
    for (const [id, cast] of charges) {
      if (time >= cast.expires) { remove(cast.ring); remove(cast.ground); charges.delete(id); expired = true; continue }
      const charging = time < cast.ready
      const progress = reduced || !charging ? 1 : Math.max(0, (time - cast.start) / Math.max(.01, cast.ready - cast.start))
      cast.ring.visible = true
      cast.ring.material.rotation = reduced ? 0 : progress * 1.6
      cast.ring.material.opacity = .86 + .14 * progress
      cast.ring.scale.set(2.37 + progress, 2.37 + progress, 1)
      cast.ground.visible = true
      cast.ground.material.opacity = .75
      cast.ground.scale.set(2.5 + progress, .8 + .25 * progress, 1)
      running ||= charging && !reduced
    }
    for (let i = tracks.length - 1; i >= 0; i--) {
      const track = tracks[i]
      const elapsed = (time - track.start) / track.duration
      if (elapsed >= 1) {
        remove(track.sprite); tracks.splice(i,1); expired = true; continue
      }
      const { sprite: item } = track
      if (elapsed < 0 && !reduced) { running = true; continue }
      // A fixed stamp at the confirmed target communicates the result without travelling or flashing.
      const p = reduced ? 1 : Math.max(0, elapsed)
      item.visible = !reduced || track.still
      item.position.lerpVectors(track.from, track.to, p)
      item.position.y += Math.sin(p * Math.PI) * track.arc
      const scale = reduced ? 1 : track.pulse ? .5 + .65 * Math.sin(p * Math.PI * .7) : .92 + .08 * Math.sin(p * Math.PI)
      item.scale.set(track.width * scale, track.height * scale, 1)
      item.material.rotation = track.rotation + (reduced ? 0 : p * track.spin)
      item.material.opacity = reduced ? .8 : Math.min(1, (1 - p) * 3.2)
      running ||= !reduced
    }
    if (expired) scheduleExpiry()
    return running
  }

  function clear() {
    window.clearTimeout(timer)
    for (const track of tracks) remove(track.sprite)
    tracks.length = 0
    for (const cast of charges.values()) { remove(cast.ring); remove(cast.ground) }
    charges.clear()
  }

  return { charge, release, animate, clear, dispose() {
    clear()
    for (const texture of textures.values()) texture.dispose()
    textures.clear()
  } }
}
