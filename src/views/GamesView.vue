<script setup lang="ts">
/** 小游戏大厅页：基于配置注册表展示全部小游戏卡片；双人记账模式下自动绑定两位账簿成员，支持一键发起战书提醒与实时战绩。 */
import {
  ArrowLeft,
  BellRing,
  ChevronDown,
  Clock,
  Gamepad2,
  Play,
  Swords,
  Trash2,
  Trophy,
  Users,
  X,
} from '@lucide/vue'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { toast } from 'vue-sonner'
import type { GameDuelDto } from '@shared/contracts'
import type { GameDuelMode, MultiplayerGameSlug } from '@shared/domain'
import GameArtwork from '@/components/GameArtwork.vue'
import ReceiptFoot from '@/components/receipt/ReceiptFoot.vue'
import ReceiptPaper from '@/components/receipt/ReceiptPaper.vue'
import ReceiptRule from '@/components/receipt/ReceiptRule.vue'
import { Button } from '@/components/ui/button'
import {
  MINIGAMES,
  getAvailableMinigames,
  getMinigameBySlug,
  getMultiplayerMinigames,
  type MinigameConfig,
} from '@/config/games'
import {
  clearDuelHistory,
  decodeDuelChallenge,
  loadDuelHistory,
  loadDuelPlayers,
  saveDuelPlayers,
  summarizeDuelRecord,
  type DuelMatchRecord,
} from '@/lib/game-duel'
import { prefetchGameAssets, scheduleIdleGamePrefetch } from '@/lib/game-prefetch'
import { useGameDuelsStore } from '@/stores/game-duels'
import { useLedgerStore } from '@/stores/ledger'
import { useSessionStore } from '@/stores/session'

type HallFilter = 'all' | 'duel' | 'solo'

const props = defineProps<{ preparingEbike?: boolean }>()
const emit = defineEmits<{ prepareEbike: []; cancelPrepare: [] }>()
const session = useSessionStore()
const ledger = useLedgerStore()
const duels = useGameDuelsStore()
const router = useRouter()

const activeFilter = ref<HallFilter>('all')
const players = ref(loadDuelPlayers())
const duelHistory = ref<DuelMatchRecord[]>(loadDuelHistory())
const challengeInput = ref('')
const challengeError = ref<string | null>(null)
const selectedOpponentId = ref<string | null>(null)
const sendingSlug = ref<string | null>(null)
const respondingDuelId = ref<string | null>(null)

const availableCount = getAvailableMinigames().length
const multiplayerCount = getMultiplayerMinigames().length
const filters = [
  { id: 'all', label: '全部', count: availableCount },
  { id: 'duel', label: '双人对战', count: multiplayerCount },
  { id: 'solo', label: '单人休闲', count: MINIGAMES.filter(game => game.modes.includes('solo')).length },
] as const
const progress = new Map(MINIGAMES.map(game => [game.id, readProgressLabel(game)]))
const expandedGame = ref<string | null>(null)
const hasDuel = computed(() => Boolean(duels.incoming.length || duels.outgoing.length || duels.active.length))
const duelSummary = computed(() => summarizeDuelRecord(duelHistory.value))
const recentMatches = computed(() => duelHistory.value.slice(0, 5))

const currentMember = computed(() => duels.currentMember)
const opponentMembers = computed(() => duels.opponentMembers)

const selectedOpponent = computed(() => {
  const list = opponentMembers.value
  if (list.length === 0) return null
  return list.find((m) => m.id === selectedOpponentId.value) ?? list[0] ?? null
})

/** 已登录且账簿中至少有两位未归档成员时，启用「双人记账成员实时挑战」模式。 */
const isDualMemberReady = computed(
  () => session.authenticated && Boolean(currentMember.value) && Boolean(selectedOpponent.value),
)

const filteredGames = computed(() => {
  if (activeFilter.value === 'duel') {
    return MINIGAMES.filter((game) => game.supportsMultiplayer)
  }
  if (activeFilter.value === 'solo') {
    return MINIGAMES.filter((game) => game.modes.includes('solo'))
  }
  return MINIGAMES
})

