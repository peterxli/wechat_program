import { afterEach, describe, expect, it, vi } from 'vitest'
import { CloudContainerTransport, HttpsTransport, OfflineError, createTransport } from '../src/transport'
import { ApiError, conflictMessage, unwrap, urlFor, type Schemas } from '../src/api/client'
import {
  adoption,
  mealTypes,
  moveTag,
  split,
  validateRecipe,
  validateBaby,
  validateAdult,
} from '../src/domain'
import { cached, renew, shareFallback } from '../src/services'
import { canEdit, visibleTabs } from '../src/stores/session'

afterEach(() => vi.unstubAllGlobals())
describe('transport adapters', () => {
  it('switches adapters through public configuration', () => {
    expect(createTransport({ VITE_TRANSPORT_MODE: 'cloudContainer' })).toBeInstanceOf(
      CloudContainerTransport,
    )
    expect(createTransport({ VITE_TRANSPORT_MODE: 'httpsRequest' })).toBeInstanceOf(HttpsTransport)
  })
  it('initializes cloud once and uses the base64 JSON upload contract', async () => {
    const init = vi.fn()
    const callContainer = vi.fn((options) =>
      options.success({ statusCode: 201, data: { data: { url: '/image' } } }),
    )
    const readFile = vi.fn((options) => options.success({ data: 'AA==' }))
    vi.stubGlobal('wx', { cloud: { init, callContainer }, getFileSystemManager: () => ({ readFile }) })
    const service = new CloudContainerTransport('cloud-test', 'meals')
    await service.request('/menus/range?startDate=2026-12-12', 'GET')
    expect(unwrap(await service.upload('/temp/photo.png', 'RECIPE_PHOTO'))).toEqual({ url: '/image' })
    expect(init).toHaveBeenCalledTimes(1)
    expect(readFile).toHaveBeenCalledWith(
      expect.objectContaining({ filePath: '/temp/photo.png', encoding: 'base64' }),
    )
    expect(callContainer).toHaveBeenLastCalledWith(
      expect.objectContaining({
        path: '/api/v1/assets/upload-base64',
        method: 'POST',
        config: { env: 'cloud-test' },
        header: { 'X-WX-SERVICE': 'meals' },
        data: {
          bizType: 'RECIPE_PHOTO',
          filename: 'photo.png',
          contentType: 'image/png',
          base64Data: 'AA==',
        },
      }),
    )
  })
  it('rejects unreadable cloud images before sending', async () => {
    const callContainer = vi.fn()
    vi.stubGlobal('wx', {
      cloud: { init: vi.fn(), callContainer },
      getFileSystemManager: () => ({ readFile: (x: { fail: () => void }) => x.fail() }),
    })
    await expect(
      new CloudContainerTransport('cloud-test', 'meals').upload('/bad', 'RECIPE_PHOTO'),
    ).rejects.toThrow('无法读取图片')
    expect(callContainer).not.toHaveBeenCalled()
  })
  it('rejects an oversized encoded cloud request before calling the gateway', async () => {
    const callContainer = vi.fn()
    vi.stubGlobal('wx', {
      cloud: { init: vi.fn(), callContainer },
      getFileSystemManager: () => ({
        readFile: (x: { success: (data: { data: string }) => void }) =>
          x.success({ data: 'A'.repeat(100000) }),
      }),
    })
    await expect(
      new CloudContainerTransport('cloud-test', 'meals').upload('/oversized.jpg', 'SAM_ORDER_IMAGE'),
    ).rejects.toThrow('请求过大')
    expect(callContainer).not.toHaveBeenCalled()
  })
  it('shares 401 login across concurrent requests and retries with Bearer once', async () => {
    const login = vi.fn((options) => options.success({ code: 'fixture-code' }))
    const request = vi.fn((options) => {
      if (options.url.endsWith('/auth/wx-login')) {
        expect(options.data).toEqual({ code: 'fixture-code' })
        options.success({ statusCode: 200, data: { data: { token: 'fixture-token' } } })
      } else options.success({ statusCode: options.header.Authorization ? 200 : 401, data: {} })
    })
    vi.stubGlobal('wx', { login })
    vi.stubGlobal('uni', { request })
    const transport = new HttpsTransport('https://example.test/api/v1')
    const results = await Promise.all([
      transport.request('/auth/me', 'GET'),
      transport.request('/inventory', 'GET'),
    ])
    expect(results.map((x) => x.statusCode)).toEqual([200, 200])
    expect(login).toHaveBeenCalledTimes(1)
    expect(
      request.mock.calls.filter(([x]) => x.header.Authorization === 'Bearer fixture-token'),
    ).toHaveLength(2)
  })
  it('propagates second 401 without a second login', async () => {
    const login = vi.fn((options) => options.success({ code: 'fixture' }))
    const request = vi.fn((options) =>
      options.success(
        options.url.endsWith('/wx-login')
          ? { statusCode: 200, data: { data: { token: 'fixture' } } }
          : { statusCode: 401, data: {} },
      ),
    )
    vi.stubGlobal('wx', { login })
    vi.stubGlobal('uni', { request })
    expect((await new HttpsTransport('/api/v1').request('/auth/me', 'GET')).statusCode).toBe(401)
    expect(login).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledTimes(3)
  })
  it('does not retry conflicted writes and exposes the latest data', async () => {
    const latestData = { id: 5, version: 8 }
    const request = vi.fn((options) =>
      options.success({ statusCode: 409, data: { code: 'CONFLICT_REFRESHED', data: { latestData } } }),
    )
    vi.stubGlobal('uni', { request })
    const result = await new HttpsTransport('/api/v1', 'fixture-user').request('/inventory/5', 'PATCH', {
      expectedVersion: 7,
    })
    expect(() => unwrap(result)).toThrow(ApiError)
    try {
      unwrap(result)
    } catch (error) {
      expect(error).toMatchObject({ message: conflictMessage, data: { latestData } })
    }
    expect(request).toHaveBeenCalledOnce()
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'PATCH', header: { 'X-Dev-OpenId': 'fixture-user' } }),
    )
  })
  it('encodes path and query data', () => {
    expect(
      urlFor(
        '/menus/meals/{mealPlanId}/share-text',
        { mealPlanId: 12 },
        { recipientLabel: '阿姨', skip: undefined },
      ),
    ).toBe('/menus/meals/12/share-text?recipientLabel=%E9%98%BF%E5%A7%A8')
  })
  it('only sends the optional development identity in development', async () => {
    const request = vi.fn((options) => options.success({ statusCode: 200, data: {} }))
    vi.stubGlobal('uni', { request })
    const transport = createTransport({
      VITE_TRANSPORT_MODE: 'httpsRequest',
      VITE_DEV_OPEN_ID: 'fixture-user',
      DEV: false,
    })
    await transport.request('/auth/me', 'GET')
    expect(request).toHaveBeenCalledWith(expect.objectContaining({ header: {} }))
  })
})
describe('family workflows', () => {
  it('shows five tabs for administrators and three read-only tabs for elders', () => {
    expect(visibleTabs(false)).toHaveLength(5)
    expect(visibleTabs(true).map((x) => x.key)).toEqual(['menu', 'groceries', 'recipes'])
    expect(canEdit({ activeRole: 'READONLY', elderReadonlyMode: false })).toBe(false)
    expect(canEdit({ activeRole: 'ADMIN', elderReadonlyMode: true })).toBe(false)
    expect(canEdit({ activeRole: 'ADMIN', elderReadonlyMode: false })).toBe(true)
  })
  it('moves a tag between groups and normalizes duplicate spelling', () => {
    const previous = { allergens: [' 鱼 '], bannedIngredients: ['苦瓜'], hiddenIngredients: ['鱼'] }
    expect(moveTag(previous, 'bannedIngredients', '鱼')).toEqual({
      allergens: [],
      bannedIngredients: ['苦瓜', '鱼'],
      hiddenIngredients: [],
    })
    expect(previous.allergens).toEqual([' 鱼 '])
  })
  it('splits manual ingredients on PRD separators', () => {
    expect(split('鸡蛋、西兰花 鸡蛋，排骨,菠菜')).toEqual(['鸡蛋', '西兰花', '排骨', '菠菜'])
  })
  it('validates birthday, nickname and adult count bounds', () => {
    const profile = {
      nickname: '',
      birthDate: '9999-01-01',
      seasoningStage: 'LIGHT_SALT',
      allergens: [],
      bannedIngredients: [],
      hiddenIngredients: [],
    } as const
    expect(
      validateBaby({ ...profile, allergens: [], bannedIngredients: [], hiddenIngredients: [] }),
    ).toMatchObject({ nickname: expect.any(String), birthDate: expect.any(String) })
    expect(validateAdult(1)).toBe('')
    expect(validateAdult(8)).toBe('')
    expect(validateAdult(1.5)).toBeTruthy()
    expect(validateAdult(9)).toBeTruthy()
  })
  it('allows incomplete drafts while enforcing A4 for publishable recipes', () => {
    const recipe = {
      name: '蛋饼',
      imageUrl: '/image',
      targetAudience: 'BABY_ONLY',
      mealTypes: ['LUNCH'],
      ingredients: [],
      steps: '',
    } as unknown as Schemas['RecipeUpsertRequest']
    expect(validateRecipe(recipe)).toMatchObject({
      steps: expect.any(String),
      ingredients: expect.any(String),
    })
    expect(validateRecipe({ ...recipe, isDraft: true })).toEqual({})
    expect(
      validateRecipe({
        ...recipe,
        steps: '小火煎熟切块',
        ingredients: [{ name: '鸡蛋' }, { name: ' 鸡蛋 ' }],
      }),
    ).toMatchObject({ ingredients: expect.any(String) })
  })
  it('submits all five fridge slots as one command', () => {
    const slots = mealTypes.map((mealType) => ({
      mealType,
      babyRecipes: [{ id: 1 }],
      adultRecipes: [],
      sharedIngredients: [],
      adultIncludeStaple: false,
    }))
    const option = {
      scope: 'TOMORROW_FULL_DAY',
      mealSlots: slots,
    } as unknown as Schemas['FridgeClearOptionDto']
    expect(adoption(option, '2026-12-13')).toEqual({
      planDate: '2026-12-13',
      mealSlots: slots.map((slot) => ({
        mealType: slot.mealType,
        babyRecipeIds: [1],
        adultRecipeIds: [],
        adultIncludeStaple: false,
      })),
    })
    expect(() => adoption({ ...option, mealSlots: option.mealSlots.slice(0, 4) }, '2026-12-13')).toThrow(
      '缺少餐次',
    )
  })
  it('returns cached values after transport failure without masking auth errors', async () => {
    const storage = new Map()
    vi.stubGlobal('uni', {
      getStorageSync: (k: string) => storage.get(k),
      setStorageSync: (k: string, v: unknown) => storage.set(k, v),
    })
    await cached('family:1:menu', async () => ({ date: '2026-12-12' }))
    const offline = vi.fn()
    const unavailable = async () => {
      throw new OfflineError('offline')
    }
    expect(await cached('family:1:menu', unavailable, offline)).toEqual({ date: '2026-12-12' })
    expect(offline).toHaveBeenCalledOnce()
    await expect(cached('family:2:menu', unavailable)).rejects.toThrow('offline')
    await expect(
      cached('family:1:menu', async () => {
        throw new ApiError(403, 'FORBIDDEN_FAMILY', 'forbidden', null)
      }),
    ).rejects.toThrow('forbidden')
  })
  it('formats offline share text with meal groups, prep and missing groceries', () => {
    const dish = {
      name: '西兰花肉饼',
      isFrozenSemi: true,
      ingredients: [{ name: '西兰花', storageCategory: 'FRESH_VEG', inventoryStatus: 'LOW' }],
      steps: '焯水后蒸熟',
      babyPrepNotes: '切碎',
    }
    const meal = {
      planDate: '2026-12-12',
      mealType: 'DINNER',
      adultIncludeStaple: false,
      sharedIngredients: ['西兰花'],
      babyDishes: [dish],
      adultDishes: [dish],
    } as unknown as Schemas['MealPlanDto']
    expect(shareFallback(meal, '阿姨')).toContain('顺路采购：西兰花')
    expect(shareFallback(meal, '阿姨')).toContain('大人不用做主食')
    expect(shareFallback(meal, '阿姨')).toContain('做法与宝宝细节：焯水后蒸熟；切碎')
  })
  it('does not invoke platform or API when templates are missing', async () => {
    const requestSubscribeMessage = vi.fn()
    vi.stubGlobal('wx', { requestSubscribeMessage })
    expect(await renew({ dailySyncTemplateId: '', weeklyPlanTemplateId: '' })).toBe(false)
    expect(requestSubscribeMessage).not.toHaveBeenCalled()
  })
})
