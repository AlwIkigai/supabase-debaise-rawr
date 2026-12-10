import {
  BufferGeometry, Color, DirectionalLight, DoubleSide, Float32BufferAttribute,
  HemisphereLight, Mesh, MeshLambertMaterial, Scene, Vector3,
} from 'three'
import type { Act } from './game-view'

type Point = [number, number, number]
type Footprint = [number, number][]
type Paint = number

export interface BattlefieldState {
  act: Act
  sunHealth: number
  moonHealth: number
  bossHealth: number
  bossMaxHealth: number
  finished: boolean
}

// Hand-painted facets are packed into one vertex-coloured mesh per moving part.
class Facets {
  private positions: number[] = []
  private colors: number[] = []
  private paints = new Map<Paint, Color>()

  triangle(a: Point, b: Point, c: Point, paint: Paint) {
    let color = this.paints.get(paint)
    if (!color) {
      color = new Color(paint)
      this.paints.set(paint, color)
    }
    this.positions.push(...a, ...b, ...c)
    for (let i = 0; i < 3; i++) this.colors.push(color.r, color.g, color.b)
  }

  quad(a: Point, b: Point, c: Point, d: Point, paint: Paint) {
    this.triangle(a, b, c, paint)
    this.triangle(a, c, d, paint)
  }

  // Convex counter-clockwise XZ outline; side facets can alternate cliff colours.
  terrace(outline: Footprint, bottom: number, top: number, topPaint: Paint, sides: Paint[], bottomScale = 1) {
    const cx = outline.reduce((sum, p) => sum + p[0], 0) / outline.length
    const cz = outline.reduce((sum, p) => sum + p[1], 0) / outline.length
    const lower = ([x, z]: [number, number]): Point => [cx + (x - cx) * bottomScale, bottom, cz + (z - cz) * bottomScale]
    outline.forEach(([x, z], i) => {
      const next = outline[(i + 1) % outline.length]
      const a: Point = [x, top, z]
      const b: Point = [next[0], top, next[1]]
      this.triangle([cx, top, cz], b, a, topPaint)
      this.quad(a, b, lower(next), lower([x, z]), sides[i % sides.length])
    })
  }

  box(x: number, y: number, z: number, w: number, h: number, d: number, paint: Paint) {
    const l = x - w / 2, r = x + w / 2, near = z + d / 2, far = z - d / 2
    this.terrace([[l, far], [r, far], [r, near], [l, near]], y, y + h, paint, [paint])
  }

  // A tapered beam also builds towers, branches, crystal shards, and the wyrm's neck.
  beam(start: Point, end: Point, base: number, tip: number, paint: Paint, count = 6, yaw = 0) {
    const axis = new Vector3(end[0] - start[0], end[1] - start[1], end[2] - start[2]).normalize()
    const ref = Math.abs(axis.y) > .92 ? new Vector3(0, 0, 1) : new Vector3(0, 1, 0)
    const right = new Vector3().crossVectors(axis, ref).normalize()
    const forward = new Vector3().crossVectors(axis, right).normalize()
    const ring = (origin: Point, radius: number, i: number): Point => {
      const a = yaw + i * 2 * Math.PI / count
      const u = Math.cos(a) * radius, v = Math.sin(a) * radius
      return [origin[0] + right.x * u + forward.x * v, origin[1] + right.y * u + forward.y * v, origin[2] + right.z * u + forward.z * v]
    }
    for (let i = 0; i < count; i++) {
      const a = ring(start, base, i), b = ring(start, base, i + 1)
      const c = ring(end, tip, i + 1), d = ring(end, tip, i)
      this.triangle(a, b, c, paint)
      if (tip > 0) {
        this.triangle(a, c, d, paint)
        this.triangle(end, d, c, paint)
      }
    }
  }

  spire(x: number, y: number, z: number, radius: number, height: number, paint: Paint, sides = 6) {
    this.beam([x, y, z], [x, y + height, z], radius, 0, paint, sides, Math.PI / sides)
  }

  mesh(name: string, material: MeshLambertMaterial) {
    const geometry = new BufferGeometry()
    geometry.setAttribute('position', new Float32BufferAttribute(this.positions, 3))
    geometry.setAttribute('color', new Float32BufferAttribute(this.colors, 3))
    geometry.computeVertexNormals()
    geometry.computeBoundingSphere()
    const mesh = new Mesh(geometry, material)
    mesh.name = name
    return mesh
  }
}

