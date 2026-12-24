<script setup lang="ts">
/**
 * 个性化外观与背景主题设置：
 * 默认折叠展示当前成员摘要与克制「上新」徽标，
 * 展开后动态渲染内置与远程推送主题（限定推送 / 基础台面 / 节日氛围）、字体与自定义背景图。
 */
import { Check, ChevronDown, ChevronRight, ImagePlus, Trash2 } from '@lucide/vue'
import { computed, ref } from 'vue'
import { toast } from 'vue-sonner'
import DisclosurePanel from '@/components/DisclosurePanel.vue'
import ReceiptRule from '@/components/receipt/ReceiptRule.vue'
import { ApiError } from '@/lib/api'
import { FONT_OPTIONS, getFontOption, getThemeSwatchStyle } from '@/lib/appearance'
import { compressBackgroundImage } from '@/lib/image-compress'
import { online } from '@/lib/offline'
import { useAppearanceStore } from '@/stores/appearance'
import { useLedgerStore } from '@/stores/ledger'
import type { FontPreset, ThemeId } from '@shared/domain'
import type { ThemeDefinition } from '@shared/themes'

const ledger = useLedgerStore()
const appearance = useAppearanceStore()

const expanded = ref(false)
const hasExpanded = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)
const sessionNewIds = ref<Set<string>>(new Set())

const currentThemeName = computed(() => appearance.activeTheme.name)
const currentFontName = computed(() => getFontOption(appearance.font).name)
const hasCustomBg = computed(
  () => Boolean(appearance.backgroundImage || appearance.activeMember?.hasBackgroundImage),
)

const limitedThemes = computed<ThemeDefinition[]>(() =>
  appearance.visibleCatalog.filter((item) => item.group === 'limited'),
)
const baseThemes = computed<ThemeDefinition[]>(() =>
  appearance.visibleCatalog.filter((item) => item.group === 'base'),
)
const seasonalThemes = computed<ThemeDefinition[]>(() =>
  appearance.visibleCatalog.filter((item) => item.group === 'seasonal'),
)

const summaryText = computed(() => {
  const parts: string[] = []
  if (appearance.activeMember?.name) parts.push(appearance.activeMember.name)
  parts.push(currentFontName.value, currentThemeName.value)
  if (hasCustomBg.value) parts.push('自定义背景图')
  return parts.join(' · ')
})

/** 主题与字体采用乐观生效 + 最新优先策略，点击期间不整批禁用按钮以免触发全量缩略图闪烁重绘。 */
const controlsDisabled = computed(
  () => !online.value || !appearance.activeMember || appearance.uploadingBackground,
)

function isNewTheme(id: string): boolean {
  return sessionNewIds.value.has(id) || appearance.unseenThemeIds.includes(id)
}

function toggleExpanded(): void {
  const next = !expanded.value
  expanded.value = next
  if (next) {
    hasExpanded.value = true
    if (appearance.unseenThemeIds.length > 0) {
      sessionNewIds.value = new Set([...sessionNewIds.value, ...appearance.unseenThemeIds])
      appearance.markCatalogSeen()
    }
    void appearance.syncCatalog()
  }
}

async function selectFont(font: FontPreset): Promise<void> {
  if (controlsDisabled.value || appearance.font === font) return
  try {
    await appearance.setFont(font)
  } catch (error) {
    toast.error(error instanceof ApiError ? error.message : '字体保存失败，请重试。')
  }
}

async function selectTheme(theme: ThemeId): Promise<void> {
  if (controlsDisabled.value || appearance.theme === theme) return
  try {
    await appearance.setTheme(theme)
  } catch (error) {
    toast.error(error instanceof ApiError ? error.message : '主题保存失败，请重试。')
  }
}

function triggerPickBackground(): void {
  if (controlsDisabled.value) return
  fileInput.value?.click()
}