const backTarget = computed(() => (session.authenticated ? { name: 'overview' } : { name: 'unlock' }))
const backLabel = computed(() => (session.authenticated ? '返回账簿' : '前往账簿'))

function readProgressLabel(game: MinigameConfig): string | null {
  if (!game.progressStorageKey) return null
  try {
    const raw = window.localStorage.getItem(game.progressStorageKey)
    if (!raw) return null
    const parsed = Number.parseInt(raw, 10)
    if (!Number.isFinite(parsed) || parsed <= 0) return null
    if (game.progressUnit === 'score') return `本机最高 ${parsed} 分`
    if (game.progressUnit === 'wins') return `本机 AI 连胜 ${parsed} 场`
    return `本机最高第 ${parsed} 关`
  } catch {
    return null
  }
}

function handleSavePlayers(): void {
  players.value = saveDuelPlayers(players.value)
}

function handleClearHistory(): void {
  clearDuelHistory()
  duelHistory.value = []
}

function handleSwitchDeviceMember(memberId: string): void {
  ledger.setDeviceMember(memberId)
  void duels.refresh(true)
}

function defaultDuelModeFor(_game: MinigameConfig): GameDuelMode {
  return 'duel-online'
}

function handleRequireDualMember(game: MinigameConfig): void {
  toast.info(`《${game.title}》双机实时联机需要双人账簿：请先在两台手机登录同一账簿并分别选择「我是谁」。`)
}

function liveScoreLabel(duel: GameDuelDto, side: 'challenger' | 'opponent'): string {
  const finalScore = side === 'challenger' ? duel.challengerScore : duel.opponentScore
  if (finalScore !== null) return `${finalScore}分`
  const live = side === 'challenger' ? duel.liveState?.challenger : duel.liveState?.opponent
  const score = duel.liveScores?.[side] ?? (side === 'opponent' ? duel.liveState?.challenger?.hockey?.p2Score : undefined) ?? live?.score
  if (score != null) return `${score}分`
  return '激战中'
}

async function handleSendChallenge(game: MinigameConfig): Promise<void> {
  const opp = selectedOpponent.value
  if (!opp || !isDualMemberReady.value || sendingSlug.value) return
  sendingSlug.value = game.slug
  try {
    const mode = defaultDuelModeFor(game)
    await duels.createChallenge({
      gameSlug: game.slug as MultiplayerGameSlug,
      mode,
      opponentMemberId: opp.id,
    })
    toast.success(`已向 ${opp.name} 发出《${game.title}》挑战提醒，对方应战后立即开始！`)
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '发起挑战失败，请稍后重试')
  } finally {
    sendingSlug.value = null
  }
}

async function handleAcceptInvite(duel: GameDuelDto): Promise<void> {
  if (respondingDuelId.value) return
  respondingDuelId.value = duel.id
  try {
    const accepted = await duels.acceptChallenge(duel.id)
    toast.success(`已应战！正在进入《${gameTitleOf(accepted.gameSlug)}》`)
    await router.push({
      name: 'game-play',
      params: { slug: accepted.gameSlug },
      query: { mode: accepted.mode, duelId: accepted.id },
    })
  } catch (err) {
    toast.error(err instanceof Error ? err.message : '应战失败，挑战可能已过期')
    void duels.refresh(true)
  } finally {
    respondingDuelId.value = null
  }
}

async function handleDeclineInvite(duel: GameDuelDto): Promise<void> {
  if (respondingDuelId.value) return
  respondingDuelId.value = duel.id
  try {
    await duels.declineChallenge(duel.id)
    toast.info(`已谢绝 ${duel.challengerName} 的挑战`)
  } finally {
    respondingDuelId.value = null
  }
}

async function handleCancelOutgoing(duel: GameDuelDto): Promise<void> {
  await duels.cancelChallenge(duel.id)
  toast.info('已取消该对战邀请')
}

function handleEnterActiveDuel(duel: GameDuelDto): void {
  void router.push({
    name: 'game-play',
    params: { slug: duel.gameSlug },
    query: { mode: duel.mode, duelId: duel.id },
  })
}

