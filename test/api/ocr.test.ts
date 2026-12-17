// @vitest-environment node
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { TransactionDto } from '../../shared/contracts.ts'
import type { ApiRequest, ApiResponse } from '../../server/_lib/http.ts'
import {
  buildOcrBillMessages,
  buildOcrSummary,
  resolveOcrOwner,
  normalizeDateKey,
  normalizeTimeMinutes,
  parseAmountToCents,
  parseOcrModelJson,
  resolveOcrBill,
  type OcrAccountOption,
  type OcrCategoryOption,
} from '../../server/_lib/ocr-bill.ts'
import { nowTimeInAppTimeZone } from '../../server/_lib/period.ts'
import {
  callAiJson,
  extractJsonText,
  maskApiKey,
  normalizeBaseUrl,
  type AiChannelConfig,
} from '../../server/_lib/ai.ts'
import handler from '../../server/transactions/ocr.ts'

const {
  mockSelect,
  mockInsert,
  mockLoadTransaction,
  mockReadSession,
  mockExtractBill,
} = vi.hoisted(() => ({
  mockSelect: vi.fn(),
  mockInsert: vi.fn(),
  mockLoadTransaction: vi.fn(),
  mockReadSession: vi.fn(),
  mockExtractBill: vi.fn(),
}))

vi.mock('../../server/_lib/db.ts', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../server/_lib/db.ts')>(),
  db: () => ({
    select: mockSelect,
    insert: mockInsert,
  }),
}))

vi.mock('../../server/_lib/queries.ts', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../server/_lib/queries.ts')>(),
  loadTransaction: mockLoadTransaction,
}))

vi.mock('../../server/_lib/auth.ts', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../server/_lib/auth.ts')>(),
  readSession: mockReadSession,
}))

vi.mock('../../server/_lib/ocr-bill.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../server/_lib/ocr-bill.ts')>()
  return {
    ...actual,
    extractBillFromOcr: (...args: Parameters<typeof actual.extractBillFromOcr>) =>
      mockExtractBill(...args),
  }
})

const ACCESS_KEY = 'ocr-test-access-key-0001'

const SAMPLE_CHANNEL: AiChannelConfig & { id: string; name: string; isActive: boolean } = {
  id: '22222222-2222-4222-8222-222222222222',
  name: '测试渠道',
  protocol: 'openai-compatible',
  baseUrl: 'https://api.example.com/v1',
  apiKey: 'sk-test-channel-key-0001',
  model: 'deepseek-chat',
  isActive: true,
}

const SAMPLE_CATEGORIES: OcrCategoryOption[] = [
  { id: 'cat-dining', name: '餐饮', kind: 'expense', parentId: null, seedKey: 'expense.dining' },
  { id: 'cat-breakfast', name: '早餐', kind: 'expense', parentId: 'cat-dining', seedKey: 'expense.dining.breakfast' },
  { id: 'cat-snacks', name: '零食', kind: 'expense', parentId: 'cat-dining', seedKey: 'expense.dining.snacks' },
  { id: 'cat-fruit', name: '水果', kind: 'expense', parentId: 'cat-dining', seedKey: 'expense.dining.fruit' },
  { id: 'cat-transport', name: '交通', kind: 'expense', parentId: null, seedKey: 'expense.transport' },
  { id: 'cat-taxi', name: '打车', kind: 'expense', parentId: 'cat-transport', seedKey: 'expense.transport.taxi' },
  { id: 'cat-bike', name: '单车', kind: 'expense', parentId: 'cat-transport', seedKey: 'expense.transport.bike' },
  { id: 'cat-shopping', name: '购物', kind: 'expense', parentId: null, seedKey: 'expense.shopping' },
  { id: 'cat-daily', name: '日用品', kind: 'expense', parentId: 'cat-shopping', seedKey: 'expense.shopping.daily' },
  { id: 'cat-gadgets', name: '数码', kind: 'expense', parentId: 'cat-shopping', seedKey: 'expense.shopping.gadgets' },
  { id: 'cat-home', name: '家居家电', kind: 'expense', parentId: 'cat-shopping', seedKey: 'expense.shopping.home' },
  { id: 'cat-other-exp', name: '其他', kind: 'expense', parentId: null, seedKey: 'expense.other' },
  { id: 'cat-income-other', name: '其他', kind: 'income', parentId: null, seedKey: 'income.other' },
  { id: 'cat-refund', name: '退款', kind: 'income', parentId: 'cat-income-other', seedKey: 'income.other.refund' },
]

const SAMPLE_ACCOUNTS: OcrAccountOption[] = [
  { id: 'acc-cash', name: '现金', kind: 'cash', seedKey: 'account.cash' },
  { id: 'acc-wechat', name: '微信钱包', kind: 'ewallet', seedKey: 'account.wechat' },
  { id: 'acc-alipay', name: '支付宝', kind: 'ewallet', seedKey: 'account.alipay' },
  { id: 'acc-debit', name: '储蓄卡', kind: 'debit', seedKey: 'account.debit' },
  { id: 'acc-credit', name: '信用卡', kind: 'credit', seedKey: 'account.credit' },
]

const members = [
  { id: 'b', name: 'TA', seedKey: 'member.partner', sortOrder: 10 },
  { id: 'a', name: '我', seedKey: 'member.primary', sortOrder: 20 },
]

test('显式归属、共同账户、分类继承、成员账户、设备默认与主成员按优先级推断', () => {
  const ctx = { categories: SAMPLE_CATEGORIES, members }
  const account = { ...SAMPLE_ACCOUNTS[0]!, ownerKind: 'member' as const, memberId: 'b' }
  const shared = { ...account, ownerKind: 'shared' as const, memberId: null }
  const category = 'cat-breakfast'
  expect(resolveOcrOwner({ ...ctx, explicitOwner: 'shared' }, account, category)).toMatchObject({ memberId: null, ownerSource: 'explicit' })
  expect(resolveOcrOwner({ ...ctx, explicitOwner: '我' }, shared, category)).toMatchObject({ memberId: 'a', ownerSource: 'explicit' })
  expect(resolveOcrOwner(ctx, shared, category).ownerSource).toBe('shared_account')
  for (const id of ['cat-dining', category]) {
    const categories = ctx.categories.map((c) => ({ ...c, defaultShared: c.id === id }))
    expect(resolveOcrOwner({ ...ctx, categories }, account, category).ownerSource).toBe('shared_category')
  }
  expect(resolveOcrOwner({ ...ctx, defaultMember: '我' }, account, null).ownerSource).toBe('member_account')
  expect(resolveOcrOwner({ ...ctx, defaultMember: 'b' }, null, null)).toMatchObject({ ownerSource: 'default_member', memberId: 'b' })
  expect(resolveOcrOwner(ctx, null, null)).toMatchObject({ ownerSource: 'primary_member', memberId: 'a' })
  expect(() => resolveOcrOwner({ ...ctx, defaultMember: '未知' }, null, null)).toThrow('归属成员')
})

