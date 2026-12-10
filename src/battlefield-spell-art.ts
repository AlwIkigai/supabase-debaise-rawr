import { CanvasTexture, SRGBColorSpace } from 'three'

export type SpellArt = 'crescent' | 'phoenix' | 'sigil' | 'constellation' | 'lightning' | 'meteor' | 'aurora' | 'flare'

type Brush = CanvasRenderingContext2D

function path(ctx: Brush, outline: string, fill: string | CanvasGradient, glow: string, blur = 8) {
  ctx.fillStyle = fill
  ctx.shadowColor = glow
  ctx.shadowBlur = blur
  ctx.fill(new Path2D(outline))
  ctx.shadowBlur = 0
}

function halo(ctx: Brush, color: string) {
  const gradient = ctx.createRadialGradient(0, 0, 2, 0, 0, 115)
  gradient.addColorStop(0, color)
  gradient.addColorStop(1, 'transparent')
  ctx.fillStyle = gradient
  ctx.fillRect(-128, -128, 256, 256)
}

function sigil(ctx: Brush) {
  halo(ctx, '#7256cc70')
  ctx.strokeStyle = '#bc9cff'
  ctx.shadowColor = '#9765ff'
  ctx.shadowBlur = 6
  for (const radius of [68, 86, 99]) {
    ctx.lineWidth = radius === 86 ? 3 : 2
    ctx.beginPath()
    ctx.arc(0, 0, radius, 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.strokeStyle = '#fbdfb4'
  ctx.lineWidth = 2.4
  for (let i = 0; i < 12; i++) {
    ctx.save()
    ctx.rotate(i * Math.PI / 6)
    ctx.stroke(new Path2D('M -4 -90 L 0 -96 L 4 -90 M 0 -93 L 0 -82'))
    if (i % 2 === 0) ctx.stroke(new Path2D('M 0 -68 L 59 34 L -59 34 Z'))
    ctx.restore()
  }
  path(ctx, 'M 0 -35 Q 4 -6 27 0 Q 4 5 0 35 Q -4 5 -27 0 Q -5 -6 0 -35', '#fff7d0', '#be90ff')
}

function constellation(ctx: Brush) {
  halo(ctx, '#5975d480')
  ctx.strokeStyle = '#afd8ff'
  ctx.shadowColor = '#729aff'
  ctx.shadowBlur = 6
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.arc(0,0,97,0,Math.PI * 2)
  ctx.stroke()
  ctx.stroke(new Path2D('M -78 31 L -44 -37 L -5 -59 L 37 -22 L 71 -40 M -44 -37 L -9 15 L 37 -22 L 54 56 L -9 15 L -38 67'))
  for (const [x,y,r] of [[-78,31,8],[-44,-37,11],[-5,-59,9],[37,-22,13],[71,-40,6],[-9,15,10],[54,56,8],[-38,67,7]]) {
    ctx.save()
    ctx.translate(x,y)
    ctx.scale(r,r)
    path(ctx, 'M 0 -1 L .18 -.18 L 1 0 L .18 .18 L 0 1 L -.18 .18 L -1 0 L -.18 -.18 Z', '#fff4d5', '#a4baff', 4)
    ctx.restore()
  }
}

function phoenix(ctx: Brush) {
  halo(ctx, '#ff782c70')
  for (const side of [-1, 1]) {
    ctx.save()
    ctx.scale(side, 1)
    path(ctx, 'M 0 20 Q 13 -7 43 -19 Q 80 -31 115 -92 Q 110 -49 77 -22 L 106 -39 Q 95 -12 60 1 L 85 -4 Q 65 16 33 19 L 49 22 Q 24 42 0 34 Z', '#ff602a', '#ff881f', 12)
    path(ctx, 'M 1 24 Q 25 -7 54 -16 Q 84 -34 107 -76 Q 93 -34 59 -11 L 88 -25 Q 74 -7 39 7 L 61 4 Q 44 19 12 26 Z', '#ffb936', '#ff992f')
    path(ctx, 'M 3 26 Q 26 1 53 -9 Q 74 -19 88 -39 Q 71 -12 39 2 Q 26 12 14 26 Z', '#fff6ad', '#ffd667', 4)
    path(ctx, 'M 5 15 Q 12 58 44 91 Q 16 79 -1 43 Q -1 72 7 105 Q -16 76 -6 27 Z', '#ff8336', '#ff7931')
    ctx.restore()
  }
  path(ctx, 'M -7 33 Q -12 13 -6 -9 L 1 -28 L -2 -43 L 6 -36 L 9 -48 L 12 -31 L 23 -25 L 12 -21 Q 2 -10 7 7 L 13 32 L 0 62 Z', '#fff4ae', '#ffdc58')
}

function crescent(ctx: Brush) {
  ctx.rotate(-.27)
  path(ctx, 'M -102 -59 C 30 -53 107 -26 112 2 C 96 32 7 55 -94 58 C -10 43 75 19 79 0 C 62 -21 0 -43 -102 -59 Z', '#52c8ff', '#45bfff', 15)
  path(ctx, 'M -81 -53 Q 56 -46 108 1 Q 95 25 -63 52 Q 77 22 92 1 Q 63 -26 -81 -53 Z', '#f4ffff', '#aafdff', 5)
  path(ctx, 'M -90 -26 Q -17 -22 59 1 Q -2 -10 -90 -26 Z M -113 36 Q -34 30 48 10 Q -13 32 -113 36 Z', '#a9f0ff', '#7ae9ff')
}

function lightning(ctx: Brush) {
  halo(ctx, '#8e68ff75')
  path(ctx, 'M 16 -118 L 0 -54 L 16 -57 L -7 -6 L 7 -12 L -11 43 L 4 35 L -14 116 L 24 20 L 9 25 L 38 -30 L 20 -25 L 44 -78 L 25 -72 L 40 -119 Z', '#f5cfff', '#9052ff', 16)
  path(ctx, 'M -8 103 L 2 48 L -6 54 L 15 -7 L 2 1 L 29 -58 L 17 -51 L 33 -103 L 13 -51 L 22 -55 L -3 5 L 7 0 L -15 63 L -5 56 Z', '#ffffff', '#ffd9ff')
  ctx.strokeStyle = '#e1c6ff'
  ctx.lineWidth = 3
  ctx.shadowColor = '#9762ff'
  ctx.shadowBlur = 7
  ctx.stroke(new Path2D('M 8 -10 L -16 -32 L -18 -50 L -42 -62 L -53 -92 M 8 38 L 38 11 L 34 -10 L 57 -30 L 56 -53'))
}

function meteor(ctx: Brush) {
  const tail = ctx.createLinearGradient(-90, -109, 45, 60)
  tail.addColorStop(0, '#fa62b800')
  tail.addColorStop(.5, '#ff6241cc')
  tail.addColorStop(1, '#fff0a6')
  path(ctx, 'M -116 -116 L 58 24 Q 87 40 71 68 Q 50 91 29 62 L -67 -74 L 31 23 Z', tail, '#ff882a', 12)
  ctx.translate(49, 47)
  halo(ctx, '#fe743385')
  path(ctx, 'M 0 -25 L 18 -17 L 26 1 L 14 18 L -3 24 L -23 11 L -27 -7 L -17 -23 Z', '#ffb242', '#ff711d', 13)
  path(ctx, 'M -16 -8 L -4 -16 L 12 -12 L 16 3 L 5 13 L -9 10 Z', '#fff6d5', '#ffda7a')
}

function aurora(ctx: Brush) {
  halo(ctx, '#3affbd67')
  for (let i = 0; i < 3; i++) {
    ctx.save()
    ctx.translate((i - 1) * 32, (i % 2) * 12)
    const ribbon = ctx.createLinearGradient(0, -98, 0, 84)
    ribbon.addColorStop(0, '#74fff405')
    ribbon.addColorStop(.36, '#a9ffdf80')
    ribbon.addColorStop(.8, '#5bffbd')
    ribbon.addColorStop(1, '#38cda51a')
    path(ctx, 'M -18 87 C 36 28 -53 5 10 -99 C -30 -13 61 12 -18 87 Z', ribbon, '#57ffc8', 6)
    ctx.restore()
  }
  for (const [x,y,s] of [[-67,-18,9],[48,-42,13],[64,29,7],[-8,43,10]]) {
    ctx.save()
    ctx.translate(x,y)
    ctx.scale(s,s)
    path(ctx, 'M 0 -1 Q .1 -.1 .7 0 Q .12 .1 0 1 Q -.1 .1 -.7 0 Q -.12 -.1 0 -1', '#e4fff6', '#64ffd2')
    ctx.restore()
  }
}

function flare(ctx: Brush) {
  halo(ctx, '#ffb63faa')
  for (let i = 0; i < 8; i++) {
    ctx.save()
    ctx.rotate(i * Math.PI / 4)
    path(ctx, i % 2 ? 'M -5 0 L 0 -51 L 5 0 Z' : 'M -7 1 L 0 -103 L 7 1 Z', '#fff3b0', '#ffb547', 7)
    ctx.restore()
  }
}

const paint = { crescent, phoenix, sigil, constellation, lightning, meteor, aurora, flare }

export function spellTexture(kind: SpellArt) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 256
  const ctx = canvas.getContext('2d')!
  ctx.translate(128,128)
  paint[kind](ctx)
  const texture = new CanvasTexture(canvas)
  texture.colorSpace = SRGBColorSpace
  return texture
}
