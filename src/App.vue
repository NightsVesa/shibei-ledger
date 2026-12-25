<script setup lang="ts">
/** 应用根组件，承载路由过渡、动态背景氛围与全局提示，避免切页时丢失提示。 */
import { watch } from 'vue'
import { useSessionStore } from '@/stores/session'
import { unlockLocation } from '@/router/access'
import { RouterView, useRoute, useRouter } from 'vue-router'
import { Toaster } from '@/components/ui/sonner'
import BackgroundActivity from '@/components/BackgroundActivity.vue'
import GameDuelReminder from '@/components/GameDuelReminder.vue'
import ThemeBackdrop from '@/components/ThemeBackdrop.vue'
import { useAppearanceStore } from '@/stores/appearance'

const route = useRoute()
const router = useRouter()
const session = useSessionStore()

watch(() => [session.status, route.fullPath] as const, ([status]) => {
  if (status === 'anonymous' && session.expired && route.name && !route.meta.public) {
    void router.replace(unlockLocation(route.fullPath))
  }
})

function retry(): void {
  window.location.reload()
}

const appearance = useAppearanceStore()
</script>

<template>
  <BackgroundActivity />
  <ThemeBackdrop :effect="route.name === 'game-play' ? null : (appearance.activeTheme.effect ?? null)" />
  <main
    v-if="session.status === 'unavailable' && (!route.meta.public || route.name === 'unlock')"
    class="mx-auto flex min-h-dvh max-w-[25rem] flex-col justify-center gap-4 px-5"
  >
    <p role="alert">{{ session.errorMessage }}</p>
    <button type="button" class="min-h-11 border border-ink" @click="retry">重新检查</button>
  </main>
  <RouterView v-else-if="route.meta.public || session.authenticated" v-slot="{ Component }">
    <Transition name="page">
      <component :is="Component" />
    </Transition>
  </RouterView>
  <p v-else role="status" class="grid min-h-dvh place-items-center">
    {{ session.status === 'signing-out' ? '正在退出…' : '正在打开…' }}
  </p>

  <!-- 全局双人对战邀请提醒弹窗：另一位记账成员发起挑战时实时弹出 -->
  <GameDuelReminder />

  <!-- 提示出现在底部导航之上，避免盖住「记一笔」入口 -->
  <Toaster position="top-center" :offset="12" :duration="2600" />
</template>
