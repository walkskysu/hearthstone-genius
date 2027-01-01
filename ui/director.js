// 反应导演：游戏事件和表演之间的那一层。
//
//   日志信号 → 1 归拢（同一下动作的多次伤害算一拍）
//            → 2 评估（疼多少、爽多少；谁打的、打的是不是英雄、还剩多少血；总点数归哪一档）
//            → 3 决定（演哪个、哪一档、演多重、要不要只抖一下、先疼后得意）
//            → 4 排戏（最短停留、打断、加戏、返场、习惯化、情绪余韵）
//            → 提示 cue，由 rig.js 去演
//
// 只有逻辑：不碰 DOM，不读时钟，时间（毫秒）都由调用者传入，所以能直接测试。

export const TUNING = {
  // 归拢：最后一次伤害后静默这么久就收拍；连续不断时最多等 beatMax
  beatQuiet: 230, beatMax: 900,
  // 决定：够 act 才换表情；够 twitch 只抖一下；两边都够 both 就先后各演一次
  act: 0.2, twitch: 0.08, both: 0.42,
  // 分档：一拍里的总点数达到几点算第几档。疼只算对手打的，得意只算我方打的
  tiers: [1, 4, 8],
  tierLevel: [0.2, 0.5, 0.8],   // 每一档至少演这么重；第三档等于 shock，可以打断别的
  // 排戏
  hold: { pain: [1300, 1500], smug: [1500, 1500], draw: [3800, 0] },   // 停留 = a + b × 强度
  tierHold: [500, 700, 1100],   // 分档的招式有前后动作，多留一会儿
  minShow: 700,        // 表情至少让人看清这么久才能被换掉
  drawShow: 2000,      // 掏锦囊要先伸手再拿出来，有返场在等也得演到这里
  drawLevel: 0.6,      // 抽到传说有多高兴；比 shock 低，重击仍可以打断
  shock: 0.8,          // 这么重的事件可以立刻打断，也不受习惯化影响
  encoreLife: 3000,    // 排队的反应过时就不演了
  settle: 450,         // 反应结束到继续思考之间喘口气
  habitFade: 12000, moodFade: 45000,
  // 平时
  thinkAfterTurn: 900, // 轮到我方，多久没出牌就开始想
  thinkAfterPlay: 2200, // 刚出过牌，安静多久又开始想
  watchAfterTurn: 1500, // 轮到对手，多久开始琢磨
  ideas: 3,            // 思考有几种演法，每次随机挑一种，不和上一种重复
  rethink: 11000,      // 一直在想的话，多久换一种
  finale: 9000,        // 胜负表情的时长
}

const GLUM = -0.45       // 心情低于这里就闷闷不乐
const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x))
const either = (a, b) => 1 - (1 - a) * (1 - b)

/** 一次伤害有多重，0–1。side 是挨打的一方对我来说是 'me' 还是 'foe'。 */
export function appraise(hit, me) {
  const mine = hit.owner === me
  const byMe = hit.by === me
  const dead = hit.left === 0
  let score
  if (hit.hero) {
    const danger = hit.left == null ? 0 : clamp((12 - hit.left) / 12)
    score = 0.3 + hit.amount / 15 + danger * 0.35
  } else {
    score = (mine ? 0.08 : 0.15) + Math.min(hit.amount, 8) * 0.035 + (dead ? 0.12 : 0)
  }
  // 主动进攻时吃的反击没那么疼；不是我打出的伤害，也没什么好得意
  if (mine && byMe) score *= 0.35
  if (!mine && !byMe) score *= 0.3
  // 算进档位的点数：对手打我方，或我方打对手
  const points = mine === byMe ? 0 : hit.amount
  return { feeling: mine ? 'pain' : 'smug', score: clamp(score), points }
}

/** 点数 → 第几档；0 表示不分档，演普通的疼或得意 */
export const tierOf = (points, tiers = TUNING.tiers) => tiers.filter(min => points >= min).length

export class Director {
  constructor(tuning = TUNING, random = Math.random) {
    this.t = tuning
    this.random = random
    this.game = { phase: 'waiting', turn: 0, me: null, active: null, winner: null }
    this.accentId = 0
    this.accent = null
    this.showing = { pose: 'idle', tier: 0, level: 1 }   // 上一帧演的
    this.reset(0)
  }

