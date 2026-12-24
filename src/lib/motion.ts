/** 统一运动参数。金额始终即时更新，动画只作用于呈现。 */
import { animate, spring, type AnimationPlaybackControls } from 'motion'
import { onMounted, onScopeDispose, type ObjectDirective, type Ref } from 'vue'

export const motionSpring = { type: 'spring', visualDuration: 0.24, bounce: 0.06 } as const
export const sheetReboundSpring = { type: 'spring', visualDuration: 0.28, bounce: 0.08 } as const
export const receiptEase = [0.22, 1, 0.36, 1] as const
const running = new Set<AnimationPlaybackControls>()

export function canAnimate(element: Element): boolean {
  return element.isConnected && typeof element.animate === 'function' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function trackAnimation(animation: AnimationPlaybackControls): AnimationPlaybackControls {
  running.add(animation)
  void animation.finished.then(() => running.delete(animation), () => running.delete(animation))
  return animation
}

export function stopAnimation(animation?: AnimationPlaybackControls): void {
  if (!animation) return
  running.delete(animation)
  animation.stop()
}

export function installMotion(): void {
  const root = document.documentElement
  // Motion 生成物理弹簧曲线，CSS 负责合成，保留旧浏览器的贝塞尔回退。
  if (CSS.supports('animation-timing-function', 'linear(0, 1)')) {
    root.style.setProperty('--spring-panel', String(spring(0.28, 0.04)))
    root.style.setProperty('--spring-page', String(spring(0.22, 0.02)))
    root.style.setProperty('--spring-control', String(spring(0.18, 0.08)))
  }
  window.matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', (event) => {
    if (event.matches) for (const animation of running) animation.complete()
  })
}

/** 单例 IntersectionObserver 共享管理全部小票入场，避免挂载时逐票同步测量触发布局抖动。 */
const revealCallbacks = new WeakMap<Element, (entry: IntersectionObserverEntry) => void>()
let sharedRevealObserver: IntersectionObserver | null = null

function getRevealObserver(): IntersectionObserver | null {
  if (typeof IntersectionObserver === 'undefined') return null
  if (!sharedRevealObserver) {
    sharedRevealObserver = new IntersectionObserver(
      (entries) => {
        for (let i = 0; i < entries.length; i += 1) {
          const entry = entries[i]!
          const cb = revealCallbacks.get(entry.target)
          if (cb) cb(entry)
        }
      },
      { rootMargin: '0px 0px -16px 0px' },
    )
  }
  return sharedRevealObserver
}

/** 仅对初始位于视口下方的小票在滚入时轻柔落位，避免与首屏切页动画重叠造成闪烁。 */
export function useReceiptReveal(element: Ref<HTMLElement | null>): void {
  let observedTarget: HTMLElement | null = null
  let animation: AnimationPlaybackControls | undefined

  onMounted(() => {
    const target = element.value
    if (!target || !canAnimate(target)) return
    const observer = getRevealObserver()
    if (!observer) return

    let firstObservation = true
    observedTarget = target
    revealCallbacks.set(target, (entry) => {
      if (firstObservation) {
        firstObservation = false
        const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0
        // 首次回调即位于首屏内：直接取消监听，零同步 getBoundingClientRect 布局抖动。
        if (entry.isIntersecting || (viewportHeight > 0 && entry.boundingClientRect.top < viewportHeight * 0.94)) {
          observer.unobserve(target)
          revealCallbacks.delete(target)
          return
        }
      }
      if (!entry.isIntersecting) return
      observer.unobserve(target)
      revealCallbacks.delete(target)
      if (canAnimate(target)) {
        animation = trackAnimation(
          animate(target, { opacity: [0.68, 1], y: [10, 0] }, { duration: 0.28, ease: receiptEase }),
        )
      }
    })
    observer.observe(target)
  })

  onScopeDispose(() => {
    if (observedTarget) {
      sharedRevealObserver?.unobserve(observedTarget)
      revealCallbacks.delete(observedTarget)
      observedTarget = null
    }
    stopAnimation(animation)
  })
}

const amountAnimations = new WeakMap<HTMLElement, AnimationPlaybackControls>()
export const vAmountChange: ObjectDirective<HTMLElement, string | number> = {
  updated(element, binding) {
    if (binding.value === binding.oldValue || !canAnimate(element)) return
    stopAnimation(amountAnimations.get(element))
    amountAnimations.set(element, trackAnimation(animate(
      element,
      { opacity: [0.78, 1], y: [2, 0] },
      { duration: 0.14, ease: receiptEase },
    )))
  },
  beforeUnmount(element) { stopAnimation(amountAnimations.get(element)); amountAnimations.delete(element) },
}

/** 向上越界拖动时施加橡皮筋阻尼，避免硬撞边界的生硬感。 */
export function applySheetRubberBand(delta: number, limit = 26): number {
  if (delta >= 0) return delta
  const abs = -delta
  return -((abs * limit) / (abs + limit * 2.2))
}

/** 超过阈值、或快速向下轻扫才关闭，小幅拖动与取消手势会回弹。 */
export function shouldDismissSheet(
  distance: number,
  elapsed: number,
  height: number,
  velocity = 0,
): boolean {
  if (distance <= 0) return false
  const averageVelocity = distance / Math.max(1, elapsed)
  const peakVelocity = Math.max(averageVelocity, velocity)
  return distance > Math.min(120, height * 0.24) || (distance > 24 && peakVelocity > 0.65)
}
