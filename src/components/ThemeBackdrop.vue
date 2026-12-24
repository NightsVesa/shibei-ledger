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
let resizeRafId: number | null = null
let syncRafId: number | null = null
let particles: Particle[] = []
let width = 0
let height = 0
let reducedMotion = false
let mediaQuery: MediaQueryList | null = null
let glowCanvas: HTMLCanvasElement | null = null
let glowKey = ''

/** 预计算 8 顶点星形单位坐标，避免 60fps 循环内每帧每粒子调用 16 次三角函数。 */
const STAR_UNIT_POINTS: ReadonlyArray<readonly [number, number]> = Array.from({ length: 8 }, (_, i) => {
  const scale = i % 2 === 0 ? 1 : 0.34
  const angle = (i * Math.PI) / 4
  return [Math.cos(angle) * scale, Math.sin(angle) * scale] as const
})

function randBetween(min: number, max: number): number {
  return min + Math.random() * (max - min)
}

function stop(): void {
  if (rafId !== null) {
    cancelAnimationFrame(rafId)
    rafId = null
  }
  if (syncRafId !== null) {
    cancelAnimationFrame(syncRafId)
    syncRafId = null
  }
}

function ensureGlowLayer(cfg: ParticleEffectConfig): HTMLCanvasElement | null {
  if (!cfg.glow || width <= 0 || height <= 0) {
    glowCanvas = null
    glowKey = ''
    return null
  }
  const key = `${width}x${height}:${cfg.glow.xRatio}:${cfg.glow.yRatio}:${cfg.glow.radius}:${cfg.glow.colors[0]}:${cfg.glow.colors[1]}`
  if (glowCanvas && glowKey === key) return glowCanvas

  // 柔和径向光晕按 0.5x 分辨率离屏光栅化再双线性放大，切主题时将像素填充与纹理上传量降低 75%。
  const scale = 0.5
  const gw = Math.max(1, Math.floor(width * scale))
  const gh = Math.max(1, Math.floor(height * scale))
  const offscreen = glowCanvas ?? document.createElement('canvas')
  offscreen.width = gw
  offscreen.height = gh
  const gctx = offscreen.getContext('2d')
  if (!gctx) return null
  gctx.clearRect(0, 0, gw, gh)
  const gx = gw * cfg.glow.xRatio
  const gy = gh * cfg.glow.yRatio
  const glow = gctx.createRadialGradient(gx, gy, Math.max(2, 6 * scale), gx, gy, cfg.glow.radius * scale)
  glow.addColorStop(0, cfg.glow.colors[0])
  glow.addColorStop(0.38, cfg.glow.colors[1])
  glow.addColorStop(1, 'rgba(255, 255, 255, 0)')
  gctx.fillStyle = glow
  gctx.fillRect(0, 0, gw, gh)

  glowCanvas = offscreen
  glowKey = key
  return offscreen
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
    ctx.beginPath()
    for (let i = 0; i < 8; i += 1) {
      const [ux, uy] = STAR_UNIT_POINTS[i]!
      const x = ux * p.r
      const y = uy * p.r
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

  const glow = ensureGlowLayer(cfg)
  if (glow) {
    ctx.drawImage(glow, 0, 0, width, height)
  }

  const sway = cfg.sway ?? (cfg.motion === 'twinkle' ? 0 : 0.25)
  const isTwinkle = cfg.motion === 'twinkle'

  for (let i = 0; i < particles.length; i += 1) {
    const p = particles[i]!
    if (step) {
      p.phase += 0.02
      if (!isTwinkle) {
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

    if (isTwinkle) {
      ctx.globalAlpha = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(p.phase * 1.6))
    }
    drawShape(ctx, cfg.shape, p)
  }

  if (isTwinkle) {
    ctx.globalAlpha = 1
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
  if (resizeRafId !== null) return
  resizeRafId = requestAnimationFrame(() => {
    resizeRafId = null
    const nextW = window.innerWidth
    const nextH = window.innerHeight
    // 忽略移动端地址栏显隐导致的细微高度抖动，避免重建画布与粒子闪跳。
    if (nextW === width && Math.abs(nextH - height) < 60) return
    sync(true)
  })
}

function handleVisibility(): void {
  sync(false)
}

function handleMotionChange(event: MediaQueryListEvent): void {
  reducedMotion = event.matches
  sync(false)
}

/** 延后到下一帧启动画布与光晕重绘，避免与主题 CSS 变量切换同帧触发强制同步布局卡顿。 */
function scheduleSync(reseed = false): void {
  stop()
  if (!activeEffect.value) return
  if (typeof requestAnimationFrame !== 'function') {
    sync(reseed)
    return
  }
  syncRafId = requestAnimationFrame(() => {
    syncRafId = null
    sync(reseed)
  })
}

onMounted(() => {
  mediaQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null
  reducedMotion = Boolean(mediaQuery?.matches)
  mediaQuery?.addEventListener?.('change', handleMotionChange)
  window.addEventListener('resize', handleResize, { passive: true })
  document.addEventListener('visibilitychange', handleVisibility)
  scheduleSync(true)
})

watch([activeEffect, canvasRef], () => scheduleSync(true), { flush: 'post' })

onScopeDispose(() => {
  stop()
  if (resizeRafId !== null) {
    cancelAnimationFrame(resizeRafId)
    resizeRafId = null
  }
  glowCanvas = null
  glowKey = ''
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