  reset(now) {
    this.beat = null
    this.act = null       // 正在演的反应 { pose, tier, level, start, until }
    this.encore = null    // 排队的反应 { pose, tier, level, queued }
    this.habit = { pain: 0, smug: 0 }
    this.idea = null      // 正在用的思考演法 { variant, start, seen }
    this.mood = 0         // −1 沮丧 … 1 得意，慢慢回到 0
    this.clock = now
    this.turnStart = now
    this.lastPlay = -Infinity
    this.freeSince = now
    this.endedAt = null
  }

  /** 局面：{ phase, turn, me, active, winner } */
  state(next, now) {
    const old = this.game
    this.game = next
    if (next.phase === 'live' && (old.phase !== 'live' || next.turn < old.turn)) this.reset(now)
    const mine = next.phase === 'live' && next.me && next.active === next.me
    const was = old.phase === 'live' && old.me && old.active === old.me
    if (next.active !== old.active) this.turnStart = now
    if (mine && (!was || next.turn !== old.turn)) {
      this.turnStart = now
      this.lastPlay = -Infinity
      if (!this.act) this.cueAccent('perk', 0.7, now)
    }
    if (next.phase === 'ended' && old.phase === 'live') {
      // 最后一击并进胜负表情里，不再单独演
      this.beat = this.act = this.encore = null
      this.endedAt = now
      if (next.winner && next.me) this.cueAccent(next.winner === next.me ? 'pop' : 'droop', 1, now)
    }
  }

  /** 日志信号：play / attack / hit / legendary */
  signal(s, now) {
    const { phase, me } = this.game
    if (phase !== 'live' || !me) return
    if (s.kind === 'legendary') {
      if (s.by === me) this.perform('draw', 0, this.t.drawLevel, now)
      return
    }
    if (s.kind !== 'hit') {
      if (s.by === me) this.lastPlay = now
      return
    }
    const { feeling, score, points } = appraise(s, me)
    this.beat ??= { start: now, last: now, pain: 0, smug: 0, points: { pain: 0, smug: 0 }, flinched: false }
    this.beat[feeling] = either(this.beat[feeling], score)
    this.beat.points[feeling] += points
    this.beat.last = now
    // 疼是反射：英雄挨打先缩一下，表情等这一拍看清楚了再定
    if (feeling === 'pain' && s.hero && score >= 0.3 && !this.beat.flinched) {
      this.beat.flinched = true
      this.cueAccent('flinch', score, now)
    }
  }

  cueAccent(name, level, now) {
    this.accent = { id: ++this.accentId, name, level: clamp(level, 0.25), at: now }
  }

  decide(beat, now) {
    const t = this.t
    this.mood = clamp(this.mood + (beat.smug - beat.pain) * 0.5, -1, 1)
    const tier = { pain: tierOf(beat.points.pain, t.tiers), smug: tierOf(beat.points.smug, t.tiers) }
    const felt = pose => {
      const raw = Math.max(beat[pose], t.tierLevel[tier[pose] - 1] ?? 0)
      // 习惯了会演得轻些，但不会低于这一档该有的分量
      return raw >= t.shock ? raw : Math.max(raw * (1 - 0.45 * this.habit[pose]), t.tierLevel[tier[pose] - 1] ?? 0)
    }
    const pain = felt('pain')
    const smug = felt('smug')
    const [first, second] = pain >= smug * 0.9 ? ['pain', 'smug'] : ['smug', 'pain']
    const strong = Math.max(pain, smug)
    const weak = Math.min(pain, smug)
    if (strong < t.twitch) return
    if (strong < t.act) {
      if (!beat.flinched) this.cueAccent(first === 'pain' ? 'flinch' : 'perk', strong * 1.5, now)
      return
    }
    this.perform(first, tier[first], strong, now, beat.flinched)
    if (weak >= t.both) this.queue(second, tier[second], weak, now)
  }

  queue(pose, tier, level, now) {
    if (!this.encore || level >= this.encore.level) this.encore = { pose, tier, level, queued: now }
  }

