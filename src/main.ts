/** 应用入口，字体均由本地资源提供，等宽拉丁与中文点阵字体在主样式中按 WOFF2 子集声明。 */
import './assets/main.css'
import './assets/themes.css'

import { createPinia } from 'pinia'
import { createApp } from 'vue'
import App from './App.vue'
import { router } from './router'
import { hydrateCachedAppearance } from './lib/appearance'
import { recoverFromChunkError } from './lib/chunk-recovery'
import { installMotion } from './lib/motion'

hydrateCachedAppearance()

window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault()
  recoverFromChunkError()
})

const app = createApp(App)
installMotion()

// 顺序要求：pinia 必须先于 router —— 路由守卫里会用到 session store。
app.use(createPinia())
app.use(router)
app.mount('#app')
