// 特效：诸葛亮六个分档招式的风、雷、火、金星和血花，还有锦囊的金光，画在角色前后两张画布上。
//
// 坐标就是原画的像素（1024 画布，y 向下，两脚之间是 512, 955），跟着骨骼走的点由 rig.at() 换算。
// 节拍和 kongming.rigby 里的动作对齐（见各 const），改一边要改另一边。
// 每一帧都由“演了多久”直接算出来，不存粒子，所以掉帧也不会乱。

const TAU = Math.PI * 2
const FLOOR = 950
const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x))
const mix = (a, b, k) => a + (b - a) * k
const out = x => 1 - (1 - clamp(x)) ** 3
/** 固定的“随机数”：同样的编号总得到同样的值，0–1 */
const rnd = (a, b = 0) => { const x = Math.sin(a * 127.1 + b * 311.7 + 7.3) * 43758.5453; return x - Math.floor(x) }

function star(c, x, y, r, turn = 0, tips = 5, inner = 0.45) {
  c.beginPath()
  for (let i = 0; i < tips * 2; i++) {
    const a = turn + i * Math.PI / tips - Math.PI / 2
    const q = i % 2 ? r * inner : r
    c.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q)
  }
  c.closePath()
}
function paint(c, fill, line, width = 5) {
  c.lineWidth = width
  c.strokeStyle = line
  c.stroke()
  c.fillStyle = fill
  c.fill()
}
function trace(c, points, color, width) {
  c.beginPath()
  for (const [x, y] of points) c.lineTo(x, y)
  c.strokeStyle = color
  c.lineWidth = width
  c.stroke()
}
/** 在 (x, y) 处转 turn、放大 size 后画一笔 */
function at(c, x, y, turn, size, draw) {
  c.save()
  c.translate(x, y)
  c.rotate(turn)
  c.scale(size, size)
  draw(c)
  c.restore()
}
/** 撞击的爆裂星 */
function bang(c, x, y, r, age, life, seed, [fill, line] = ['#ffe25a', '#d8402f']) {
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

// ---- 1 档得意：召唤东风（从东边，也就是画面右边吹来） ----
function gust(c, t, i, y, { loop, width }) {
  const period = 0.95 + rnd(i, 1) * 0.45
  const long = 0.62
  const head = ((t + rnd(i, 2) * period) % period) / period * (1.1 + long)
  const from = 0.3 + rnd(i, 3) * 0.3
  const path = u => {
    const x = 1080 - u * 1130
    const v = y + 34 * Math.sin(u * 5.5 + i * 1.7)
    if (!loop) return [x, v]
    const k = clamp((u - from) / 0.24)           // 半路打一个卷
    return [x - Math.sin(k * TAU) * 85, v - (1 - Math.cos(k * TAU)) * 60]
  }
  const spine = []
  for (let k = 0; k <= 60; k++) spine.push(path(head - long * (1 - k / 60)))
  // 两头尖、中间宽的一笔
  const brush = extra => {
    const left = [], right = []
    spine.forEach(([x, v], k) => {
      const [ax, ay] = spine[Math.max(0, k - 1)], [bx, by] = spine[Math.min(60, k + 1)]
      const d = Math.hypot(bx - ax, by - ay) || 1
      const w = width * Math.sin(Math.PI * (k / 60) ** 1.6) / 2 + extra
      left.push([x - (by - ay) / d * w, v + (bx - ax) / d * w])
      right.unshift([x + (by - ay) / d * w, v - (bx - ax) / d * w])
    })
    c.beginPath()
    for (const [x, v] of [...left, ...right]) c.lineTo(x, v)
    c.closePath()
    c.fill('nonzero')
  }
  c.save()
  c.globalAlpha *= clamp(t * 4 - rnd(i, 4))
  c.fillStyle = '#2b7f8c'
  brush(3.5)
  c.fillStyle = '#e4fff9'
  brush(0)
  c.restore()
}
function petal(c, t, i) {
  const period = 1.3 + rnd(i, 5) * 0.8
  const u = ((t + rnd(i, 6) * period) % period) / period
  const x = 1040 - u * 1080
  const y = 60 + rnd(i, 7) * 820 + 45 * Math.sin(u * 7 + i) + u * 60
  at(c, x, y, t * (4 + i % 3) + i, 1, q => {
    q.beginPath()
    q.ellipse(0, 0, 21, 12 * Math.abs(Math.cos(t * 5 + i)) + 2, 0, 0, TAU)
    paint(q, i % 3 ? '#ffb9cb' : '#b9e08a', i % 3 ? '#b5506f' : '#4d7d2c', 3)
  })
}
const wind = {
  back(c, t) {
    for (let i = 0; i < 8; i++) gust(c, t, i, 50 + i * 118, { loop: i % 2 === 0, width: 24 })
    for (let i = 0; i < 8; i++) petal(c, t, i)
  },
  front(c, t) {                                 // 不从脸前面过
    for (let i = 10; i < 13; i++) gust(c, t, i, 690 + (i - 10) * 95, { loop: i === 11, width: 20 })
    for (let i = 10; i < 13; i++) petal(c, t, i)
  },
}

// ---- 2 档得意：天降神雷 ----
const STRIKE = 0.4
function bolt(c, n, age) {
  const side = n % 2 ? 1 : -1
  const from = 512 + side * (230 + rnd(n, 1) * 90)
  const to = 512 + side * (350 + rnd(n, 2) * 60)
  const grow = clamp(age / 0.05)
  const points = []
  for (let k = 0; k <= 9; k++) {
    const u = k / 9
    if (u > grow) break
    points.push([mix(from, to, u) + (k % 9 ? (rnd(n, 10 + k) - 0.5) * 95 : 0), mix(20, FLOOR - 15, u)])
  }
  const forks = [3, 5].filter(k => points[k]).map(k => {
    const [x, y] = points[k]
    const way = rnd(n, k) > 0.5 ? 1 : -1
    return [[x, y], [x + way * 45, y + 50], [x + way * 40, y + 85], [x + way * 85, y + 140]]
  })
  c.save()
  c.globalAlpha *= 1 - clamp((age - 0.16) / 0.14)
  c.lineJoin = 'miter'
  for (const [color, w] of [['#8a6bff55', 58], ['#4b2fc4', 32], ['#ffe45c', 20], ['#ffffff', 9]]) {
    trace(c, points, color, w)
    for (const f of forks) trace(c, f, color, w * 0.5)
  }
  c.restore()
  return to
}
// 乌云：大大小小的云团 [x, y, 半径]，有高有低，整朵都在画面里（可见范围约 x 38–986、y −96 起），顶上不会被切平
const PUFFS = [
  [82, 58, 24], [122, 36, 38], [190, 6, 50], [258, 30, 50], [336, -8, 68], [418, 28, 50], [482, 46, 40], [546, 18, 48],
  [612, 40, 42], [690, 4, 60], [764, 26, 48], [826, 12, 40], [884, 44, 34], [926, 58, 22], [170, 54, 34], [300, 60, 36], [724, 60, 34],
]
function cloud(c, t, lit) {
  const grow = out(t * 4.5)                     // 从中间翻涌着长出来
  const blob = (dx, dy, more) => {
    const path = new Path2D()
    PUFFS.forEach(([x, y, r], i) => {
      const q = r * grow * (1 + 0.05 * Math.sin(t * 3.3 + i * 2.9)) + more
      const px = mix(512, x, 0.45 + 0.55 * grow) + 5 * Math.sin(t * 2.1 + i * 2.3) + dx
      const py = y + 4 * Math.sin(t * 2.7 + i * 1.7) + dy
      if (q <= 0) return
      path.moveTo(px + q, py)
      path.arc(px, py, q, 0, TAU)
    })
    return path
  }
  // 整朵往上错开几层，越往上越亮，底下自然留出一圈圈暗边
  const [line, dark, ...bright] = lit
    ? ['#3a2f8f', '#8f93d8', '#b9b8f2', '#dcd9ff', '#f7f4ff'] : ['#1f2747', '#3f4a78', '#55619a', '#6d79b0', '#8b97c8']
  c.save()
  c.fillStyle = line
  c.fill(blob(0, 0, 6))
  const body = blob(0, 0, 0)
  c.fillStyle = dark
  c.fill(body)
  c.clip(body)
  bright.forEach((color, i) => {
    c.fillStyle = color
    c.fill(blob(-4 - 5 * i, [-16, -42, -74][i], [0, -3, -8][i]))
  })
  c.restore()
}
const thunder = {
  back(c, t) {
    const n = Math.floor((t - 0.18) / STRIKE)
    const age = t - 0.18 - n * STRIKE
    if (n >= 0) {                               // 天地一亮
      const light = c.createRadialGradient(512, 430, 60, 512, 430, 520)
      light.addColorStop(0, `rgba(255,250,205,${0.85 * (1 - clamp(age / 0.24))})`)
      light.addColorStop(1, 'rgba(190,170,255,0)')
      c.fillStyle = light
      c.fillRect(0, -100, 1024, 1090)
    }
    if (n >= 0) bolt(c, n, age)
    cloud(c, t, n >= 0 && age < 0.12)
  },
  front(c, t, { finger }) {
    const n = Math.floor((t - 0.18) / STRIKE)
    for (const k of [n - 1, n]) {               // 落地的火花，活得比闪电久一点
      if (k < 0) continue
      const age = t - 0.18 - k * STRIKE - 0.04
      const x = 512 + (k % 2 ? 1 : -1) * (350 + rnd(k, 2) * 60)
      bang(c, x, FLOOR - 15, 74, age, 0.34, k, ['#ffe45c', '#5a3bd6'])
      if (age > 0 && age < 0.45) for (let i = 0; i < 7; i++) {
        const a = -Math.PI * (0.1 + 0.8 * rnd(k, 20 + i))
        const v = 260 + 260 * rnd(k, 30 + i)
        star(c, x + Math.cos(a) * v * age, FLOOR - 15 + Math.sin(a) * v * age + 700 * age * age, 13 * (1 - age / 0.45), 0, 4, 0.35)
        paint(c, '#fff6b8', '#5a3bd6', 3)
      }
    }
    if (Math.sin(t * 40) > -0.2) {              // 指尖的电光
      star(c, ...finger, 30 + 9 * Math.sin(t * 31), t * 3, 4, 0.28)
      paint(c, '#fffbd6', '#7a5cf0', 4)
    }
  },
}

// ---- 3 档得意：火烧连船 ----
/** 赛璐璐火苗：fires 里每一条是 [编号, 中心 x, 底边 y, 宽, 高, 火舌数]，由深到浅叠四层 */
function blaze(c, t, fires) {
  const tongue = (x, y, w, h, lean) => {        // 一条火舌：圆底、尖头、带弯
    c.moveTo(x - w / 2, y)
    c.bezierCurveTo(x - w * 0.62, y - h * 0.38, x - w * 0.08 + lean * 0.2, y - h * 0.5, x + lean, y - h)
    c.bezierCurveTo(x + w * 0.2 + lean * 0.5, y - h * 0.6, x + w * 0.66, y - h * 0.34, x + w / 2, y)
    c.bezierCurveTo(x + w * 0.4, y + w * 0.32, x - w * 0.4, y + w * 0.32, x - w / 2, y)
  }
  const all = fires.flatMap(([seed, x, y, w, h, count]) => Array.from({ length: count }, (_, i) => {
    const u = count > 1 ? i / (count - 1) * 2 - 1 : 0
    const beat = Math.sin(t * (9 + 5 * rnd(seed, i)) + 9 * rnd(seed, i + 20))
    const slow = Math.sin(t * 4.1 + i * 2.3 + seed)
    const tall = h * (1 - 0.5 * u * u) * (0.62 + 0.38 * rnd(seed, i + 40)) * (1 + 0.16 * beat + 0.1 * slow)
    return [x + u * w / 2, y, w / count * 2.1, tall, w * 0.16 * slow + w * 0.07 * beat]
  }))
  const sparks = fires.flatMap(([seed, x, y, w, h]) => [0, 1, 2].map(i => {     // 火舌尖上脱开的小火苗
    const life = t * (1 + rnd(seed, i + 60) * 0.5) + rnd(seed, i + 70)
    const u = life % 1
    const size = w * 0.13 * Math.sin(Math.PI * Math.min(1, u * 1.15))
    return [x + (rnd(seed + Math.floor(life), i) - 0.5) * w * 0.8, y - h * (0.62 + 0.6 * u), size, size * 2.2, size * 0.5 * Math.sin(t * 9 + i)]
  }))
  for (const [color, wide, tall] of [['#7d1509', 0, 0], ['#ef431a', 1, 1], ['#ff9a1d', 0.7, 0.72], ['#ffe765', 0.4, 0.46]]) {
    c.fillStyle = c.strokeStyle = color
    c.beginPath()
    for (const [x, y, w, h, lean] of [...all, ...sparks]) if (w > 2) tongue(x, y, w * (wide || 1), h * (tall || 1), lean * (tall || 1))
    if (!wide) { c.lineWidth = 13; c.stroke() }
    c.fill()
  }
}
function waves(c, t, y, color, line, shift) {
  c.beginPath()
  c.moveTo(0, 1000)
  for (let x = 0; x <= 1024; x += 16) c.lineTo(x, y + 9 * Math.sin(x / 38 + shift + t * 3) + 5 * Math.sin(x / 17 - t * 4))
  c.lineTo(1024, 1000)
  c.closePath()
  paint(c, color, line, 6)
}
const ships = new Image()
ships.src = 'kongming/ships.webp'
const SHIPS = [[178, 905, 330], [850, 905, 330]]     // 船底中点 x、y、宽
const fleet = {
  back(c, t) {
    const up = out(t * 2.2)
    const glow = c.createRadialGradient(512, 760, 80, 512, 700, 560)
    glow.addColorStop(0, `rgba(255,170,60,${0.6 * up})`)
    glow.addColorStop(1, 'rgba(255,90,20,0)')
    c.fillStyle = glow
    c.fillRect(0, -100, 1024, 1090)
    blaze(c, t, [[1, 190, 940, 330, 560 * up, 5], [2, 512, 940, 420, 430 * up, 5], [3, 840, 940, 330, 600 * up, 5]])
    for (let i = 0; i < 18; i++) {              // 火星
      const u = (t * (0.5 + rnd(i, 1) * 0.5) + rnd(i, 2)) % 1
      star(c, 90 + rnd(i, 3) * 850 + 30 * Math.sin(t * 3 + i), 820 - u * 900, 11 * (1 - u) + 3, t * 4 + i, 4, 0.5)
      c.fillStyle = i % 2 ? '#ffe765' : '#ff7a1f'
      c.fill()
    }
  },
  front(c, t) {
    const up = out(t * 2.5)
    waves(c, t, 925, '#31577f', '#14283f', 0)
    if (ships.complete && ships.naturalWidth) SHIPS.forEach(([x, y, w], i) => {
      const h = w * ships.naturalHeight / ships.naturalWidth
      const slide = (1 - up) * (i ? 420 : -420)
      at(c, x + slide, y + 40 + 6 * Math.sin(t * 2.6 + i * 2), 0.035 * Math.sin(t * 2.1 + i), 1, q => {
        q.scale(i ? -1 : 1, 1)
        q.drawImage(ships, -w / 2, -h, w, h)
      })
    })
    const [a, b] = SHIPS.map(([x], i) => x + (i ? -125 : 125))
    if (up > 0.95) for (let k = 0; k <= 12; k++) {     // 铁索连船
      const u = k / 12
      at(c, mix(a, b, u), 868 + 52 * 4 * u * (1 - u) + 4 * Math.sin(t * 3 + k), k % 2 ? 0.2 : 0, 1, q => {
        q.beginPath()
        q.ellipse(0, 0, 18, k % 2 ? 5 : 11, 0, 0, TAU)
        q.lineWidth = 11; q.strokeStyle = '#23262e'; q.stroke()
        q.lineWidth = 5; q.strokeStyle = '#9aa3b5'; q.stroke()
      })
    }
    const lit = clamp((t - 0.25) * 2.5)
    if (lit) blaze(c, t, SHIPS.flatMap(([x, y], i) => [[10 + i, x + (i ? 70 : -70), y - 38, 120, 190 * lit, 3], [20 + i, x + (i ? -60 : 60), y - 34, 110, 130 * lit, 3]]))
    waves(c, t, 950, '#4b7fae', '#14283f', 2)
  },
}

// ---- 1 档疼：羽扇挡脸（箭射过来，被扇子弹开） ----
const SHOT = 0.35
const shield = {
  back() {},
  front(c, t, { fan }) {
    for (let k = Math.max(0, Math.floor(t / SHOT) - 2); k <= t / SHOT; k++) {
      const age = t - k * SHOT - 0.1            // 0 = 射中的那一刻
      const x = fan[0] - 30 + (rnd(k, 1) - 0.5) * 90
      const y = fan[1] + (rnd(k, 2) - 0.5) * 170
      const flying = age < 0
      if (age < 0.5) {
        const [ax, ay, turn] = flying
          ? [x + age * 3600, y + age * 900, 0.245]
          : [x - age * 620, y - age * (420 + 200 * rnd(k, 3)) + 1500 * age * age, 0.245 - age * 17]
        c.save()
        c.globalAlpha *= 1 - clamp((age - 0.3) / 0.2)
        at(c, ax, ay, turn, 1, q => {
          trace(q, [[-95, 0], [-12, 0]], '#4a2d17', 13)
          trace(q, [[-95, 0], [-12, 0]], '#c08a4e', 6)
          q.beginPath(); q.moveTo(8, 0); q.lineTo(-20, -13); q.lineTo(-20, 13); q.closePath(); paint(q, '#c9d2dd', '#38414d', 5)
          q.beginPath(); q.moveTo(-70, 0); q.lineTo(-86, -14); q.lineTo(-108, -14); q.lineTo(-94, 0); q.lineTo(-108, 14); q.lineTo(-86, 14); q.closePath(); paint(q, '#e8553f', '#6d1c12', 4)
        })
        c.restore()
      }
      bang(c, x, y, 62, age, 0.24, k)
    }
    for (let i = 0; i < 6; i++) {               // 震掉的羽毛
      const age = t - 0.1 - i * 0.24
      if (age < 0 || age > 1.6) continue
      const x = fan[0] + (rnd(i, 7) - 0.5) * 150 + 55 * Math.sin(age * 4 + i) - 45 * age
      c.save()
      c.globalAlpha *= 1 - clamp((age - 1.2) / 0.4)
      at(c, x, fan[1] + 40 + 250 * age, 0.8 * Math.sin(age * 4 + i + 1) + 0.6, 1, q => {
        q.beginPath(); q.moveTo(-32, 0); q.quadraticCurveTo(-6, -20, 32, -3); q.quadraticCurveTo(-4, 17, -32, 0); paint(q, '#fdfdfb', '#7c8794', 4)
        trace(q, [[-40, 1], [18, -2]], '#a9b2bd', 3)
      })
      c.restore()
    }
  },
}

// ---- 2 档疼：眼冒金星（绕着头转，转到后面会被头挡住） ----
function orbit(c, t, { head }, front) {
  const open = out(t * 3)
  const count = 6
  for (let i = 0; i < count * 2; i++) {
    const a = t * 3.6 + i * Math.PI / count
    const depth = Math.sin(a)                   // 1 = 最前
    if (depth > 0 !== front) continue
    const small = i % 2
    const x = head[0] + Math.cos(a) * 335 * open
    const y = head[1] + depth * 72 * open + 14 * Math.sin(t * 5 + i)
    const r = (small ? 15 : 45) * (0.86 + 0.24 * depth) * open
    star(c, x, y, r, Math.sin(t * 4 + i) * 0.5, small ? 4 : 5, small ? 0.35 : 0.48)
    paint(c, small ? '#fff3b0' : '#ffd52e', '#a35a08', small ? 4 : 7)
    if (small) continue
    star(c, x - r * 0.08, y - r * 0.1, r * 0.45, Math.sin(t * 4 + i) * 0.5)
    c.fillStyle = '#fff4a8'
    c.fill()
  }
}
const dizzy = {
  back(c, t, on) { orbit(c, t, on, false) },
  front(c, t, on) {
    orbit(c, t, on, true)
    bang(c, on.head[0] + 120, on.head[1] - 20, 120, t, 0.32, 3)
  },
}

// ---- 3 档疼：吐血（漫画式的喷，落地成点） ----
const SPURT = 1.4
const RED = '#d3181f', DARK = '#650a10'
const blood = {
  back() {},
  front(c, t, { mouth }) {
    const now = Math.floor((t - 0.15) / SPURT)
    for (let n = Math.max(0, now - 1); n <= now; n++) {
      const age = t - 0.15 - n * SPURT
      const power = Math.max(0.65, 1 - n * 0.18)
      const flying = [], spots = []
      for (let i = 0; i < 40; i++) {
        const born = rnd(n, i) ** 1.5 * 0.24
        const a = age - born
        if (a < 0) continue
        const way = -0.5 + (rnd(n, i + 40) + rnd(n, i + 200)) * 0.6
        const v = (260 + 520 * rnd(n, i + 80)) * power
        const vx = Math.cos(way) * v
        const vy = Math.sin(way) * v
        const r = 6 + 15 * rnd(n, i + 120) ** 1.7
        const land = FLOOR + 14 * rnd(n, i + 160)
        const hit = (-vy + Math.sqrt(vy * vy + 3400 * (land - mouth[1]))) / 1700
        if (a < hit) flying.push([mouth[0] + vx * a, mouth[1] + vy * a + 850 * a * a, Math.atan2(vy + 1700 * a, vx), r * Math.min(1, 0.35 + a * 6), v * a])
        else spots.push([mouth[0] + vx * hit, land, r, 1 - clamp((a - hit - 0.5) / 0.6)])
      }
      for (const [x, y, r, alpha] of spots) {
        c.save()
        c.globalAlpha *= alpha
        c.beginPath()
        c.ellipse(x, y, r * 1.9, r * 0.6, 0, 0, TAU)
        paint(c, RED, DARK, 5)
        c.restore()
      }
      for (const [color, more] of [[DARK, 4.5], [RED, 0]]) {   // 先描边再填色，挨着的血滴连成一片
        c.fillStyle = color
        for (const [x, y, turn, r, gone] of flying) at(c, x, y, turn, 1, q => {
          const w = r + more, tail = Math.max(w, Math.min(r * 2.8, gone) + more * 2)
          q.beginPath()
          q.moveTo(-tail, 0)
          q.quadraticCurveTo(-w * 0.5, -w * 1.05, w * 0.3, -w * 0.9)
          q.arc(w * 0.3, 0, w * 0.9, -Math.PI / 2, Math.PI / 2)
          q.quadraticCurveTo(-w * 0.5, w * 1.05, -tail, 0)
          q.fill()
        })
      }
    }
  },
}

// ---- 抽到传说：锦囊一亮出来就放金光 ----
const REVEAL = 0.5
const treasure = {
  back(c, t, { pouch: [x, y] }) {
    const age = t - REVEAL
    if (age < 0) return
    const size = out(age * 3) * (1 + 0.05 * Math.sin(t * 5))
    at(c, x, y, t * 0.5, size, q => {
      const ray = q.createRadialGradient(0, 0, 50, 0, 0, 205)
      ray.addColorStop(0, 'rgba(255,214,92,.95)')
      ray.addColorStop(1, 'rgba(255,160,40,0)')
      q.fillStyle = ray
      q.beginPath()
      for (let i = 0; i < 12; i++) {
        const a = i * TAU / 12, long = i % 2 ? 165 : 205, wide = i % 2 ? 0.08 : 0.13
        q.moveTo(0, 0)
        q.lineTo(Math.cos(a - wide) * long, Math.sin(a - wide) * long)
        q.lineTo(Math.cos(a + wide) * long, Math.sin(a + wide) * long)
      }
      q.fill()
      const glow = q.createRadialGradient(0, 0, 30, 0, 0, 135)
      glow.addColorStop(0, 'rgba(255,244,190,.9)')
      glow.addColorStop(1, 'rgba(255,190,70,0)')
      q.fillStyle = glow
      q.fillRect(-135, -135, 270, 270)
    })
  },
  front(c, t, { pouch: [x, y] }) {
    const age = t - REVEAL
    if (age < 0) return
    if (age < 0.7) for (let i = 0; i < 12; i++) {   // 亮出来的一下，金星四射
      const a = i * TAU / 12 + rnd(i, 1) * 0.4
      const far = 70 + (110 + 60 * rnd(i, 2)) * out(age * 1.8)
      star(c, x + Math.cos(a) * far, y + Math.sin(a) * far + 90 * age * age, 19 * (1 - age / 0.7) + 2, a + age * 4, i % 3 ? 4 : 5, i % 3 ? 0.34 : 0.48)
      paint(c, i % 2 ? '#ffe25a' : '#fff6c4', '#c06a10', 4)
    }
    for (let i = 0; i < 6; i++) {               // 之后慢慢闪
      const life = age * 0.9 + rnd(i, 3)
      const u = life % 1, n = Math.floor(life)
      const a = TAU * rnd(i, 4 + n), far = 75 + 60 * rnd(i, 30 + n)
      const size = 20 * Math.sin(Math.PI * u)
      if (size < 2 || life < 1 && age < 0.25) continue
      star(c, x + Math.cos(a) * far, y + Math.sin(a) * far - 20 * u, size, 0, 4, 0.26)
      paint(c, '#fffbe0', '#e09a1c', 3)
    }
  },
}

const ACTS = { draw: treasure, smug1: wind, smug2: thunder, smug3: fleet, pain1: shield, pain2: dizzy, pain3: blood }

export class Fx {
  constructor(back, front) {
    this.layers = { back: back.getContext('2d'), front: front.getContext('2d') }
    this.acts = []            // { name, t, w }，最后一个是正在演的
    this.clean = true
  }

  has(name) { return name in ACTS }
  get busy() { return this.acts.length > 0 }

  /** 正在演的动作名；没有对应特效就让旧的淡出 */
  play(name) {
    this.name = this.has(name) ? name : null
    const last = this.acts.at(-1)
    if (this.name && last?.name !== this.name) this.acts.push({ name: this.name, t: 0, w: 0 })
  }

  update(dt) {
    for (const a of this.acts) {
      a.t += dt
      a.w = clamp(a.w + (a.name === this.name ? dt / 0.1 : -dt / 0.25))
    }
    this.acts = this.acts.filter(a => a.w > 0 || a.name === this.name)
  }

  draw(rig) {
    if (!this.busy && this.clean) return
    this.clean = !this.busy
    const [cx, bottom, tall] = rig.data.frame
    const on = this.busy && {
      head: rig.at('head', 512, 215), mouth: rig.at('head', 516, 474),
      finger: rig.at('arm_l', 272, 112), fan: rig.at('arm_l', 440, 440), pouch: rig.at('pouch', 747, 605),
    }
    for (const [layer, c] of Object.entries(this.layers)) {
      const { canvas } = c
      const { width, height } = rig.canvas
      if (canvas.width !== width || canvas.height !== height) [canvas.width, canvas.height] = [width, height]
      c.setTransform(1, 0, 0, 1, 0, 0)
      c.clearRect(0, 0, width, height)
      const k = height / tall
      c.setTransform(k, 0, 0, k, width / 2 - (512 + cx) * k, height - (955 - bottom) * k)
      c.lineCap = c.lineJoin = 'round'
      for (const a of this.acts) {
        c.save()
        c.globalAlpha = a.w
        ACTS[a.name][layer](c, a.t, on)
        c.restore()
      }
    }
  }
}