function makeSelectChain(rows: unknown[]) {
  return {
    from: () => ({
      where: () => ({
        orderBy: async () => rows,
        limit: async () => rows,
      }),
    }),
  }
}

function queueOcrSelects(channel: typeof SAMPLE_CHANNEL | null = SAMPLE_CHANNEL) {
  mockSelect.mockReturnValueOnce(makeSelectChain(channel ? [channel] : []))
  if (channel) {
    mockSelect
      .mockReturnValueOnce(makeSelectChain(SAMPLE_CATEGORIES))
      .mockReturnValueOnce(makeSelectChain(SAMPLE_ACCOUNTS))
      .mockReturnValueOnce(makeSelectChain(members))
  }
}

function makeInsertChain(returningRows: Array<{ id: string }>) {
  const valuesSpy = vi.fn(() => ({
    onConflictDoNothing: () => ({
      returning: async () => returningRows,
    }),
  }))
  mockInsert.mockReturnValue({ values: valuesSpy })
  return valuesSpy
}

async function callEndpoint(options: {
  method?: string
  body?: unknown
  headers?: Record<string, string | undefined>
  ip?: string
}) {
  let text = ''
  const resHeaders: Record<string, string> = {}
  const req = {
    method: options.method ?? 'POST',
    body: options.body,
    headers: options.headers ?? {},
    socket: { remoteAddress: options.ip ?? '127.0.0.10' },
  } as unknown as ApiRequest
  const res = {
    statusCode: 0,
    headersSent: false,
    writableEnded: false,
    setHeader: (name: string, value: unknown) => {
      resHeaders[name.toLowerCase()] = String(value)
    },
    end: (chunk: string) => {
      text = chunk
    },
  } as unknown as ApiResponse

  await handler(req, res)
  return { status: res.statusCode, body: JSON.parse(text), headers: resHeaders }
}

beforeEach(() => {
  vi.stubEnv('APP_ACCESS_KEY', ACCESS_KEY)
  vi.stubEnv('APP_TIME_ZONE', 'Asia/Shanghai')
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-12-05T02:00:00+08:00'))

  mockSelect.mockReset()
  queueOcrSelects()
  mockInsert.mockReset()
  mockLoadTransaction.mockReset()
  mockReadSession.mockReset().mockResolvedValue(null)
  mockExtractBill.mockReset()

  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('Vercel AI SDK 多协议客户端', () => {
  test('extractJsonText、normalizeBaseUrl 与 maskApiKey 行为正确', () => {
    const raw = `<think>分析左右分栏...</think>\n\`\`\`json\n{"isBill":true,"amount":36.63}\n\`\`\`\n完成`
    expect(extractJsonText(raw)).toBe('{"isBill":true,"amount":36.63}')
    expect(normalizeBaseUrl('https://api.example.com/v1///')).toBe('https://api.example.com/v1')
    expect(() => normalizeBaseUrl('not-a-url')).toThrow(/合法的 http\(s\) 地址/)
    expect(maskApiKey('sk-1234567890abcd')).toBe('sk-1••••abcd')
    expect(maskApiKey('short')).toBe('••••')
  })

  test('通过 @ai-sdk/openai-compatible 调用 /chat/completions 并解析响应', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      id: 'chatcmpl-1',
      object: 'chat.completion',
      created: 1700000000,
      model: 'deepseek-chat',
      choices: [{
        index: 0,
        message: { role: 'assistant', content: '{"isBill":true,"amount":15.19}' },
        finish_reason: 'stop',
      }],
      usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
    }), { status: 200, headers: { 'content-type': 'application/json' } }))

    const result = await callAiJson({
      channel: {
        protocol: 'openai-compatible',
        baseUrl: 'https://api.example.com/v1/',
        apiKey: 'sk-compat-key-001',
        model: 'deepseek-chat',
      },
      messages: [
        { role: 'system', content: 'sys rule' },
        { role: 'user', content: '测试' },
      ],
      fetchImpl: fetchMock as unknown as typeof fetch,
    })

    expect(result).toBe('{"isBill":true,"amount":15.19}')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.example.com/v1/chat/completions')
    const headers = new Headers(init.headers)
    expect(headers.get('authorization')).toBe('Bearer sk-compat-key-001')
    const sent = JSON.parse(String(init.body))
    expect(sent.model).toBe('deepseek-chat')
    expect(sent.reasoning_effort).toBe('none')
    expect(sent.messages[0]).toEqual({ role: 'system', content: 'sys rule' })
  })

  test('通过 @ai-sdk/openai 调用官方协议端点并解析响应', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      id: 'resp_1',
      object: 'response',
      created_at: 1700000000,
      model: 'gpt-4.1-mini',
      output: [{
        type: 'message',
        id: 'msg_1',
        role: 'assistant',
        status: 'completed',
        content: [{ type: 'output_text', text: '{"isBill":true,"amount":24.50}', annotations: [] }],
      }],
      usage: { input_tokens: 10, output_tokens: 10, total_tokens: 20 },
    }), { status: 200, headers: { 'content-type': 'application/json' } }))

    const result = await callAiJson({
      channel: {
        protocol: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        apiKey: 'sk-openai-key-002',
        model: 'gpt-4.1-mini',
      },
      messages: [
        { role: 'system', content: 'sys rule' },
        { role: 'user', content: 'bill text' },
      ],
      fetchImpl: fetchMock as unknown as typeof fetch,
    })

    expect(result).toBe('{"isBill":true,"amount":24.50}')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.openai.com/v1/responses')
    const headers = new Headers(init.headers)
    expect(headers.get('authorization')).toBe('Bearer sk-openai-key-002')
  })

  test('通过 @ai-sdk/anthropic 调用 /messages 并解析响应', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      id: 'msg_anthropic_1',
      type: 'message',
      role: 'assistant',
      model: 'claude-3-5-haiku-latest',
      content: [{ type: 'text', text: '{"isBill":true,"amount":8.88}' }],
      stop_reason: 'end_turn',
      usage: { input_tokens: 10, output_tokens: 10 },
    }), { status: 200, headers: { 'content-type': 'application/json' } }))

    const result = await callAiJson({
      channel: {
        protocol: 'anthropic',
        baseUrl: 'https://api.anthropic.com/v1',
        apiKey: 'sk-ant-key-003',
        model: 'claude-3-5-haiku-latest',
      },
      messages: [
        { role: 'system', content: 'sys rule' },
        { role: 'user', content: 'bill text' },
      ],
      fetchImpl: fetchMock as unknown as typeof fetch,
    })

    expect(result).toBe('{"isBill":true,"amount":8.88}')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('https://api.anthropic.com/v1/messages')
    const headers = new Headers(init.headers)
    expect(headers.get('x-api-key')).toBe('sk-ant-key-003')
    expect(headers.get('anthropic-version')).toBeTruthy()
    const sent = JSON.parse(String(init.body))
    expect(sent.model).toBe('claude-3-5-haiku-latest')
  })

  test('超时返回 504，上游错误返回 502 且脱敏 API Key', async () => {
    const timeoutErr = Object.assign(new Error('timeout'), { name: 'TimeoutError' })
    await expect(
      callAiJson({
        channel: SAMPLE_CHANNEL,
        messages: [{ role: 'user', content: '测试' }],
        fetchImpl: vi.fn().mockRejectedValue(timeoutErr) as unknown as typeof fetch,
      }),
    ).rejects.toMatchObject({ status: 504, code: 'ai_service_error' })

    const badStatusFetch = vi.fn(async () => new Response(JSON.stringify({
      error: { message: `invalid key ${SAMPLE_CHANNEL.apiKey}` },
    }), { status: 401, headers: { 'content-type': 'application/json' } }))

    const err = await callAiJson({
      channel: SAMPLE_CHANNEL,
      messages: [{ role: 'user', content: '测试' }],
      fetchImpl: badStatusFetch as unknown as typeof fetch,
    }).catch((e) => e)

    expect(err).toMatchObject({ status: 502, code: 'ai_service_error' })
    expect(err.message).not.toContain(SAMPLE_CHANNEL.apiKey)
  })
})

