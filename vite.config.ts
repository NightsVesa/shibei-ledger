import { readFile, readdir } from 'node:fs/promises'
import { fileURLToPath, URL } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import vue from '@vitejs/plugin-vue'
import { defineConfig, minify } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { PWA_MANIFEST } from './pwa-manifest.ts'
import { devApi } from './tools/dev-api.ts'
import { devPwa } from './tools/dev-pwa.ts'

export default defineConfig({
  plugins: [
    vue(),
    tailwindcss(),

    // public 默认原样复制。保留独立入口和经典脚本的执行顺序，仅压缩自有游戏脚本。
    {
      name: 'minify-arcade-scripts',
      apply: 'build',
      async generateBundle() {
        const root = new URL('./public/games-static/', import.meta.url)
        for (const path of await readdir(root, { recursive: true })) {
          const file = path.replaceAll('\\', '/')
          if (!/^(?:_shared|[^/]+\/js)\/[^/]+\.js$/.test(file)) continue
          const source = await readFile(new URL(file, root), 'utf8')
          const result = await minify(file, source)
          if (result.errors.length) this.error(result.errors[0].message)
          this.emitFile({ type: 'asset', fileName: `games-static/${file}`, source: result.code })
        }
      },
    },

    // 开发服务器同时提供 API。
    devApi(),

    // 补上 dev 下缺失的 manifest（原因见该文件顶部注释）
    devPwa(),

    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'icons/apple-touch-icon.png'],
      manifest: PWA_MANIFEST,
      workbox: {
        // 预缓存应用资源与字体，不缓存 API 响应与体积较大的静态小游戏包。
        globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest,woff2}'],
        globIgnores: ['games-static/**'],
        navigateFallback: '/index.html',
        // 私人数据由 IndexedDB 和同步队列管理，API 与小游戏静态包均不走 SPA 回退。
        navigateFallbackDenylist: [/^\/api\//, /^\/games-static\//],
        // 小游戏静态包采用运行时缓存：大型库 CacheFirst、入口 HTML NetworkFirst（防发版吐旧）、带版本脚本样式 SWR。
        runtimeCaching: [
          {
            urlPattern: ({ url }) => /^\/games-static\/[^/]+\/lib\/.+\.js$/.test(url.pathname),
            handler: 'CacheFirst',
            options: {
              cacheName: 'shibei-games-vendor-v1',
              expiration: {
                maxEntries: 20,
                maxAgeSeconds: 60 * 60 * 24 * 30,
              },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern: ({ url }) => /^\/games-static\/[^/]+\/index\.html$/.test(url.pathname),
            handler: 'NetworkFirst',
            options: {
              cacheName: 'shibei-games-html-v2',
              networkTimeoutSeconds: 2,
              plugins: [{
                // 模式、昵称和挑战码只由 iframe 读取。共用静态入口，离线切模式也可命中同一缓存。
                cacheKeyWillBeUsed: async ({ request }) => {
                  const url = new URL(request.url)
                  for (const key of ['mode', 'p1', 'p2', 'seed', 'duelId', 'role', 'challenge']) {
                    url.searchParams.delete(key)
                  }
                  return url.href
                },
              }],
              expiration: {
                maxEntries: 20,
                maxAgeSeconds: 60 * 60 * 24 * 7,
              },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern: ({ url }) =>
              /^\/games-static\/.+\.(?:js|css)$/.test(url.pathname),
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'shibei-games-runtime-v2',
              expiration: {
                maxEntries: 80,
                maxAgeSeconds: 60 * 60 * 24 * 7,
              },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
        cleanupOutdatedCaches: true,
      },
      devOptions: { enabled: false },
    }),
  ],

  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      // 跨端共享的领域类型与契约；服务端侧走相对路径，以便普通 Node 也能直接跑
      '@shared': fileURLToPath(new URL('./shared', import.meta.url)),
    },
  },

  server: {
    port: 5173,
    // 默认仅绑定本机 IPv4，局域网预览须显式使用 dev:lan。
    host: '127.0.0.1',
  },

  build: {
    target: 'es2022',
    sourcemap: false,
    // 资源独立输出以便缓存，并避免 CSP 允许 data 字体来源。
    assetsInlineLimit: 0,
    // 按稳定性拆分第三方依赖与业务代码，发版更新时浏览器与 Service Worker 可长期复用 vendor 缓存。
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor-vue',
              test: /[\\/]node_modules[\\/](vue|@vue|vue-router|pinia|@vueuse)[\\/]/,
              priority: 30,
            },
            {
              name: 'vendor-zod',
              test: /[\\/]node_modules[\\/]zod[\\/]/,
              priority: 25,
            },
            {
              name: 'vendor-db',
              test: /[\\/]node_modules[\\/]dexie[\\/]/,
              priority: 25,
            },
            {
              name: 'vendor-ui',
              test: /[\\/]node_modules[\\/](reka-ui|@internationalized|motion|framer-motion|vue-sonner|@lucide)[\\/]/,
              priority: 20,
            },
          ],
        },
      },
    },
  },

  // 版本号只有一个来源：package.json。构建时注入，避免各处手写而漂移。
  define: {
    __APP_VERSION__: JSON.stringify(process.env.npm_package_version ?? '0.0.0'),
  },
})
