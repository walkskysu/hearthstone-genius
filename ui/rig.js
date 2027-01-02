// 骨骼播放器：演 Rigby2D 工程导出的角色（scripts/export_rig.py 生成 ui/<角色>/）。
//
// 关键帧存的是相对初始姿势的变化量，所以动作可以按权重直接相加：
//   循环动作（idle / think / pain / smug …）之间淡入淡出，
//   一次性动作（flinch / pop …）按强度叠在上面，头发再加一层弹簧惯性。

const FADE = 0.2         // 循环动作换场，秒
const SWAP = 0.09        // 换脸、换手臂，秒
const HAIR = { k: 90, c: 7, pull: 0.5 }
const FPS = 30           // 导出时的采样率

const VERT = `attribute vec2 p; attribute vec2 t; attribute float a;
uniform vec4 view; varying vec2 uv; varying float al;
void main() { gl_Position = vec4((p - view.xy) * view.zw, 0., 1.); uv = t; al = a; }`
const FRAG = `precision mediump float; uniform sampler2D tex; varying vec2 uv; varying float al;
void main() { gl_FragColor = texture2D(tex, uv) * al; }`

const smooth = x => x * x * (3 - 2 * x)

export class Rig {
  constructor(canvas) {
    this.canvas = canvas
    canvas.addEventListener('webglcontextlost', e => e.preventDefault())
    canvas.addEventListener('webglcontextrestored', () => this.setup())
  }

  /** 换上某个角色；素材全部到齐才换，中途旧角色照常演 */
  async load(cast) {
    const base = cast + '/'
    const data = await (await fetch(base + 'rig.json')).json()
    const image = new Image()
    image.src = base + data.atlas
    await image.decode()
    this.cast = cast
    this.data = data
    this.image = image
    this.time = 0
    this.loops = new Map([['idle', { w: 1, t: 0 }]])   // 名字 → 权重、播放位置
    this.pose = 'idle'
    this.level = 1
    this.shots = []                                    // 一次性动作 { name, t, level }
    this.show = data.slots.map(s => Number(this.visible('idle', s)))
    this.hold = data.slots.map(() => 0)
    this.closed = 0                                    // 眼皮
    this.nextBlink = 2
    this.springs = data.bones.map(b => b.hair ? { a: 0, v: 0 } : null)
    this.last = null
    const n = data.slots.reduce((s, x) => s + x.uv.length / 2, 0)
    this.verts = new Float32Array(n * 5)
    this.pos = data.bones.map(() => [1, 0, 0, 1, 0, 0])
    this.setup()
  }

  /** 原画上的一点（像素，两脚之间是 512, 955）跟着某根骨骼，现在到了哪里 */
  at(bone, x, y) {
    const { bones } = this.data
    let i = bones.findIndex(b => b.name === bone)
    if (i < 0) return [x, y]          // 换了角色，没有这根骨骼
    const [a, b, c, d, e, f] = this.pos[i]
    let dx = x - 512, dy = 955 - y
    for (; i >= 0; i = bones[i].parent) { dx -= bones[i].x; dy -= bones[i].y }
    return [512 + a * dx + c * dy + e, 955 - (b * dx + d * dy + f)]
  }

  /** 动作演到了第几秒；有开场（from 之前）的动作只在后半段循环 */
  clock(name, t) {
    const { frames, from = 0 } = this.data.anims[name]
    const len = (frames - 1) / FPS
    return t < len ? t : from + (t - len) % (len - from)
  }

  /** 这一刻该不该显示某个部件；cuts 是动作中途换的部件 */
  visible(pose, slot) {
    const { show, cuts = [] } = this.data.anims[pose]
    const t = this.clock(pose, this.loops.get(pose)?.t ?? 0)
    return (cuts.findLast(c => t >= c[0])?.[1] ?? show).includes(slot.name)
  }