const sun = { wall: 0xd8a06b, light: 0xffdb92, roof: 0xb74e38, ridge: 0xffbd53, stone: 0x986651, dark: 0x4d3448 }
const moon = { wall: 0xa7adcf, light: 0xdadbff, roof: 0x745399, ridge: 0xc3abf4, stone: 0x6d719b, dark: 0x353955 }

function octagon(x: number, z: number, w: number, d: number, cut: number): Footprint {
  return [[x - w + cut, z - d], [x + w - cut, z - d], [x + w, z - d + cut], [x + w, z + d - cut], [x + w - cut, z + d], [x - w + cut, z + d], [x - w, z + d - cut], [x - w, z - d + cut]]
}

function landscape(batch: Facets) {
  const plinth = octagon(0, 0, 5.8, 2.75, .75)
  batch.terrace(plinth, -.98, -.74, 0x32374b, [0x32293a, 0x3c3244], .96)
  batch.terrace(plinth, -.74, -.69, 0xb49c7e, [0xc1a071])
  batch.terrace(plinth, -.69, -.57, 0x284557, [0x514658, 0x39384b])
  batch.terrace(octagon(0, 0, 5.6, 2.55, .7), -.56, -.49, 0x498e9d, [0x478a99])
  for (let i = 0; i < 13; i++) {
    const z = -2.26 + i * .36
    const x = Math.sin(i * 1.75) * .8
    batch.triangle([x, -.485, z], [x + .54, -.485, z - .06], [x + .15, -.485, z + .075], i % 2 ? 0x6aabaf : 0x64a1ad)
  }

  for (const side of [-1, 1]) {
    const solar = side === -1
    // The broad, flat foreground is reserved for player formations.
    const westOutline: Footprint = [[-5.37, -1.69], [-4.67, -2.3], [-2.65, -2.3], [-1.65, -1.88], [-1.15, -1.05], [-1.27, .11], [-1.11, .75], [-1.39, 1.83], [-2.3, 2.29], [-4.76, 2.29], [-5.4, 1.58]]
    const outline: Footprint = solar ? westOutline : westOutline.map(([x, z]): [number, number] => [-x, z]).reverse()
    batch.terrace(outline, -.55, .065, solar ? 0x927559 : 0x718590, solar ? [0x867266, 0x735d61, 0x997d68] : [0x66768b, 0x596a83, 0x778595], .91)
    batch.terrace(outline, .064, .12, solar ? 0x9d9c65 : 0x829b9a, solar ? [0xb0a37a] : [0x93ada7])
    for (const [x, z] of [[4.62, 1.83], [4.85, .41], [2.14, 2.04], [1.58, -1.13], [3.96, -2.05]]) {
      const moss = solar ? 0x87945f : 0x6f9287
      batch.terrace(octagon(side * x, z, .19, .09, .04), .121, .123, moss, [moss])
      for (const dx of [-.055, .045]) {
        batch.triangle([side*x+dx-.04,.124,z],[side*x+dx+.04,.124,z],[side*x+dx+.06,.23,z+.02], moss)
      }
    }
    // Small patches of paving make the route connecting the opposing gates legible.
    for (let i = 0; i < 5; i++) {
      batch.box(side * (1.43 + .36 * i), .121, .12, .31, .016, .59, solar ? 0xd2b49a : 0xb8b9c6)
    }
    const trees = [[4.86, -1.71, .75], [4.98, -1.04, .6], [5.12, .05, .55], [2.25, -1.91, .68], [1.87, -1.49, .49]]
    for (const [x, z, h] of trees) {
      batch.beam([side * x, .12, z], [side * x, .12 + .4 * h, z], .055, .043, 0x54484d)
      batch.spire(side * x, .12 + .16 * h, z, h * .32, h * .63, solar ? 0x566a50 : 0x4e6b73)
      batch.spire(side * x, .12 + .45 * h, z, h * .24, h * .59, solar ? 0x768253 : 0x67878a)
    }
    for (const [x, z, h] of [[4.9, 1.22, .39], [5.03, 1.42, .27], [4.77, 1.5, .24]]) {
      batch.beam([side * x, .12, z], [side * (x + .055), .12 + h, z - .04], .12, .074, solar ? 0xcf934c : 0x9990cb, 5)
      batch.spire(side * (x + .055), .12 + h, z - .04, .075, .12, solar ? 0xffcf76 : 0xd5c7ff, 5)
    }
  }
}

