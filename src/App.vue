<script setup lang="ts">
/** 应用根组件，承载路由过渡、动态背景氛围与全局提示，避免切页时丢失提示。 */
import { RouterView, useRoute } from 'vue-router'
import { Toaster } from '@/components/ui/sonner'
import BackgroundActivity from '@/components/BackgroundActivity.vue'
import GameDuelReminder from '@/components/GameDuelReminder.vue'
import ThemeBackdrop from '@/components/ThemeBackdrop.vue'
import { useAppearanceStore } from '@/stores/appearance'

const route = useRoute()
const appearance = useAppearanceStore()
</script>

<template>
  <BackgroundActivity />
  <ThemeBackdrop :effect="route.name === 'game-play' ? null : (appearance.activeTheme.effect ?? null)" />
  <RouterView v-slot="{ Component }">
    <Transition name="page">
      <component :is="Component" />
    </Transition>
  </RouterView>

  <!-- 全局双人对战邀请提醒弹窗：另一位记账成员发起挑战时实时弹出 -->
  <GameDuelReminder />

  <!-- 提示出现在底部导航之上，避免盖住「记一笔」入口 -->
  <Toaster position="top-center" :offset="12" :duration="2600" />
</template>
