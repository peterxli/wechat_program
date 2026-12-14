import { api, maxImageBytes, type Schemas } from './api/client'

type ImageUpload = Schemas['AssetBase64UploadRequest']
const imageFormats = [
  { signature: [0xff, 0xd8, 0xff], filename: 'photo.jpg', contentType: 'image/jpeg' },
  {
    signature: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    filename: 'photo.png',
    contentType: 'image/png',
  },
  { signature: [0x47, 0x49, 0x46, 0x38, 0x37, 0x61], filename: 'photo.gif', contentType: 'image/gif' },
  { signature: [0x47, 0x49, 0x46, 0x38, 0x39, 0x61], filename: 'photo.gif', contentType: 'image/gif' },
  { signature: [0x52, 0x49, 0x46, 0x46], webp: true, filename: 'photo.webp', contentType: 'image/webp' },
] as const

export function imageUpload(bytes: ArrayBuffer, bizType: ImageUpload['bizType']): ImageUpload {
  const data = new Uint8Array(bytes)
  const format = imageFormats.find(
    (item) =>
      item.signature.every((byte, i) => data[i] === byte) &&
      (!('webp' in item) || [0x57, 0x45, 0x42, 0x50].every((byte, i) => data[8 + i] === byte)),
  )
  if (!format) throw new Error('压缩后的文件不是支持的图片，请重新选择')
  return {
    bizType,
    filename: format.filename,
    contentType: format.contentType,
    base64Data: uni.arrayBufferToBase64(bytes),
  }
}

async function compress(
  src: string,
  width: number,
  height: number,
  quality: number,
): Promise<ArrayBuffer> {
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
  const root = document.querySelector('.tk-root') ?? document.body
  context.fillStyle = getComputedStyle(root).getPropertyValue('--c-on-strong').trim()
  context.fillRect(0, 0, width, height)
  context.drawImage(image, 0, 0, width, height)
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(
      (value) => (value ? resolve(value) : reject(new Error('图片压缩失败，请重新选择'))),
      'image/jpeg',
      quality / 100,
    ),
  )
  return blob.arrayBuffer()
  // #endif
  // #ifndef H5
  const filePath = await new Promise<string>((resolve, reject) =>
    uni.compressImage({
      src,
      quality,
      compressedWidth: width,
      compressedHeight: height,
      success: (x) => resolve(x.tempFilePath),
      fail: () => reject(new Error('图片压缩失败，请重新选择')),
    }),
  )
  return new Promise<ArrayBuffer>((resolve, reject) =>
    wx.getFileSystemManager().readFile({
      filePath,
      success: ({ data }) => {
        if (data instanceof ArrayBuffer) resolve(data)
        else reject(new Error('无法读取压缩图片，请重新选择'))
      },
      fail: () => reject(new Error('无法读取压缩图片，请重新选择')),
    }),
  )
  // #endif
}

async function uploadSelected(src: string, bizType: ImageUpload['bizType']) {
  const size = await new Promise<{ width: number; height: number }>((resolve, reject) =>
    uni.getImageInfo({
      src,
      success: resolve,
      fail: () => reject(new Error('无法读取图片尺寸，请重新选择')),
    }),
  )
  for (const [maxSide, quality] of [
    [1200, 80],
    [1200, 45],
    [1080, 40],
    [800, 35],
    [640, 30],
    [480, 25],
    [360, 20],
  ]) {
    const ratio = Math.min(1, maxSide / Math.max(size.width, size.height))
    const bytes = await compress(
      src,
      Math.max(1, Math.round(size.width * ratio)),
      Math.max(1, Math.round(size.height * ratio)),
      quality,
    )
    if (bytes.byteLength <= maxImageBytes) {
      return (await api('/assets/upload-base64', 'POST', { body: imageUpload(bytes, bizType) })).url
    }
  }
  throw new Error('压缩后图片仍然过大，请裁剪后重新上传')
}

export async function chooseAndUpload(count: number, bizType: ImageUpload['bizType']) {
  const paths = await new Promise<string[]>((resolve, reject) => {
    const onFail = (x: { errMsg?: string }) =>
      reject(
        new Error(
          x.errMsg?.includes('cancel') ? '已取消选择图片' : '无法打开相机或相册，请检查隐私授权',
        ),
      )
    // #ifdef MP-WEIXIN
    if (typeof wx !== 'undefined' && typeof wx.chooseMedia === 'function') {
      wx.chooseMedia({
        count,
        mediaType: ['image'],
        sourceType: ['camera', 'album'],
        sizeType: ['compressed', 'original'],
        success: (x) => resolve((x.tempFiles || []).map((f) => f.tempFilePath).filter(Boolean)),
        fail: onFail,
      })
      return
    }
    // #endif
    uni.chooseImage({
      count,
      sourceType: ['camera', 'album'],
      success: (x) => resolve(Array.isArray(x.tempFilePaths) ? x.tempFilePaths : [x.tempFilePaths]),
      fail: onFail,
    })
  })
  const urls: string[] = []
  try {
    for (const src of paths) urls.push(await uploadSelected(src, bizType))
  } finally {
    // #ifdef H5
    for (const src of paths) if (src.startsWith('blob:')) URL.revokeObjectURL(src)
    // #endif
  }
  return urls
}

export async function recognizeInventoryImages() {
  const imageUrls = await chooseAndUpload(5, 'SAM_ORDER_IMAGE')
  const result = await api('/inventory/recognize-image', 'POST', { body: { imageUrls } })
  return {
    candidates: result.candidates.map((item) => ({
      ...item,
      selected: item.isFood && item.selectedByDefault,
    })),
    warning: !result.candidates.some((item) => item.isFood)
      ? '图片较模糊或未识别到食材，请重拍上传或改用手动快速录入'
      : '',
  }
}
