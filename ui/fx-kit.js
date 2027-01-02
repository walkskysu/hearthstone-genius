// 特效共用的画笔。坐标约定见 fx.js。

export const TAU = Math.PI * 2
export const FLOOR = 950
export const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x))
export const mix = (a, b, k) => a + (b - a) * k
export const out = x => 1 - (1 - clamp(x)) ** 3
/** 固定的“随机数”：同样的编号总得到同样的值，0–1 */
export const rnd = (a, b = 0) => { const x = Math.sin(a * 127.1 + b * 311.7 + 7.3) * 43758.5453; return x - Math.floor(x) }

export function star(c, x, y, r, turn = 0, tips = 5, inner = 0.45) {
  c.beginPath()
  for (let i = 0; i < tips * 2; i++) {
    const a = turn + i * Math.PI / tips - Math.PI / 2
    const q = i % 2 ? r * inner : r
    c.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q)
  }
  c.closePath()
}
export function paint(c, fill, line, width = 5) {
  c.lineWidth = width
  c.strokeStyle = line
  c.stroke()
  c.fillStyle = fill
  c.fill()
}
export function trace(c, points, color, width) {
  c.beginPath()
  for (const [x, y] of points) c.lineTo(x, y)
  c.strokeStyle = color
  c.lineWidth = width
  c.stroke()
}
/** 在 (x, y) 处转 turn、放大 size 后画一笔 */
export function at(c, x, y, turn, size, draw) {
  c.save()
  c.translate(x, y)
  c.rotate(turn)
  c.scale(size, size)
  draw(c)
  c.restore()
}
/** 撞击的爆裂星 */
export function bang(c, x, y, r, age, life, seed, [fill, line] = ['#ffe25a', '#d8402f']) {
  if (age < 0 || age > life) return
  const k = age / life
  c.save()
  c.globalAlpha *= 1 - k ** 3
  star(c, x, y, r * (0.45 + 0.65 * out(k * 2.5)), rnd(seed) * TAU, 8, 0.5)
  paint(c, fill, line, 6)
  star(c, x, y, r * 0.5 * out(k * 3), rnd(seed) * TAU, 8, 0.5)
  c.fillStyle = '#fff'
  c.fill()
  c.restore()
}
