<script setup lang="ts">
/** 小游戏大厅页：基于配置注册表展示全部小游戏卡片、双人对战战绩与好友挑战码入口，无需登录即可试玩。 */
import { ArrowLeft, Gamepad2, Play, Sparkles, Swords, Trash2, Trophy, Users } from '@lucide/vue'
import { computed, ref } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import ReceiptFoot from '@/components/receipt/ReceiptFoot.vue'
import ReceiptHead from '@/components/receipt/ReceiptHead.vue'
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
import { useSessionStore } from '@/stores/session'

type HallFilter = 'all' | 'duel' | 'solo'

const session = useSessionStore()
const router = useRouter()

const activeFilter = ref<HallFilter>('all')
const players = ref(loadDuelPlayers())
const duelHistory = ref<DuelMatchRecord[]>(loadDuelHistory())
const challengeInput = ref('')
const challengeError = ref<string | null>(null)

const availableCount = computed(() => getAvailableMinigames().length)
const multiplayerCount = computed(() => getMultiplayerMinigames().length)
const duelSummary = computed(() => summarizeDuelRecord(duelHistory.value))
const recentMatches = computed(() => duelHistory.value.slice(0, 5))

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

function formatWinnerText(match: DuelMatchRecord): string {
  if (match.winner === 'draw') return '平局'
  return `${match.winner === 'p1' ? match.p1Name : match.p2Name} 胜`
}
</script>

