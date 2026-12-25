const SUPPORTED_IMAGE_EXT = /\.(jpe?g|png|webp|gif|bmp|avif|heic)$/i

function validateImageFile(file: File): void {
  const type = (file.type || '').toLowerCase()
  if (type === 'image/svg+xml') {
    throw new Error('不支持 SVG 格式，请上传 JPG、PNG 或 WebP 图片')
  }
  if (type && !type.startsWith('image/')) {
    throw new Error('请选择有效的图片文件（JPG、PNG、WebP）')
  }
  if (!type && !SUPPORTED_IMAGE_EXT.test(file.name)) {
    throw new Error('无法识别的图片格式，请上传 JPG、PNG 或 WebP 图片')
  }
  if (file.size > 20 * 1024 * 1024) {
    throw new Error('原始图片文件过大（超过 20MB），请换一张较小的图片')
  }
}

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(objectUrl)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl)
      reject(new Error('图片解码失败，请确认文件未损坏'))
    }
    img.src = objectUrl
  })
}

export async function compressImageFile(
  file: File,
  options?: { maxSize?: number; quality?: number },
): Promise<string> {
  validateImageFile(file)

  const maxSize = Math.max(32, options?.maxSize ?? 512)
  const quality = Math.min(1, Math.max(0.1, options?.quality ?? 0.82))

  const img = await loadImageElement(file)
  const iw = img.naturalWidth || img.width
  const ih = img.naturalHeight || img.height
  const srcSize = Math.min(iw, ih)
  if (!srcSize || srcSize <= 0) {
    throw new Error('无法读取图片尺寸')
  }

  const sx = Math.floor((iw - srcSize) / 2)
  const sy = Math.floor((ih - srcSize) / 2)
  const targetSize = Math.min(maxSize, srcSize)

  const canvas = document.createElement('canvas')
  canvas.width = targetSize
  canvas.height = targetSize
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    throw new Error('浏览器不支持 Canvas 图像处理')
  }

  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, sx, sy, srcSize, srcSize, 0, 0, targetSize, targetSize)

  const webpUrl = canvas.toDataURL('image/webp', quality)
  if (webpUrl.startsWith('data:image/webp')) {
    return webpUrl
  }

  ctx.globalCompositeOperation = 'destination-over'
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, targetSize, targetSize)
  return canvas.toDataURL('image/jpeg', quality)
}

export async function uploadGiftImage(
  file: File,
  options: { userToken?: string } = {},
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  try {
    const dataUrl = await compressImageFile(file, { maxSize: 512, quality: 0.82 })
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (options.userToken) headers['x-user-token'] = options.userToken

    const res = await fetch('/api/uploads/image', {
      method: 'POST',
      headers,
      body: JSON.stringify({ dataUrl, filename: file.name }),
    })

    const ct = res.headers.get('content-type') || ''
    const data = ct.includes('application/json')
      ? ((await res.json()) as { url?: unknown; error?: unknown })
      : null

    if (!res.ok) {
      return {
        ok: false,
        error: typeof data?.error === 'string' && data.error ? data.error : '图片上传失败，请重试',
      }
    }

    if (typeof data?.url === 'string' && data.url) {
      return { ok: true, url: data.url }
    }

    return { ok: false, error: '服务器未返回有效的图片地址' }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error && err.message ? err.message : '图片处理或上传失败',
    }
  }
}
