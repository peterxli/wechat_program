import { Buffer } from 'node:buffer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { assetUrl, type Schemas } from '../src/api/client'
import { chooseAndUpload, imageUpload, recognizeInventoryImages } from '../src/media'
import { familyInvitePath, SEASONING_STAGE_LABELS, uncertainRecipeLabels } from '../src/domain'

vi.hoisted(() => vi.stubEnv('VITE_TRANSPORT_MODE', 'httpsRequest'))
afterEach(() => vi.unstubAllGlobals())

const jpeg = Uint8Array.of(255, 216, 255, 224, 255, 217)
const uploaded = {
  key: 'photo.jpg',
  url: '/api/v1/assets/photo.jpg',
  contentType: 'image/jpeg',
  fileSize: jpeg.length,
}
type Request = {
  url: string
  data: unknown
  success: (response: { statusCode: number; data: unknown }) => void
}

function browserFixture(reply: (options: Request) => void, bytes = jpeg) {
  const request = vi.fn(reply)
  const uploadFile = vi.fn()
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({ fillRect: vi.fn(), drawImage: vi.fn() }),
    toBlob: vi.fn((callback: (blob: Blob) => void, mime: string) =>
      callback(new Blob([bytes], { type: mime })),
    ),
  }
  vi.stubGlobal('uni', {
    chooseImage: (opts: { success: (args: { tempFilePaths: string[] }) => void }) =>
      opts.success({ tempFilePaths: ['blob:fixture-image-without-extension'] }),
    getImageInfo: (opts: { success: (args: { width: number; height: number }) => void }) =>
      opts.success({ width: 2400, height: 1600 }),
    arrayBufferToBase64: (data: ArrayBuffer) => Buffer.from(data).toString('base64'),
    request,
    uploadFile,
  })
  vi.stubGlobal('document', { createElement: () => canvas, querySelector: () => null, body: {} })
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '' }))
  vi.stubGlobal(
    'Image',
    class {
      onload?: () => void
      set src(_value: string) {
        this.onload?.()
      }
    },
  )
  return { canvas, request, uploadFile }
}

describe('image upload contract', () => {
  it.each<Schemas['AssetBizType']>(['RECIPE_PHOTO', 'SAM_ORDER_IMAGE', 'AVATAR'])(
    'uploads an extensionless H5 selection as JPEG JSON for %s',
    async (bizType) => {
      const { canvas, request, uploadFile } = browserFixture((options) =>
        options.success({ statusCode: 201, data: { code: 'OK', data: uploaded } }),
      )
      await expect(chooseAndUpload(1, bizType)).resolves.toEqual([uploaded.url])
      expect(canvas).toMatchObject({ width: 1200, height: 800 })
      expect(canvas.toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', 0.8)
      expect(request).toHaveBeenCalledOnce()
      expect(request).toHaveBeenCalledWith(
        expect.objectContaining({
          url: expect.stringMatching(/\/assets\/upload-base64$/),
          method: 'POST',
          data: {
            bizType,
            filename: 'photo.jpg',
            contentType: 'image/jpeg',
            base64Data: Buffer.from(jpeg).toString('base64'),
          },
        }),
      )
      expect(uploadFile).not.toHaveBeenCalled()
    },
  )

  it.each([
    ['photo.png', 'image/png', [137, 80, 78, 71, 13, 10, 26, 10]],
    ['photo.gif', 'image/gif', [71, 73, 70, 56, 57, 97]],
    ['photo.webp', 'image/webp', [82, 73, 70, 70, 20, 0, 0, 0, 87, 69, 66, 80]],
  ] as const)(
    'matches %s to encoded bytes even if the platform changes the format',
    (filename, contentType, bytes) => {
      browserFixture(vi.fn())
      expect(imageUpload(Uint8Array.from(bytes).buffer, 'AVATAR')).toMatchObject({
        filename,
        contentType,
        base64Data: Buffer.from(bytes).toString('base64'),
      })
    },
  )

  it('rejects unsupported content before sending the request', async () => {
    const { request } = browserFixture(
      vi.fn(),
      Uint8Array.of(82, 73, 70, 70, 0, 0, 0, 0, 87, 65, 86, 69),
    )
    await expect(chooseAndUpload(1, 'AVATAR')).rejects.toThrow('不是支持的图片')
    expect(request).not.toHaveBeenCalled()
  })

  it('surfaces the original upload failure without calling OCR', async () => {
    const { request } = browserFixture((options) =>
      options.success({
        statusCode: 400,
        data: { code: 'INVALID_FILE_TYPE', message: '文件扩展名与实际图片类型不一致' },
      }),
    )
    await expect(recognizeInventoryImages()).rejects.toMatchObject({
      status: 400,
      code: 'INVALID_FILE_TYPE',
      message: '文件扩展名与实际图片类型不一致',
    })
    expect(request).toHaveBeenCalledOnce()
  })

  it('preserves OCR errors after a successful upload', async () => {
    browserFixture((options) =>
      options.success(
        options.url.endsWith('/upload-base64')
          ? { statusCode: 201, data: { data: uploaded } }
          : { statusCode: 503, data: { code: 'OCR_UNAVAILABLE', message: '识别服务不可用' } },
      ),
    )
    await expect(recognizeInventoryImages()).rejects.toMatchObject({
      status: 503,
      code: 'OCR_UNAVAILABLE',
      message: '识别服务不可用',
    })
  })

  it('shows the empty recognition hint only after a successful response without food items', async () => {
    browserFixture((options) =>
      options.success(
        options.url.endsWith('/upload-base64')
          ? { statusCode: 201, data: { data: uploaded } }
          : { statusCode: 200, data: { data: { candidates: [], emptyWarning: '没有食材' } } },
      ),
    )
    await expect(recognizeInventoryImages()).resolves.toMatchObject({
      warning: expect.stringContaining('未识别到食材'),
    })
  })

  it('uses the configured origin to display a relative asset and preserves an absolute upload URL', () => {
    expect(assetUrl(uploaded.url, 'https://fixture.example/api/v1')).toBe(
      'https://fixture.example' + uploaded.url,
    )
    expect(assetUrl('https://images.example/photo.jpg', 'https://fixture.example/api/v1')).toBe(
      'https://images.example/photo.jpg',
    )
    expect(assetUrl(uploaded.url, '/api/v1')).toBe(uploaded.url)
  })
})

describe('contract labels and invitations', () => {
  it('uses the authoritative invite sharePath and escapes a legacy token fallback', () => {
    expect(
      familyInvitePath({ token: 'old', sharePath: '/pages/onboarding/index?inviteToken=server' }),
    ).toBe('/pages/onboarding/index?inviteToken=server')
    expect(familyInvitePath({ token: 'x/y&z', sharePath: '' })).toBe(
      '/pages/onboarding/index?inviteToken=x%2Fy%26z',
    )
  })

  it('uses the precise seasoning stage labels', () => {
    expect(SEASONING_STAGE_LABELS).toEqual({
      NO_SALT: '无盐无调味（<12月）',
      LIGHT_SALT: '少盐少酱油·逐步大人同吃',
      FAMILY_LIGHT: '家庭清淡同吃（24月+）',
    })
  })

  it('labels known uncertain fields in Chinese and never shows unknown raw field names', () => {
    expect(
      uncertainRecipeLabels([
        'targetAudience',
        'ingredients',
        'steps',
        'mealTypes',
        'babyPrepNotes',
        'futureField',
        'constructor',
      ]),
    ).toEqual(['适用对象', '食材', '做法', '适用餐次', '宝宝处理细节', '其他内容'])
  })
})
