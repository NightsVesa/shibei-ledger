<script setup lang="ts">
/** 节日与氛围背景动态层：按当前主题在台面层绘制轻量粒子，后台自动暂停并尊重减弱动效。 */
import { computed, onMounted, onScopeDispose, ref, watch } from 'vue'
import { getThemeOption, type BackdropEffect } from '@/lib/appearance'
import type { ThemePreset } from '@shared/domain'

const props = defineProps<{ theme: ThemePreset }>()

const canvasRef = ref<HTMLCanvasElement | null>(null)
const effect = computed<BackdropEffect>(() => getThemeOption(props.theme).effect)

interface Particle {
  x: number
  y: number
  r: number
  vx: number
  vy: number
  phase: number
  rot: number
  vrot: number
  tone: number
}

let rafId: number | null = null
let particles: Particle[] = []
let width = 0
let height = 0
let reducedMotion = false
let mediaQuery: MediaQueryList | null = null

function stop(): void {
  if (rafId !== null) {
    cancelAnimationFrame(rafId)
    rafId = null
  }
}

function createParticles(kind: Exclude<BackdropEffect, null>, w: number, h: number): Particle[] {
  const count = kind === 'moonlight' ? 46 : kind === 'snow' ? 52 : 30
  return Array.from({ length: count }, (_, i) => ({
    x: Math.random() * w,
    y: Math.random() * h,
    r:
      kind === 'snow'
        ? 1.5 + Math.random() * 2.8
        : kind === 'sakura'
          ? 3.5 + Math.random() * 3.5
          : kind === 'spring'
            ? 2 + Math.random() * 3.2
            : 0.8 + Math.random() * 1.8,
    vx:
      kind === 'snow'
        ? (Math.random() - 0.5) * 0.45
        : kind === 'sakura'
          ? -0.35 - Math.random() * 0.55
          : kind === 'spring'
            ? (Math.random() - 0.5) * 0.3
            : 0,
    vy:
      kind === 'snow'
        ? 0.55 + Math.random() * 0.95
        : kind === 'sakura'
          ? 0.45 + Math.random() * 0.75
          : kind === 'spring'
            ? 0.35 + Math.random() * 0.65
            : 0,
    phase: Math.random() * Math.PI * 2,
    rot: Math.random() * Math.PI * 2,
    vrot: (Math.random() - 0.5) * 0.03,
    tone: i % 3,
  }))
}

function resizeCanvas(canvas: HTMLCanvasElement): CanvasRenderingContext2D | null {
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  const dpr = Math.min(window.devicePixelRatio || 1, 2)
  width = window.innerWidth
  height = window.innerHeight
  canvas.width = Math.max(1, Math.floor(width * dpr))
  canvas.height = Math.max(1, Math.floor(height * dpr))
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  return ctx
}

function renderFrame(ctx: CanvasRenderingContext2D, kind: Exclude<BackdropEffect, null>, step: boolean): void {
  ctx.clearRect(0, 0, width, height)

  if (kind === 'moonlight') {
    const glow = ctx.createRadialGradient(width - 64, 72, 6, width - 64, 72, 110)
    glow.addColorStop(0, 'rgba(246, 238, 200, 0.32)')
    glow.addColorStop(0.35, 'rgba(210, 224, 255, 0.1)')
    glow.addColorStop(1, 'rgba(210, 224, 255, 0)')
    ctx.fillStyle = glow
    ctx.fillRect(0, 0, width, height)
  }

  for (const p of particles) {
    if (step) {
      p.phase += 0.02
      p.x += p.vx + Math.sin(p.phase) * (kind === 'moonlight' ? 0 : 0.28)
      p.y += p.vy
      p.rot += p.vrot
      if (p.y > height + 14) {
        p.y = -12
        p.x = Math.random() * width
      }
      if (p.x < -14) p.x = width + 12
      if (p.x > width + 14) p.x = -12
    }

    if (kind === 'snow') {
      ctx.beginPath()
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2)
      ctx.fillStyle = `rgba(255, 255, 255, ${(0.55 + (p.r / 4.5) * 0.4).toFixed(2)})`
      ctx.fill()
    } else if (kind === 'sakura') {
      ctx.save()
      ctx.translate(p.x, p.y)
      ctx.rotate(p.rot)
      ctx.beginPath()
      ctx.ellipse(0, 0, p.r, p.r * 0.58, 0, 0, Math.PI * 2)
      ctx.fillStyle =
        p.tone === 0
          ? 'rgba(244, 165, 188, 0.72)'
          : p.tone === 1
            ? 'rgba(255, 205, 220, 0.8)'
            : 'rgba(232, 134, 164, 0.58)'
      ctx.fill()
      ctx.restore()
    } else if (kind === 'spring') {
      ctx.save()
      ctx.translate(p.x, p.y)
      ctx.rotate(p.rot)
      ctx.fillStyle =
        p.tone === 0
          ? 'rgba(255, 214, 120, 0.62)'
          : p.tone === 1
            ? 'rgba(242, 190, 88, 0.72)'
            : 'rgba(255, 236, 178, 0.54)'
      ctx.fillRect(-p.r * 0.65, -p.r * 0.65, p.r * 1.3, p.r * 1.3)
      ctx.restore()
    } else if (kind === 'moonlight') {
      const alpha = 0.25 + 0.65 * (0.5 + 0.5 * Math.sin(p.phase * 1.6))
      ctx.beginPath()
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2)
      ctx.fillStyle = `rgba(235, 242, 255, ${alpha.toFixed(2)})`
      ctx.fill()
    }
  }
}

function sync(reseed = false): void {
  stop()
  const canvas = canvasRef.value
  const kind = effect.value
  if (!canvas || !kind) return

  const ctx = resizeCanvas(canvas)
  if (!ctx) return

  if (reseed || particles.length === 0) {
    particles = createParticles(kind, width, height)
  }

  if (reducedMotion || document.hidden) {
    renderFrame(ctx, kind, false)
    return
  }

  const loop = () => {
    if (document.hidden || reducedMotion || effect.value !== kind) {
      rafId = null
      return
    }
    renderFrame(ctx, kind, true)
    rafId = requestAnimationFrame(loop)
  }
  loop()
}

function handleResize(): void {
  sync(true)
}

function handleVisibility(): void {
  sync(false)
}

function handleMotionChange(event: MediaQueryListEvent): void {
  reducedMotion = event.matches
  sync(false)
}

onMounted(() => {
  mediaQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null
  reducedMotion = Boolean(mediaQuery?.matches)
  mediaQuery?.addEventListener?.('change', handleMotionChange)
  window.addEventListener('resize', handleResize)
  document.addEventListener('visibilitychange', handleVisibility)
  sync(true)
})

watch([effect, canvasRef], () => sync(true), { flush: 'post' })

onScopeDispose(() => {
  stop()
  mediaQuery?.removeEventListener?.('change', handleMotionChange)
  window.removeEventListener('resize', handleResize)
  document.removeEventListener('visibilitychange', handleVisibility)
})
</script>

<template>
  <canvas
    v-if="effect"
    ref="canvasRef"
    class="pointer-events-none fixed inset-0 -z-1 h-full w-full"
    aria-hidden="true"
  />
</template>
