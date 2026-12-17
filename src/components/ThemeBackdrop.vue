<script setup lang="ts">
/**
 * 声明式参数化背景粒子引擎：
 * 按主题包中的 ParticleEffectConfig 在台面层绘制轻量粒子，
 * 支持飘落 / 上浮 / 闪烁 与 6 种几何形态及柔和光晕，后台自动暂停并尊重减弱动效。
 */
import { computed, onMounted, onScopeDispose, ref, watch } from 'vue'
import { resolveThemeDefinition } from '@/lib/appearance'
import type { ThemeId } from '@shared/domain'
import type { ParticleEffectConfig } from '@shared/themes'

const props = defineProps<{
  theme?: ThemeId
  effect?: ParticleEffectConfig | null
}>()

const canvasRef = ref<HTMLCanvasElement | null>(null)
const activeEffect = computed<ParticleEffectConfig | null>(() => {
  if (props.effect !== undefined) return props.effect
  if (props.theme) return resolveThemeDefinition(props.theme).effect ?? null
  return null
})

interface Particle {
  x: number
  y: number
  r: number
  vx: number
  vy: number
  phase: number
  rot: number
  vrot: number
  color: string
}

let rafId: number | null = null
let particles: Particle[] = []
let width = 0
let height = 0
let reducedMotion = false
let mediaQuery: MediaQueryList | null = null

function randBetween(min: number, max: number): number {
  return min + Math.random() * (max - min)
}

function stop(): void {
  if (rafId !== null) {
    cancelAnimationFrame(rafId)
    rafId = null
  }
}

function createParticles(cfg: ParticleEffectConfig, w: number, h: number): Particle[] {
  const [minSize, maxSize] = cfg.sizeRange
  const [minSpeed, maxSpeed] = cfg.speedRange
  const [driftMin, driftMax] = cfg.driftX ?? [-0.2, 0.2]
  const palette = cfg.colors.length > 0 ? cfg.colors : ['rgba(255, 255, 255, 0.75)']

  return Array.from({ length: cfg.count }, (_, index) => {
    const baseSpeed = randBetween(minSpeed, maxSpeed)
    const vy = cfg.motion === 'fall' ? baseSpeed : cfg.motion === 'rise' ? -baseSpeed : 0
    const vx = cfg.motion === 'twinkle' ? 0 : randBetween(driftMin, driftMax)
    return {
      x: Math.random() * w,
      y: Math.random() * h,
      r: randBetween(minSize, maxSize),
      vx,
      vy,
      phase: Math.random() * Math.PI * 2,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.03,
      color: palette[index % palette.length]!,
    }
  })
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

function drawShape(ctx: CanvasRenderingContext2D, shape: ParticleEffectConfig['shape'], p: Particle): void {
  if (shape === 'circle') {
    ctx.beginPath()
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2)
    ctx.fillStyle = p.color
    ctx.fill()
    return
  }

  ctx.save()
  ctx.translate(p.x, p.y)
  ctx.rotate(p.rot)
  ctx.fillStyle = p.color

  if (shape === 'petal') {
    ctx.beginPath()
    ctx.ellipse(0, 0, p.r, p.r * 0.58, 0, 0, Math.PI * 2)
    ctx.fill()
  } else if (shape === 'square') {
    ctx.fillRect(-p.r * 0.65, -p.r * 0.65, p.r * 1.3, p.r * 1.3)
  } else if (shape === 'diamond') {
    ctx.beginPath()
    ctx.moveTo(0, -p.r)
    ctx.lineTo(p.r * 0.65, 0)
    ctx.lineTo(0, p.r)
    ctx.lineTo(-p.r * 0.65, 0)
    ctx.closePath()
    ctx.fill()
  } else if (shape === 'star') {
    const inner = p.r * 0.34
    ctx.beginPath()
    for (let i = 0; i < 8; i += 1) {
      const radius = i % 2 === 0 ? p.r : inner
      const angle = (i * Math.PI) / 4
      const x = Math.cos(angle) * radius
      const y = Math.sin(angle) * radius
      if (i === 0) ctx.moveTo(x, y)
      else ctx.lineTo(x, y)
    }
    ctx.closePath()
    ctx.fill()
  } else if (shape === 'line') {
    ctx.strokeStyle = p.color
    ctx.lineWidth = Math.max(1, p.r * 0.35)
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(0, -p.r * 1.4)
    ctx.lineTo(0, p.r * 1.4)
    ctx.stroke()
  }

  ctx.restore()
}

function renderFrame(ctx: CanvasRenderingContext2D, cfg: ParticleEffectConfig, step: boolean): void {
  ctx.clearRect(0, 0, width, height)

  if (cfg.glow) {
    const gx = width * cfg.glow.xRatio
    const gy = height * cfg.glow.yRatio
    const glow = ctx.createRadialGradient(gx, gy, 6, gx, gy, cfg.glow.radius)
    glow.addColorStop(0, cfg.glow.colors[0])
    glow.addColorStop(0.38, cfg.glow.colors[1])
    glow.addColorStop(1, 'rgba(255, 255, 255, 0)')
    ctx.fillStyle = glow
    ctx.fillRect(0, 0, width, height)
  }

  const sway = cfg.sway ?? (cfg.motion === 'twinkle' ? 0 : 0.25)

  for (const p of particles) {
    if (step) {
      p.phase += 0.02
      if (cfg.motion !== 'twinkle') {
        p.x += p.vx + Math.sin(p.phase) * sway
        p.y += p.vy
        p.rot += p.vrot
        if (cfg.motion === 'fall' && p.y > height + 14) {
          p.y = -12
          p.x = Math.random() * width
        } else if (cfg.motion === 'rise' && p.y < -14) {
          p.y = height + 12
          p.x = Math.random() * width
        }
        if (p.x < -14) p.x = width + 12
        if (p.x > width + 14) p.x = -12
      }
    }

    if (cfg.motion === 'twinkle') {
      const alpha = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(p.phase * 1.6))
      ctx.save()
      ctx.globalAlpha = alpha
      drawShape(ctx, cfg.shape, p)
      ctx.restore()
    } else {
      drawShape(ctx, cfg.shape, p)
    }
  }
}

function sync(reseed = false): void {
  stop()
  const canvas = canvasRef.value
  const cfg = activeEffect.value
  if (!canvas || !cfg) return

  const ctx = resizeCanvas(canvas)
  if (!ctx) return

  if (reseed || particles.length === 0) {
    particles = createParticles(cfg, width, height)
  }

  if (reducedMotion || document.hidden) {
    renderFrame(ctx, cfg, false)
    return
  }

  const loop = () => {
    if (document.hidden || reducedMotion || activeEffect.value !== cfg) {
      rafId = null
      return
    }
    renderFrame(ctx, cfg, true)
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

watch([activeEffect, canvasRef], () => sync(true), { flush: 'post' })

onScopeDispose(() => {
  stop()
  mediaQuery?.removeEventListener?.('change', handleMotionChange)
  window.removeEventListener('resize', handleResize)
  document.removeEventListener('visibilitychange', handleVisibility)
})
</script>

<template>
  <canvas
    v-if="activeEffect"
    ref="canvasRef"
    class="pointer-events-none fixed inset-0 -z-1 h-full w-full"
    aria-hidden="true"
  />
</template>
