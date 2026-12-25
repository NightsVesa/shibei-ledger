/** 只对生产静态预览和内存 API 运行，绝不连接真实数据库。验证两台独立手机端（双浏览器上下文）实时联机对战全链路。 */
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'
import { chromium, expect } from '@playwright/test'

const MEMBER_A = '11111111-1111-4111-8111-111111111111'
const MEMBER_B = '22222222-2222-4222-8222-222222222222'
const BASE_URL = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:4173'
const MEDIA_DIR = process.env.PLAYWRIGHT_MEDIA_DIR || ''

const MEMBERS = [
  { id: MEMBER_A, name: '阿明', sortOrder: 0, archived: false, transactionCount: 2, theme: 'classic', font: 'pixel' },
  { id: MEMBER_B, name: '小红', sortOrder: 1, archived: false, transactionCount: 2, theme: 'classic', font: 'pixel' },
]

function createInMemoryDuelBackend() {
  const duels = new Map()
  let idCounter = 1
  const submissions = []

  function memberName(id) {
    return MEMBERS.find((m) => m.id === id)?.name ?? '成员'
  }

  function listFor(memberId) {
    const all = [...duels.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    const incoming = all.filter((d) => d.status === 'pending' && d.opponentMemberId === memberId)
    const outgoing = all.filter((d) => d.status === 'pending' && d.challengerMemberId === memberId)
    const active = all.filter(
      (d) =>
        d.status === 'accepted' &&
        (d.challengerMemberId === memberId || d.opponentMemberId === memberId),
    )
    const completed = all.filter((d) => d.status === 'completed')
    const wins = new Map(MEMBERS.map((m) => [m.id, 0]))
    let draws = 0
    for (const d of completed) {
      if (d.isDraw || !d.winnerMemberId) draws += 1
      else wins.set(d.winnerMemberId, (wins.get(d.winnerMemberId) ?? 0) + 1)
    }
    return {
      incoming,
      outgoing,
      active,
      history: completed.slice(0, 20),
      scoreboard: MEMBERS.map((m) => ({ memberId: m.id, memberName: m.name, wins: wins.get(m.id) ?? 0 })),
      draws,
    }
  }

  async function installOnContext(context) {
    await context.route('**/api/**', async (route) => {
      const req = route.request()
      const url = new URL(req.url())
      const method = req.method().toUpperCase()
      const path = url.pathname

      if (path === '/api/auth/session') {
        return route.fulfill({ json: { authenticated: true } })
      }
      if (path === '/api/members') {
        return route.fulfill({ json: { primaryMemberId: MEMBER_A, members: MEMBERS } })
      }
      if (path === '/api/accounts') {
        return route.fulfill({ json: { accounts: [], netWorthCents: 0 } })
      }
      if (path === '/api/categories') {
        return route.fulfill({ json: { all: [], tree: { expense: [], income: [] } } })
      }
      if (path === '/api/offline') {
        return route.fulfill({ json: { items: [], next: null, timeZone: 'Asia/Shanghai' } })
      }
      if (path === '/api/health') {
        return route.fulfill({
          json: { ready: true, database: 'ok', missingEnvVars: [], accessConfigured: true, authenticated: true },
        })
      }

      if (path === '/api/game-duels' && method === 'GET') {
        const memberId = url.searchParams.get('memberId') ?? ''
        return route.fulfill({ json: listFor(memberId) })
      }

      if (path === '/api/game-duels' && method === 'POST') {
        const body = req.postDataJSON()
        for (const existing of duels.values()) {
          if (
            existing.status === 'pending' &&
            existing.challengerMemberId === body.challengerMemberId &&
            existing.opponentMemberId === body.opponentMemberId
          ) {
            existing.status = 'cancelled'
          }
        }
        const id = `33333333-3333-4333-8333-${String(idCounter++).padStart(12, '0')}`
        const now = new Date()
        const duel = {
          id,
          gameSlug: body.gameSlug,
          mode: body.gameSlug === 'neon-air-hockey' && body.mode !== 'duel-local' ? 'duel-online' : (body.mode ?? 'duel-online'),
          status: 'pending',
          seed: body.seed ?? 424242,
          challengerMemberId: body.challengerMemberId,
          challengerName: memberName(body.challengerMemberId),
          opponentMemberId: body.opponentMemberId,
          opponentName: memberName(body.opponentMemberId),
          challengerScore: null,
          opponentScore: null,
          winnerMemberId: null,
          winnerName: null,
          isDraw: false,
          liveState: null,
          expiresAt: new Date(now.getTime() + 600_000).toISOString(),
          acceptedAt: null,
          completedAt: null,
          createdAt: now.toISOString(),
        }
        duels.set(id, duel)
        return route.fulfill({ status: 201, json: { duel } })
      }

      if (path.startsWith('/api/game-duels/')) {
        const id = path.split('/').at(-1)
        const duel = duels.get(id)
        if (!duel) return route.fulfill({ status: 404, json: { error: '不存在', code: 'duel_not_found' } })
        duel.serverTime = Date.now()
        if (method === 'GET') {
          return route.fulfill({ json: { duel } })
        }
        if (method === 'PATCH') {
          const body = req.postDataJSON()
          const nowIso = new Date().toISOString()
          if (body.action === 'accept') {
            duel.status = 'accepted'
            duel.acceptedAt = nowIso
          } else if (body.action === 'decline') {
            duel.status = 'declined'
          } else if (body.action === 'cancel') {
            duel.status = 'cancelled'
          } else if (body.action === 'sync' && duel.status === 'accepted') {
            const side = body.memberId === duel.challengerMemberId ? 'challenger' : 'opponent'
            const prev = duel.liveState ?? { challenger: null, opponent: null }
            duel.serverTime = Date.now()
            duel.liveState = {
              ...prev,
              [side]: { ...body.state, updatedAt: Date.now() },
            }
            if (duel.liveState.challenger && duel.liveState.opponent) {
              duel.liveState.startsAt ??= Date.now() + 600
            }
          } else if (body.action === 'submit-score' && duel.status === 'accepted') {
            submissions.push(body)
            if (submissions.length === 1) return route.fulfill({ status: 503, json: { error: '暂时不可用' } })
            const isChallenger = body.memberId === duel.challengerMemberId
            const canSubmitBoth =
              body.opponentScore !== undefined &&
              duel.mode === 'duel-online' &&
              duel.gameSlug === 'neon-air-hockey' &&
              isChallenger
            if (canSubmitBoth) {
              duel.challengerScore = body.score
              duel.opponentScore = body.opponentScore
            } else if (isChallenger) {
              duel.challengerScore = body.score
            } else {
              duel.opponentScore = body.score
            }
            if (duel.challengerScore !== null && duel.opponentScore !== null) {
              duel.status = 'completed'
              duel.completedAt = nowIso
              if (body.winner === 'challenger' || duel.challengerScore > duel.opponentScore) {
                duel.winnerMemberId = duel.challengerMemberId
                duel.winnerName = duel.challengerName
                duel.isDraw = false
              } else if (body.winner === 'opponent' || duel.opponentScore > duel.challengerScore) {
                duel.winnerMemberId = duel.opponentMemberId
                duel.winnerName = duel.opponentName
                duel.isDraw = false
              } else {
                duel.winnerMemberId = null
                duel.winnerName = null
                duel.isDraw = true
              }
            }
          }
          return route.fulfill({ json: { duel } })
        }
      }

      return route.fulfill({ json: {} })
    })
  }

  return { duels, submissions, installOnContext }
}

async function openPhone(browser, backend, memberId, tag) {
  const contextOptions = {
    viewport: memberId === MEMBER_A ? { width: 390, height: 844 } : { width: 430, height: 900 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
  }
  if (MEDIA_DIR && process.env.PLAYWRIGHT_RECORD_VIDEO === '1') {
    await mkdir(path.join(MEDIA_DIR, 'videos', tag), { recursive: true })
    contextOptions.recordVideo = {
      dir: path.join(MEDIA_DIR, 'videos', tag),
      size: { width: 390, height: 844 },
    }
  }
  const context = await browser.newContext(contextOptions)
  await context.addInitScript((id) => {
    window.localStorage.setItem('shibei.device-member-id', id)
  }, memberId)
  await backend.installOnContext(context)
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  return { context, page, errors }
}

async function maybeShot(page, name) {
  if (!MEDIA_DIR) return
  await mkdir(MEDIA_DIR, { recursive: true })
  await page.screenshot({ path: path.join(MEDIA_DIR, `${name}.png`) })
}

test('双机实时对战全链路 · WebRTC 直连', { timeout: 110000 }, () => playDuels(true))
test('双机实时对战全链路 · 仅 HTTP 中转', { timeout: 110000 }, () => playDuels(false))

async function playDuels(direct) {
  const browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || undefined })
  const backend = createInMemoryDuelBackend()
  const phoneA = await openPhone(browser, backend, MEMBER_A, 'phone-a')
  const phoneB = await openPhone(browser, backend, MEMBER_B, 'phone-b')
  const phones = [phoneA, phoneB]
  const checkTransport = () => Promise.all(phones.map(({ page }) =>
    expect(page.locator('[data-live-duel-bar]')).toContainText(direct ? '直连' : '联机', { timeout: 10000 }),
  ))

  try {
    // ========== 场景 1：霓虹冰球双机实时联机 ==========
    if (!direct) {
      for (const phone of phones) {
        await phone.context.addInitScript(() => { window.RTCPeerConnection = undefined })
      }
    }
    await Promise.all([
      phoneA.page.goto(`${BASE_URL}/games`),
      phoneB.page.goto(`${BASE_URL}/games`),
    ])

    await expect(phoneA.page.getByText('拾贝游乐厅')).toBeVisible()
    await expect(phoneB.page.getByText('拾贝游乐厅')).toBeVisible()

    // 确认大厅彻底移除「同屏双人」入口
    await expect(phoneA.page.getByText('同屏双人')).toHaveCount(0)

    // 手机 A 向小红发起《霓虹冰球大作战》挑战
    const hockeyCardA = phoneA.page.locator('[data-minigame-card]').filter({ hasText: '霓虹冰球大作战' })
    await hockeyCardA.locator('[data-challenge-member-btn]').click()

    // 手机 B 收到全局战书弹窗，文案明确为「双机实时联机对战」
    const reminderB = phoneB.page.locator('[data-duel-reminder]')
    await expect(reminderB).toBeVisible({ timeout: 10000 })
    await expect(reminderB).toContainText('霓虹冰球大作战')
    await expect(reminderB).toContainText('双机实时联机对战')
    await reminderB.locator('[data-duel-accept]').click()

    // 两台手机先后自动进入双机对战页
    await expect(phoneB.page).toHaveURL(/\/games\/neon-air-hockey\?mode=duel-online&duelId=/, { timeout: 10000 })
    await expect(phoneA.page).toHaveURL(/\/games\/neon-air-hockey\?mode=duel-online&duelId=/, { timeout: 10000 })

    const frameA = phoneA.page.frameLocator('iframe')
    const frameB = phoneB.page.frameLocator('iframe')

    // 确认两台手机均各自以自己为下方主视角（无倒置 HUD）
    await expect(frameA.locator('#label-p1')).toContainText('阿明', { timeout: 10000 })
    await expect(frameA.locator('#label-p2')).toContainText('小红')
    await expect(frameB.locator('#label-p1')).toContainText('小红', { timeout: 10000 })
    await expect(frameB.locator('#label-p2')).toContainText('阿明')
    await expect(frameA.locator('.hud-p2')).not.toHaveClass(/face-flip/)
    await expect(frameB.locator('.hud-p2')).not.toHaveClass(/face-flip/)

    await checkTransport()
    for (const frame of [frameA, frameB]) {
      await expect(frame.locator('#online-status-pill')).toHaveText(direct ? '⚡ 实时直连' : '🌐 联机同步')
    }

    await expect(phoneA.page.locator('iframe')).not.toHaveAttribute('inert', '')
    await expect(phoneB.page.locator('iframe')).not.toHaveAttribute('inert', '')
    // 手机 B 在自己屏幕下方拖动球拍，验证房主视角收到旋转 180° 后的球拍位置
    const canvasB = frameB.locator('#rink-canvas')
    const boxB = await canvasB.boundingBox()
    assert.ok(boxB && boxB.width > 100 && boxB.height > 200)
    await phoneB.page.mouse.move(boxB.x + boxB.width * 0.5, boxB.y + boxB.height * 0.8)
    await phoneB.page.mouse.down()
    await phoneB.page.mouse.move(boxB.x + boxB.width * 0.78, boxB.y + boxB.height * 0.68, { steps: 8 })
    await phoneB.page.mouse.up()

    // 手机 A 也在下方击球并截双机对战图
    const canvasA = frameA.locator('#rink-canvas')
    await expect.poll(() => canvasA.evaluate(() => {
      const { p2, W } = window.__NEON_AIR_HOCKEY_DEBUG__.getState()
      return p2.tx / W
    })).toBeCloseTo(0.22, 1)
    const boxA = await canvasA.boundingBox()
    assert.ok(boxA && boxA.width > 100)
    await phoneA.page.mouse.move(boxA.x + boxA.width * 0.5, boxA.y + boxA.height * 0.82)
    await phoneA.page.mouse.down()
    await phoneA.page.mouse.move(boxA.x + boxA.width * 0.5, boxA.y + boxA.height * 0.56, { steps: 8 })
    await phoneA.page.mouse.up()
    await phoneA.page.waitForTimeout(350)
    await maybeShot(phoneA.page, '01-hockey-phone-a')
    await maybeShot(phoneB.page, '02-hockey-phone-b')

    // 通过游戏物理入口连续进球，首个交分请求模拟 503，重试后双方应得到一致的结果。
    await canvasA.evaluate(() => {
      const game = window.__NEON_AIR_HOCKEY_DEBUG__
      const state = game.getState()
      for (let i = 0; i < 7 && !state.matchOver; i++) {
        state.pauseTimer = 0
        Object.assign(state.puck, { x: state.W / 2, y: state.PAD - state.PUCK_R, vx: 0, vy: -600 })
        game.step(1 / 60)
      }
    })
    await expect(frameA.locator('#modal-desc')).toContainText('阿明 7 : 0 小红，战绩已同步', { timeout: 8000 })
    await expect(frameB.locator('#modal-desc')).toContainText('小红 0 : 7 阿明，战绩已同步', { timeout: 8000 })
    assert.equal(backend.submissions.length, 2)
    assert.deepEqual(backend.submissions[0], backend.submissions[1])
    assert.equal(backend.submissions[0].memberId, MEMBER_A)

    // ========== 场景 2：合成大西瓜双机上下分屏实时观战对手果罐 ==========
    await Promise.all([
      phoneA.page.goto(`${BASE_URL}/games`),
      phoneB.page.goto(`${BASE_URL}/games`),
    ])

    const fruitCardA = phoneA.page.locator('[data-minigame-card]').filter({ hasText: '合成大西瓜' })
    await fruitCardA.locator('[data-challenge-member-btn]').click()

    await expect(reminderB).toBeVisible({ timeout: 10000 })
    await expect(reminderB).toContainText('合成大西瓜')
    await maybeShot(phoneB.page, '00-duel-invite-popup')
    await reminderB.locator('[data-duel-accept]').click()

    await expect(phoneB.page).toHaveURL(/\/games\/fruit-merge\?mode=duel-online&duelId=/, { timeout: 10000 })
    await expect(phoneA.page).toHaveURL(/\/games\/fruit-merge\?mode=duel-online&duelId=/, { timeout: 10000 })

    await checkTransport()
    const fruitFrameA = phoneA.page.frameLocator('iframe')
    const fruitFrameB = phoneB.page.frameLocator('iframe')

    // 确认两台手机均展示上下分屏：上方直立只读对手实时果罐（#p2-panel），下方我方操作果罐（#p1-panel）
    await expect(fruitFrameA.locator('#duel-stage')).toBeVisible({ timeout: 10000 })
    await expect(fruitFrameB.locator('#duel-stage')).toBeVisible({ timeout: 10000 })
    await expect(fruitFrameA.locator('#p2-panel')).not.toHaveClass(/face-flip/)
    await expect(fruitFrameB.locator('#p2-panel')).not.toHaveClass(/face-flip/)
    await expect(fruitFrameA.locator('#p2-waiting')).toBeHidden({ timeout: 10000 })
    await expect(fruitFrameB.locator('#p2-waiting')).toBeHidden({ timeout: 10000 })

    await expect(phoneA.page.locator('iframe')).not.toHaveAttribute('inert', '')
    await expect(phoneB.page.locator('iframe')).not.toHaveAttribute('inert', '')
    // 手机 A 与手机 B 各自在自己屏幕下方投放水果，验证双方分屏上方实时同步对方分数与果罐画面
    const fruitCanvasA = fruitFrameA.locator('#p1-canvas')
    const fruitCanvasB = fruitFrameB.locator('#p1-canvas')
    const fBoxA = await fruitCanvasA.boundingBox()
    const fBoxB = await fruitCanvasB.boundingBox()
    assert.ok(fBoxA && fBoxA.width > 150 && fBoxB && fBoxB.width > 150)

    // 空罐上红色虚线的位置应当按发送端长宽比等比缩放并居中。
    const dangerLine = (locator) => locator.evaluate((canvas) => {
      const { width, height } = canvas
      const pixels = canvas.getContext('2d').getImageData(0, 0, width, height).data
      for (let y = 0; y < height; y++) {
        let red = 0
        for (let x = 0; x < width; x++) {
          const i = 4 * (y * width + x)
          if (pixels[i] > 210 && pixels[i + 1] < 100 && pixels[i + 3] > 12) red++
        }
        if (red > width / 5) return { width, height, y }
      }
      return null
    })
    const source = await dangerLine(fruitCanvasA)
    assert.ok(source)
    await expect.poll(async () => {
      const mirror = await dangerLine(fruitFrameB.locator('#p2-canvas'))
      if (!mirror) return Infinity
      const fit = Math.min(mirror.width / source.width, mirror.height / source.height)
      return Math.abs(mirror.y - ((mirror.height - source.height * fit) / 2 + source.y * fit))
    }).toBeLessThan(3)

    for (let i = 0; i < 6; i += 1) {
      await phoneA.page.mouse.click(fBoxA.x + fBoxA.width * (0.42 + (i % 3) * 0.08), fBoxA.y + 50)
      await phoneB.page.mouse.click(fBoxB.x + fBoxB.width * (0.58 - (i % 3) * 0.08), fBoxB.y + 50)
      await phoneA.page.waitForTimeout(420)
    }

    await expect
      .poll(async () => Number(await fruitFrameA.locator('#duel-p1-score').textContent()), { timeout: 8000 })
      .toBeGreaterThan(0)
    await expect
      .poll(async () => Number(await fruitFrameB.locator('#duel-p2-score').textContent()), { timeout: 8000 })
      .toBeGreaterThan(0)
    await phoneA.page.waitForTimeout(400)
    await maybeShot(phoneA.page, '03-fruit-split-phone-a')
    await maybeShot(phoneB.page, '04-fruit-split-phone-b')
    console.info('[two-phone-test] 合成大西瓜双机上下分屏实时观战 + 比分同步成功！')

    // ========== 场景 3：羊羊叠叠乐双机上下分屏实时观战对手牌桌与卡槽 ==========
    await Promise.all([
      phoneA.page.goto(`${BASE_URL}/games`),
      phoneB.page.goto(`${BASE_URL}/games`),
    ])

    const sheepCardA = phoneA.page.locator('[data-minigame-card]').filter({ hasText: '羊羊叠叠乐' })
    await sheepCardA.locator('[data-challenge-member-btn]').click()

    await expect(reminderB).toBeVisible({ timeout: 10000 })
    await expect(reminderB).toContainText('羊羊叠叠乐')
    await reminderB.locator('[data-duel-accept]').click()

    await expect(phoneB.page).toHaveURL(/\/games\/sheep-stack\?mode=duel-online&duelId=/, { timeout: 10000 })
    await expect(phoneA.page).toHaveURL(/\/games\/sheep-stack\?mode=duel-online&duelId=/, { timeout: 10000 })

    await checkTransport()
    const sheepFrameA = phoneA.page.frameLocator('iframe')
    const sheepFrameB = phoneB.page.frameLocator('iframe')

    // 确认两台手机均展示上下分屏（上方直立只读对手牌桌+卡槽，下方我方操作牌桌+卡槽）
    await expect(sheepFrameA.locator('#duel-stage')).toBeVisible({ timeout: 10000 })
    await expect(sheepFrameB.locator('#duel-stage')).toBeVisible({ timeout: 10000 })
    await expect(sheepFrameA.locator('#p2-panel')).not.toHaveClass(/face-flip/)
    await expect(sheepFrameB.locator('#p2-panel')).not.toHaveClass(/face-flip/)

    await expect(phoneA.page.locator('iframe')).not.toHaveAttribute('inert', '')
    await expect(phoneB.page.locator('iframe')).not.toHaveAttribute('inert', '')
    // 确认两台手机下方开局亮面牌堆完全镜像一致
    const openLabelsA = await sheepFrameA.locator('#p1-board .card-tile:not(.blocked):not(.hidden)').evaluateAll((els) =>
      els.map((el) => el.getAttribute('aria-label')),
    )
    const openLabelsB = await sheepFrameB.locator('#p1-board .card-tile:not(.blocked):not(.hidden)').evaluateAll((els) =>
      els.map((el) => el.getAttribute('aria-label')),
    )
    assert.ok(openLabelsA.length > 0)
    assert.deepEqual(openLabelsA, openLabelsB, '两台手机开局亮面牌堆必须完全镜像一致')
    console.info('[two-phone-test] 羊羊叠叠乐双机分屏镜像牌堆校验通过，亮面牌数：', openLabelsA.length)

    // 手机 B 先点 2 张亮面牌入槽 -> 验证手机 A 上方对手卡槽 (#p2-dock) 实时显示 2 张牌！
    for (let i = 0; i < 2; i += 1) {
      await sheepFrameB.locator('#p1-board .card-tile:not(.blocked):not(.hidden)').first().click()
      await phoneB.page.waitForTimeout(100)
    }
    await expect(sheepFrameA.locator('#p2-dock .dock-tile')).toHaveCount(2, { timeout: 8000 })

    // 手机 A 挑 3 张同款完成三消（或点 2 张不同牌）并验证手机 B 实时看到阿明进度变化
    const pickedSymbol = await sheepFrameA.locator('#p1-board .card-tile:not(.blocked):not(.hidden)').evaluateAll((els) => {
      const counts = new Map()
      for (const el of els) {
        const label = el.getAttribute('aria-label')
        counts.set(label, (counts.get(label) ?? 0) + 1)
      }
      for (const [label, cnt] of counts) {
        if (cnt >= 3) return label
      }
      return null
    })
    assert.ok(pickedSymbol, '固定种子应提供可三消的牌面')
    for (let i = 0; i < 3; i += 1) {
      await sheepFrameA.locator(`#p1-board .card-tile[aria-label="${pickedSymbol}"]:not(.blocked):not(.hidden)`).first().click()
      await phoneA.page.waitForTimeout(90)
    }
    await expect(sheepFrameA.locator('#div-p1-cleared')).toHaveText('3', { timeout: 6000 })
    await expect(sheepFrameB.locator('#div-p2-cleared')).toHaveText('3', { timeout: 8000 })
    await expect(sheepFrameB.locator('#p2-remain')).toHaveText('33', { timeout: 8000 })
    console.info('[two-phone-test] 羊羊叠叠乐双机分屏实时观战对手卡槽 + 三消进度同步成功！')

    // 从真实游戏窗口发出连消事件，检查干扰效果在对方牌桌和我方镜像同时消退。
    await sheepFrameA.locator('#p1-board').evaluate(() => {
      window.parent.postMessage({
        source: 'shibei-minigame', gameId: 'sheep-stack', type: 'duel-attack', payload: { kind: 'fog', power: 2 },
      }, window.location.origin)
    })
    await expect(sheepFrameA.locator('#p2-board .fogged')).toHaveCount(2)
    await expect(sheepFrameA.locator('#p2-board .fogged')).toHaveCount(0, { timeout: 6000 })
    const boardFaces = (frame, selector) => frame.locator(selector + ' .card-tile:not(.hidden)')
      .evaluateAll((tiles) => tiles.map((tile) => tile.getAttribute('aria-label')))
    await sheepFrameA.locator('#btn-p1-shuffle').click()
    const shuffled = await boardFaces(sheepFrameA, '#p1-board')
    assert.equal(shuffled.length, 33)
    await expect.poll(() => boardFaces(sheepFrameB, '#p2-board')).toEqual(shuffled)
    await maybeShot(phoneA.page, '05-sheep-split-phone-a')
    await maybeShot(phoneB.page, '06-sheep-split-phone-b')

    assert.deepEqual(phoneA.errors, [], `手机 A 出现脚本异常: ${phoneA.errors.join('; ')}`)
    assert.deepEqual(phoneB.errors, [], `手机 B 出现脚本异常: ${phoneB.errors.join('; ')}`)
  } finally {
    await phoneA.context.close()
    await phoneB.context.close()
    await browser.close()
  }
}
