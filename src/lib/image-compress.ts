/** 客户端缩放并压缩用户选择的背景图，控制为安全、可跨端同步的位图 Data URL。 */

const MAX_DATA_URL_LENGTH = 480_000
const MAX_DIMENSIONS = [1600, 1280, 960] as const
const QUALITIES = [0.82, 0.72, 0.62, 0.5] as const

function loadImage(file: File): Promise<{ source: CanvasImageSource; width: number; height: number; release: () => void }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      resolve({
        source: img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        release: () => URL.revokeObjectURL(url),
      })
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('无法读取所选图片，请换一张重试。'))
    }
    img.src = url
  })
}

export async function compressBackgroundImage(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('请选择图片文件（JPG、PNG 或 WebP）。')
  }

  const loaded = await loadImage(file)
  try {
    if (loaded.width <= 0 || loaded.height <= 0) {
      throw new Error('图片尺寸无效，请重新选择。')
    }

    const canvas = document.createElement('canvas')
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('当前浏览器不支持图片压缩。')

    for (const maxEdge of MAX_DIMENSIONS) {
      const scale = Math.min(1, maxEdge / Math.max(loaded.width, loaded.height))
      canvas.width = Math.max(1, Math.round(loaded.width * scale))
      canvas.height = Math.max(1, Math.round(loaded.height * scale))
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(loaded.source, 0, 0, canvas.width, canvas.height)

      for (const mime of ['image/webp', 'image/jpeg'] as const) {
        for (const quality of QUALITIES) {
          const dataUrl = canvas.toDataURL(mime, quality)
          if (dataUrl.startsWith(`data:${mime};base64,`) && dataUrl.length <= MAX_DATA_URL_LENGTH) {
            return dataUrl
          }
        }
      }
    }

    throw new Error('图片体积过大，请选择分辨率更低或内容更简洁的图片。')
  } finally {
    loaded.release()
  }
}
