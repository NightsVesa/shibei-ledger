/** 配合 KeepAlive 抑制非当前页的后台重算与重复请求，切回时自动补刷一次。 */
import { getCurrentInstance, onActivated, onDeactivated } from 'vue'

export function useActiveGuard() {
  let active = true
  let pending: (() => void) | null = null

  if (getCurrentInstance()) {
    onDeactivated(() => {
      active = false
    })
    onActivated(() => {
      active = true
      if (pending) {
        const task = pending
        pending = null
        task()
      }
    })
  }

  function runWhenActive(task: () => void): void {
    if (active) {
      pending = null
      task()
    } else {
      pending = task
    }
  }

  return { runWhenActive }
}
