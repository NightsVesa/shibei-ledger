/** 客户端异步缩放并压缩用户选择的背景图，避免同步 toDataURL 阻塞主线程。 */

const MAX_DATA_URL_LENGTH = 480_000
const MAX_BLOB_BYTES = Math.floor((MAX_DATA_URL_LENGTH - 32) * 0.75)
const MAX_DIMENSIONS = [1600, 1280, 960] as const
const QUALITIES = [0.82, 0.72, 0.62, 0.5] as const

async function loadImage(file: File): Promise<{ source: CanvasImageSource; width: number; height: number; release: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file)
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        release: () => bitmap.close(),
      }
    } catch {
      // 回退到 Image 解码
    }
  }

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

function encodeCanvasBlob(canvas: HTMLCanvasElement, mime: string, quality: number): Promise<Blob | null> {
  if (typeof canvas.toBlob !== 'function') return Promise.resolve(null)
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mime, quality)
  })
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(new Error('图片编码失败，请重试。'))
    reader.readAsDataURL(blob)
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

    let webpSupported = true

    for (const maxEdge of MAX_DIMENSIONS) {
      const scale = Math.min(1, maxEdge / Math.max(loaded.width, loaded.height))
      canvas.width = Math.max(1, Math.round(loaded.width * scale))
      canvas.height = Math.max(1, Math.round(loaded.height * scale))
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(loaded.source, 0, 0, canvas.width, canvas.height)

      const mimes: ReadonlyArray<'image/webp' | 'image/jpeg'> = webpSupported
        ? ['image/webp', 'image/jpeg']
        : ['image/jpeg']

      for (const mime of mimes) {
        for (const quality of QUALITIES) {
          const blob = await encodeCanvasBlob(canvas, mime, quality)
          if (blob) {
            if (blob.type !== mime) {
              if (mime === 'image/webp') webpSupported = false
              break
            }
            if (blob.size <= MAX_BLOB_BYTES) {
              const dataUrl = await blobToDataUrl(blob)
              if (dataUrl.startsWith(`data:${mime};base64,`) && dataUrl.length <= MAX_DATA_URL_LENGTH) {
                return dataUrl
              }
            }
            continue
          }
          const dataUrl = canvas.toDataURL(mime, quality)
          if (!dataUrl.startsWith(`data:${mime};base64,`)) {
            if (mime === 'image/webp') webpSupported = false
            break
          }
          if (dataUrl.length <= MAX_DATA_URL_LENGTH) {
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