<template>
  <div
    class="min-h-dvh px-[max(0.75rem,env(safe-area-inset-left),env(safe-area-inset-right))] pt-[calc(1rem+env(safe-area-inset-top))] pb-[calc(2rem+env(safe-area-inset-bottom))]"
  >
    <div class="mx-auto w-full max-w-[25rem] sm:max-w-[34rem]">
      <header class="mb-3 flex items-center justify-between gap-3 px-2">
        <RouterLink
          :to="backTarget"
          class="counter-ink flex min-h-8 items-center gap-1.5 text-[0.8125rem] text-ink-soft transition-colors hover:text-ink"
        >
          <ArrowLeft :size="15" :stroke-width="2" aria-hidden="true" />
          <span>{{ backLabel }}</span>
        </RouterLink>
        <h1 class="counter-ink font-mono text-[0.9375rem] leading-none font-medium tracking-[0.06em] text-ink">
          小游戏
        </h1>
      </header>

      <div class="space-y-6">
        <!-- 大厅导览小票 -->
        <ReceiptPaper>
          <ReceiptHead
            title="拾贝游乐厅"
            subtitle="记账间隙 · 单人摸鱼 & 双人对战"
            code="ARCADE NO.02"
            align="between"
          />

          <div class="mt-3">
            <ReceiptRule variant="perf" />
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 pt-3">
            <span class="inline-flex items-center gap-1.5 text-[0.8125rem] text-ink-soft">
              <Gamepad2 :size="15" :stroke-width="1.75" aria-hidden="true" />
              已上线 {{ availableCount }} 款 · {{ multiplayerCount }} 款支持双人对战
            </span>
            <span class="machine">本地存档</span>
          </div>

          <!-- 模式筛选切换 -->
          <div class="mt-3 grid grid-cols-3 gap-1.5" role="tablist" aria-label="游戏模式筛选">
            <button
              type="button"
              role="tab"
              :aria-selected="activeFilter === 'all'"
              class="min-h-8 border px-2 font-mono text-[0.75rem] transition-colors"
              :class="
                activeFilter === 'all'
                  ? 'border-ink bg-ink text-paper'
                  : 'border-rule bg-paper-sunk text-ink-soft hover:text-ink'
              "
              @click="activeFilter = 'all'"
            >
              全部 ({{ availableCount }})
            </button>
            <button
              type="button"
              role="tab"
              :aria-selected="activeFilter === 'duel'"
              class="inline-flex min-h-8 items-center justify-center gap-1 border px-2 font-mono text-[0.75rem] transition-colors"
              :class="
                activeFilter === 'duel'
                  ? 'border-ink bg-ink text-paper'
                  : 'border-rule bg-paper-sunk text-ink-soft hover:text-ink'
              "
              @click="activeFilter = 'duel'"
            >
              <Swords :size="12" aria-hidden="true" />
              双人对战 ({{ multiplayerCount }})
            </button>
            <button
              type="button"
              role="tab"
              :aria-selected="activeFilter === 'solo'"
              class="min-h-8 border px-2 font-mono text-[0.75rem] transition-colors"
              :class="
                activeFilter === 'solo'
                  ? 'border-ink bg-ink text-paper'
                  : 'border-rule bg-paper-sunk text-ink-soft hover:text-ink'
              "
              @click="activeFilter = 'solo'"
            >
              单人休闲 ({{ availableCount }})
            </button>
          </div>
        </ReceiptPaper>

        <!-- 双人对战控制台与战绩小票 -->
        <ReceiptPaper data-duel-console>
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-center gap-1.5">
              <Users :size="15" :stroke-width="1.8" class="text-ink" aria-hidden="true" />
              <h2 class="font-mono text-[0.9375rem] font-medium text-ink">双人对战台</h2>
            </div>
            <span class="machine">同屏面对面 / 同种子 PK</span>
          </div>

          <div class="mt-3">
            <ReceiptRule variant="perf" />
          </div>

          <!-- 1P / 2P 昵称设定 -->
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

          <!-- 本机双人战绩总比分 -->
          <div
            v-if="duelSummary.total > 0"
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
        </ReceiptPaper>

        <!-- 游戏列表卡片（由配置注册表驱动） -->
        <div class="space-y-6" data-minigame-list>
          <ReceiptPaper v-for="(game, index) in filteredGames" :key="game.id" data-minigame-card>
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0 flex-1">
                <p class="machine">NO.{{ String(index + 1).padStart(2, '0') }} · {{ game.version }}</p>
                <h2 class="mt-1 font-mono text-[1.0625rem] leading-snug font-medium text-ink">
                  {{ game.title }}
                </h2>
                <p class="mt-0.5 text-[0.8125rem] text-ink-soft">{{ game.subtitle }}</p>
              </div>
              <div class="flex shrink-0 flex-col items-end gap-1">
                <span
                  class="border px-1.5 py-0.5 font-mono text-[0.6875rem] leading-none"
                  :class="
                    game.status === 'available'
                      ? 'border-ink bg-ink text-paper'
                      : 'border-rule text-ink-faint'
                  "
                >
                  {{ game.status === 'available' ? '可游玩' : '筹备中' }}
                </span>
                <span
                  v-if="game.supportsMultiplayer"
                  class="inline-flex items-center gap-0.5 border border-ink px-1.5 py-0.5 font-mono text-[0.6875rem] leading-none text-ink"
                >
                  <Swords :size="10" aria-hidden="true" />
                  2P 对战
                </span>
              </div>
            </div>

            <div class="mt-3 flex flex-wrap gap-1.5">
              <span
                v-for="tag in game.tags"
                :key="tag"
                class="border border-rule-soft bg-paper-sunk px-2 py-0.5 font-mono text-[0.6875rem] text-ink-soft"
              >
                {{ tag }}
              </span>
              <span
                v-if="readProgressLabel(game) !== null"
                class="border border-rule px-2 py-0.5 font-mono text-[0.6875rem] text-ink"
              >
                {{ readProgressLabel(game) }}
              </span>
            </div>

            <div class="mt-3">
              <ReceiptRule variant="solid" />
            </div>

            <p class="pt-3 text-[0.875rem] leading-relaxed text-ink">
              {{ game.description }}
            </p>
            <p class="machine mt-2 leading-relaxed">
              玩法：{{ game.controlsHint }}
            </p>
            <p v-if="game.duelDescription" class="mt-1.5 text-[0.75rem] leading-relaxed text-ink-soft">
              双人：{{ game.duelDescription }}
            </p>

            <div class="mt-4">
              <template v-if="game.status === 'available'">
                <div v-if="game.supportsMultiplayer" class="grid grid-cols-2 gap-2">
                  <Button as-child size="lg" variant="outline" class="w-full">
                    <RouterLink :to="{ name: 'game-play', params: { slug: game.slug } }">
                      <Play :size="15" :stroke-width="2" aria-hidden="true" />
                      <span>单人游玩</span>
                    </RouterLink>
                  </Button>
                  <Button as-child size="lg" class="w-full">
                    <RouterLink
                      :to="{
                        name: 'game-play',
                        params: { slug: game.slug },
                        query: { mode: 'duel-local' },
                      }"
                    >
                      <Swords :size="15" :stroke-width="2" aria-hidden="true" />
                      <span>双人对战</span>
                    </RouterLink>
                  </Button>
                </div>
                <Button v-else as-child size="lg" class="w-full">
                  <RouterLink :to="{ name: 'game-play', params: { slug: game.slug } }">
                    <Play :size="15" :stroke-width="2" aria-hidden="true" />
                    <span>开始游玩</span>
                  </RouterLink>
                </Button>
              </template>
              <Button v-else size="lg" variant="outline" class="w-full" disabled>
                即将上线
              </Button>
            </div>
          </ReceiptPaper>
        </div>

        <!-- 预留扩展位 -->
        <ReceiptPaper>
          <div class="flex items-start gap-2.5">
            <Sparkles :size="16" :stroke-width="1.75" class="mt-0.5 shrink-0 text-ink-faint" aria-hidden="true" />
            <div class="min-w-0 flex-1">
              <h2 class="font-mono text-[0.9375rem] font-medium text-ink">更多小游戏敬请期待</h2>
              <p class="mt-1 text-[0.8125rem] leading-relaxed text-ink-soft">
                后续将持续上架轻量休闲与双人派对小游戏，所有游戏均独立沙箱运行，不影响主站记账与离线数据。
              </p>
            </div>
          </div>

          <div class="pt-4">
            <ReceiptFoot
              code="SHIBEI-ARCADE"
              greeting="劳逸结合，理性消费"
              :lines="['游戏进度与双人战绩仅保存在当前浏览器本地', '支持手机面对面双人搓屏与桌面端双键盘对战']"
            />
          </div>
        </ReceiptPaper>
      </div>
    </div>
  </div>
</template>