  perform(pose, tier, level, now, flinched = false) {
    const t = this.t
    const cur = this.act
    if (cur && cur.pose !== pose) {
      const fresh = now - cur.start < t.minShow
      const residual = cur.level * clamp((cur.until - now) / (cur.until - cur.start))
      const shocking = level >= t.shock && level > cur.level + 0.2
      if (!shocking && (fresh || level < residual)) return this.queue(pose, tier, level, now)
    }
    const again = cur?.pose === pose
    // 同一种反应接着来：加重、延长，不从头重演；点数更高就升档换招，不降档
    if (again) {
      level = clamp(Math.max(level, cur.level + 0.12))
      tier = Math.max(tier, cur.tier)
    }
    const [a, b] = t.hold[pose]
    const until = now + a + b * level + (t.tierHold[tier - 1] ?? 0)
    this.act = { pose, tier, level, start: again ? cur.start : now, until: again ? Math.max(cur.until, until) : until }
    if (pose === 'draw') return   // 不会习惯；动作里自带起伏，不用再加
    this.habit[pose] = clamp(this.habit[pose] + 0.5)
    const recent = this.accent && now - this.accent.at < 350
    if (pose === 'pain' ? !flinched : !(again && recent)) this.cueAccent(pose === 'pain' ? 'flinch' : 'pop', level, now)
  }

  baseline(now) {
    const { phase, me, active, winner } = this.game
    const t = this.t
    if (phase === 'ended' && this.endedAt != null && winner && me && now - this.endedAt < t.finale) {
      return { pose: winner === me ? 'win' : 'lose', level: 1 }
    }
    if (phase === 'live' && me && active === me) {
      const played = this.lastPlay >= this.turnStart
      const from = Math.max(played ? this.lastPlay + t.thinkAfterPlay : this.turnStart + t.thinkAfterTurn, this.freeSince + t.settle)
      if (now >= from) return this.think(from, now)
    } else if (phase === 'live' && me && active && this.mood >= GLUM) {
      // 对手的回合也琢磨；心情不好就顾不上了
      const from = Math.max(this.turnStart + t.watchAfterTurn, this.freeSince + t.settle)
      if (now >= from) return { ...this.think(from, now), watching: true }
    }
    return { pose: 'idle', level: 1 }
  }

  /** 思考：每次重新开始想，或想得太久，就随机换一种演法 */
  think(from, now) {
    const old = this.idea
    if (!old || now - old.seen > 250 || now - old.start >= this.t.rethink) {
      const choices = Array.from({ length: this.t.ideas }, (_, i) => i + 1).filter(v => v !== old?.variant)
      this.idea = { variant: choices[Math.floor(this.random() * choices.length)], start: now }
    }
    this.idea.seen = now
    return { pose: 'think', variant: this.idea.variant, level: 0.6 + 0.4 * clamp((now - from) / 15000) }
  }

  /** 每帧调用。返回 { pose, tier, variant, watching, level, glum, accent: { id, name, level } | null }
   *  variant 是第几种思考，watching 表示在对手的回合里想 */
  tick(now) {
    const t = this.t
    const dt = Math.max(0, now - this.clock)
    this.clock = now
    this.mood *= Math.exp(-dt / t.moodFade)
    for (const pose in this.habit) this.habit[pose] *= Math.exp(-dt / t.habitFade)

    const b = this.beat
    if (b && (now - b.last >= t.beatQuiet || now - b.start >= t.beatMax)) {
      this.beat = null
      this.decide(b, now)
    }
    if (this.encore && now - this.encore.queued > t.encoreLife) this.encore = null
    if (this.act && this.encore && now - this.act.start >= (this.act.pose === 'draw' ? t.drawShow : t.minShow * 1.6)) {
      // 有返场在等，前一个就不用演满
      this.act.until = Math.min(this.act.until, now)
    }
    if (this.act && now >= this.act.until) {
      this.act = null
      this.freeSince = now
      if (this.encore) {
        const { pose, tier, level } = this.encore
        this.encore = null
        this.perform(pose, tier, level, now)
      }
    }
    // 这一拍还没看清楚时先别换表情，免得中间闪一下平常脸
    if (this.act || !this.beat || this.game.phase !== 'live') this.showing = this.act ?? this.baseline(now)
    const { pose, tier = 0, variant = 1, watching = false, level } = this.showing
    return { pose, tier, variant, watching, level, glum: pose === 'idle' && this.mood < GLUM, accent: this.accent }
  }
}
