<script setup lang="ts">
/** 小游戏大厅页：基于配置注册表展示全部小游戏卡片，无需登录即可试玩。 */
import { ArrowLeft, Gamepad2, Play, Sparkles } from '@lucide/vue'
import { computed, onMounted } from 'vue'
import { RouterLink } from 'vue-router'
import ReceiptFoot from '@/components/receipt/ReceiptFoot.vue'
import ReceiptHead from '@/components/receipt/ReceiptHead.vue'
import ReceiptPaper from '@/components/receipt/ReceiptPaper.vue'
import ReceiptRule from '@/components/receipt/ReceiptRule.vue'
import { Button } from '@/components/ui/button'
import { MINIGAMES, getAvailableMinigames, type MinigameConfig } from '@/config/games'
import { useSessionStore } from '@/stores/session'

const session = useSessionStore()

const availableCount = computed(() => getAvailableMinigames().length)
const backTarget = computed(() => (session.authenticated ? { name: 'overview' } : { name: 'unlock' }))
const backLabel = computed(() => (session.authenticated ? '返回账簿' : '前往账簿'))

let prefetchedGames = false

/** 进入大厅后空闲预取小游戏核心脚本（如 three.min.js），点「开始游玩」时直接命中浏览器缓存。 */
function scheduleGamePrefetch(): void {
  if (prefetchedGames || typeof document === 'undefined') return
  prefetchedGames = true
  const urls = [
    '/games-static/ebike-parking-jam/index.html',
    '/games-static/ebike-parking-jam/lib/three.min.js',
    '/games-static/ebike-parking-jam/css/style.css?v=9',
    '/games-static/ebike-parking-jam/js/audio.js?v=8',
    '/games-static/ebike-parking-jam/js/levels.js?v=9',
    '/games-static/ebike-parking-jam/js/models3d.js?v=9',
    '/games-static/ebike-parking-jam/js/streets3d.js?v=9',
    '/games-static/ebike-parking-jam/js/game3d.js?v=10',
  ]
  const inject = () => {
    const head = document.head
    if (!head) return
    for (const href of urls) {
      if (head.querySelector(`link[rel="prefetch"][href="${href}"]`)) continue
      const link = document.createElement('link')
      link.rel = 'prefetch'
      link.href = href
      head.appendChild(link)
    }
  }
  if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
    ;(window as Window & { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number })
      .requestIdleCallback(inject, { timeout: 400 })
  } else {
    setTimeout(inject, 120)
  }
}

onMounted(() => {
  scheduleGamePrefetch()
})

function readHighestLevel(game: MinigameConfig): number | null {
  if (!game.progressStorageKey) return null
  try {
    const raw = window.localStorage.getItem(game.progressStorageKey)
    if (!raw) return null
    const parsed = Number.parseInt(raw, 10)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null
  } catch {
    return null
  }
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
            subtitle="记账间隙 · 摸鱼一下"
            code="ARCADE NO.01"
            align="between"
          />

          <div class="mt-3">
            <ReceiptRule variant="perf" />
          </div>

          <div class="flex flex-wrap items-center justify-between gap-2 pt-3">
            <span class="inline-flex items-center gap-1.5 text-[0.8125rem] text-ink-soft">
              <Gamepad2 :size="15" :stroke-width="1.75" aria-hidden="true" />
              已上线 {{ availableCount }} 款 · 无需登录即可开玩
            </span>
            <span class="machine">本地存档</span>
          </div>
        </ReceiptPaper>

        <!-- 游戏列表卡片（由配置注册表驱动） -->
        <div class="space-y-6" data-minigame-list>
          <ReceiptPaper v-for="(game, index) in MINIGAMES" :key="game.id" data-minigame-card>
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0 flex-1">
                <p class="machine">NO.{{ String(index + 1).padStart(2, '0') }} · {{ game.version }}</p>
                <h2 class="mt-1 font-mono text-[1.0625rem] leading-snug font-medium text-ink">
                  {{ game.title }}
                </h2>
                <p class="mt-0.5 text-[0.8125rem] text-ink-soft">{{ game.subtitle }}</p>
              </div>
              <span
                class="shrink-0 border px-1.5 py-0.5 font-mono text-[0.6875rem] leading-none"
                :class="
                  game.status === 'available'
                    ? 'border-ink bg-ink text-paper'
                    : 'border-rule text-ink-faint'
                "
              >
                {{ game.status === 'available' ? '可游玩' : '筹备中' }}
              </span>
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
                v-if="readHighestLevel(game) !== null"
                class="border border-rule px-2 py-0.5 font-mono text-[0.6875rem] text-ink"
              >
                本机最高第 {{ readHighestLevel(game) }} 关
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

            <div class="mt-4">
              <Button
                v-if="game.status === 'available'"
                as-child
                size="lg"
                class="w-full"
              >
                <RouterLink :to="{ name: 'game-play', params: { slug: game.slug } }">
                  <Play :size="15" :stroke-width="2" aria-hidden="true" />
                  <span>开始游玩</span>
                </RouterLink>
              </Button>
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
                后续将持续上架轻量休闲小游戏，所有游戏均独立沙箱运行，不影响主站记账与离线数据。
              </p>
            </div>
          </div>

          <div class="pt-4">
            <ReceiptFoot
              code="SHIBEI-ARCADE"
              greeting="劳逸结合，理性消费"
              :lines="['游戏进度保存在当前浏览器本地', '支持桌面端居中街机与移动端竖屏体验']"
            />
          </div>
        </ReceiptPaper>
      </div>
    </div>
  </div>
</template>
