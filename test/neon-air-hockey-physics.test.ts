// @vitest-environment happy-dom
/** 霓虹冰球物理引擎回归测试：验证角落/贴墙夹球、巨型球拍角落挤压、中线双拍夹球、AI 顶角解困、折射边界与音效/粒子防爆。 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { afterEach, describe, expect, test, vi } from 'vitest'

interface MalletState {
  x: number
  y: number
  vx: number
  vy: number
  tx: number
  ty: number
  r: number
  bigTimer: number
  wideGoalTimer: number
}

interface PuckState {
  x: number
  y: number
  vx: number
  vy: number
  lastHit: string
  turboTimer: number
  trail: Array<{ x: number; y: number }>
}

interface HockeyDebugState {
  W: number
  H: number
  PAD: number
  PUCK_R: number
  BASE_MALLET_R: number
  BASE_GOAL_W: number
  p1: MalletState
  p2: MalletState
  puck: PuckState
  sparks: unknown[]
  rings: unknown[]
  p1Score: number
  p2Score: number
  pauseTimer: number
  matchOver: boolean
}

interface HockeyDebugHandle {
  getState: () => HockeyDebugState
  step: (dt: number) => void
  updateAI: (dt: number) => void
  reflectBetween: (value: number, minVal: number, maxVal: number) => number
  startMatch: () => void
}

function createNoopCtx() {
  return {
    save() {},
    restore() {},
    setTransform() {},
    clearRect() {},
    fillRect() {},
    drawImage() {},
    beginPath() {},
    moveTo() {},
    lineTo() {},
    arc() {},
    stroke() {},
    fill() {},
    fillText() {},
    translate() {},
    scale() {},
    setLineDash() {},
    globalAlpha: 1,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    shadowBlur: 0,
    shadowColor: '',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
  }
}

function bootAirHockey(online = false) {
  const html = readFileSync(
    path.resolve(process.cwd(), 'public/games-static/neon-air-hockey/index.html'),
    'utf8',
  )
  const kitSrc = readFileSync(
    path.resolve(process.cwd(), 'public/games-static/_shared/arcade-kit.js'),
    'utf8',
  )
  const gameSrc = readFileSync(
    path.resolve(process.cwd(), 'public/games-static/neon-air-hockey/js/game.js'),
    'utf8',
  )

  // 只注入 body 内 DOM，避免 happy-dom 对 <link rel="stylesheet"> 发起本地网络请求
  const bodyMatch = html.match(/<body>([\s\S]*?)<\/body>/i)
  const bodyHtml = (bodyMatch ? bodyMatch[1]! : html).replace(/<script[\s\S]*?<\/script>/gi, '')
  document.body.innerHTML = bodyHtml

  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    (() => createNoopCtx()) as unknown as typeof HTMLCanvasElement.prototype.getContext,
  )

  const canvas = document.getElementById('rink-canvas') as HTMLCanvasElement
  canvas.getBoundingClientRect = () =>
    ({
      width: 360,
      height: 640,
      left: 0,
      top: 0,
      right: 360,
      bottom: 640,
      x: 0,
      y: 0,
      toJSON() {},
    }) as DOMRect

  const audioStats = {
    hitCalls: 0,
    wallCalls: 0,
  }

  // 在隔离的 vm 沙箱里挂载当前 DOM window，避免污染全局且避免 rAF 后台循环
  const win = window as unknown as Record<string, unknown>
  win.requestAnimationFrame = () => 1
  win.cancelAnimationFrame = () => {}

  // 先执行 arcade-kit，再拦截 createAudio 统计音效调用次数
  vm.runInThisContext(kitSrc, { filename: 'arcade-kit.js' })
  const kit = win.ArcadeKit as { createAudio: (prefix: string) => Record<string, unknown> }
  const realCreateAudio = kit.createAudio
  kit.createAudio = (prefix: string) => {
    const raw = realCreateAudio(prefix)
    return {
      ...raw,
      unlock() {},
      playHit() {
        audioStats.hitCalls += 1
      },
      playWall() {
        audioStats.wallCalls += 1
      },
      playGoal() {},
      playCountdown() {},
      playWin() {},
      playLose() {},
      playTap() {},
      playPop() {},
    }
  }

  let receive: ((type: string, data: object) => void) | undefined
  if (online) {
    Object.assign(kit, {
      parseParams: () => ({ mode: 'duel-online', duelId: 'test', role: 'challenger' }),
      onHostMessage: (_id: string, handler: typeof receive) => { receive = handler },
    })
  }
  vm.runInThisContext(gameSrc, { filename: 'neon-air-hockey/js/game.js' })
  const debug = win.__NEON_AIR_HOCKEY_DEBUG__ as HockeyDebugHandle
  expect(debug).toBeDefined()

  receive?.('duel-connection', { peerOnline: true, transport: 'p2p' })
  receive?.('duel-start', { startsAt: Date.now() })
  const state = debug.getState()
  state.pauseTimer = 0
  return { debug, state, audioStats }
}

describe('霓虹冰球角落与碰撞防卡死回归', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })
  test('小球与我方球拍在底角重合挤压时会迅速弹离角落且不触发音效/粒子风暴', () => {
    const { debug, state, audioStats } = bootAirHockey()
    const corners = [
      {
        name: '左下角',
        puckX: state.PAD + state.PUCK_R,
        puckY: state.H - state.PAD - state.PUCK_R,
        malletX: state.PAD + state.p1.r,
        malletY: state.H - state.PAD - state.p1.r,
      },
      {
        name: '右下角',
        puckX: state.W - state.PAD - state.PUCK_R,
        puckY: state.H - state.PAD - state.PUCK_R,
        malletX: state.W - state.PAD - state.p1.r,
        malletY: state.H - state.PAD - state.p1.r,
      },
    ]

    for (const c of corners) {
      audioStats.hitCalls = 0
      audioStats.wallCalls = 0
      state.puck.x = c.puckX
      state.puck.y = c.puckY
      state.puck.vx = 0
      state.puck.vy = 0
      state.p1.x = c.malletX
      state.p1.y = c.malletY
      state.p1.tx = c.malletX
      state.p1.ty = c.malletY

      // 连续推进 60 帧（约 1 秒），球拍始终按在角落里
      for (let frame = 0; frame < 60; frame += 1) {
        debug.step(1 / 60)
        // 每一帧小球坐标必须有限且严格保持在球场边界内（未进门时）
        expect(Number.isFinite(state.puck.x), `${c.name} puck.x 非有限`).toBe(true)
        expect(Number.isFinite(state.puck.y), `${c.name} puck.y 非有限`).toBe(true)
        expect(state.puck.x).toBeGreaterThanOrEqual(state.PAD + state.PUCK_R - 0.5)
        expect(state.puck.x).toBeLessThanOrEqual(state.W - state.PAD - state.PUCK_R + 0.5)
        expect(state.sparks.length).toBeLessThanOrEqual(140)
        expect(state.rings.length).toBeLessThanOrEqual(24)
      }

      // 球必须已经脱离角落和球拍的夹紧区域
      const distFromCorner = Math.hypot(state.puck.x - c.puckX, state.puck.y - c.puckY)
      const distFromMallet = Math.hypot(state.puck.x - state.p1.x, state.puck.y - state.p1.y)
      expect(distFromCorner, `${c.name} 小球未脱困`).toBeGreaterThan(60)
      expect(distFromMallet, `${c.name} 小球仍与球拍重叠`).toBeGreaterThanOrEqual(
        state.p1.r + state.PUCK_R - 1,
      )
      // 1 秒内音效调用应被节流在合理次数内（旧版会飙升到上千次）
      expect(audioStats.hitCalls).toBeLessThan(30)
      expect(audioStats.wallCalls).toBeLessThan(30)
    }
  })

  test('巨型球拍在顶角压住小球时 AI 也能安全解困且不卡死', () => {
    const { debug, state, audioStats } = bootAirHockey()
    state.p2.bigTimer = 6
    state.p2.r = state.BASE_MALLET_R * 1.32

    // 将小球和巨型 AI 球拍都置于左上角
    state.puck.x = state.PAD + state.PUCK_R
    state.puck.y = state.PAD + state.PUCK_R
    state.puck.vx = -20
    state.puck.vy = -20
    state.p2.x = state.PAD + state.p2.r
    state.p2.y = state.PAD + state.p2.r
    state.p2.tx = state.p2.x
    state.p2.ty = state.p2.y

    for (let frame = 0; frame < 90; frame += 1) {
      debug.step(1 / 60)
      expect(Number.isFinite(state.puck.x)).toBe(true)
      expect(Number.isFinite(state.puck.y)).toBe(true)
      expect(state.sparks.length).toBeLessThanOrEqual(140)
    }

    const distFromTopLeft = Math.hypot(
      state.puck.x - (state.PAD + state.PUCK_R),
      state.puck.y - (state.PAD + state.PUCK_R),
    )
    expect(distFromTopLeft).toBeGreaterThan(70)
    expect(audioStats.hitCalls + audioStats.wallCalls).toBeLessThan(60)
  })

  test('球拍与小球完全同心重叠或中线双拍夹球时能够安全分离', () => {
    const { debug, state } = bootAirHockey()

    // 1. 完全同心重叠（旧版 distSq === 0 直接 return 导致不分离）
    state.p1.x = 180
    state.p1.y = 500
    state.p1.tx = 180
    state.p1.ty = 500
    state.puck.x = 180
    state.puck.y = 500
    state.puck.vx = 0
    state.puck.vy = 0

    debug.step(1 / 60)
    expect(Math.hypot(state.puck.x - state.p1.x, state.puck.y - state.p1.y)).toBeGreaterThanOrEqual(
      state.p1.r + state.PUCK_R - 0.5,
    )
    expect(Math.hypot(state.puck.vx, state.puck.vy)).toBeGreaterThan(150)

    // 2. 中线双拍夹球
    const midY = state.H * 0.5
    state.p1.x = 180
    state.p1.y = midY + state.p1.r + 3
    state.p1.tx = 180
    state.p1.ty = state.p1.y
    state.p2.x = 180
    state.p2.y = midY - state.p2.r - 3
    state.p2.tx = 180
    state.p2.ty = state.p2.y
    state.puck.x = 180
    state.puck.y = midY
    state.puck.vx = 0
    state.puck.vy = 0

    for (let frame = 0; frame < 15; frame += 1) {
      debug.step(1 / 60)
    }
    const d1 = Math.hypot(state.puck.x - state.p1.x, state.puck.y - state.p1.y)
    const d2 = Math.hypot(state.puck.x - state.p2.x, state.puck.y - state.p2.y)
    expect(d1).toBeGreaterThanOrEqual(state.p1.r + state.PUCK_R - 0.5)
    expect(d2).toBeGreaterThanOrEqual(state.p2.r + state.PUCK_R - 0.5)
  })

  test('联机房主双方沿中线同时压拍时冰球侧向脱困', () => {
    const { debug, state } = bootAirHockey(true)
    state.p1.ty = state.H / 2 + state.p1.r + 3
    state.p2.ty = state.H / 2 - state.p2.r - 3
    let maxOffset = 0
    let pinned = 0
    for (let i = 0; i < 600; i++) {
      debug.step(1 / 60)
      maxOffset = Math.max(maxOffset, Math.abs(state.puck.x - state.W / 2))
      const touching = [state.p1, state.p2].some(m =>
        Math.hypot(state.puck.x - m.x, state.puck.y - m.y) < m.r + state.PUCK_R - 1)
      pinned = touching ? pinned + 1 : 0
      expect(pinned).toBeLessThan(4)
    }
    expect(maxOffset).toBeGreaterThan(60)
  })

  test('reflectBetween 在极端大值、无穷大、NaN 或窄场宽下 O(1) 返回且不死循环', () => {
    const { debug } = bootAirHockey()
    expect(debug.reflectBetween(50, 10, 110)).toBeCloseTo(50, 5)
    expect(debug.reflectBetween(120, 10, 110)).toBeCloseTo(100, 5)
    expect(debug.reflectBetween(0, 10, 110)).toBeCloseTo(20, 5)
    expect(debug.reflectBetween(1e12, 10, 110)).toBeGreaterThanOrEqual(10)
    expect(debug.reflectBetween(1e12, 10, 110)).toBeLessThanOrEqual(110)
    expect(debug.reflectBetween(Number.POSITIVE_INFINITY, 10, 110)).toBe(60)
    expect(debug.reflectBetween(Number.NaN, 10, 110)).toBe(60)
    expect(debug.reflectBetween(50, 100, 90)).toBe(95)
  })

  test('正常射入球门不会被防夹墙逻辑误拦截', () => {
    const { debug, state } = bootAirHockey()
    // 把 AI 移开，让球直射入对方（顶部）球门
    state.p2.x = state.PAD + state.p2.r + 10
    state.p2.y = state.H * 0.4
    state.p2.tx = state.p2.x
    state.p2.ty = state.p2.y

    state.puck.x = state.W * 0.5
    state.puck.y = state.PAD + state.PUCK_R + 12
    state.puck.vx = 0
    state.puck.vy = -700

    for (let frame = 0; frame < 10; frame += 1) {
      debug.step(1 / 60)
      if (state.p1Score > 0) break
    }
    expect(state.p1Score).toBe(1)
  })
})
