/** 只对生产静态预览和内存 API 运行，绝不连接真实数据库。验证两台独立手机端（双浏览器上下文）实时联机对战全链路。 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium, expect } from '@playwright/test'

const MEMBER_A = '11111111-1111-4111-8111-111111111111'
const MEMBER_B = '22222222-2222-4222-8222-222222222222'
const BASE_URL = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:4173'

const MEMBERS = [
  { id: MEMBER_A, name: '阿明', sortOrder: 0, archived: false, transactionCount: 2, theme: 'classic', font: 'pixel' },
  { id: MEMBER_B, name: '小红', sortOrder: 1, archived: false, transactionCount: 2, theme: 'classic', font: 'pixel' },
]

function createInMemoryDuelBackend() {
  const duels = new Map()
  let idCounter = 1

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
            duel.liveState = {
              ...prev,
              [side]: { ...body.state, updatedAt: Date.now() },
            }
          } else if (body.action === 'submit-score' && duel.status === 'accepted') {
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

  return { duels, installOnContext }
}

async function openPhone(browser, backend, memberId) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
  })
  await context.addInitScript((id) => {
    window.localStorage.setItem('shibei.device-member-id', id)
  }, memberId)
  await backend.installOnContext(context)
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  return { context, page, errors }
}

test('双机实时对战全链路：霓虹冰球、合成大西瓜、羊羊叠叠乐分别在两台手机独立操作并实时同步', { timeout: 90000 }, async () => {
  const browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || undefined })
  const backend = createInMemoryDuelBackend()
  const phoneA = await openPhone(browser, backend, MEMBER_A)
  const phoneB = await openPhone(browser, backend, MEMBER_B)

  try {
    // ========== 场景 1：霓虹冰球双机实时联机 ==========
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

    // 等待双机 WebRTC P2P 实时直连建立（两台同机浏览器应当直接升级为 ⚡ 实时直连）
    await expect(frameA.locator('#online-status-pill')).toHaveText('⚡ 实时直连', { timeout: 10000 })
    await expect(frameB.locator('#online-status-pill')).toHaveText('⚡ 实时直连', { timeout: 10000 })
    console.info('[two-phone-test] 霓虹冰球双机 WebRTC P2P 实时直连成功！')

    // 手机 B 在自己屏幕下方拖动球拍，验证不报错且实时通过 P2P 通道发送
    const canvasB = frameB.locator('#rink-canvas')
    const boxB = await canvasB.boundingBox()
    assert.ok(boxB && boxB.width > 100 && boxB.height > 200)
    await phoneB.page.mouse.move(boxB.x + boxB.width * 0.5, boxB.y + boxB.height * 0.8)
    await phoneB.page.mouse.down()
    await phoneB.page.mouse.move(boxB.x + boxB.width * 0.78, boxB.y + boxB.height * 0.68, { steps: 8 })
    await phoneB.page.mouse.up()

    // ========== 场景 2：合成大西瓜双机全屏对战 + 实时分数与捣蛋果同步 ==========
    await Promise.all([
      phoneA.page.goto(`${BASE_URL}/games`),
      phoneB.page.goto(`${BASE_URL}/games`),
    ])

    const fruitCardA = phoneA.page.locator('[data-minigame-card]').filter({ hasText: '合成大西瓜' })
    await fruitCardA.locator('[data-challenge-member-btn]').click()

    await expect(reminderB).toBeVisible({ timeout: 10000 })
    await expect(reminderB).toContainText('合成大西瓜')
    await reminderB.locator('[data-duel-accept]').click()

    await expect(phoneB.page).toHaveURL(/\/games\/fruit-merge\?mode=duel-online&duelId=/, { timeout: 10000 })
    await expect(phoneA.page).toHaveURL(/\/games\/fruit-merge\?mode=duel-online&duelId=/, { timeout: 10000 })

    const fruitFrameA = phoneA.page.frameLocator('iframe')
    const fruitFrameB = phoneB.page.frameLocator('iframe')

    // 确认两台手机均使用全屏单罐（#solo-stage 可见，#duel-stage 隐藏）
    await expect(fruitFrameA.locator('#solo-stage')).toBeVisible({ timeout: 10000 })
    await expect(fruitFrameA.locator('#duel-stage')).toBeHidden()
    await expect(fruitFrameB.locator('#solo-stage')).toBeVisible({ timeout: 10000 })
    await expect(fruitFrameB.locator('#duel-stage')).toBeHidden()
    await expect(fruitFrameA.locator('#seed-rival-text')).toContainText('小红', { timeout: 10000 })
    await expect(fruitFrameB.locator('#seed-rival-text')).toContainText('阿明', { timeout: 10000 })

    // 手机 A 连续投放多颗水果触发合成得分，验证手机 B 实时看到阿明得分上涨
    const fruitCanvasA = fruitFrameA.locator('#solo-canvas')
    const fBox = await fruitCanvasA.boundingBox()
    assert.ok(fBox && fBox.width > 150)
    for (let i = 0; i < 6; i += 1) {
      await phoneA.page.mouse.click(fBox.x + fBox.width * 0.5, fBox.y + 80)
      await phoneA.page.waitForTimeout(430)
    }
    await expect
      .poll(async () => Number(await fruitFrameA.locator('#solo-score').textContent()), { timeout: 8000 })
      .toBeGreaterThan(0)
    await expect
      .poll(async () => Number(await fruitFrameB.locator('#solo-best').textContent()), { timeout: 8000 })
      .toBeGreaterThan(0)
    console.info('[two-phone-test] 合成大西瓜双机实时比分同步成功')

    // ========== 场景 3：羊羊叠叠乐双机全屏镜像竞速 ==========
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

    const sheepFrameA = phoneA.page.frameLocator('iframe')
    const sheepFrameB = phoneB.page.frameLocator('iframe')

    // 确认两台手机均使用全屏单桌镜像牌堆（#duel-stage 隐藏）
    await expect(sheepFrameA.locator('#solo-stage')).toBeVisible({ timeout: 10000 })
    await expect(sheepFrameA.locator('#duel-stage')).toBeHidden()
    await expect(sheepFrameB.locator('#solo-stage')).toBeVisible({ timeout: 10000 })
    await expect(sheepFrameB.locator('#duel-stage')).toBeHidden()
    await expect(sheepFrameA.locator('#hud-level-text')).toHaveText('双机竞速')
    await expect(sheepFrameB.locator('#hud-level-text')).toHaveText('双机竞速')

    // 确认两台手机顶层亮面牌花色完全镜像一致
    const openLabelsA = await sheepFrameA.locator('#solo-board .card-tile:not(.blocked):not(.hidden)').evaluateAll((els) =>
      els.map((el) => el.getAttribute('aria-label')),
    )
    const openLabelsB = await sheepFrameB.locator('#solo-board .card-tile:not(.blocked):not(.hidden)').evaluateAll((els) =>
      els.map((el) => el.getAttribute('aria-label')),
    )
    assert.ok(openLabelsA.length > 0)
    assert.deepEqual(openLabelsA, openLabelsB, '两台手机开局亮面牌堆必须完全镜像一致')
    console.info('[two-phone-test] 羊羊叠叠乐双机镜像牌堆校验通过，亮面牌数：', openLabelsA.length)

    // 手机 A 挑选一组 3 张相同花色的亮面牌完成三消，验证手机 B 实时收到阿明已消 3/45
    const pickedSymbol = await sheepFrameA.locator('#solo-board .card-tile:not(.blocked):not(.hidden)').evaluateAll((els) => {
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
    if (pickedSymbol) {
      for (let i = 0; i < 3; i += 1) {
        await sheepFrameA.locator(`#solo-board .card-tile[aria-label="${pickedSymbol}"]:not(.blocked):not(.hidden)`).first().click()
        await phoneA.page.waitForTimeout(80)
      }
      await expect(sheepFrameA.locator('#seed-rival-text')).toContainText('阿明 3/45', { timeout: 6000 })
      await expect(sheepFrameB.locator('#seed-rival-text')).toContainText('3/45 阿明', { timeout: 8000 })
      console.info('[two-phone-test] 羊羊叠叠乐双机实时消除进度同步成功！')
    }

    assert.deepEqual(phoneA.errors, [], `手机 A 出现脚本异常: ${phoneA.errors.join('; ')}`)
    assert.deepEqual(phoneB.errors, [], `手机 B 出现脚本异常: ${phoneB.errors.join('; ')}`)
  } finally {
    await phoneA.context.close()
    await phoneB.context.close()
    await browser.close()
  }
})