describe('OCR 账单提示词与结果映射引擎', () => {
  test('提示词注入用户分类树、账户列表、日期参考与原始 OCR 文本', () => {
    const messages = buildOcrBillMessages({
      ocrText: '拼多多\n-29.49\n零钱',
      today: '2026-12-05',
      categories: SAMPLE_CATEGORIES,
      accounts: SAMPLE_ACCOUNTS,
    })

    expect(messages[0]?.role).toBe('system')
    expect(messages[0]?.content).toContain('左右分栏重组')
    expect(messages[0]?.content).toContain('实付金额')
    // 组合能力的关键约束：一屏一单、不跨行拼接、字段分工、单车页噪声。
    expect(messages[0]?.content).toContain('一屏一单')
    expect(messages[0]?.content).toContain('字段必须来自同一条记录')
    expect(messages[0]?.content).toContain('出现多笔且无法确定目标')
    expect(messages[0]?.content).toContain('只有确认购买的是餐食，才按时段细分早午晚餐')
    expect(messages[0]?.content).toContain('05:00–10:30 为早餐')
    expect(messages[0]?.content).toContain('16:30–22:00 为晚餐')
    expect(messages[0]?.content).toContain('没有通用子类则直接选一级“餐饮”')
    expect(messages[0]?.content).toContain('卡路里粉碎机')
    expect(messages[0]?.content).toContain('共享单车')
    expect(messages.at(-1)?.content).toContain('当前日期参考：2026-12-05')
    expect(messages.at(-1)?.content).toContain('餐饮 > 早餐、零食、水果')
    expect(messages.at(-1)?.content).toContain('交通 > 打车、单车')
    expect(messages.at(-1)?.content).toContain('- 微信钱包 (ewallet)')
    expect(messages.at(-1)?.content).toContain('拼多多\n-29.49\n零钱')

    const withTime = buildOcrBillMessages({
      ocrText: '支付成功\n老王面馆\n¥24.00',
      today: '2026-12-05',
      currentTime: '18:35',
      categories: SAMPLE_CATEGORIES,
      accounts: SAMPLE_ACCOUNTS,
    })
    expect(withTime.at(-1)?.content).toContain('当前时间参考：2026-12-05 18:35（24小时制')
  })

  test('餐点时段校正：支付成功页按当前 24 小时制时刻纠偏，正文交易时间与显式商品名优先', () => {
    // 校验 24 小时制格式化（含午夜 00:05 不能变成 24:05）
    expect(nowTimeInAppTimeZone('Asia/Shanghai', new Date('2026-12-17T16:05:00.000Z'))).toBe('00:05')
    expect(nowTimeInAppTimeZone('Asia/Shanghai', new Date('2026-12-17T10:35:00.000Z'))).toBe('18:35')
    expect(normalizeTimeMinutes('18:35')).toBe(18 * 60 + 35)
    expect(normalizeTimeMinutes('25:00')).toBeNull()

    const mealCategories: OcrCategoryOption[] = [
      ...SAMPLE_CATEGORIES,
      { id: 'cat-lunch', name: '午餐', kind: 'expense', parentId: 'cat-dining', seedKey: 'expense.dining.lunch' },
      { id: 'cat-dinner', name: '晚餐', kind: 'expense', parentId: 'cat-dining', seedKey: 'expense.dining.dinner' },
      { id: 'cat-latenight', name: '夜宵', kind: 'expense', parentId: 'cat-dining', seedKey: 'expense.dining.lateNight' },
    ]
    const baseCtx = { today: '2026-12-17', categories: mealCategories, accounts: SAMPLE_ACCOUNTS }

    // 1. 晚上 18:35 截支付成功页（无支付时间，甚至 12 小时制状态栏 6:35 被误填进 occurredTime），模型错判为午餐 → 校正为晚餐
    const paySuccessEvening = resolveOcrBill(
      parseOcrModelJson(JSON.stringify({
        isBill: true, kind: 'expense', amount: 26, occurredOn: null, occurredTime: '06:35',
        merchant: '沙县小吃', item: null, categoryPath: '餐饮 > 午餐',
      })),
      { ...baseCtx, ocrText: '6:35\n支付成功\n沙县小吃\n¥26.00', currentTime: '18:35' },
    )
    expect(paySuccessEvening.categoryId).toBe('cat-dinner')
    expect(paySuccessEvening.categoryName).toBe('餐饮 › 晚餐')

    // 2. 早/午/夜宵时段及无夜宵子类时的降级、过渡时段保持原分类
    const morning = resolveOcrBill(
      parseOcrModelJson(JSON.stringify({
        isBill: true, kind: 'expense', amount: 8, occurredOn: null,
        merchant: '早安包子铺', categoryPath: '餐饮 > 午餐',
      })),
      { ...baseCtx, ocrText: '支付成功\n早安包子铺\n¥8.00', currentTime: '08:10' },
    )
    expect(morning.categoryId).toBe('cat-breakfast')

    const noon = resolveOcrBill(
      parseOcrModelJson(JSON.stringify({
        isBill: true, kind: 'expense', amount: 22, occurredOn: null,
        merchant: '黄焖鸡米饭', categoryPath: '餐饮 > 晚餐',
      })),
      { ...baseCtx, ocrText: '支付成功\n黄焖鸡米饭\n¥22.00', currentTime: '12:20' },
    )
    expect(noon.categoryId).toBe('cat-lunch')

    const lateNight = resolveOcrBill(
      parseOcrModelJson(JSON.stringify({
        isBill: true, kind: 'expense', amount: 35, occurredOn: null,
        merchant: '阿强烧烤', categoryPath: '餐饮 > 午餐',
      })),
      { ...baseCtx, ocrText: '支付成功\n阿强烧烤\n¥35.00', currentTime: '22:30' },
    )
    expect(lateNight.categoryId).toBe('cat-latenight')

    const lateNightFallbackDinner = resolveOcrBill(
      parseOcrModelJson(JSON.stringify({
        isBill: true, kind: 'expense', amount: 35, occurredOn: null,
        merchant: '阿强烧烤', categoryPath: '餐饮 > 午餐',
      })),
      {
        ...baseCtx,
        categories: mealCategories.filter((c) => c.id !== 'cat-latenight'),
        ocrText: '支付成功\n阿强烧烤\n¥35.00',
        currentTime: '22:30',
      },
    )
    expect(lateNightFallbackDinner.categoryId).toBe('cat-dinner')

    const transition = resolveOcrBill(
      parseOcrModelJson(JSON.stringify({
        isBill: true, kind: 'expense', amount: 18, occurredOn: null,
        merchant: '某茶餐厅', categoryPath: '餐饮 > 午餐',
      })),
      { ...baseCtx, ocrText: '支付成功\n某茶餐厅\n¥18.00', currentTime: '16:00' },
    )
    expect(transition.categoryId).toBe('cat-lunch')

    // 3. 账单详情页带明确历史交易时间（昨晚 18:20），次日中午 12:15 截图时必须以正文 18:20 为准
    const detailFromLastNight = resolveOcrBill(
      parseOcrModelJson(JSON.stringify({
        isBill: true, kind: 'expense', amount: 32, occurredOn: '2026-12-16', occurredTime: '18:20',
        merchant: '兰州拉面', categoryPath: '餐饮 > 午餐',
      })),
      {
        ...baseCtx,
        ocrText: '12:15\n账单详情\n兰州拉面\n-32.00\n支付时间 2026-12-16 18:20:05',
        currentTime: '12:15',
      },
    )
    expect(detailFromLastNight.categoryId).toBe('cat-dinner')

    // 4. 历史日期且无时刻的账单不被今天的 currentTime 覆盖
    const pastNoTime = resolveOcrBill(
      parseOcrModelJson(JSON.stringify({
        isBill: true, kind: 'expense', amount: 18, occurredOn: '2026-12-16', occurredTime: null,
        merchant: '兰州拉面', categoryPath: '餐饮 > 午餐',
      })),
      { ...baseCtx, ocrText: '账单详情\n兰州拉面\n-18.00\n2026-12-16', currentTime: '19:00' },
    )
    expect(pastNoTime.categoryId).toBe('cat-lunch')

    // 5. 商品明确写明餐点或属于非餐点子类（零食）时不强改
    const explicitItem = resolveOcrBill(
      parseOcrModelJson(JSON.stringify({
        isBill: true, kind: 'expense', amount: 15, occurredOn: null,
        merchant: '麦当劳', item: '早餐套餐', categoryPath: '餐饮 > 早餐',
      })),
      { ...baseCtx, ocrText: '支付成功\n麦当劳\n早餐套餐\n¥15.00', currentTime: '18:40' },
    )
    expect(explicitItem.categoryId).toBe('cat-breakfast')

    const nonMealDining = resolveOcrBill(
      parseOcrModelJson(JSON.stringify({
        isBill: true, kind: 'expense', amount: 12, occurredOn: null,
        merchant: '良品铺子', item: '薯片', categoryPath: '餐饮 > 零食',
      })),
      { ...baseCtx, ocrText: '支付成功\n良品铺子\n¥12.00', currentTime: '18:40' },
    )
    expect(nonMealDining.categoryId).toBe('cat-snacks')
  })

  test('少样本覆盖分栏账单、电商多价格和带优惠与广告的单车订单', () => {
    const messages = buildOcrBillMessages({
      ocrText: '随便一段',
      today: '2026-12-06',
      categories: SAMPLE_CATEGORIES,
      accounts: SAMPLE_ACCOUNTS,
    })
    // system + 三个示例（user/assistant 各三条）+ 本次用户文本。
    expect(messages).toHaveLength(8)
    expect(messages.filter((m) => m.role === 'user')).toHaveLength(4)

    const bikeSample = messages.at(-3)?.content ?? ''
    expect(bikeSample).toContain('卡路里粉碎机')
    expect(bikeSample).toContain('已支付 0.99 元')
    expect(bikeSample).toContain('已省 94.99 元，该卡截至本单共省 8.55 元')
    const bikeAnswer = parseOcrModelJson(messages.at(-2)?.content ?? '')
    expect(bikeAnswer).toMatchObject({
      amount: 0.99,
      merchant: '美团单车',
      item: '骑行 2km',
      paymentMethod: null,
      accountName: null,
      categoryPath: '交通 > 单车',
    })
    expect(messages.at(-2)?.content).not.toContain('"note"')
  })

  test('备注由清洗后的商户和商品拼装，模型备注中的优惠或口号不参与', () => {
    const bike = resolveOcrBill(
      parseOcrModelJson(JSON.stringify({
        isBill: true,
        kind: 'expense',
        amount: 0.99,
        occurredOn: '2026-12-06',
        merchant: '卡路里粉碎机',
        item: '骑行 2km',
        paymentMethod: null,
        categoryPath: '交通 > 打车',
        note: '卡路里粉碎机 · 低碳出行 · 累计减碳',
      })),
      { ocrText: '', today: '2026-12-06', categories: SAMPLE_CATEGORIES, accounts: SAMPLE_ACCOUNTS },
    )
    expect(bike.merchant).toBeNull()
    expect(bike.note).toBe('骑行 2km')

    const branded = resolveOcrBill(
      parseOcrModelJson(JSON.stringify({
        isBill: true,
        kind: 'expense',
        amount: 1.5,
        merchant: '美团单车',
        item: '骑行 2km',
        categoryPath: '交通 > 打车',
        note: '该卡截至本单共省 8.55 元',
      })),
      { ocrText: '', today: '2026-12-06', categories: SAMPLE_CATEGORIES, accounts: SAMPLE_ACCOUNTS },
    )
    expect(branded.note).toBe('美团单车 · 骑行 2km')
  })

  test('备注里混进来的支付方式与分类名会被剔除', () => {
    const bill = resolveOcrBill(
      parseOcrModelJson(JSON.stringify({
        isBill: true,
        kind: 'expense',
        amount: 13,
        merchant: '华东交通大学食堂',
        item: '晚餐',
        paymentMethod: '中信银行储蓄卡（0894）',
        categoryPath: '餐饮 > 早餐',
        note: '中信银行储蓄卡（0894） · 华东交通大学食堂 · 零食',
      })),
      { ocrText: '', today: '2026-12-06', categories: SAMPLE_CATEGORIES, accounts: SAMPLE_ACCOUNTS },
    )
    expect(bill.paymentMethod).toBe('中信银行储蓄卡（0894）')
    expect(bill.note).toBe('华东交通大学食堂')
  })

  test('结构化字段按段清洗并保留具体商户与行程', () => {
    const categories: OcrCategoryOption[] = [
      ...SAMPLE_CATEGORIES,
      { id: 'cat-transit', name: '公交地铁', kind: 'expense', parentId: 'cat-transport', seedKey: 'expense.transport.transit' },
      { id: 'cat-dinner', name: '晚餐', kind: 'expense', parentId: 'cat-dining', seedKey: 'expense.dining.dinner' },
    ]
    const ctx = { ocrText: '', today: '2026-12-06', categories, accounts: SAMPLE_ACCOUNTS }

    // 通用用餐时段不会添到备注里，保留完整商户名。
    const dinner = resolveOcrBill(
      parseOcrModelJson(JSON.stringify({
        isBill: true, kind: 'expense', amount: 13,
        merchant: '华东交通大学食堂', item: '晚餐',
        paymentMethod: '中信银行储蓄卡（0894）',
        categoryPath: '餐饮 > 晚餐',
        note: '中信银行储蓄卡（0894） · 华东交通大学 · 公交地铁',
      })),
      ctx,
    )
    expect(dinner.note).toBe('华东交通大学食堂')

    // 全是口号时宁可空着，不硬凑商户、商品与备注。
    const sloganOnly = resolveOcrBill(
      parseOcrModelJson(JSON.stringify({
        isBill: true, kind: 'expense', amount: 0.99,
        merchant: '低碳出行', item: '共享单车骑行', note: '绿色骑行 · 累计减碳 12g',
      })),
      ctx,
    )
    expect(sloganOnly.merchant).toBeNull()
    expect(sloganOnly.item).toBeNull()
    expect(sloganOnly.note).toBe('')

    // 行程信息保留，支付方式只待在 paymentMethod。
    const station = resolveOcrBill(
      parseOcrModelJson(JSON.stringify({
        isBill: true, kind: 'expense', amount: 0.99,
        merchant: '美团单车', item: '微信支付 · 火炉广场-国威路 · 106g 本次减碳', paymentMethod: '微信支付',
        note: '微信支付 · 火炉广场-国威路',
      })),
      ctx,
    )
    expect(station.note).toBe('美团单车 · 火炉广场-国威路')

    // 纯数字商户（如 7-11）不能被当成残渣删掉。
    const store = resolveOcrBill(
      parseOcrModelJson(JSON.stringify({
        isBill: true, kind: 'expense', amount: 12.9,
        merchant: '7-11', item: '零食', categoryPath: '餐饮 > 零食', note: '7-11 · 零食',
      })),
      ctx,
    )
    expect(store.merchant).toBe('7-11')
    expect(store.note).toBe('7-11 · 零食')
  })

  test('日期与金额解析兼容中文日期、货币符号与边界检查', () => {
    expect(normalizeDateKey('2026年12月2日 22:55:41')).toBe('2026-12-02')
    expect(normalizeDateKey('2026–12–06 18:20:19')).toBe('2026-12-06')
    expect(normalizeDateKey('2026/12/4')).toBe('2026-12-04')
    expect(normalizeDateKey('2026-02-30')).toBeNull()
    expect(normalizeDateKey('01:09')).toBeNull()

    expect(parseAmountToCents(parseOcrModelJson('{"isBill":true,"amount":"-¥49.90"}'))).toBe(4990)
    expect(parseAmountToCents(parseOcrModelJson('{"isBill":true,"amount":36.63}'))).toBe(3663)
    expect(parseAmountToCents(parseOcrModelJson('{"isBill":true,"amount":0}'))).toBeNull()
  })

  test('美团订单核对实付金额，并拼装备注且保留未识别账户', () => {
    const ctx = {
      ocrText: '订单详情\n已支付 0.99 元 ⌄\n2026–12–06 18:20:19\n已省 94.99 元，该卡截至本单共省 8.55 元',
      today: '2026-12-07', categories: SAMPLE_CATEGORIES, accounts: SAMPLE_ACCOUNTS,
    }
    const raw = {
      isBill: true, kind: 'expense' as const, amount: 0.99, occurredOn: '2026–12–06',
      categoryPath: '交通 > 单车', merchant: '美团单车', item: '骑行 2km', accountName: '微信钱包',
    }
    expect(resolveOcrBill(raw, ctx)).toMatchObject({
      amountCents: 99, occurredOn: '2026-12-06', dateFallback: false, categoryId: 'cat-bike',
      note: '美团单车 · 骑行 2km', accountId: null,
    })
    expect(resolveOcrBill(raw, { ...ctx, defaultAccountId: 'acc-debit' }).accountId).toBe('acc-debit')
    expect(() => resolveOcrBill({ ...raw, amount: 94.99 }, ctx)).toThrow(/无法确认本笔实付金额/)
  })

  test.each([
    ['实付金额：\r\n￥１，２３４．５０\r\n已支付 ¥1,234.50', 'expense', 1234.50],
    ['已支付\n2026-12-06 18:20:19\n-0.99', 'expense', 0.99],
    ['已支付\n200012345678\n-0.99', 'expense', 0.99],
    ['已付款 0.99 元\n退款到账 0.50 元', 'income', 0.50],
  ] as const)('正确处理多行实付标签、非金额相邻行和退款 %j', (ocrText, kind, amount) => {
    const bill = resolveOcrBill({ isBill: true, kind, amount }, {
      ocrText, today: '2026-12-06', categories: SAMPLE_CATEGORIES, accounts: SAMPLE_ACCOUNTS,
    })
    expect(bill.amountCents).toBe(Math.round(amount * 100))
  })

  test('覆盖京东无日期多价格、微信分栏零钱、支付宝储蓄卡与错别字纠偏等典型场景', () => {
    // 1. 京东订单：无日期回退今天、无明确卡名时 accountId 为 null
    const jd = resolveOcrBill(
      parseOcrModelJson(JSON.stringify({
        isBill: true,
        kind: 'expense',
        amount: 36.63,
        occurredOn: null,
        merchant: '厨电自营旗舰店',
        item: '1.8L 304钢电热水壶',
        paymentMethod: '在线支付',
        categoryPath: '购物 > 家居家电',
        accountName: null,
        note: '厨电自营 · 1.8L电热水壶',
        confidence: 0.94,
      })),
      { ocrText: '', today: '2026-12-05', categories: SAMPLE_CATEGORIES, accounts: SAMPLE_ACCOUNTS },
    )
    expect(jd.amountCents).toBe(3663)
    expect(jd.occurredOn).toBe('2026-12-05')
    expect(jd.dateFallback).toBe(true)
    expect(jd.categoryId).toBe('cat-home')
    expect(jd.categoryName).toBe('购物 › 家居家电')
    expect(jd.accountId).toBeNull()
    expect(buildOcrSummary(jd, false)).toContain('日期按 2026-12-05')

    // 2. 微信账单：中文日期 + 零钱自动映射到微信钱包 + 过滤超长商户单号
    const wx = resolveOcrBill(
      parseOcrModelJson(JSON.stringify({
        isBill: true,
        kind: 'expense',
        amount: 29.49,
        occurredOn: '2026年12月2日',
        merchant: '拼多多',
        item: null,
        paymentMethod: '零钱',
        categoryPath: '购物 > 日用品',
        accountName: null,
        note: '拼多多 XP1326120222101771638719000309',
      })),
      { ocrText: '', today: '2026-12-05', categories: SAMPLE_CATEGORIES, accounts: SAMPLE_ACCOUNTS },
    )
    expect(wx.occurredOn).toBe('2026-12-02')
    expect(wx.dateFallback).toBe(false)
    expect(wx.accountId).toBe('acc-wechat')
    expect(wx.note).toBe('拼多多')

    // 3. 支付宝储蓄卡（带银行与尾号）：有定制尾号账户优先命中，否则回退到通用储蓄卡
    const customAccounts: OcrAccountOption[] = [
      ...SAMPLE_ACCOUNTS,
      { id: 'acc-cmb-8642', name: '招行8642', kind: 'debit', seedKey: null },
    ]
    const alipayCustom = resolveOcrBill(
      parseOcrModelJson(JSON.stringify({
        isBill: true,
        kind: 'expense',
        amount: 49.9,
        occurredOn: '2026-12-04',
        merchant: '闲鱼',
        item: '笔记本清灰 换相变',
        paymentMethod: '招商银行储蓄卡（8642）',
        categoryPath: '购物 > 数码',
        accountName: null,
        note: '闲鱼 · 笔记本清灰换相变',
      })),
      { ocrText: '', today: '2026-12-05', categories: SAMPLE_CATEGORIES, accounts: customAccounts },
    )
    expect(alipayCustom.accountId).toBe('acc-cmb-8642')
    expect(alipayCustom.categoryId).toBe('cat-gadgets')

    const alipayDefault = resolveOcrBill(
      parseOcrModelJson(JSON.stringify({
        isBill: true,
        kind: 'expense',
        amount: 4.5,
        occurredOn: '2026-12-04',
        merchant: '早阳肉包',
        item: '收钱码收款',
        paymentMethod: '中信银行储蓄卡（0894）',
        categoryPath: '餐饮 > 早餐',
        accountName: null,
        note: '早阳肉包 收钱码收款',
      })),
      { ocrText: '', today: '2026-12-05', categories: SAMPLE_CATEGORIES, accounts: SAMPLE_ACCOUNTS },
    )
    expect(alipayDefault.accountId).toBe('acc-debit')
    expect(alipayDefault.categoryId).toBe('cat-breakfast')
    expect(alipayDefault.note).toBe('早阳肉包')
  })

  test('未知分类回退到同方向「其他」，严禁跨方向错配；非账单与残缺转账返回 422', () => {
    // 支出账单即使模型给了收入分类「退款」，也不能落到 income 分类上
    const mismatched = resolveOcrBill(
      parseOcrModelJson(JSON.stringify({
        isBill: true,
        kind: 'expense',
        amount: 12,
        occurredOn: '2026-12-04',
        categoryPath: '其他 > 退款',
      })),
      { ocrText: '', today: '2026-12-05', categories: SAMPLE_CATEGORIES, accounts: SAMPLE_ACCOUNTS },
    )
    expect(mismatched.categoryId).toBe('cat-other-exp')

    expect(() =>
      resolveOcrBill(
        parseOcrModelJson(JSON.stringify({ isBill: false, reason: '只是聊天截图' })),
        { ocrText: '', today: '2026-12-05', categories: SAMPLE_CATEGORIES, accounts: SAMPLE_ACCOUNTS },
      ),
    ).toThrow(/只是聊天截图/)

    expect(() =>
      resolveOcrBill(
        parseOcrModelJson(JSON.stringify({
          isBill: true,
          kind: 'transfer',
          amount: 100,
          accountName: '微信钱包',
          toAccountName: '微信钱包',
        })),
        { ocrText: '', today: '2026-12-05', categories: SAMPLE_CATEGORIES, accounts: SAMPLE_ACCOUNTS },
      ),
    ).toThrow(/转出与转入账户/)
  })

  test('buildOcrSummary 输出适合 iOS 快捷指令通知的简洁摘要', () => {
    const summary = buildOcrSummary({
      kind: 'expense',
      amountCents: 1519,
      occurredOn: '2026-12-04',
      dateFallback: false,
      merchant: '花小猪',
      item: '江南出行',
      paymentMethod: '储蓄卡',
      categoryId: 'cat-taxi',
      categoryName: '交通 › 打车',
      accountId: 'acc-debit',
      accountName: '储蓄卡',
      toAccountId: null,
      toAccountName: null,
      note: '花小猪 · 江南出行',
      confidence: 0.95,
    }, true)
    expect(summary).toBe('已记账：支出 ¥15.19 · 交通 › 打车 · 储蓄卡（花小猪 · 江南出行）')
  })
})

