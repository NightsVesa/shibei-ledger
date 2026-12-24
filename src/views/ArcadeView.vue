<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import GamesView from './GamesView.vue'
import GamePlayView from './GamePlayView.vue'

// 大厅和游玩页复用同一个父节点，移动或重新挂载 iframe 会丢失已编译的 WebGL 场景。
const route = useRoute()
const inHall = computed(() => route.name === 'games')
const preparing = ref(false)
watch(inHall, () => { preparing.value = false })
</script>

<template>
  <div>
    <GamesView
      v-if="inHall"
      :preparing-ebike="preparing"
      @prepare-ebike="preparing = true"
      @cancel-prepare="preparing = false"
    />
    <GamePlayView
      v-if="preparing || !inHall"
      :key="inHall ? 'ebike-parking-jam' : String(route.params.slug)"
      :preparing="inHall"
      :inert="inHall"
      :class="{ 'invisible fixed inset-0 pointer-events-none': inHall }"
      @prepare-failed="preparing = false"
    />
  </div>
</template>