function handleAcceptChallenge(): void {
  challengeError.value = null
  const payload = decodeDuelChallenge(challengeInput.value)
  if (!payload) {
    challengeError.value = '挑战码格式无效，请粘贴完整的 SB1 挑战码或挑战链接。'
    return
  }
  const target = getMinigameBySlug(payload.slug)
  if (!target || !target.modes.includes('duel-seed')) {
    challengeError.value = '该挑战码对应的游戏暂未支持好友同种子 PK。'
    return
  }
  const tokenMatch = challengeInput.value.trim().match(/SB1\.[A-Za-z0-9_-]+/)
  const token = tokenMatch ? tokenMatch[0] : challengeInput.value.trim()
  void router.push({
    name: 'game-play',
    params: { slug: target.slug },
    query: { mode: 'duel-seed', challenge: token },
  })
}

function gameTitleOf(slug: string): string {
  return getMinigameBySlug(slug)?.title ?? slug
}

function formatWinnerText(match: DuelMatchRecord): string {
  if (match.winner === 'draw') return '平局'
  return `${match.winner === 'p1' ? match.p1Name : match.p2Name} 胜`
}

function formatServerWinnerText(duel: GameDuelDto): string {
  if (duel.isDraw || !duel.winnerName) return '平局'
  return `${duel.winnerName} 胜`
}

watch(
  () => session.authenticated,
  (authed) => {
    if (authed) {
      void ledger.ensure().then(() => duels.refresh(true))
    }
  },
  { immediate: true },
)

watch(activeFilter, (filter) => {
  if (filter === 'duel' && props.preparingEbike) {
    emit('cancelPrepare')
  }
})

function warmCard(slug: string) {
  if (props.preparingEbike && slug === 'ebike-parking-jam') return
  prefetchGameAssets(slug)
}

let cancelIdlePrefetch: (() => void) | undefined
onBeforeUnmount(() => cancelIdlePrefetch?.())
onMounted(() => {
  cancelIdlePrefetch = scheduleIdleGamePrefetch()
  if (session.status === 'unknown') {
    void session.refresh()
  }
})
</script>

