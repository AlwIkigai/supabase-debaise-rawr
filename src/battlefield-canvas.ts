import { OrthographicCamera, WebGLRenderer } from 'three'
import { createBattlefieldAvatars } from './battlefield-avatars'
import { createBattlefieldScene } from './battlefield-scene'
import type { Act, Player } from './game-view'

export interface BattlefieldState {
  act: Act
  sunHealth: number
  moonHealth: number
  bossHealth: number
  bossMaxHealth: number
  finished: boolean
  players: readonly Player[]
  player: Player | null
  strike: number
}

// Both keeps, the boss and the underside of the floating island fit this projection.
const views = {
  overview: { x: 0, y: .5, z: 0, zoom: 1 },
  sun: { x: -3.68, y: 1.25, z: -.65, zoom: 2.25 },
  moon: { x: 3.68, y: 1.35, z: -.65, zoom: 2.25 },
  bridge: { x: 0, y: .25, z: .12, zoom: 2.6 },
  boss: { x: 0, y: 1.6, z: -1.47, zoom: 1.95 },
}
export type Landmark = keyof typeof views
const travelMs = 420
const viewWidth = 13.65
const viewHeight = 8.1
const maxPixels = 650_000

export function mountBattlefield(
  canvas: HTMLCanvasElement,
  initial: BattlefieldState,
  onUnavailable: () => void,
): { update(state: BattlefieldState): void; focus(landmark: Landmark, snap?: boolean): void; dispose(): void } {
  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 60)
  camera.position.set(6.2, 8.5, 13)
  camera.lookAt(0, 0.5, 0)

  const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'low-power' })
  let field: ReturnType<typeof createBattlefieldScene> | undefined
  let avatars: ReturnType<typeof createBattlefieldAvatars> | undefined
  let sizing: ResizeObserver | undefined
  let visibility: IntersectionObserver | undefined
  let visible = !('IntersectionObserver' in window)
  let lastAspect = 0
  let lastZoom = 0
  let destination: Landmark = 'overview'
  let origin = views.overview
  let travelStart: number | null = null
  let frame: number | undefined
  let disposed = false

  function cancelFrame() {
    if (frame === undefined) return
    window.cancelAnimationFrame(frame)
    frame = undefined
  }

  function requestFrame() {
    if (!disposed && visible && !document.hidden && frame === undefined) {
      frame = window.requestAnimationFrame(draw)
    }
  }

  function cameraAt(now: number) {
    const target = views[destination]
    if (travelStart === null || motion.matches || now >= travelStart + travelMs) {
      travelStart = null
      return target
    }
    const t = Math.max(0, (now - travelStart) / travelMs)
    const amount = t * t * (3 - 2 * t)
    return {
      x: origin.x + (target.x - origin.x) * amount,
      y: origin.y + (target.y - origin.y) * amount,
      z: origin.z + (target.z - origin.z) * amount,
      zoom: origin.zoom + (target.zoom - origin.zoom) * amount,
    }
  }

  function focus(landmark: Landmark, snap = false) {
    if (disposed || (landmark === destination && !snap)) return
    const now = performance.now()
    origin = cameraAt(now)
    destination = landmark
    travelStart = motion.matches || snap ? null : now
    requestFrame()
  }

  function draw() {
    frame = undefined
    const width = canvas.clientWidth
    const height = canvas.clientHeight
    if (disposed || !visible || document.hidden || !width || !height || !field || !avatars) return

    try {
      const ratio = Math.min(window.devicePixelRatio || 1, 1.5, Math.sqrt(maxPixels / (width * height)))
      const bufferWidth = Math.max(1, Math.round(width * ratio))
      const bufferHeight = Math.max(1, Math.round(height * ratio))
      if (canvas.width !== bufferWidth || canvas.height !== bufferHeight) {
        renderer.setSize(bufferWidth, bufferHeight, false)
      }
      const now = performance.now()
      const view = cameraAt(now)
      camera.position.set(view.x + 6.2, view.y + 8, view.z + 13)
      const aspect = width / height
      if (aspect !== lastAspect || view.zoom !== lastZoom) {
        lastAspect = aspect
        lastZoom = view.zoom
        const halfHeight = Math.max(viewHeight, viewWidth / aspect) / (2 * view.zoom)
        camera.top = halfHeight
        camera.bottom = -halfHeight
        camera.right = halfHeight * aspect
        camera.left = -camera.right
        camera.updateProjectionMatrix()
      }

      const animating = avatars.animate(now / 1000, motion.matches, height / (camera.top - camera.bottom))
      renderer.render(field.scene, camera)
      if (travelStart !== null || (animating && !motion.matches)) requestFrame()
    } catch {
      unavailable()
    }
  }

  function onDocumentVisibility() {
    if (document.hidden) cancelFrame()
    else requestFrame()
  }

  function unavailable() {
    if (disposed) return
    dispose()
    onUnavailable()
  }

  function dispose() {
    if (disposed) return
    disposed = true
    cancelFrame()
    sizing?.disconnect()
    visibility?.disconnect()
    window.removeEventListener('resize', requestFrame)
    document.removeEventListener('visibilitychange', onDocumentVisibility)
    motion.removeEventListener('change', requestFrame)
    canvas.removeEventListener('webglcontextlost', unavailable)
    avatars?.dispose()
    field?.dispose()
    renderer.dispose()
    // React can immediately reuse a mounted canvas. Release only a detached canvas's context.
    queueMicrotask(() => {
      if (!canvas.isConnected && !renderer.getContext().isContextLost()) renderer.forceContextLoss()
    })
  }

  try {
    renderer.setClearColor(0x000000, 0)
    field = createBattlefieldScene()
    avatars = createBattlefieldAvatars(field.scene, requestFrame)
    field.setState(initial)
    avatars.update(initial)

    if ('ResizeObserver' in window) {
      sizing = new ResizeObserver(requestFrame)
      sizing.observe(canvas)
    }
    if ('IntersectionObserver' in window) {
      visibility = new IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting
        if (visible) requestFrame()
        else cancelFrame()
      })
      visibility.observe(canvas)
    }
    canvas.addEventListener('webglcontextlost', unavailable)
    motion.addEventListener('change', requestFrame)
    document.addEventListener('visibilitychange', onDocumentVisibility)
    window.addEventListener('resize', requestFrame)
    requestFrame()
  } catch (error) {
    dispose()
    throw error
  }

  return {
    update(state) {
      if (disposed) return
      try {
        field?.setState(state)
        avatars?.update(state)
        requestFrame()
      } catch {
        unavailable()
      }
    },
    focus,
    dispose,
  }
}