function bridge(batch: Facets) {
  const stone = 0xb5a4a6, trim = 0xe0c5ae
  // The two open arches leave the stream visible from either bank.
  for (const z of [-.29, .53]) {
    for (const x of [-1.36, 0, 1.36]) batch.box(x, -.47, z, .19, .59, .12, stone)
    for (const center of [-.68, .68]) {
      for (let i = 0; i < 8; i++) {
        const x1 = center - .68 + i * .17, x2 = x1 + .17
        const arch = (x: number) => -.33 + Math.sqrt(Math.max(0, 1 - ((x - center) / .68) ** 2)) * .4
        batch.quad([x1, arch(x1), z], [x2, arch(x2), z], [x2, .14, z], [x1, .14, z], stone)
      }
    }
  }
  batch.box(0, .135, .12, 3.06, .095, 1.02, trim)
  for (let i = -3; i <= 3; i++) {
    batch.box(i*.41,.231,.12,.375,.006,.66,i%2 === 0 ? 0xcab6a3 : 0xd7c3ab)
  }
  for (const z of [-.37, .61]) {
    batch.box(0, .23, z, 3.06, .13, .09, stone)
    batch.box(0, .36, z, 3.12, .045, .12, trim)
    for (const x of [-1.4, -.47, .47, 1.4]) {
      batch.box(x, .23, z, .14, .23, .14, stone)
      batch.spire(x, .46, z, .12, .09, trim, 4)
    }
  }
  // Flame bowls and crystal lanterns mark the portals to the opposing keeps.
  for (const side of [-1, 1]) {
    const x=side*1.58, z=-.48
    batch.box(x,.12,z,.26,.49,.26, side<0 ? sun.stone : moon.stone)
    batch.beam([x,.61,z],[x,.72,z],.11,.19,side<0 ? sun.ridge : moon.ridge)
    if (side<0) {
      batch.beam([x,.72,z],[x+.05,1.03,z],.13,0,0xff8f3f,5)
      batch.beam([x-.04,.72,z+.04],[x-.1,.91,z+.04],.081,0,0xffce64,5)
    } else {
      batch.beam([x,.72,z],[x,.88,z],.06,.105,0xa990e4,5)
      batch.spire(x,.88,z,.105,.19,0xe4cdff,5)
    }
  }
}

function keep(batch: Facets, side: -1 | 1) {
  const solar = side === -1
  const palette = solar ? sun : moon
  const x = side * 3.68, z = -.91
  batch.terrace(octagon(x, z, 1.28, .86, .29), .12, .31, palette.stone, [palette.stone])
  batch.terrace(octagon(x, z, 1.28, .86, .29), .31, .37, palette.light, [palette.wall])
  batch.box(x, .37, z, 1.54, .91, .96, palette.wall)
  batch.box(x, 1.18, z, 1.63, .13, 1.04, palette.light)
  batch.box(x, 1.32, z, 1.3, .48, .87, palette.wall)
  for (const dx of [-.41,0,.41]) batch.box(x+dx,1.4,z+.44,.09,.22,.035,palette.dark)
  batch.box(x,.125,z+.8,.51,.09,.21,palette.stone)
  batch.box(x,.215,z+.7,.51,.11,.17,palette.light)
  for (const dx of [-.237,.237]) batch.box(x+dx,.37,z+.505,.066,.55,.053,palette.light)
  batch.beam([x-.24,.91,z+.5],[x,1.12,z+.5],.047,.047,palette.light,4)
  batch.beam([x,1.12,z+.5],[x+.24,.91,z+.5],.047,.047,palette.light,4)
  batch.box(x, .37, z + .49, .41, .52, .025, palette.dark)
  batch.triangle([x - .205, .89, z + .512], [x + .205, .89, z + .512], [x, 1.08, z + .512], palette.dark)
  for (const dx of [-.47, .47]) {
    batch.box(x + dx, .93, z + .488, .1, .18, .026, palette.dark)
    batch.box(x + dx, .98, z + .51, .04, .1, .008, palette.light)
  }
  for (const dx of [-.81, .81]) {
    const tx = x + dx, tz = z + .23
    const turretTop = solar ? 1.52 : 1.7
    batch.beam([tx, .37, tz], [tx, turretTop, tz], .29, .25, palette.wall, 8)
    batch.beam([tx, turretTop - .1, tz], [tx, turretTop + .05, tz], .28, .32, palette.light, 8)
    batch.spire(tx, turretTop + .05, tz, .37, solar ? .52 : .83, palette.roof, 8)
    batch.spire(tx, turretTop + (solar ? .53 : .81), tz, .065, .17, palette.ridge, 5)
    batch.box(tx, .87, tz + .24, .089, .22, .045, palette.dark)
  }
  // Distinct roof silhouettes survive at phone viewport sizes.
  if (solar) {
    batch.spire(x, 1.78, z, 1.02, .65, palette.roof, 4)
    batch.box(x, 2.12, z, .82, .2, .62, palette.wall)
    batch.spire(x, 2.31, z, .72, .48, palette.roof, 4)
    batch.spire(x, 2.73, z, .12, .27, palette.ridge)
  } else {
    batch.beam([x, 1.78, z], [x, 2.19, z], .54, .47, palette.wall, 8)
    batch.spire(x, 2.16, z, .63, .91, palette.roof, 8)
    batch.spire(x, 3.03, z, .08, .22, palette.ridge)
  }
  for (const dx of [-.65, -.4, .4, .65]) batch.box(x + dx, .37, z + .64, .22, .32, .14, palette.wall)
  const poleX = x - side * .87, poleZ = z + .66
  batch.beam([poleX, .37, poleZ], [poleX, 2.48, poleZ], .037, .036, palette.light, 6)
  batch.spire(poleX, 2.46, poleZ, .085, .15, palette.ridge)
  return [poleX, 2.39, poleZ] as Point
}

