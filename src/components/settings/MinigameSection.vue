<script setup lang="ts">
/** 设置页小游戏入口区块：克制呈现已上线小游戏数量与双人对战亮点并跳转 /games 大厅。 */
import { ChevronRight, Gamepad2 } from '@lucide/vue'
import { computed, inject } from 'vue'
import { routerKey } from 'vue-router'
import { getAvailableMinigames, getMultiplayerMinigames } from '@/config/games'

const router = inject(routerKey, null)
const games = computed(() => getAvailableMinigames())
const duelGames = computed(() => getMultiplayerMinigames())

function openGames(): void {
  void router?.push({ name: 'games' })
}
</script>

<template>
  <div data-settings-minigames>
    <div class="px-5 pt-4">
      <div class="flex items-baseline justify-between gap-3">
        <h2 class="font-mono text-[0.9375rem] font-medium text-ink">小游戏</h2>
        <span class="machine">{{ games.length }} 款可玩 · {{ duelGames.length }} 款双人对战</span>
      </div>
    </div>

    <div class="px-5 pt-3">
      <div class="h-px bg-rule-soft" role="separator" aria-hidden="true" />
    </div>

    <div class="px-5 py-3 pb-4">
      <button
        type="button"
        class="flex w-full items-center justify-between gap-3 py-1 text-left transition-colors active:bg-paper-sunk"
        @click="openGames"
      >
        <span class="flex min-w-0 flex-1 items-start gap-2.5">
          <Gamepad2 :size="16" :stroke-width="1.6" class="mt-0.5 shrink-0 text-ink-soft" aria-hidden="true" />
          <span class="min-w-0 flex-1">
            <span class="block text-[0.9375rem] text-ink">拾贝游乐厅 · 摸鱼与双人对战</span>
            <span class="machine mt-0.5 block truncate">
              电驴抢车位 / 合成大西瓜 / 羊羊叠叠乐 / 霓虹冰球 · 进度仅存本机
            </span>
          </span>
        </span>
        <ChevronRight :size="15" class="shrink-0 text-ink-faint" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>