  setup() {
    const gl = this.gl = this.canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: true })
    this.free?.()
    const program = gl.createProgram()
    const [verts, index, texture] = [gl.createBuffer(), gl.createBuffer(), gl.createTexture()]
    this.free = () => { gl.deleteProgram(program); gl.deleteBuffer(verts); gl.deleteBuffer(index); gl.deleteTexture(texture) }
    for (const [type, code] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) {
      const s = gl.createShader(type)
      gl.shaderSource(s, code)
      gl.compileShader(s)
      gl.attachShader(program, s)
    }
    gl.linkProgram(program)
    gl.useProgram(program)
    this.view = gl.getUniformLocation(program, 'view')
    gl.bindBuffer(gl.ARRAY_BUFFER, verts)
    gl.bufferData(gl.ARRAY_BUFFER, this.verts.byteLength, gl.DYNAMIC_DRAW)
    let start = 0
    for (const [name, size] of [['p', 2], ['t', 2], ['a', 1]]) {
      const at = gl.getAttribLocation(program, name)
      gl.enableVertexAttribArray(at)
      gl.vertexAttribPointer(at, size, gl.FLOAT, false, 20, start * 4)
      start += size
    }
    let base = 0
    const order = []
    for (const s of this.data.slots) {
      for (const i of s.tri) order.push(i + base)
      base += s.uv.length / 2
    }
    this.count = order.length
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, index)
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(order), gl.STATIC_DRAW)
    gl.bindTexture(gl.TEXTURE_2D, texture)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.image)
    // 显示尺寸约为原画三分之一，靠 mipmap 保持线条干净（图集边长是 2 的幂）
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  }

  /** 切到某个循环动作；level 是动作幅度 */
  play(pose, level = 1) {
    this.level = level
    if (pose === this.pose) return
    this.pose = pose
    if (!this.loops.has(pose)) this.loops.set(pose, { w: 0, t: 0 })
    this.nextBlink = this.time + 1.2 + Math.random()
  }

  /** 叠加一个一次性动作 */
  shot(name, level = 1) {
    if (this.data.anims[name]) this.shots.push({ name, t: 0, level })
  }

  /** 取某个动作在 t 秒的变化量，乘以权重加到 out 上 */
  add(name, t, w, out) {
    const anim = this.data.anims[name]
    const f = Math.min(t * FPS, anim.frames - 1)
    const i = Math.floor(f)
    const k = f - i
    for (const { bone, ch, v } of anim.tracks) {
      const x = v[i] + ((v[i + 1] ?? v[i]) - v[i]) * k
      if (ch < 3) out[bone][ch] += x * w              // 旋转、x、y
      else out[bone][ch] *= 1 + (x - 1) * w           // 缩放
    }
  }

  update(dt) {
    dt = Math.min(dt, 0.1)
    this.time += dt
    const { bones, slots, anims } = this.data
    const pose = bones.map(() => [0, 0, 0, 1, 1])

    let total = 0
    for (const [name, l] of this.loops) {
      l.w = Math.min(1, Math.max(0, l.w + (name === this.pose ? dt : -dt) / FADE))
      l.t += dt
      if (l.w === 0 && name !== this.pose) this.loops.delete(name)
      total += smooth(l.w)
    }
    for (const [name, l] of this.loops) {
      const amp = name === this.pose ? this.level : 1
      this.add(name, this.clock(name, l.t), smooth(l.w) / (total || 1) * amp, pose)
    }
    this.shots = this.shots.filter(s => (s.t += dt) < (anims[s.name].frames - 1) / FPS)
    for (const s of this.shots) this.add(s.name, s.t, s.level, pose)

    // 骨骼 → 世界坐标
    let head
    bones.forEach((b, i) => {
      const p = pose[i]
      const s = this.springs[i]
      const r = (b.r + p[0] + (s ? s.a * b.hair : 0)) * Math.PI / 180
      const x = b.x + p[1], y = b.y + p[2]
      const c = Math.cos(r), n = Math.sin(r)
      const la = c * p[3], lb = n * p[3], lc = -n * p[4], ld = c * p[4]
      const m = this.pos[i]
      if (b.parent < 0) [m[0], m[1], m[2], m[3], m[4], m[5]] = [la, lb, lc, ld, x, y]
      else {
        const [a, bb, cc, d, e, f] = this.pos[b.parent]
        m[0] = a * la + cc * lb; m[1] = bb * la + d * lb
        m[2] = a * lc + cc * ld; m[3] = bb * lc + d * ld
        m[4] = a * x + cc * y + e; m[5] = bb * x + d * y + f
      }
      if (b.name === 'head') head = [m[4], Math.atan2(m[1], m[0])]
    })
    // 头动得快，头发就慢半拍跟上（下一帧生效）
    if (this.last && dt > 0) {
      const push = Math.max(-60, Math.min(60, (head[0] - this.last[0]) / dt * 0.06 + (head[1] - this.last[1]) / dt * 12))
      const steps = Math.ceil(dt / 0.008)
      for (const s of this.springs) {
        if (!s) continue
        for (let i = 0; i < steps; i++) {
          s.v += (-HAIR.k * (s.a - push * HAIR.pull) - HAIR.c * s.v) * dt / steps
          s.a += s.v * dt / steps
        }
      }
    }
    this.last = head

    // 换脸、换手臂：新的先盖上来，旧的再退场，中间不会露底
    slots.forEach((s, i) => {
      if (s.name === 'blink') return
      if (this.visible(this.pose, s)) {
        this.show[i] = Math.min(1, this.show[i] + dt / SWAP)
        this.hold[i] = SWAP
      } else if ((this.hold[i] -= dt) <= 0) {
        this.show[i] = Math.max(0, this.show[i] - dt / (SWAP / 2))
      }
    })
    const since = this.time - this.nextBlink
    this.closed = anims[this.pose].blink && since >= 0 && since < 0.12 ? 1 : 0
    if (since >= 0.12) this.nextBlink = this.time + (Math.random() < 0.2 ? 0.16 : 2.2 + Math.random() * 3)
  }

  draw() {
    const { gl, canvas, verts } = this
    const { slots, frame } = this.data
    const ratio = window.devicePixelRatio || 1
    const w = Math.round(canvas.clientWidth * ratio)
    const h = Math.round(canvas.clientHeight * ratio)
    if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h]
    let o = 0
    slots.forEach((s, i) => {
      const alpha = s.name === 'blink' ? this.closed : smooth(this.show[i])
      for (let v = 0; v < s.w.length; v++) {
        let x = 0, y = 0
        const weights = s.w[v]
        for (let j = 0; j < weights.length; j += 4) {
          const m = this.pos[weights[j]]
          const bx = weights[j + 1], by = weights[j + 2], k = weights[j + 3]
          x += (m[0] * bx + m[2] * by + m[4]) * k
          y += (m[1] * bx + m[3] * by + m[5]) * k
        }
        verts[o++] = x; verts[o++] = y
        verts[o++] = s.uv[v * 2]; verts[o++] = s.uv[v * 2 + 1]
        verts[o++] = alpha
      }
    })
    // frame = [中心 x, 脚底 y, 可见高度]，按窗口高度缩放
    const unit = 2 / frame[2]
    gl.viewport(0, 0, w, h)
    gl.uniform4f(this.view, frame[0], frame[1] + frame[2] / 2, unit * h / w, unit)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.DYNAMIC_DRAW)
    gl.drawElements(gl.TRIANGLES, this.count, gl.UNSIGNED_SHORT, 0)
  }
}
