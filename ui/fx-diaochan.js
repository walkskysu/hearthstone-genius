// 貂蝉的特效：落花、飞吻、吕布冲锋、泪泉，还有琵琶的音符。箭、金星、金光和诸葛亮共用。
// 节拍和 diaochan.rigby 里的动作对齐（见各 const），改一边要改另一边。

import { TAU, FLOOR, clamp, mix, out, rnd, star, paint, trace, at, bang } from './fx-kit.js'
import { volley, dizzy, treasure } from './fx-kongming.js'

const PINKS = ['#ffb3c7', '#ffd3de', '#ff8fae']

function petal(c, x, y, turn, size, color, flat = 1) {
  at(c, x, y, turn, size, q => {
    q.scale(1, flat)
    q.beginPath()                               // 桃花瓣：一头尖，一头有个小缺口
    q.moveTo(-22, 0)
    q.bezierCurveTo(-8, -20, 16, -18, 20, -6)
    q.lineTo(14, 0)
    q.lineTo(20, 6)
    q.bezierCurveTo(16, 18, -8, 20, -22, 0)
    paint(q, color, '#a8395c', 4)
  })
}
function blossom(c, x, y, r, turn) {
  for (let i = 0; i < 5; i++) {
    const a = turn + i * TAU / 5
    petal(c, x + Math.cos(a) * r * 0.62, y + Math.sin(a) * r * 0.62, a + Math.PI, r / 34, PINKS[0])
  }
  c.beginPath()
  c.arc(x, y, r * 0.26, 0, TAU)
  paint(c, '#ffe07a', '#a8395c', 4)
}
function heart(c, x, y, r, turn = 0, fill = '#ff5c8a', line = '#8f1742', shine = true) {
  at(c, x, y, turn, r / 30, q => {
    q.beginPath()
    q.moveTo(0, 28)
    q.bezierCurveTo(-44, -2, -30, -34, -11, -28)
    q.quadraticCurveTo(-2, -25, 0, -14)
    q.quadraticCurveTo(2, -25, 11, -28)
    q.bezierCurveTo(30, -34, 44, -2, 0, 28)
    q.closePath()
    paint(q, fill, line, 7)
    if (!shine) return
    q.beginPath()
    q.ellipse(-13, -14, 7, 4.5, -0.7, 0, TAU)
    q.fillStyle = '#ffe3ec'
    q.fill()
  })
}
function halo(c, x, y, r, color, alpha) {
  const g = c.createRadialGradient(x, y, r * 0.1, x, y, r)
  g.addColorStop(0, `rgba(${color},${alpha})`)
  g.addColorStop(1, `rgba(${color},0)`)
  c.fillStyle = g
  c.fillRect(x - r, y - r, r * 2, r * 2)
}

// ---- 1 档得意：落花水袖舞（花瓣绕着她盘旋上升） ----
function whirl(c, t, front) {
  const open = out(t * 1.6)
  for (let i = 0; i < 46; i++) {
    const u = (t * (0.26 + 0.1 * rnd(i, 1)) + rnd(i, 2)) % 1
    const a = t * 2.7 + rnd(i, 3) * TAU + u * 2
    const depth = Math.sin(a)                   // 1 = 最前
    const y = 965 - u * 1010 + depth * 46
    // 转到身前的只留在胸口以下，不挡脸
    if (depth > 0 !== front || front && y < 620) continue
    const x = 512 + Math.cos(a) * (300 + 130 * rnd(i, 4)) * open
    c.save()
    c.globalAlpha *= clamp(u * 8) * clamp((1 - u) * 6)
    const size = (0.95 + 0.45 * rnd(i, 5)) * (0.85 + 0.25 * depth)
    if (i % 9 === 0) blossom(c, x, y, 30 * size, t * 2 + i)
    else petal(c, x, y, t * (2 + i % 3) + i, size, PINKS[i % 3], 0.35 + 0.65 * Math.abs(Math.cos(t * 3 + i)))
    c.restore()
  }
}
const bloom = {
  back(c, t) {
    halo(c, 512, 560, 480, '255,190,210', 0.55 * out(t * 2))
    whirl(c, t, false)
  },
  front(c, t) { whirl(c, t, true) },
}

