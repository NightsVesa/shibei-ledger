# 拾贝记账远程主题推送指南

本目录中的 [catalog.json](./catalog.json) 是官方远程主题清单。  
更新该文件并推送到主分支后，所有已开启远程主题源的拾贝实例无需发版、无需数据库迁移，会在缓存周期内自动拉取并校验新主题。

## 推送新主题步骤

1. 在 `themes/catalog.json` 的 `themes` 数组中添加新主题，并更新顶部 `catalogVersion`（建议用日期如 `2026.09.20`）。
2. 运行本地校验，确认字段格式、安全白名单与 WCAG AA 对比度全部通过：
   ```bash
   npm run themes:check
   ```
3. 提交并推送 `themes/catalog.json`（若携带了新的静态图片资源，可同时托管在 HTTPS CDN 或本仓库配合 jsDelivr 地址）。

## 主题条目示例

```json
{
  "id": "mid-autumn-2026",
  "version": 1,
  "name": "桂影明月",
  "badge": "中秋",
  "group": "limited",
  "publishedAt": "2026-09-20",
  "palette": {
    "counter": "#1b2338",
    "counterInk": "#f6f1e4",
    "counterInkSoft": "#c6c0ad",
    "darkBackdrop": true,
    "gradient": "linear-gradient(165deg, #161d30 0%, #24304c 100%)",
    "patternOpacity": 0.22
  },
  "backdropImage": {
    "url": "https://cdn.jsdelivr.net/gh/NightsVesa/shibei-ledger@main/themes/assets/mid-autumn.webp",
    "mode": "cover",
    "scrimOpacity": 0.24
  },
  "effect": {
    "motion": "rise",
    "shape": "diamond",
    "count": 28,
    "sizeRange": [2.2, 4.8],
    "speedRange": [0.25, 0.7],
    "sway": 0.35,
    "colors": ["rgba(255, 224, 152, 0.72)", "rgba(244, 198, 108, 0.58)"],
    "glow": {
      "xRatio": 0.84,
      "yRatio": 0.14,
      "radius": 120,
      "colors": ["rgba(255, 240, 196, 0.34)", "rgba(218, 228, 255, 0.08)"]
    }
  },
  "schedule": {
    "startsAt": "2026-09-20",
    "endsAt": "2026-10-01",
    "featured": true,
    "tagline": "中秋限定「桂影明月」已上线"
  }
}
```

## 下架约定

下架旧限定主题时，**请设置 `"archived": true` 而不是直接删除该条目**。这样设置面板不再展示它，但此前选中该主题的用户仍可正常渲染，直到主动切换。
