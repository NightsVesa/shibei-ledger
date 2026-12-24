<script setup lang="ts">
/** 根据账单编号生成固定条纹（单 SVG Path 渲染，减少 46 倍 DOM 节点），仅用于展示，不支持扫码。 */
import { computed } from 'vue'

const props = withDefaults(defineProps<{ value: string; height?: number }>(), { height: 30 })

const BAR_GAP = 2

/** 使用固定哈希生成条宽并拼装为单个 SVG Path，同一编号的显示保持一致。 */
function barcodeGeometry(value: string, count = 46): { width: number; path: string } {
  let hash = 2166136261
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }

  let x = 0
  let path = ''
  for (let i = 0; i < count; i += 1) {
    hash = Math.imul(hash ^ (hash >>> 15), 2246822507)
    hash ^= hash >>> 13
    const barW = ((hash >>> 11) & 3) + 1
    path += `M${x} 0h${barW}v1H${x}z`
    x += barW + BAR_GAP
  }
  return { width: Math.max(1, x - BAR_GAP), path }
}

const geometry = computed(() => barcodeGeometry(props.value))
</script>

<template>
  <div class="flex flex-col items-center" aria-hidden="true">
    <svg
      :width="geometry.width"
      :height="height"
      :viewBox="`0 0 ${geometry.width} 1`"
      preserveAspectRatio="none"
      class="block fill-ink"
    >
      <path :d="geometry.path" />
    </svg>
    <span class="num mt-1.5 text-[0.75rem] tracking-[0.2em] text-ink-faint">{{ value }}</span>
  </div>
</template>