<template>
  <div
    class="min-h-dvh px-[max(0.75rem,env(safe-area-inset-left),env(safe-area-inset-right))] pt-[calc(1rem+env(safe-area-inset-top))] pb-[calc(2rem+env(safe-area-inset-bottom))]"
  >
    <div class="mx-auto w-full max-w-[32rem] md:max-w-[54rem]">
      <h1 class="sr-only">小游戏大厅</h1>
      <header class="mb-3 flex items-center justify-between px-1">
        <RouterLink :to="backTarget" class="counter-ink inline-flex min-h-8 items-center gap-1 text-sm">
          <ArrowLeft :size="16" aria-hidden="true" />
          {{ backLabel }}
        </RouterLink>
        <span class="counter-ink font-mono text-xs tracking-widest">SHIBEI / ARCADE</span>
      </header>

      <ReceiptPaper>
        <div class="flex items-center gap-3">
          <span class="arcade-stamp" aria-hidden="true"><Gamepad2 :size="31" /></span>
          <div class="flex-1">
            <p class="text-[1.5rem] leading-tight font-bold tracking-wide text-ink">拾贝游乐厅</p>
            <p class="mt-1 text-xs text-ink-soft">{{ availableCount }} 款游戏 · {{ multiplayerCount }} 款支持双机对战</p>
          </div>
          <span class="ticket-code" aria-hidden="true"></span>
        </div>
        <div class="my-3"><ReceiptRule variant="perf" /></div>
        <div class="grid grid-cols-3 gap-1 rounded-xl bg-paper-sunk p-1" role="tablist" aria-label="游戏模式筛选">
          <button
            v-for="filter in filters"
            :key="filter.id"
            type="button"
            role="tab"
            :aria-selected="activeFilter === filter.id"
            class="min-h-10 rounded-lg text-[0.8125rem] font-medium transition-colors aria-selected:bg-ink aria-selected:text-paper"
            :class="activeFilter === filter.id ? '' : 'text-ink-soft hover:text-ink'"
            @click="activeFilter = filter.id"
          >
            {{ filter.label }} <span class="ml-0.5 font-mono text-xs">{{ filter.count }}</span>
          </button>
        </div>
        <details class="group mt-2" :open="hasDuel" data-duel-console>
          <summary class="flex min-h-10 cursor-pointer list-none items-center gap-2 text-[0.8125rem] text-ink">
            <Users :size="16" aria-hidden="true" />
            <span class="font-semibold">{{ isDualMemberReady ? '双人记账成员对战台' : '双人对战台' }}</span>
            <span class="ml-auto text-xs text-ink-soft">
              {{ hasDuel ? '查看对局' : '挑战码 · 战绩' }}
            </span>
            <ChevronDown :size="15" class="group-open:rotate-180" aria-hidden="true" />
          </summary>

          <!-- 模式 A：已登录双人记账模式 -> 直接绑定账簿两位成员 -->
          <template v-if="isDualMemberReady && currentMember && selectedOpponent">
            <div class="mt-3 space-y-2.5" data-dual-member-matchup>
              <div class="flex flex-wrap items-center justify-between gap-2 border border-rule bg-paper-sunk px-3 py-2.5">
                <div class="min-w-0">
                  <p class="machine">对战双方（来自双人账簿成员）</p>
                  <p class="mt-1 font-mono text-[0.9375rem] font-semibold text-ink">
                    {{ currentMember.name }}（本机） <span class="mx-1 text-ink-faint">VS</span> {{ selectedOpponent.name }}
                  </p>
                </div>
                <div class="flex flex-wrap gap-1" role="group" aria-label="切换本机记账成员">
                  <button
                    v-for="member in ledger.activeMembers"
                    :key="member.id"
                    type="button"
                    class="border px-2 py-0.5 font-mono text-[0.6875rem] transition-colors"
                    :class="
                      member.id === currentMember.id
                        ? 'border-ink bg-ink text-paper'
                        : 'border-rule bg-paper text-ink-soft hover:text-ink'
                    "
                    @click="handleSwitchDeviceMember(member.id)"
                  >
                    我是{{ member.name }}
                  </button>
                </div>
              </div>

              <!-- 多于两位成员时允许点选对手 -->
              <div v-if="opponentMembers.length > 1" class="flex flex-wrap items-center gap-1.5">
                <span class="machine">挑战对手：</span>
                <button
                  v-for="opp in opponentMembers"
                  :key="opp.id"
                  type="button"
                  class="border px-2 py-0.5 font-mono text-[0.75rem]"
                  :class="
                    opp.id === selectedOpponent.id
                      ? 'border-ink bg-ink text-paper'
                      : 'border-rule bg-paper-sunk text-ink-soft'
                  "
                  @click="selectedOpponentId = opp.id"
                >
                  {{ opp.name }}
                </button>
              </div>

              <!-- 收到的待应战战书 -->
              <div
                v-for="invite in duels.incoming"
                :key="invite.id"
                class="border-2 border-ink bg-paper p-3"
                data-incoming-duel
              >
                <div class="flex items-center gap-1.5 font-mono text-[0.8125rem] font-semibold text-ink">
                  <BellRing :size="14" aria-hidden="true" />
                  <span>{{ invite.challengerName }} 向你发起《{{ gameTitleOf(invite.gameSlug) }}》挑战！</span>
                </div>
                <div class="mt-2.5 flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    class="flex-1"
                    :disabled="respondingDuelId === invite.id"
                    @click="handleAcceptInvite(invite)"
                  >
                    <Swords :size="13" aria-hidden="true" />
                    <span>立即应战 · 开始</span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    :disabled="respondingDuelId === invite.id"
                    @click="handleDeclineInvite(invite)"
                  >
                    谢绝
                  </Button>
                </div>
              </div>

              <!-- 已发出、等待对方弹窗应战的挑战 -->
              <div
                v-for="wait in duels.outgoing"
                :key="wait.id"
                class="flex items-center justify-between gap-2 border border-ink bg-paper-sunk px-3 py-2.5"
                data-outgoing-duel
              >
                <div class="min-w-0 flex-1">
                  <p class="flex items-center gap-1.5 font-mono text-[0.8125rem] font-medium text-ink">
                    <Clock :size="13" class="shrink-0" aria-hidden="true" />
                    <span class="truncate">等待 {{ wait.opponentName }} 应战《{{ gameTitleOf(wait.gameSlug) }}》…</span>
                  </p>
                  <p class="machine mt-0.5">对方手机已弹出战书提醒，应战后双方将在各自手机自动开局</p>
                </div>
                <button
                  type="button"
                  class="inline-flex shrink-0 items-center gap-0.5 border border-rule bg-paper px-2 py-1 font-mono text-[0.6875rem] text-ink-soft hover:text-ink"
                  aria-label="取消挑战"
                  @click="handleCancelOutgoing(wait)"
                >
                  <X :size="11" aria-hidden="true" />
                  取消
                </button>
              </div>

              <!-- 已应战、正在进行中的双人对战 -->
              <div
                v-for="ongoing in duels.active"
                :key="ongoing.id"
                class="flex items-center justify-between gap-2 border border-rule bg-paper px-3 py-2"
                data-active-duel
              >
                <div class="min-w-0 flex-1">
                  <p class="font-mono text-[0.8125rem] font-medium text-ink">
                    进行中：《{{ gameTitleOf(ongoing.gameSlug) }}》
                  </p>
                  <p class="machine mt-0.5">
                    {{ ongoing.challengerName }}({{ liveScoreLabel(ongoing, 'challenger') }}) VS
                    {{ ongoing.opponentName }}({{ liveScoreLabel(ongoing, 'opponent') }})
                  </p>
                </div>
                <Button type="button" size="sm" @click="handleEnterActiveDuel(ongoing)">
                  进入对战
                </Button>
              </div>

              <!-- 服务端同步的双人成员总战绩 -->
              <div
                v-if="duels.history.length > 0"
                class="border border-rule-soft bg-paper-sunk px-3 py-2.5"
                data-server-duel-scoreboard
              >
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <span class="inline-flex items-center gap-1 font-mono text-[0.75rem] font-medium text-ink">
                    <Trophy :size="13" aria-hidden="true" />
                    成员战绩：
                    <template v-for="(item, idx) in duels.scoreboard" :key="item.memberId">
                      <span v-if="idx > 0" class="mx-1 text-ink-faint">:</span>
                      <span>{{ item.memberName }} {{ item.wins }}胜</span>
                    </template>
                    <template v-if="duels.draws > 0">（平 {{ duels.draws }}）</template>
                  </span>
                </div>
                <ul class="mt-2 space-y-1 border-t border-rule-soft pt-2">
                  <li
                    v-for="item in duels.history.slice(0, 5)"
                    :key="item.id"
                    class="flex items-center justify-between gap-2 font-mono text-[0.75rem] text-ink-soft"
                  >
                    <span class="min-w-0 truncate">
                      {{ gameTitleOf(item.gameSlug) }} · {{ item.challengerName }} {{ item.challengerScore ?? 0 }}:{{ item.opponentScore ?? 0 }} {{ item.opponentName }}
                    </span>
                    <span class="shrink-0 text-ink">{{ formatServerWinnerText(item) }}</span>
                  </li>
                </ul>
              </div>
            </div>
          </template>

          <!-- 模式 B：未登录游客或单人账簿 -> 保留本机双人昵称 + 挑战码模式 -->
          <template v-else>
            <div class="mt-3 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
              <label class="block">
                <span class="machine block">1P 昵称</span>
                <input
                  v-model="players.p1"
                  type="text"
                  maxlength="12"
                  aria-label="1P 昵称"
                  class="mt-1 w-full border border-rule bg-paper-sunk px-2 py-1.5 font-mono text-[0.8125rem] text-ink outline-none focus:border-ink"
                  placeholder="红方"
                  @change="handleSavePlayers"
                  @blur="handleSavePlayers"
                />
              </label>
              <span class="mt-4 font-mono text-[0.75rem] font-semibold text-ink-faint">VS</span>
              <label class="block">
                <span class="machine block">2P 昵称</span>
                <input
                  v-model="players.p2"
                  type="text"
                  maxlength="12"
                  aria-label="2P 昵称"
                  class="mt-1 w-full border border-rule bg-paper-sunk px-2 py-1.5 font-mono text-[0.8125rem] text-ink outline-none focus:border-ink"
                  placeholder="蓝方"
                  @change="handleSavePlayers"
                  @blur="handleSavePlayers"
                />
              </label>
            </div>
          </template>

          <!-- 本机双人战绩总比分（游客模式或离线补充） -->
          <div
            v-if="!isDualMemberReady && duelSummary.total > 0"
            class="mt-3 border border-rule-soft bg-paper-sunk px-3 py-2.5"
            data-duel-scoreboard
          >
            <div class="flex items-center justify-between gap-2">
              <span class="inline-flex items-center gap-1 font-mono text-[0.75rem] font-medium text-ink">
                <Trophy :size="13" aria-hidden="true" />
                总战绩 {{ duelSummary.p1Wins }} : {{ duelSummary.p2Wins }}
                <template v-if="duelSummary.draws > 0">（平 {{ duelSummary.draws }}）</template>
              </span>
              <button
                type="button"
                class="inline-flex items-center gap-1 font-mono text-[0.6875rem] text-ink-soft transition-colors hover:text-ink"
                aria-label="清空对战记录"
                @click="handleClearHistory"
              >
                <Trash2 :size="12" aria-hidden="true" />
                清空
              </button>
            </div>
            <ul class="mt-2 space-y-1 border-t border-rule-soft pt-2">
              <li
                v-for="match in recentMatches"
                :key="match.id"
                class="flex items-center justify-between gap-2 font-mono text-[0.75rem] text-ink-soft"
              >
                <span class="min-w-0 truncate">
                  {{ match.gameTitle }} · {{ match.p1Name }} {{ match.p1Score }}:{{ match.p2Score }} {{ match.p2Name }}
                </span>
                <span class="shrink-0 text-ink">{{ formatWinnerText(match) }}</span>
              </li>
            </ul>
          </div>

          <!-- 粘贴好友挑战码 -->
          <div class="mt-3 border-t border-rule-soft pt-3">
            <label for="duel-challenge-input" class="machine block">好友挑战码 / 战书链接</label>
            <div class="mt-1.5 flex gap-2">
              <input
                id="duel-challenge-input"
                v-model="challengeInput"
                type="text"
                class="min-w-0 flex-1 border border-rule bg-paper-sunk px-2.5 py-1.5 font-mono text-[0.75rem] text-ink outline-none focus:border-ink"
                placeholder="粘贴 SB1.xxx 挑战码或分享链接"
                @keyup.enter="handleAcceptChallenge"
              />
              <Button type="button" size="sm" variant="outline" @click="handleAcceptChallenge">
                应战
              </Button>
            </div>
            <p v-if="challengeError" class="alert mt-1.5 text-[0.75rem]" role="alert">
              {{ challengeError }}
            </p>
          </div>
        </details>
      </ReceiptPaper>

      <div class="mt-5 grid items-start gap-4 md:grid-cols-2" data-minigame-list>
        <article
          v-for="game in filteredGames"
          :key="game.id"
          class="game-card"
          data-minigame-card
          @pointerenter="warmCard(game.slug)"
          @focusin="warmCard(game.slug)"
        >
          <div class="flex items-center gap-3">
            <GameArtwork :slug="game.slug" class="game-art" />
            <div class="min-w-0 flex-1">
              <div class="flex items-start justify-between gap-1">
                <h2 class="text-base leading-snug font-bold text-ink">{{ game.title }}</h2>
                <button
                  type="button"
                  class="-mt-1 -mr-1 inline-flex min-h-8 shrink-0 items-center p-1 text-xs text-ink-soft hover:text-ink"
                  :aria-expanded="expandedGame === game.id"
                  :aria-label="`${game.title}玩法`"
                  @click="expandedGame = expandedGame === game.id ? null : game.id"
                >
                  玩法
                  <ChevronDown :size="13" :class="{ 'rotate-180': expandedGame === game.id }" aria-hidden="true" />
                </button>
              </div>
              <p class="text-xs leading-relaxed text-ink-soft">{{ progress.get(game.id) ?? game.subtitle }}</p>
              <div v-if="game.status === 'available'" class="mt-2 flex gap-2">
                <Button
                  as-child
                  :class="game.supportsMultiplayer ? 'h-10 shrink-0 gap-1.5 rounded-lg px-3 text-[0.8125rem]' : 'h-10 flex-1 gap-1.5 rounded-lg px-2 text-[0.8125rem]'"
                >
                  <RouterLink :to="{ name: 'game-play', params: { slug: game.slug } }">
                    <Play :size="14" fill="currentColor" aria-hidden="true" />
                    {{ game.supportsMultiplayer ? '单人' : '开始游玩' }}
                  </RouterLink>
                </Button>
                <Button
                  v-if="game.supportsMultiplayer && isDualMemberReady && selectedOpponent"
                  type="button"
                  variant="outline"
                  class="h-10 min-w-0 flex-1 gap-1.5 rounded-lg px-2.5 text-[0.8125rem]"
                  :disabled="sendingSlug === game.slug"
                  data-challenge-member-btn
                  @click="handleSendChallenge(game)"
                >
                  <Swords :size="15" class="shrink-0" aria-hidden="true" />
                  <span class="truncate">{{ sendingSlug === game.slug ? '发送战书…' : `向 ${selectedOpponent.name} 发起挑战` }}</span>
                </Button>
                <Button
                  v-else-if="game.supportsMultiplayer && game.modes.includes('duel-seed')"
                  as-child
                  variant="outline"
                  class="h-10 min-w-0 flex-1 gap-1.5 rounded-lg px-2 text-[0.8125rem]"
                >
                  <RouterLink :to="{ name: 'game-play', params: { slug: game.slug }, query: { mode: 'duel-seed' } }">
                    <Swords :size="15" class="shrink-0" aria-hidden="true" />
                    <span class="truncate">双机挑战码</span>
                  </RouterLink>
                </Button>
                <Button
                  v-else-if="game.supportsMultiplayer"
                  type="button"
                  variant="outline"
                  class="h-10 min-w-0 flex-1 gap-1.5 rounded-lg px-2 text-[0.8125rem]"
                  @click="handleRequireDualMember(game)"
                >
                  <Swords :size="15" class="shrink-0" aria-hidden="true" />
                  <span class="truncate">双机联机</span>
                </Button>
              </div>
              <Button v-else class="mt-2 w-full" disabled>即将上线</Button>
            </div>
          </div>
          <div v-if="expandedGame === game.id" class="mt-3 space-y-2 border-t border-dashed border-rule pt-3 text-[0.8125rem] leading-relaxed text-ink-soft">
            <p class="text-ink">{{ game.description }}</p>
            <p>{{ game.controlsHint }}</p>
            <p v-if="game.duelDescription">{{ game.duelDescription }}</p>
          </div>
        </article>
      </div>
      <div class="mt-5">
        <ReceiptPaper>
          <ReceiptFoot code="SHIBEI-ARCADE" greeting="更多小游戏敬请期待" />
        </ReceiptPaper>
      </div>
    </div>
  </div>
</template>

<style scoped>
.arcade-stamp {
  display: grid;
  place-items: center;
  width: 3rem;
  height: 3rem;
  transform: rotate(-9deg);
  color: #24263e;
  background: #ffd563;
  border: 2px solid currentColor;
  border-radius: 30%;
  box-shadow: 0 3px currentColor;
}

.ticket-code {
  width: 17%;
  height: 2rem;
  background: repeating-linear-gradient(to right, var(--ink) 0 2px, transparent 2px 5px, var(--ink) 5px 6px, transparent 6px 8px, var(--ink) 8px 12px, transparent 12px 14px);
}

.game-card {
  min-width: 0;
  padding: 0.875rem;
  border: 1px solid var(--rule-soft);
  border-radius: 1rem;
  background: var(--paper);
  box-shadow: 0 3px 0 var(--rule), 0 6px 14px rgb(0 0 0 / 0.06);
}

.game-art {
  flex: none;
  width: clamp(4.25rem, 22vw, 6.25rem);
  border-radius: 22%;
}

@media (max-width: 359px) {
  .ticket-code { display: none; }
  .game-card { padding: 0.625rem; }
  .game-art { width: 3.5rem; }
  h2 { font-size: 0.875rem; }
}
</style>
