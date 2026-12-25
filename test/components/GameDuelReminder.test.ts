// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createMemoryHistory, createRouter } from 'vue-router'
import type { GameDuelDto, GameDuelsResponse } from '@shared/contracts'
import GameDuelReminder from '@/components/GameDuelReminder.vue'
import { api } from '@/lib/api'
import { useGameDuelsStore } from '@/stores/game-duels'
import { useLedgerStore } from '@/stores/ledger'
import { useSessionStore } from '@/stores/session'
import GamesView from '@/views/GamesView.vue'

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return {
    ...actual,
    api: {
      get: vi.fn(),
      post: vi.fn(),
      patch: vi.fn(),
      delete: vi.fn(),
    },
  }
})

const MEMBER_A = '11111111-1111-4111-8111-111111111111'
const MEMBER_B = '22222222-2222-4222-8222-222222222222'
const DUEL_ID = '33333333-3333-4333-8333-333333333333'

const SAMPLE_DUEL: GameDuelDto = {
  id: DUEL_ID,
  gameSlug: 'fruit-merge',
  mode: 'duel-online',
  status: 'pending',
  seed: 654321,
  challengerMemberId: MEMBER_A,
  challengerName: '阿明',
  opponentMemberId: MEMBER_B,
  opponentName: '小红',
  challengerScore: null,
  opponentScore: null,
  winnerMemberId: null,
  winnerName: null,
  isDraw: false,
  liveState: null,
  expiresAt: new Date(Date.now() + 600_000).toISOString(),
  acceptedAt: null,
  completedAt: null,
  createdAt: new Date().toISOString(),
}

function makeRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'overview', component: { template: '<div>overview</div>' } },
      { path: '/unlock', name: 'unlock', component: { template: '<div>unlock</div>' } },
      { path: '/games', name: 'games', component: GamesView },
      { path: '/games/:slug', name: 'game-play', component: { template: '<div>playing</div>' } },
    ],
  })
}

function seedDualMembers(deviceMemberId: string) {
  const session = useSessionStore()
  session.status = 'authenticated'

  const ledger = useLedgerStore()
  ledger.members = [
    { id: MEMBER_A, name: '阿明', sortOrder: 0, archived: false, transactionCount: 5 },
    { id: MEMBER_B, name: '小红', sortOrder: 1, archived: false, transactionCount: 3 },
  ]
  ledger.setDeviceMember(deviceMemberId)
  vi.spyOn(ledger, 'ensure').mockResolvedValue(undefined)
}

function emptyDuelsResponse(overrides: Partial<GameDuelsResponse> = {}): GameDuelsResponse {
  return {
    incoming: [],
    outgoing: [],
    active: [],
    history: [],
    scoreboard: [
      { memberId: MEMBER_A, memberName: '阿明', wins: 0 },
      { memberId: MEMBER_B, memberName: '小红', wins: 0 },
    ],
    draws: 0,
    ...overrides,
  }
}