// ---- 2 档得意：飞吻（美人计：一吻一颗心，飞出去炸开） ----
const KISS = 0.8, LEAVE = 0.24, FLY = 0.36
const kiss = {
  back(c, t) {
    halo(c, 512, 430, 500, '255,120,165', 0.5 * out(t * 2))
    for (let i = 0; i < 13; i++) {              // 背后冒起的小心心
      const u = (t * (0.35 + 0.25 * rnd(i, 1)) + rnd(i, 2)) % 1
      const x = 70 + rnd(i, 3) * 885 + 26 * Math.sin(t * 3 + i)
      c.save()
      c.globalAlpha *= clamp(u * 6) * clamp((1 - u) * 4) * out(t * 3)
      heart(c, x, 960 - u * 1000, 20 + 15 * rnd(i, 4), 0.25 * Math.sin(t * 4 + i), i % 2 ? '#ff9dbb' : '#ff6f98')
      c.restore()
    }
  },
  front(c, t, { palm }) {
    for (let n = Math.max(0, Math.floor((t - LEAVE) / KISS) - 1); n <= (t - LEAVE) / KISS; n++) {
      const age = t - LEAVE - n * KISS
      const side = n % 2 ? -1 : 1
      const [tx, ty] = [512 + side * (345 + 40 * rnd(n, 1)), 190 + 170 * rnd(n, 2)]
      const u = age / FLY
      if (u < 1) {                              // 从手心往外飞，越近越大，绕开脸
        const path = v => [mix(mix(palm[0], 512 + side * 300, v), mix(512 + side * 300, tx, v), v), mix(mix(palm[1], palm[1] + 40, v), mix(palm[1] + 40, ty, v), v)]
        for (const back of [0.3, 0.2, 0.1]) if (u > back) heart(c, ...path(u - back), (16 + 34 * u) * (1 - back * 1.8), 0, '#ffc4d5', '#ff8fae', false)
        heart(c, ...path(u), 18 + 58 * u, side * 0.3 * Math.sin(u * 9))
        continue
      }
      const gone = age - FLY
      bang(c, tx, ty, 118, gone, 0.3, n, ['#ffd0de', '#c92a5f'])
      if (gone < 0.75) for (let i = 0; i < 11; i++) {
        const a = i * TAU / 11 + rnd(n, i) * 0.5
        const far = (90 + 90 * rnd(n, i + 20)) * out(gone * 2.2)
        c.save()
        c.globalAlpha *= 1 - clamp((gone - 0.4) / 0.35)
        heart(c, tx + Math.cos(a) * far, ty + Math.sin(a) * far + 190 * gone * gone, 13 + 15 * rnd(n, i + 40), Math.cos(a) * 0.6, i % 2 ? '#ff5c8a' : '#ffa3bf')
        c.restore()
      }
    }
  },
}