describe('POST /api/transactions/ocr 接口行为', () => {
  const sampleParsed = {
    kind: 'expense' as const,
    amountCents: 4990,
    occurredOn: '2026-12-04',
    dateFallback: false,
    merchant: '闲鱼',
    item: '笔记本清灰 换相变',
    paymentMethod: '招商银行储蓄卡（8642）',
    categoryId: 'cat-gadgets',
    categoryName: '购物 › 数码',
    accountId: 'acc-debit',
    accountName: '储蓄卡',
    toAccountId: null,
    toAccountName: null,
    note: '闲鱼 · 笔记本清灰换相变',
    confidence: 0.95,
  }

  const sampleDto: TransactionDto = {
    id: '11111111-1111-4111-8111-111111111111',
    kind: 'expense',
    amountCents: 4990,
    occurredOn: '2026-12-04',
    note: '闲鱼 · 笔记本清灰换相变',
    categoryId: 'cat-gadgets',
    categoryName: '数码',
    parentCategoryId: 'cat-shopping',
    parentCategoryName: '购物',
    categoryIcon: 'ShoppingBag',
    accountId: 'acc-debit',
    accountName: '储蓄卡',
    toAccountId: null,
    toAccountName: null,
    memberId: null, memberName: null,
    recurringRuleId: null,
    createdAt: '2026-12-04T15:40:00.000Z',
  }

  test.each([
    ['shared', '文字', null, '共同'],
    ['shared', { ocrText: '文字', owner: 'TA' }, 'b', 'TA'],
    ['未知', '文字', undefined, undefined],
  ] as const)('纯文本请求头和 JSON 归属优先级 %s %j', async (owner, body, expected, label) => {
    mockExtractBill.mockImplementationOnce(async (ctx) => ({ ...sampleParsed, ...resolveOcrOwner(ctx, null, null) }))
    const values = makeInsertChain([{ id: sampleDto.id }])
    mockLoadTransaction.mockResolvedValueOnce(sampleDto)
    const response = await callEndpoint({ headers: { 'x-api-key': ACCESS_KEY, 'x-shibei-owner': owner }, body })
    if (expected === undefined) {
      expect(response.status).toBe(400)
      expect(response.body.code).toBe('invalid_owner')
      expect(values).not.toHaveBeenCalled()
    } else {
      expect(response.status).toBe(201)
      expect(response.body.summary).toContain(`[${label}]`)
      expect(values).toHaveBeenCalledWith(expect.objectContaining({ memberId: expected }))
    }
  })

  test('支持 Bearer 密钥鉴权、写入数据库并返回 201 与通知摘要', async () => {
    mockExtractBill.mockResolvedValueOnce(sampleParsed)
    const valuesSpy = makeInsertChain([{ id: sampleDto.id }])
    mockLoadTransaction.mockResolvedValueOnce(sampleDto)

    const response = await callEndpoint({
      headers: { authorization: `Bearer ${ACCESS_KEY}` },
      body: { ocrText: '闹鱼\n-49.90\n笔记本清灰 换相变' },
    })

    expect(response.status).toBe(201)
    expect(response.body.saved).toBe(true)
    expect(response.body.transaction).toEqual(sampleDto)
    expect(response.body.parsed).toEqual(sampleParsed)
    expect(response.body.summary).toContain('已记账：支出 ¥49.90')
    expect(valuesSpy).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'expense',
      amountCents: 4990,
      occurredOn: '2026-12-04',
      categoryId: 'cat-gadgets',
      accountId: 'acc-debit',
      note: '闲鱼 · 笔记本清灰换相变',
    }))
    expect(JSON.stringify(vi.mocked(console.info).mock.calls)).not.toContain(ACCESS_KEY)
  })

  test('支持 X-Api-Key、纯文本 body 和 dryRun 预览（dryRun 不写库）', async () => {
    mockExtractBill.mockResolvedValueOnce(sampleParsed)

    const dry = await callEndpoint({
      headers: { 'x-api-key': ACCESS_KEY },
      body: { text: '拼多多 -29.49', dryRun: true },
    })
    expect(dry.status).toBe(200)
    expect(dry.body.saved).toBe(false)
    expect(dry.body.transaction).toBeNull()
    expect(dry.body.summary).toContain('预览：支出 ¥49.90')
    expect(mockInsert).not.toHaveBeenCalled()

    // 纯文本 body + 已登录会话
    queueOcrSelects()
    mockReadSession.mockResolvedValueOnce({ expiresAt: Date.now() + 60_000 })
    mockExtractBill.mockResolvedValueOnce(sampleParsed)
    makeInsertChain([{ id: sampleDto.id }])
    mockLoadTransaction.mockResolvedValueOnce(sampleDto)

    const plain = await callEndpoint({
      body: '花小猪平台商户\n-15.19\n江南出行',
    })
    expect(plain.status).toBe(201)
    expect(mockExtractBill).toHaveBeenLastCalledWith(
      expect.objectContaining({
        ocrText: '花小猪平台商户\n-15.19\n江南出行',
        currentTime: expect.stringMatching(/^\d{2}:\d{2}$/),
      }),
      expect.objectContaining({ channel: SAMPLE_CHANNEL }),
    )
  })

  test('未配置或未启用 AI 渠道时返回 400 ai_not_configured 与失败摘要', async () => {
    mockSelect.mockReset()
    queueOcrSelects(null)

    const response = await callEndpoint({
      headers: { authorization: `Bearer ${ACCESS_KEY}` },
      body: { ocrText: '美团外卖 -28.50' },
    })

    expect(response.status).toBe(400)
    expect(response.body).toEqual({
      error: '尚未在设置中配置并启用 AI 渠道。',
      code: 'ai_not_configured',
      summary: '记账失败：尚未在设置中配置并启用 AI 渠道。',
    })
    expect(mockExtractBill).not.toHaveBeenCalled()
    expect(mockInsert).not.toHaveBeenCalled()
  })

  test.each([
    { ocrText: '订单详情\n已支付 0.99 元\n已省 94.99 元', model: { isBill: true, amount: 94.99 } },
    { ocrText: '订单详情\n已付款 1.50 元\n实付 0.99 元', model: { isBill: true, amount: 1.50 } },
    { ocrText: '实付 0 元\n已省 8.55 元', model: { isBill: true, amount: 8.55 } },
    { ocrText: '账单\n超市 -13.00\n公交 -13.00', model: { isBill: false, reason: '有多笔账单，请打开单笔交易详情。' } },
  ])('实付金额或目标交易无法确认时不写入账簿 %#', async ({ ocrText, model }) => {
    const { extractBillFromOcr } = await vi.importActual<typeof import('../../server/_lib/ocr-bill.ts')>(
      '../../server/_lib/ocr-bill.ts',
    )
    mockExtractBill.mockImplementationOnce((ctx, opts) => extractBillFromOcr(ctx, {
      ...opts,
      fetchImpl: async () => new Response(JSON.stringify({
        id: 'chatcmpl-test',
        object: 'chat.completion',
        created: 1700000000,
        model: SAMPLE_CHANNEL.model,
        choices: [{
          index: 0,
          message: { role: 'assistant', content: JSON.stringify(model) },
          finish_reason: 'stop',
        }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }), { status: 200, headers: { 'content-type': 'application/json' } }),
    }))
    const response = await callEndpoint({
      headers: { authorization: `Bearer ${ACCESS_KEY}` },
      body: { ocrText },
    })

    expect(response.status).toBe(422)
    expect(response.body.code).toBe('ocr_parse_failed')
    expect(response.body.error).toMatch(/\S/)
    expect(response.body.summary).toBe(`记账失败：${response.body.error}`)
    expect(mockInsert).not.toHaveBeenCalled()
  })

  test('客户端传入 UUID 幂等重试命中已有记录时返回 200', async () => {
    mockExtractBill.mockResolvedValueOnce(sampleParsed)
    makeInsertChain([])
    mockLoadTransaction.mockResolvedValueOnce(sampleDto)

    const response = await callEndpoint({
      headers: { authorization: `Bearer ${ACCESS_KEY}` },
      body: { id: sampleDto.id, ocrText: '闲鱼 -49.90' },
    })
    expect(response.status).toBe(200)
    expect(response.body.saved).toBe(true)
    expect(response.body.transaction.id).toBe(sampleDto.id)
  })

  test('未鉴权、错误密钥、空文本与非 POST 方法被正确拦截', async () => {
    const unauth = await callEndpoint({ body: { ocrText: 'abc' }, ip: '10.0.0.1' })
    expect(unauth.status).toBe(401)
    expect(unauth.body.code).toBe('unauthorized')

    const wrongKey = await callEndpoint({
      headers: { authorization: 'Bearer wrong-key-value' },
      body: { ocrText: 'abc' },
      ip: '10.0.0.2',
    })
    expect(wrongKey.status).toBe(401)
    expect(wrongKey.body.code).toBe('unauthorized')
    expect(wrongKey.body.summary).toBe('记账失败：访问密钥无效')

    const empty = await callEndpoint({
      headers: { authorization: `Bearer ${ACCESS_KEY}` },
      body: { ocrText: '   ' },
      ip: '10.0.0.3',
    })
    expect(empty.status).toBe(400)
    expect(empty.body.code).toBe('invalid_input')
    expect(empty.body.summary).toContain('ocrText 不能为空')

    const wrongMethod = await callEndpoint({
      method: 'GET',
      headers: { authorization: `Bearer ${ACCESS_KEY}` },
      ip: '10.0.0.4',
    })
    expect(wrongMethod.status).toBe(405)
    expect(wrongMethod.headers.allow).toBe('POST')
    expect(wrongMethod.body.summary).toBe('记账失败：不支持的请求方法')
  })

  test('未预期错误的摘要只显示通用错误消息', async () => {
    mockSelect.mockReset().mockImplementationOnce(() => {
      throw new Error('模拟内部数据库错误')
    })

    const response = await callEndpoint({
      headers: { 'x-api-key': ACCESS_KEY },
      body: { ocrText: '订单详情 -49.90' },
    })

    expect(response.status).toBe(500)
    expect(response.body).toEqual({
      error: '服务器内部错误',
      code: 'internal_error',
      summary: '记账失败：服务器内部错误',
    })
    expect(mockInsert).not.toHaveBeenCalled()
  })
})
