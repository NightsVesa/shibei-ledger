/** 真实入口、Cookie 和 IndexedDB，所有 API 均由测试拦截。 */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium, expect } from '@playwright/test'
import { ledgerResponses } from './ledger-api.mjs'

const base = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:4173'
const next = '/ledger?month=2026-12#day'
const responses = {
  ...ledgerResponses,
  '/api/accounts': { accounts: [], netWorthCents: 0 },
  '/api/categories': { all: [], tree: { income: [], expense: [] } },
  '/api/offline': { items: [], next: null, timeZone: 'Asia/Shanghai' },
}

test('首次同步和页面运行中失效都应回到密钥页，登录及重开恢复原地址', { timeout: 45000 }, async () => {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL || undefined })
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' })
    const page = await context.newPage()
    const nav = page.getByRole('navigation', { name: '主导航' })
    const input = page.locator('#access-key')
    let expired = true
    let checks = 0
    let release
    const gate = new Promise(resolve => { release = resolve })
    await context.route('**/api/**', async route => {
      const request = route.request()
      const path = new URL(request.url()).pathname
      if (path === '/api/auth/session') {
        checks++
        if (checks === 2) {
          const cookie = await request.headerValue('cookie')
          assert.ok(cookie?.includes('sb_session=browser-test'))
          await gate
        }
        return route.fulfill({ json: { authenticated: true } })
      }
      if (path === '/api/auth/login') {
        expired = false
        return route.fulfill({
          headers: { 'set-cookie': 'sb_session=browser-test; Path=/; HttpOnly; SameSite=Lax; Max-Age=3600' },
          json: { authenticated: true, expiresInSeconds: 3600 },
        })
      }
      if (path === '/api/offline' && expired) {
        return route.fulfill({ status: 401, json: { code: 'unauthorized' } })
      }
      return path in responses ? route.fulfill({ json: responses[path] }) : route.abort()
    })
    await page.addInitScript(() => {
      window.seen = { unlock: false, ledger: false }
      new MutationObserver(() => {
        window.seen.unlock ||= Boolean(document.querySelector('#access-key'))
        window.seen.ledger ||= Boolean(document.querySelector('nav[aria-label="主导航"]'))
      }).observe(document, { childList: true, subtree: true })
    })
    await page.goto(base + next)
    await expect(input).toBeVisible()
    assert.equal(await page.evaluate(() => window.seen.ledger), false)
    assert.equal(new URL(page.url()).searchParams.get('next'), next)
    await input.fill('browser-test')
    await page.getByRole('button', { name: '进入账簿' }).click()
    await expect(nav).toBeVisible()
    assert.equal(page.url(), base + next)

    await page.reload()
    await expect.poll(() => checks).toBe(2)
    await expect(input).toHaveCount(0)
    release()
    await expect(nav).toBeVisible()
    assert.equal(await page.evaluate(() => window.seen.unlock), false)
    assert.equal(page.url(), base + next)
    assert.equal(checks, 2)

    expired = true
    await page.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect(input).toBeVisible()
    await expect(nav).toHaveCount(0)
    assert.equal(new URL(page.url()).searchParams.get('next'), next)
  } finally {
    await browser.close()
  }
})
