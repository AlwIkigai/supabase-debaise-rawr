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
const viewWidth = 13.65
const viewHeight = 8.1
const maxPixels = 650_000

export function mountBattlefield(
  canvas: HTMLCanvasElement,
  initial: BattlefieldState,
  onUnavailable: () => void,
): { update(state: BattlefieldState): void; dispose(): void } {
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
      const aspect = width / height
      if (aspect !== lastAspect) {
        lastAspect = aspect
        const halfHeight = Math.max(viewHeight, viewWidth / aspect) / 2
        camera.top = halfHeight
        camera.bottom = -halfHeight
        camera.right = halfHeight * aspect
        camera.left = -camera.right
        camera.updateProjectionMatrix()
      }

      const animating = avatars.animate(performance.now() / 1000, motion.matches, height / (camera.top - camera.bottom))
      renderer.render(field.scene, camera)
      if (animating && !motion.matches) requestFrame()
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
    dispose,
  }
}