function standard(batch: Facets, side: -1 | 1) {
  const solar = side === -1, dir = -side
  const cloth = solar ? 0xd04e35 : 0x6e50ae, mark = solar ? 0xffda6d : 0xebe5ff
  const a: Point = [0, 0, 0], b: Point = [dir * .76, -.03, .015], c: Point = [dir * .7, -.51, .065], d: Point = [dir * .34, -.39, .02], e: Point = [0, -.45, 0]
  batch.triangle(a, b, d, cloth); batch.triangle(b, c, d, cloth); batch.triangle(a, d, e, cloth)
  const cx = dir * .35, cy = -.21, z = .085
  if (solar) {
    for (let i = 0; i < 16; i++) {
      const point = (j: number): Point => { const t = j * Math.PI / 8, r = j % 2 ? .09 : .16; return [cx + Math.cos(t) * r, cy + Math.sin(t) * r, z] }
      batch.triangle([cx, cy, z], point(i), point(i + 1), mark)
    }
  } else {
    // A crescent cut from two arcs with common tips, facing the approaching Sun.
    for (let i = 0; i < 12; i++) {
      const outer = (j: number): Point => { const t = Math.PI * j / 12; return [cx - Math.sin(t) * .148, cy + Math.cos(t) * .145, z] }
      const inner = (j: number): Point => { const t = Math.PI * j / 12; return [cx - Math.sin(t) * .056, cy + Math.cos(t) * .145, z] }
      batch.quad(outer(i), outer(i + 1), inner(i + 1), inner(i), mark)
    }
  }
}

function wyrm(batch: Facets) {
  const scale = 0x493958, ridge = 0x8c6d9c, ivory = 0xe3ccae, ember = 0xffa34f
  batch.beam([-.62, .23, -.68], [0, .77, -.28], .18, .53, scale, 8)
  batch.beam([0, .77, -.28], [0, 1.52, .06], .53, .4, scale, 8)
  batch.beam([0, 1.41, .07], [0, 1.97, .29], .31, .26, ridge, 7)
  batch.beam([0, 1.97, .29], [0, 2.05, .69], .33, .235, scale, 7)
  batch.beam([0, 2.05, .69], [0, 1.94, .91], .235, .14, ridge, 6)
  batch.beam([0, 1.78, .47], [0, 1.8, .9], .19, .107, scale, 6)
  batch.beam([-.62, .23, -.68], [-.97, .14, -.89], .18, .105, scale)
  batch.beam([-.97, .14, -.89], [-1.32, .35, -.63], .108, .048, ridge)
  batch.beam([-1.32, .35, -.63], [-1.45, .55, -.45], .051, 0, ivory)
  for (const s of [-1, 1]) {
    const root: Point = [s * .27, 1.32, -.01], wrist: Point = [s * 1.14, 2.46, -.29]
    const wingtip: Point = [s * 2.16, 2.78, -.67]
    const trailing: Point[] = [wingtip, [s * 1.8, 1.92, -.53], [s * 1.83, 1.3, -.65], [s * 1.36, 1.49, -.54], [s * 1.21, 1.06, -.51], [s * .82, 1.33, -.35], [s * .54, .99, -.26], root]
    for (let i = 0; i + 1 < trailing.length; i++) batch.triangle(wrist, trailing[i], trailing[i + 1], i % 2 ? 0x91536f : 0x744765)
    batch.beam(root, wrist, .11, .085, ridge)
    batch.beam(wrist, wingtip, .085, 0, ivory)
    for (const tip of [trailing[2], trailing[4], trailing[6]]) batch.beam(wrist, tip, .048, .012, scale, 4)
    batch.beam([s * .17, 2.13, .48], [s * .34, 2.43, .26], .11, .07, ridge)
    batch.beam([s * .34, 2.43, .26], [s * .43, 2.59, .08], .075, 0, ivory)
    batch.beam([s * .245, 2.055, .54], [s * .16, 2.025, .73], .049, .025, ember, 5)
    batch.beam([s * .16, 1.95, .73], [s * .15, 1.8, .78], .041, 0, ivory, 5)
    batch.beam([s * .29, .79, -.26], [s * .53, .32, .07], .18, .12, scale)
    batch.beam([s * .53, .32, .07], [s * .48, .08, .29], .12, .08, ridge)
    batch.beam([s * .48, .08, .29], [s * .5, .06, .51], .08, 0, ivory)
    batch.beam([s * .31, 1.27, .08], [s * .55, .95, .35], .115, .07, scale)
    batch.beam([s * .55, .95, .35], [s * .51, .84, .52], .07, 0, ivory)
  }
  for (let i = 0; i < 4; i++) {
    const y = .7 + i * .168, w = .28 - i * .03, z = .13 + i * .06
    batch.triangle([-w, y + .09, z], [0, y - .11, z + .1], [w, y + .09, z], i % 2 ? 0xba806f : 0xd19a78)
  }
}

