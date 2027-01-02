// 特效播放器：把当前角色的招式画在角色前后两张画布上。
//
// 坐标就是原画的像素（1024 画布，y 向下，两脚之间是 512, 955），跟着骨骼走的点由 rig.at() 换算。
// 每一帧都由“演了多久”直接算出来，不存粒子，所以掉帧也不会乱。
// 各角色的招式在 fx-<角色>.js：acts 是 动作名 → { back, front }，points 是要跟着骨骼走的点。

import { clamp } from './fx-kit.js'
import * as kongming from './fx-kongming.js'
import * as diaochan from './fx-diaochan.js'

const CASTS = { kongming, diaochan }

export class Fx {
  constructor(back, front) {
    this.layers = { back: back.getContext('2d'), front: front.getContext('2d') }
    this.acts = []            // { act, points, t, w }，最后一个是正在演的
    this.clean = true
  }

  /** 要不要满帧画；calm 的特效慢悠悠的，30 帧就够 */
  get busy() { return this.acts.some(a => !a.act.calm) }

  /** 某个角色正在演的动作；没有对应特效就让旧的淡出 */
  play(cast, name) {
    const { acts, points } = CASTS[cast] ?? {}
    this.now = acts?.[name] ?? null
    if (this.now && this.acts.at(-1)?.act !== this.now) this.acts.push({ act: this.now, points, t: 0, w: 0 })
  }

  update(dt) {
    for (const a of this.acts) {
      a.t += dt
      a.w = clamp(a.w + (a.act === this.now ? dt / 0.1 : -dt / 0.25))
    }
    this.acts = this.acts.filter(a => a.w > 0 || a.act === this.now)
  }

  draw(rig) {
    if (!this.acts.length && this.clean) return
    this.clean = !this.acts.length
    const [cx, bottom, tall] = rig.data.frame
    const shows = this.acts.map(a => [a, Object.fromEntries(Object.entries(a.points).map(([k, p]) => [k, rig.at(...p)]))])
    for (const [layer, c] of Object.entries(this.layers)) {
      const { canvas } = c
      const { width, height } = rig.canvas
      if (canvas.width !== width || canvas.height !== height) [canvas.width, canvas.height] = [width, height]
      c.setTransform(1, 0, 0, 1, 0, 0)
      c.clearRect(0, 0, width, height)
      const k = height / tall
      c.setTransform(k, 0, 0, k, width / 2 - (512 + cx) * k, height - (955 - bottom) * k)
      c.lineCap = c.lineJoin = 'round'
      for (const [a, on] of shows) {
        c.save()
        c.globalAlpha = a.w
        a.act[layer](c, a.t, on)
        c.restore()
      }
    }
  }
}