// ---- 3 档得意：吕布助阵（从右边策马赶到，赤兔人立，再顺着她指的方向冲过去，方天画戟横扫） ----
const PASS = 1.2, DASH = 0.5
const lvbu = new Image()
lvbu.src = 'diaochan/lvbu.webp'
/** 月牙刀光：从右扫到左，中间宽两头尖 */
function slash(c, age) {
  if (age < 0 || age > 0.4) return
  const head = out(age * 6), tail = clamp((age - 0.12) / 0.28) ** 1.6
  const edge = (u, off) => {                    // u：0 = 右端，1 = 左端
    const a = mix(0.12, 1.14, u) * Math.PI
    return [512 + Math.cos(a) * (500 - off), 560 + Math.sin(a) * (265 - off * 0.9)]
  }
  for (const [color, wide, more] of [['#7a0f1c', 74, 9], ['#ff4a34', 74, 0], ['#ffc94d', 50, 0], ['#fffdf0', 27, 0]]) {
    c.beginPath()
    for (const [from, to, inner] of [[tail, head, false], [head, tail, true]]) for (let k = 0; k <= 24; k++) {
      const v = k / 24, u = mix(from, to, v)
      const w = wide * Math.sin(Math.PI * clamp((u - tail) / Math.max(0.01, head - tail))) ** 0.8
      c.lineTo(...edge(u, inner ? w : 0))
    }
    c.closePath()
    c.fillStyle = c.strokeStyle = color
    c.fill()
    if (more) { c.lineWidth = more * 2; c.stroke() }
  }
}
const charge = {
  back(c, t) {
    const up = out(t * 3)
    halo(c, 512, 560, 560, '190,20,40', 0.6 * up)
    const u = t % PASS
    for (let i = 0; i < 12; i++) {              // 速度线
      const v = (t * (2.1 + rnd(i, 1)) + rnd(i, 2)) % 1
      const x = 1270 - v * 1520, y = 40 + i * 76 + 30 * rnd(i, 3)
      c.save()
      c.globalAlpha *= 0.8 * up
      trace(c, [[x + 150 + 130 * rnd(i, 4), y], [x, y]], i % 3 ? '#ffb04a' : '#fff1c9', 5 + 6 * rnd(i, 5))
      c.restore()
    }
    const ride = clamp((u - DASH) / 0.5)
    const x = u < DASH ? mix(1400, 800, out(u / 0.26)) : mix(800, -470, ride ** 1.5)
    const rear = Math.sin(Math.PI * clamp((u - 0.14) / 0.38))      // 人立
    const hop = u < 0.2 || ride ? Math.abs(Math.sin(u * 13)) : 0
    if (u < 0.2 || ride && ride < 1) for (let i = 0; i < 10; i++) {   // 马蹄扬尘
      const k = (t * 2.4 + rnd(i, 6)) % 1
      c.beginPath()
      c.arc(x + 90 + 280 * k + 60 * rnd(i, 7), FLOOR - 12 - 60 * k * rnd(i, 8), 16 + 46 * k * (0.5 + rnd(i, 9)), 0, TAU)
      c.fillStyle = `rgba(226,178,122,${0.85 * (1 - k)})`
      c.fill()
    }
    if (!lvbu.complete || !lvbu.naturalWidth || ride >= 1) return
    const w = 690, h = w * lvbu.naturalHeight / lvbu.naturalWidth
    at(c, x + 130, FLOOR - 22 * hop, 0.3 * rear - 0.05 * ride, 1, q => {   // 绕着后蹄转
      q.scale(-1, 1)                            // 原画朝右，这里要朝左
      q.drawImage(lvbu, 130 - w / 2, -h, w, h)
    })
  },
  front(c, t) {
    const n = Math.floor(t / PASS)
    const age = t - n * PASS - DASH - 0.1
    slash(c, age)
    const hit = age - 0.14
    bang(c, 105, 400, 115, hit, 0.34, n, ['#ffd24a', '#a3121f'])
    if (hit > 0 && hit < 0.55) for (let i = 0; i < 10; i++) {
      const a = -Math.PI * (0.05 + 0.9 * rnd(n, i + 3)), v = 280 + 320 * rnd(n, i + 20)
      star(c, 105 + Math.cos(a) * v * hit, 400 + Math.sin(a) * v * hit + 700 * hit * hit, 17 * (1 - hit / 0.58), a + hit * 9, 4, 0.36)
      paint(c, i % 2 ? '#fff0b3' : '#ff6a3d', '#7a0f1c', 3)
    }
  },
}