async function handleFileChange(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement | null
  const file = input?.files?.[0]
  if (input) input.value = ''
  if (!file) return

  try {
    const compressed = await compressBackgroundImage(file)
    await appearance.setBackgroundImage(compressed)
    toast.success('已更新自定义背景图')
  } catch (error) {
    toast.error(
      error instanceof ApiError || error instanceof Error
        ? error.message
        : '背景图上传失败，请重试。',
    )
  }
}

async function clearBackground(): Promise<void> {
  if (controlsDisabled.value || !hasCustomBg.value) return
  try {
    await appearance.clearBackgroundImage()
    toast.success('已清除自定义背景图')
  } catch (error) {
    toast.error(error instanceof ApiError ? error.message : '清除失败，请重试。')
  }
}
</script>

<template>
  <section class="px-5 py-4">
    <button
      type="button"
      class="flex w-full items-center justify-between gap-3 text-left transition-colors active:bg-paper-sunk"
      :aria-expanded="expanded"
      aria-controls="appearance-settings-panel"
      @click="toggleExpanded"
    >
      <span class="min-w-0 flex-1">
        <span class="flex items-center gap-1.5">
          <span class="font-mono text-[0.9375rem] font-medium text-ink">外观与主题</span>
          <span
            v-if="appearance.hasUnseenThemes"
            class="inline-flex items-center rounded-full bg-ink px-1.5 py-0.5 font-mono text-[0.625rem] leading-none text-paper"
          >
            上新
          </span>
        </span>
        <span class="machine mt-1 block truncate">{{ summaryText }}</span>
      </span>
      <span class="flex shrink-0 items-center gap-1 text-[0.75rem] text-ink-soft">
        <span>{{ expanded ? '收起' : '展开' }}</span>
        <component
          :is="expanded ? ChevronDown : ChevronRight"
          :size="15"
          :stroke-width="2"
          aria-hidden="true"
        />
      </span>
    </button>

    <DisclosurePanel id="appearance-settings-panel" :open="expanded">
      <div v-if="hasExpanded" class="space-y-4 pt-2">
        <ReceiptRule variant="solid" />

        <div v-if="ledger.activeMembers.length > 1" class="flex flex-wrap items-center justify-between gap-2">
          <span class="text-[0.75rem] text-ink-faint">当前配置成员</span>
          <div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="切换配置成员">
            <button
              v-for="member in ledger.activeMembers"
              :key="member.id"
              type="button"
              class="rounded-full border px-2.5 py-0.5 text-[0.75rem] transition-colors"
              :class="
                appearance.activeMember?.id === member.id
                  ? 'border-ink bg-ink text-paper'
                  : 'border-rule text-ink-soft active:bg-paper-sunk'
              "
              :aria-pressed="appearance.activeMember?.id === member.id"
              @click="ledger.setDeviceMember(member.id)"
            >
              {{ member.name }}
            </button>
          </div>
        </div>

        <p v-if="!online" class="alert text-[0.75rem] leading-relaxed">
          当前处于离线状态，联网后可修改并同步外观配置。
        </p>

        <!-- 字体风格 -->
        <div>
          <p class="receipt-label mb-2">字体风格</p>
          <div class="grid grid-cols-2 gap-2">
            <button
              v-for="item in FONT_OPTIONS"
              :key="item.id"
              type="button"
              class="rounded-[6px] border px-2.5 py-2 text-left transition-colors disabled:opacity-55"
              :class="
                appearance.font === item.id
                  ? 'border-ink bg-paper-sunk'
                  : 'border-rule-soft active:bg-paper-sunk'
              "
              :aria-pressed="appearance.font === item.id"
              :disabled="controlsDisabled"
              @click="selectFont(item.id)"
            >
              <span class="flex items-center justify-between gap-1">
                <span
                  class="truncate text-[0.8125rem] font-medium text-ink"
                  :style="{ fontFamily: item.previewSans }"
                >
                  {{ item.name }}
                </span>
                <Check
                  v-if="appearance.font === item.id"
                  :size="13"
                  :stroke-width="2.2"
                  class="shrink-0 text-ink"
                  aria-hidden="true"
                />
              </span>
              <span
                class="mt-1 block truncate text-[0.75rem] text-ink-faint"
                :style="{ fontFamily: item.previewSans }"
              >
                拾贝记账 <span :style="{ fontFamily: item.previewMono }">¥128</span>
              </span>
            </button>
          </div>
        </div>

        <ReceiptRule variant="perf" />

        <!-- 远程推送的当季/限定主题 -->
        <div v-if="limitedThemes.length > 0">
          <p class="receipt-label mb-2">限定推送主题</p>
          <div class="grid grid-cols-2 gap-2">
            <button
              v-for="item in limitedThemes"
              :key="item.id"
              type="button"
              class="rounded-[6px] border p-1.5 text-left transition-colors disabled:opacity-55"
              :class="
                appearance.theme === item.id
                  ? 'border-ink bg-paper-sunk'
                  : 'border-rule-soft active:bg-paper-sunk'
              "
              :aria-pressed="appearance.theme === item.id"
              :disabled="controlsDisabled"
              @click="selectTheme(item.id)"
            >
              <span
                class="flex h-10 items-center justify-center rounded-[3px] p-1.5"
                :style="getThemeSwatchStyle(item)"
                aria-hidden="true"
              >
                <span class="flex h-5 w-4/5 flex-col justify-center gap-0.5 bg-paper px-1.5">
                  <span class="block h-1 w-1/2 bg-ink" />
                  <span class="block h-0.5 w-3/4 bg-ink-faint" />
                </span>
              </span>
              <span class="mt-1.5 flex items-center justify-between gap-1 text-[0.75rem]">
                <span class="truncate text-ink">{{ item.name }}</span>
                <span class="flex shrink-0 items-center gap-1 text-ink-faint">
                  <span
                    v-if="isNewTheme(item.id)"
                    class="rounded-[3px] bg-ink px-1 py-px font-mono text-[0.625rem] leading-none text-paper"
                  >
                    新
                  </span>
                  <span>{{ item.archived ? '已下架' : item.badge }}</span>
                  <Check
                    v-if="appearance.theme === item.id"
                    :size="12"
                    :stroke-width="2.2"
                    class="text-ink"
                    aria-hidden="true"
                  />
                </span>
              </span>
            </button>
          </div>
        </div>

        <!-- 基础台面背景 -->
        <div>
          <p class="receipt-label mb-2">基础台面背景</p>
          <div class="grid grid-cols-3 gap-2">
            <button
              v-for="item in baseThemes"
              :key="item.id"
              type="button"
              class="rounded-[6px] border p-1.5 text-left transition-colors disabled:opacity-55"
              :class="
                appearance.theme === item.id
                  ? 'border-ink bg-paper-sunk'
                  : 'border-rule-soft active:bg-paper-sunk'
              "
              :aria-pressed="appearance.theme === item.id"
              :disabled="controlsDisabled"
              @click="selectTheme(item.id)"
            >
              <span
                class="flex h-9 items-center justify-center rounded-[3px] p-1.5"
                :style="getThemeSwatchStyle(item)"
                aria-hidden="true"
              >
                <span class="flex h-5 w-4/5 flex-col justify-center gap-0.5 bg-paper px-1">
                  <span class="block h-1 w-3/5 bg-ink" />
                  <span class="block h-0.5 w-4/5 bg-ink-faint" />
                </span>
              </span>
              <span class="mt-1.5 flex items-center justify-between gap-1 text-[0.75rem]">
                <span class="truncate text-ink">{{ item.name }}</span>
                <span class="flex shrink-0 items-center gap-1">
                  <span
                    v-if="isNewTheme(item.id)"
                    class="rounded-[3px] bg-ink px-1 py-px font-mono text-[0.625rem] leading-none text-paper"
                  >
                    新
                  </span>
                  <Check
                    v-if="appearance.theme === item.id"
                    :size="12"
                    :stroke-width="2.2"
                    class="shrink-0 text-ink"
                    aria-hidden="true"
                  />
                </span>
              </span>
            </button>
          </div>
        </div>

        <!-- 节日与氛围背景 -->
        <div>
          <p class="receipt-label mb-2">节日与氛围背景</p>
          <div class="grid grid-cols-2 gap-2">
            <button
              v-for="item in seasonalThemes"
              :key="item.id"
              type="button"
              class="rounded-[6px] border p-1.5 text-left transition-colors disabled:opacity-55"
              :class="
                appearance.theme === item.id
                  ? 'border-ink bg-paper-sunk'
                  : 'border-rule-soft active:bg-paper-sunk'
              "
              :aria-pressed="appearance.theme === item.id"
              :disabled="controlsDisabled"
              @click="selectTheme(item.id)"
            >
              <span
                class="flex h-10 items-center justify-center rounded-[3px] p-1.5"
                :style="getThemeSwatchStyle(item)"
                aria-hidden="true"
              >
                <span class="flex h-5 w-4/5 flex-col justify-center gap-0.5 bg-paper px-1.5">
                  <span class="block h-1 w-1/2 bg-ink" />
                  <span class="block h-0.5 w-3/4 bg-ink-faint" />
                </span>
              </span>
              <span class="mt-1.5 flex items-center justify-between gap-1 text-[0.75rem]">
                <span class="truncate text-ink">{{ item.name }}</span>
                <span class="flex shrink-0 items-center gap-1 text-ink-faint">
                  <span
                    v-if="isNewTheme(item.id)"
                    class="rounded-[3px] bg-ink px-1 py-px font-mono text-[0.625rem] leading-none text-paper"
                  >
                    新
                  </span>
                  <span>{{ item.archived ? '已下架' : item.badge }}</span>
                  <Check
                    v-if="appearance.theme === item.id"
                    :size="12"
                    :stroke-width="2.2"
                    class="text-ink"
                    aria-hidden="true"
                  />
                </span>
              </span>
            </button>
          </div>
        </div>

        <ReceiptRule variant="perf" />

        <!-- 自定义背景图 -->
        <div>
          <p class="receipt-label mb-2">自定义背景图</p>
          <input
            ref="fileInput"
            type="file"
            accept="image/*"
            class="sr-only"
            aria-label="选择背景图片"
            @change="handleFileChange"
          />
          <div class="flex items-center justify-between gap-3 rounded-[6px] bg-paper-sunk p-3">
            <div class="flex min-w-0 items-center gap-2.5">
              <div
                v-if="appearance.backgroundImage"
                class="size-10 shrink-0 rounded-[4px] border border-rule bg-cover bg-center"
                :style="{ backgroundImage: `url(&quot;${appearance.backgroundImage}&quot;)` }"
                aria-hidden="true"
              />
              <div class="min-w-0">
                <p class="truncate text-[0.8125rem] font-medium text-ink">
                  {{ hasCustomBg ? '已启用自定义背景图' : '未设置自定义背景图' }}
                </p>
                <p class="mt-0.5 text-[0.75rem] text-ink-faint">
                  铺于台面底层，小票保持原味风格
                </p>
              </div>
            </div>
            <div class="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                class="inline-flex items-center gap-1 rounded-[5px] bg-ink px-2.5 py-1.5 text-[0.75rem] font-medium text-paper transition-opacity disabled:opacity-50"
                :disabled="controlsDisabled"
                @click="triggerPickBackground"
              >
                <ImagePlus :size="13" aria-hidden="true" />
                {{ appearance.uploadingBackground ? '处理中' : hasCustomBg ? '更换' : '选图' }}
              </button>
              <button
                v-if="hasCustomBg"
                type="button"
                class="inline-flex items-center gap-1 rounded-[5px] border border-rule px-2 py-1.5 text-[0.75rem] text-ink-soft transition-colors active:bg-paper disabled:opacity-50"
                :disabled="controlsDisabled"
                aria-label="清除自定义背景图"
                @click="clearBackground"
              >
                <Trash2 :size="13" aria-hidden="true" />
                清除
              </button>
            </div>
          </div>
        </div>
      </div>
    </DisclosurePanel>
  </section>
</template>