describe('双人记账成员对战：绑定成员、弹窗提醒与应战直达开局', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    window.localStorage.clear()
    vi.clearAllMocks()
  })

  afterEach(() => {
    useGameDuelsStore().reset()
    document.body.innerHTML = ''
  })

  test('双人记账模式下，大厅自动绑定两位记账成员，并可向另一位成员发起挑战', async () => {
    seedDualMembers(MEMBER_A)
    vi.mocked(api.get).mockResolvedValue(emptyDuelsResponse())
    vi.mocked(api.post).mockResolvedValue({ duel: SAMPLE_DUEL })

    const router = makeRouter()
    await router.push('/games')
    await router.isReady()

    const wrapper = mount(GamesView, {
      global: { plugins: [router] },
    })
    await flushPromises()

    expect(wrapper.text()).toContain('双人记账成员对战台')
    expect(wrapper.text()).toContain('阿明（本机）')
    expect(wrapper.text()).toContain('小红')
    expect(wrapper.text()).toContain('向 小红 发起挑战')

    const challengeBtn = wrapper.find('[data-challenge-member-btn]')
    expect(challengeBtn.exists()).toBe(true)
    await challengeBtn.trigger('click')
    await flushPromises()

    expect(api.post).toHaveBeenCalledWith('/api/game-duels', {
      gameSlug: 'fruit-merge',
      mode: 'duel-online',
      challengerMemberId: MEMBER_A,
      opponentMemberId: MEMBER_B,
    })
    expect(wrapper.text()).toContain('等待 小红 应战')
    wrapper.unmount()
  })

  test('被挑战成员在任意页面收到弹窗提醒，点击应战后立即跳转进入对应对战局', async () => {
    seedDualMembers(MEMBER_B)
    vi.mocked(api.get).mockResolvedValue(emptyDuelsResponse({ incoming: [SAMPLE_DUEL] }))
    vi.mocked(api.patch).mockResolvedValue({
      duel: { ...SAMPLE_DUEL, status: 'accepted', acceptedAt: new Date().toISOString() },
    })

    const router = makeRouter()
    await router.push('/')
    await router.isReady()

    const wrapper = mount(GameDuelReminder, {
      global: { plugins: [router] },
      attachTo: document.body,
    })
    await flushPromises()

    const dialog = document.body.querySelector('[data-duel-reminder]')
    expect(dialog).not.toBeNull()
    expect(dialog?.textContent).toContain('阿明 向你发起挑战！')
    expect(dialog?.textContent).toContain('合成大西瓜 · 爆爽版')

    const acceptBtn = document.body.querySelector<HTMLButtonElement>('[data-duel-accept]')
    expect(acceptBtn).not.toBeNull()
    acceptBtn!.click()
    await flushPromises()

    expect(api.patch).toHaveBeenCalledWith(`/api/game-duels/${DUEL_ID}`, {
      action: 'accept',
      memberId: MEMBER_B,
    })
    expect(router.currentRoute.value.name).toBe('game-play')
    expect(router.currentRoute.value.params.slug).toBe('fruit-merge')
    expect(router.currentRoute.value.query.duelId).toBe(DUEL_ID)
    expect(router.currentRoute.value.query.mode).toBe('duel-online')

    wrapper.unmount()
  })

  test('对方应战后，发起挑战的成员端同步检测到状态变化并自动直接进入对战', async () => {
    seedDualMembers(MEMBER_A)
    vi.mocked(api.get)
      .mockResolvedValueOnce(emptyDuelsResponse({ outgoing: [SAMPLE_DUEL] }))
      .mockResolvedValueOnce(
        emptyDuelsResponse({
          active: [{ ...SAMPLE_DUEL, status: 'accepted', acceptedAt: new Date().toISOString() }],
        }),
      )

    const router = makeRouter()
    await router.push('/games')
    await router.isReady()

    const wrapper = mount(GameDuelReminder, {
      global: { plugins: [router] },
      attachTo: document.body,
    })
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('games')

    // 模拟下一次同步拉取到对方已应战
    await useGameDuelsStore().refresh(true)
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('game-play')
    expect(router.currentRoute.value.params.slug).toBe('fruit-merge')
    expect(router.currentRoute.value.query.duelId).toBe(DUEL_ID)

    wrapper.unmount()
  })

  test('点击右上角稍后处理可收起为悬浮战书角标，再点角标重新展开且不会误拒战书', async () => {
    seedDualMembers(MEMBER_B)
    vi.mocked(api.get).mockResolvedValue(emptyDuelsResponse({ incoming: [SAMPLE_DUEL] }))

    const router = makeRouter()
    await router.push('/')
    await router.isReady()

    const wrapper = mount(GameDuelReminder, {
      global: { plugins: [router] },
      attachTo: document.body,
    })
    await flushPromises()

    const snoozeBtn = document.body.querySelector<HTMLButtonElement>('[data-duel-snooze]')
    expect(snoozeBtn).not.toBeNull()
    snoozeBtn!.click()
    await flushPromises()

    expect(api.patch).not.toHaveBeenCalled()
    expect(document.body.querySelector('[data-duel-reminder]')).toBeNull()
    const pill = document.body.querySelector<HTMLButtonElement>('[data-duel-minimized-pill]')
    expect(pill).not.toBeNull()
    expect(pill?.textContent).toContain('阿明 的战书')

    pill!.click()
    await flushPromises()
    expect(document.body.querySelector('[data-duel-reminder]')).not.toBeNull()

    wrapper.unmount()
  })
})
