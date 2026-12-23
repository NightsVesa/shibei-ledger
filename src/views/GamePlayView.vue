<script setup lang="ts">
/** 小游戏独立游玩壳层：居中自适应 9:16 街机容器，同源 iframe 挂载静态包。 */
import { ArrowLeft, ExternalLink, LoaderCircle, Maximize2, Minimize2, RotateCw } from '@lucide/vue'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import ReceiptPaper from '@/components/receipt/ReceiptPaper.vue'
import ReceiptRule from '@/components/receipt/ReceiptRule.vue'
import { Button } from '@/components/ui/button'
import {
  getMinigameBySlug,
  isMinigameBridgeEvent,
  type MinigameBridgeEvent,
} from '@/config/games'

const route = useRoute()

const slug = computed(() => String(route.params.slug ?? ''))
const game = computed(() => getMinigameBySlug(slug.value) ?? null)

const stageContainerEl = ref<HTMLElement | null>(null)
const iframeKey = ref(0)
const loading = ref(true)
const loadError = ref<string | null>(null)
const isFullscreen = ref(false)
const fullscreenSupported = ref(false)
const lastBridgeEvent = ref<MinigameBridgeEvent | null>(null)

let loadTimer: ReturnType<typeof setTimeout> | null = null

function clearLoadTimer(): void {
  if (loadTimer !== null) {
    clearTimeout(loadTimer)
    loadTimer = null
  }
}

function startLoadGuard(): void {
  clearLoadTimer()
  loading.value = true
  loadError.value = null
  loadTimer = setTimeout(() => {
    if (loading.value) {
      loading.value = false
      loadError.value = '游戏画面加载超时，请点击重开或刷新页面重试。'
    }
  }, 15000)
}

function handleIframeLoad(): void {
  clearLoadTimer()
  loading.value = false
  loadError.value = null
}

function handleIframeError(): void {
  clearLoadTimer()
  loading.value = false
  loadError.value = '游戏静态资源加载失败，请检查网络连接后重试。'
}

function reloadGame(): void {
  iframeKey.value += 1
  startLoadGuard()
}

function syncFullscreenState(): void {
  isFullscreen.value = Boolean(document.fullscreenElement)
}

async function toggleFullscreen(): Promise<void> {
  if (!fullscreenSupported.value) return
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen()
    } else if (stageContainerEl.value?.requestFullscreen) {
      await stageContainerEl.value.requestFullscreen()
    }
  } catch {
    // 部分移动端浏览器禁止编程全屏，静默回退为当前近全屏布局。
  }
}

/**
 * 预留同源 postMessage 桥接监听：二期接入主站积分、云存档或排行榜时直接在此分发。
 */
function handleWindowMessage(event: MessageEvent): void {
  if (event.origin !== window.location.origin) return
  if (!isMinigameBridgeEvent(event.data)) return
  if (game.value && event.data.gameId !== game.value.id) return
  lastBridgeEvent.value = event.data
}

watch(
  () => game.value?.entryUrl,
  (entryUrl) => {
    if (entryUrl) startLoadGuard()
    else clearLoadTimer()
  },
  { immediate: true },
)

onMounted(() => {
  fullscreenSupported.value = Boolean(
    document.fullscreenEnabled && typeof HTMLElement.prototype.requestFullscreen === 'function',
  )
  document.addEventListener('fullscreenchange', syncFullscreenState)
  window.addEventListener('message', handleWindowMessage)
})

onBeforeUnmount(() => {
  clearLoadTimer()
  document.removeEventListener('fullscreenchange', syncFullscreenState)
  window.removeEventListener('message', handleWindowMessage)
})
</script>