// ---- 1 档疼：团扇挡脸（箭射过来弹开，震落几片花瓣） ----
const shield = {
  back() {},
  front(c, t, { fan }) {
    volley(c, t, fan)
    for (let i = 0; i < 9; i++) {
      const age = t - 0.1 - i * 0.18
      if (age < 0 || age > 1.6) continue
      c.save()
      c.globalAlpha *= 1 - clamp((age - 1.2) / 0.4)
      petal(c, fan[0] + (rnd(i, 7) - 0.5) * 200 + 60 * Math.sin(age * 4 + i) - 45 * age, fan[1] + 40 + 260 * age, age * 3 + i, 0.95, PINKS[i % 3], 0.4 + 0.6 * Math.abs(Math.cos(age * 5 + i)))
      c.restore()
    }
  },
}

// ---- 3 档疼：泪如泉涌（两道泪泉喷出去，脚下积成一汪） ----
const SOB = 0.7
const WET = '#7fd0ff', DEEP = '#1f6fb5', SHINE = '#e6f7ff'
const GRAVITY = 1500
function fountain(c, t, [ex, ey], side) {
  // 哭得一阵一阵的：每滴泪按出生那一刻的劲头飞
  const force = b => 1 + 0.1 * Math.sin(b * TAU / SOB)
  const launch = b => [side * (255 + 14 * Math.sin(b * 11)) * force(b), -430 * force(b)]
  const where = (b, a) => { const [vx, vy] = launch(b); return [ex + vx * a, ey + vy * a + GRAVITY / 2 * a * a] }
  const line = []
  for (let a = 0; a <= 0.025 * 50; a += 0.025) {
    if (a > t) break
    const p = where(t - a, a)
    line.push(p)
    if (p[1] > FLOOR) break
  }
  const brush = more => {
    const left = [], right = []
    line.forEach(([x, y], i) => {
      const [ax, ay] = line[Math.max(0, i - 1)], [bx, by] = line[Math.min(line.length - 1, i + 1)]
      const d = Math.hypot(bx - ax, by - ay) || 1
      const w = (9 + 17 * Math.min(1, i / 9) + 5 * Math.sin(i * 1.3 - t * 26)) + more
      left.push([x - (by - ay) / d * w, y + (bx - ax) / d * w])
      right.unshift([x + (by - ay) / d * w, y - (bx - ax) / d * w])
    })
    c.beginPath()
    for (const p of [...left, ...right]) c.lineTo(...p)
    c.closePath()
  }
  if (line.length < 2) return
  brush(5); c.fillStyle = DEEP; c.fill()
  brush(0); c.fillStyle = WET; c.fill()
  brush(-11); c.fillStyle = SHINE; c.fill()
  for (let i = 0; i < 9; i++) {                 // 甩出来的泪珠
    const life = t / 0.62 + rnd(i, side + 5), n = Math.floor(life), a = (life - n) * 0.62
    if (a > t) continue
    const k = 0.75 + 0.6 * rnd(i, n + 30)
    const x = ex + side * 300 * k * a, y = ey - 520 * k * a + GRAVITY / 2 * a * a
    const turn = Math.atan2(-520 * k + GRAVITY * a, side * 300 * k), r = (9 + 7 * rnd(i, n + 60)) * clamp((a - 0.07) * 9)
    if (r < 2) continue
    at(c, x, y, turn, 1, q => {
      q.beginPath()
      q.moveTo(-r * 2, 0)
      q.quadraticCurveTo(-r * 0.5, -r, r * 0.3, -r * 0.85)
      q.arc(r * 0.3, 0, r * 0.85, -Math.PI / 2, Math.PI / 2)
      q.quadraticCurveTo(-r * 0.5, r, -r * 2, 0)
      paint(q, WET, DEEP, 5)
    })
  }
  const [lx, ly] = line.at(-1)
  if (ly > FLOOR - 40) for (let i = 0; i < 6; i++) {   // 落地的水花
    const k = (t * 3.2 + i / 6) % 1, a = -Math.PI * (0.15 + 0.7 * rnd(i, 9))
    c.beginPath()
    c.arc(lx + Math.cos(a) * 90 * k, FLOOR - 8 + Math.sin(a) * 120 * k + 110 * k * k, 11 * (1 - k) + 2, 0, TAU)
    paint(c, SHINE, DEEP, 4)
  }
}
const tears = {
  back(c, t) {                                  // 泪水漫开
    const wide = 470 * out(t * 0.75 - 0.2)
    if (wide <= 0) return
    c.beginPath()
    for (let i = 0; i <= 40; i++) {
      const a = i * TAU / 40
      const r = 1 + 0.05 * Math.sin(a * 5 + t * 5) + 0.04 * Math.sin(a * 3 - t * 3)
      c.lineTo(512 + Math.cos(a) * wide * r, 944 + Math.sin(a) * 33 * r)
    }
    c.closePath()
    paint(c, WET, DEEP, 6)
    for (const s of [-1, 1]) {                  // 一圈圈涟漪
      const k = (t * 1.3 + (s > 0) * 0.5) % 1
      c.save()
      c.globalAlpha *= 1 - k
      c.beginPath()
      c.ellipse(512 + s * wide * 0.7, 944, wide * 0.26 * k, 20 * k, 0, 0, TAU)
      c.strokeStyle = SHINE
      c.lineWidth = 5
      c.stroke()
      c.restore()
    }
  },
  front(c, t, { eye_l, eye_r }) {
    fountain(c, t, eye_l, -1)
    fountain(c, t, eye_r, 1)
  },
}

