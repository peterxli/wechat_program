import { maxImageBytes, upload, type Schemas } from './api/client'
async function compress(src: string, width: number, height: number, quality: number): Promise<string> {
  // #ifdef H5
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const element = new Image()
    element.onload = () => resolve(element)
    element.onerror = () => reject(new Error('无法读取图片，请重新选择'))
    element.src = src
  })
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('图片压缩失败，请重新选择')
  context.fillStyle = getComputedStyle(document.querySelector('.tk-root') ?? document.body).getPropertyValue('--c-on-strong').trim()
  context.fillRect(0, 0, width, height)
  context.drawImage(image, 0, 0, width, height)
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (value) => (value ? resolve(value) : reject(new Error('图片压缩失败，请重新选择'))),
      'image/jpeg',
      quality / 100,
    ),
  )
  return URL.createObjectURL(blob)
  // #endif
  // #ifndef H5
  return new Promise<string>((resolve, reject) =>
    uni.compressImage({
      src,
      quality,
      compressedWidth: width,
      compressedHeight: height,
      success: (x) => resolve(x.tempFilePath),
      fail: () => reject(new Error('图片压缩失败，请重新选择')),
    }),
  )
  // #endif
}
function release(path: string) {
  // #ifdef H5
  if (path.startsWith('blob:')) URL.revokeObjectURL(path)
  // #endif
}
export async function chooseAndUpload(count: number, bizType: Schemas['AssetBizType']) {
  const paths = await new Promise<string[]>((resolve, reject) =>
    uni.chooseImage({
      count,
      sourceType: ['camera', 'album'],
      success: (x) => resolve(Array.isArray(x.tempFilePaths) ? x.tempFilePaths : [x.tempFilePaths]),
      fail: (x) =>
        reject(
          new Error(
            x.errMsg.includes('cancel') ? '已取消选择图片' : '无法打开相机或相册，请检查隐私授权',
          ),
        ),
    }),
  )
  const urls: string[] = []
  for (const src of paths) {
    const size = await new Promise<{ width: number; height: number }>((resolve, reject) =>
      uni.getImageInfo({
        src,
        success: resolve,
        fail: () => reject(new Error('无法读取图片尺寸，请重新选择')),
      }),
    )
    let acceptedPath: string | undefined
    for (const [maxSide, quality] of [
      [1200, 80],
      [1200, 45],
      [1080, 40],
      [800, 35],
    ]) {
      const ratio = Math.min(1, maxSide / Math.max(size.width, size.height))
      const filePath = await compress(
        src,
        Math.max(1, Math.round(size.width * ratio)),
        Math.max(1, Math.round(size.height * ratio)),
        quality,
      )
      const info = await new Promise<{ size: number }>((resolve, reject) =>
        uni.getFileInfo({
          filePath,
          success: resolve,
          fail: () => reject(new Error('无法读取压缩图片，请重新选择')),
        }),
      )
      if (info.size <= maxImageBytes) {
        acceptedPath = filePath
        break
      }
      release(filePath)
    }
    if (!acceptedPath) throw new Error('压缩后图片仍然过大，请裁剪后重新上传')
    try {
      urls.push((await upload(acceptedPath, bizType)).url)
    } finally {
      release(acceptedPath)
    }
  }
  return urls
}