<template>
  <div
    class="flex h-dvh flex-col overflow-hidden pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)]"
  >
    <!-- 顶部轻量操作栏：返回大厅 / 游戏标题 / 刷新重开 / 全屏切换 -->
    <header
      class="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-rule bg-paper/95 px-3 backdrop-blur-xs"
    >
      <RouterLink
        :to="{ name: 'games' }"
        class="inline-flex min-h-9 shrink-0 items-center gap-1 text-[0.8125rem] text-ink-soft transition-colors hover:text-ink active:text-ink"
      >
        <ArrowLeft :size="15" :stroke-width="2" aria-hidden="true" />
        <span>大厅</span>
      </RouterLink>

      <h1
        class="min-w-0 truncate font-mono text-[0.9375rem] leading-none font-medium tracking-[0.06em] text-ink"
      >
        {{ game ? game.title : '未找到小游戏' }}
      </h1>

      <div class="flex shrink-0 items-center gap-1">
        <button
          v-if="game"
          type="button"
          class="inline-flex size-9 items-center justify-center rounded-md text-ink-soft transition-colors hover:bg-paper-sunk hover:text-ink active:bg-rule-soft"
          title="刷新重开"
          aria-label="刷新重开"
          @click="reloadGame"
        >
          <RotateCw :size="15" :stroke-width="2" aria-hidden="true" />
        </button>

        <button
          v-if="game && fullscreenSupported"
          type="button"
          class="inline-flex size-9 items-center justify-center rounded-md text-ink-soft transition-colors hover:bg-paper-sunk hover:text-ink active:bg-rule-soft"
          :title="isFullscreen ? '退出全屏' : '全屏游玩'"
          :aria-label="isFullscreen ? '退出全屏' : '全屏游玩'"
          @click="toggleFullscreen"
        >
          <Minimize2 v-if="isFullscreen" :size="15" :stroke-width="2" aria-hidden="true" />
          <Maximize2 v-else :size="15" :stroke-width="2" aria-hidden="true" />
        </button>
      </div>
    </header>

    <!-- 未匹配到注册表中的游戏 -->
    <main v-if="!game" class="flex flex-1 items-center justify-center p-4">
      <div class="w-full max-w-[25rem]">
        <ReceiptPaper>
          <h2 class="font-mono text-[1rem] font-medium text-ink">这款小游戏不存在或尚未上线</h2>
          <div class="mt-3">
            <ReceiptRule variant="perf" />
          </div>
          <p class="pt-3 text-[0.8125rem] leading-relaxed text-ink-soft">
            请返回小游戏大厅选择已上线的游戏体验。
          </p>
          <Button as-child size="lg" class="mt-5 w-full">
            <RouterLink :to="{ name: 'games' }">返回小游戏大厅</RouterLink>
          </Button>
        </ReceiptPaper>
      </div>
    </main>

    <!-- 居中自适应 9:16 街机容器：移动端近全屏贴合，桌面端精致居中 -->
    <main
      v-else
      class="flex min-h-0 flex-1 items-center justify-center overflow-hidden sm:p-3"
      :data-bridge-ready="lastBridgeEvent?.type ?? ''"
    >
      <div
        ref="stageContainerEl"
        class="relative h-full w-full overflow-hidden bg-ink"
        :class="
          isFullscreen
            ? 'h-full w-full'
            : 'sm:h-full sm:max-h-[868px] sm:w-auto sm:max-w-full sm:aspect-[9/16] sm:border-2 sm:border-ink sm:shadow-xl'
        "
        data-game-stage
      >
        <!-- 加载骨架遮罩 -->
        <div
          v-if="loading && !loadError"
          class="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-paper p-6 text-center"
          role="status"
          aria-live="polite"
        >
          <LoaderCircle :size="24" :stroke-width="2" class="animate-spin text-ink" aria-hidden="true" />
          <p class="font-mono text-[0.875rem] font-medium text-ink">正在载入 {{ game.title }}…</p>
          <p class="machine max-w-[18rem] leading-relaxed">{{ game.controlsHint }}</p>
        </div>

        <!-- 失败兜底提示 -->
        <div
          v-if="loadError"
          class="absolute inset-0 z-20 flex flex-col items-center justify-center gap-4 bg-paper p-6 text-center"
          role="alert"
        >
          <p class="alert text-[0.875rem]">{{ loadError }}</p>
          <div class="flex w-full max-w-[16rem] flex-col gap-2">
            <Button size="default" class="w-full" @click="reloadGame">
              <RotateCw :size="14" aria-hidden="true" />
              重新加载
            </Button>
            <Button as-child variant="outline" size="default" class="w-full">
              <a :href="game.entryUrl" target="_blank" rel="noopener noreferrer">
                <ExternalLink :size="14" aria-hidden="true" />
                新窗口打开
              </a>
            </Button>
          </div>
        </div>

        <!-- 同源沙箱 iframe：保留脚本、同源本地存档、WebGL 与音频解锁 -->
        <iframe
          :key="`${game.id}-${iframeKey}`"
          :src="game.entryUrl"
          :title="game.title"
          class="block h-full w-full border-0 bg-transparent"
          sandbox="allow-scripts allow-same-origin"
          allow="autoplay; fullscreen"
          @load="handleIframeLoad"
          @error="handleIframeError"
        />
      </div>
    </main>
  </div>
</template>