// ---- 思考 3：琵琶声（音符飘出来，慢悠悠的） ----
const PLUCK = 0.6, START = 1.0
const tune = {
  calm: true,
  back(c, t, { strings: [x, y] }) {
    for (let n = Math.max(0, Math.floor((t - START) / PLUCK) - 4); n <= (t - START) / PLUCK; n++) {
      const age = t - START - n * PLUCK
      const u = age / 2.4
      if (u > 1) continue
      const side = n % 2 ? -1 : 1
      const px = x + side * (150 + 235 * out(u * 1.2)) + 20 * Math.sin(age * 3 + n)
      const py = y + 20 - 470 * u - 60 * rnd(n, 2)
      const color = ['#ff7fa5', '#f2a63a', '#b486f0'][n % 3]
      c.save()
      c.globalAlpha *= clamp(u * 7) * clamp((1 - u) * 3)
      at(c, px, py, 0.22 * Math.sin(age * 3 + n), 1.25, q => {
        const draw = more => {
          q.fillStyle = q.strokeStyle = more ? '#5a1f3c' : color
          q.lineWidth = 7 + more
          const two = n % 3 === 0
          for (const hx of two ? [0, 42] : [0]) {
            q.beginPath(); q.ellipse(hx, 0, 14 + more / 2, 10.5 + more / 2, -0.35, 0, TAU); q.fill()
            q.beginPath(); q.moveTo(hx + 11, -3); q.lineTo(hx + 11, -54); q.stroke()
          }
          q.beginPath()
          if (two) { q.lineWidth = 12 + more; q.moveTo(11, -52); q.lineTo(53, -52) } else { q.moveTo(11, -54); q.quadraticCurveTo(16, -36, 32, -28) }
          q.stroke()
        }
        draw(8)
        draw(0)
      })
      c.restore()
    }
  },
  front() {},
}

/** 跟着骨骼走的点：[骨骼, 原画 x, y] */
export const points = {
  head: ['head', 512, 235], fan: ['arm_l', 440, 440], pouch: ['pouch', 763, 545], palm: ['arm_l', 450, 512],
  eye_l: ['head', 450, 410], eye_r: ['head', 582, 410], strings: ['book', 480, 660],
}
export const acts = { draw: treasure, think3: tune, smug1: bloom, smug2: kiss, smug3: charge, pain1: shield, pain2: dizzy, pain3: tears }
