<script setup lang="ts">
/**
 * 节日限定主题单行轻提示条：
 * 仅在远程推送包含有效窗口期且 featured=true 的主题、或用户正在试用时出现，
 * 支持实时「试用 → 就用这个 / 恢复原样」及一键忽略，保持小票台面克制不打扰。
 */
import { X } from '@lucide/vue'
import { computed } from 'vue'
import { toast } from 'vue-sonner'
import { ApiError } from '@/lib/api'
import { getThemeSwatchStyle } from '@/lib/appearance'
import { online } from '@/lib/offline'
import { useAppearanceStore } from '@/stores/appearance'

const appearance = useAppearanceStore()

const preview = computed(() => appearance.previewTheme)
const campaign = computed(() => appearance.activeCampaignTheme)
const target = computed(() => preview.value ?? campaign.value)

const labelText = computed(() => {
  if (preview.value) return `正在试用「${preview.value.name}」`
  if (!campaign.value) return ''
  return (
    campaign.value.schedule?.tagline ??
    `${campaign.value.badge}限定「${campaign.value.name}」已上线`
  )
})

const applyDisabled = computed(
  () => !online.value || !appearance.activeMember || appearance.saving,
)

function tryTheme(): void {
  if (!campaign.value) return
  appearance.startPreview(campaign.value.id)
}

async function confirmPreview(): Promise<void> {
  if (applyDisabled.value || !preview.value) return
  try {
    await appearance.applyPreview()
    toast.success(`已切换为「${appearance.activeTheme.name}」`)
  } catch (error) {
    toast.error(error instanceof ApiError ? error.message : '主题保存失败，请重试。')
  }
}

function restoreTheme(): void {
  appearance.cancelPreview()
}

function ignoreCampaign(): void {
  if (!campaign.value) return
  appearance.dismissCampaign(campaign.value)
}
</script>

<template>
  <div
    v-if="target"
    role="region"
    aria-label="节日限定主题提示"
    class="mx-2 mb-3 flex items-center justify-between gap-2 rounded-[6px] border border-rule bg-paper/92 px-3 py-2 text-[0.75rem] text-ink shadow-[0_1px_4px_rgb(10_10_10/0.06)]"
  >
    <span class="flex min-w-0 items-center gap-2">
      <span
        class="size-3.5 shrink-0 rounded-full border border-rule"
        :style="getThemeSwatchStyle(target)"
        aria-hidden="true"
      />
      <span class="truncate font-mono text-ink">{{ labelText }}</span>
    </span>

    <span v-if="preview" class="flex shrink-0 items-center gap-1.5">
      <button
        type="button"
        class="rounded-[4px] bg-ink px-2 py-0.5 font-mono text-[0.75rem] text-paper transition-opacity disabled:opacity-50"
        :disabled="applyDisabled"
        @click="confirmPreview"
      >
        就用这个
      </button>
      <button
        type="button"
        class="rounded-[4px] border border-rule px-2 py-0.5 font-mono text-[0.75rem] text-ink-soft active:bg-paper-sunk"
        @click="restoreTheme"
      >
        恢复原样
      </button>
    </span>

    <span v-else class="flex shrink-0 items-center gap-1">
      <button
        type="button"
        class="rounded-[4px] bg-ink px-2 py-0.5 font-mono text-[0.75rem] text-paper active:opacity-85"
        @click="tryTheme"
      >
        试用
      </button>
      <button
        type="button"
        class="inline-flex size-6 items-center justify-center rounded-[4px] text-ink-faint transition-colors hover:text-ink active:bg-paper-sunk"
        aria-label="忽略主题提示"
        @click="ignoreCampaign"
      >
        <X :size="14" :stroke-width="2" aria-hidden="true" />
      </button>
    </span>
  </div>
</template>