function eclipse(batch: Facets) {
  const cx = 0, cy = 2.31, cz = -1.62
  for (let i = 0; i < 32; i++) {
    const ring = (n: number, r: number): Point => [cx + Math.cos(n * Math.PI / 16) * r, cy + Math.sin(n * Math.PI / 16) * r, cz]
    batch.quad(ring(i, .48), ring(i + 1, .48), ring(i + 1, .59), ring(i, .59), i < 16 ? 0xffcb70 : 0xd8c6ff)
    batch.triangle([cx, cy, cz], ring(i, .47), ring(i + 1, .47), 0x443953)
    if (i % 4 === 0) batch.triangle(ring(i - .5, .65), ring(i + .5, .65), ring(i, i % 8 === 0 ? .9 : .76), 0xffdf9d)
  }
}

export function createBattlefieldScene() {
  const scene = new Scene()
  const material = new MeshLambertMaterial({ vertexColors: true, side: DoubleSide })
  const parts: Mesh<BufferGeometry, MeshLambertMaterial>[] = []
  const add = (name: string, draw: (facets: Facets) => void) => {
    const batch = new Facets()
    draw(batch)
    const mesh = batch.mesh(name, material)
    scene.add(mesh)
    parts.push(mesh)
    return mesh
  }
  const ground = new Facets()
  landscape(ground)
  bridge(ground)
  const banners = ([-1, 1] as const).map(side => {
    const anchor = keep(ground, side)
    const flag = add(side === -1 ? 'Sun standard' : 'Moon standard', batch => standard(batch, side))
    flag.position.set(...anchor)
    return flag
  })
  const map = ground.mesh('Keeps and contested bridge', material)
  scene.add(map)
  parts.push(map)

  const monster = add('Common enemy', wyrm)
  monster.position.set(0, -.02, -1.47)
  monster.visible = false
  const halo = add('Eclipse', eclipse)
  halo.visible = false
  scene.add(new HemisphereLight(0xfff1e2, 0x9385b4, 1.55))
  const key = new DirectionalLight(0xffe4c0, 1.75)
  key.position.set(-4, 8, 5)
  scene.add(key)
  const rim = new DirectionalLight(0xc4caff, .9)
  rim.position.set(5, 4, -3)
  scene.add(rim)

  const fraction = (value: number, max: number) => Math.min(1, Math.max(0, value / Math.max(1, max)))
  return {
    scene,
    setState(state: BattlefieldState) {
      banners[0].scale.y = .55 + .45 * fraction(state.sunHealth, 1000)
      banners[1].scale.y = .55 + .45 * fraction(state.moonHealth, 1000)
      monster.visible = (state.act === 'cooperation' || state.act === 'sacrifice' || state.act === 'eclipse')
        && state.bossHealth > 0 && !state.finished
      monster.rotation.x = .13 * (1 - fraction(state.bossHealth, state.bossMaxHealth))
      halo.visible = state.act === 'eclipse'
      halo.position.y = monster.visible ? .92 : 0
    },
    dispose() {
      for (const part of parts) part.geometry.dispose()
      material.dispose()
      scene.clear()
    },
  }
}
