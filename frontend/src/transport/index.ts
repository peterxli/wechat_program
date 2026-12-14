export type Method = 'GET' | 'POST' | 'PUT' | 'DELETE'
export type Reply = { statusCode: number; data: unknown }
export interface TransportAdapter {
  readonly maxImageBytes: number
  request(path: string, method: Method, data?: object): Promise<Reply>
}
export class OfflineError extends Error {}
export const offlineMessage = '当前网络不可用，已为你保留已填内容，请恢复网络后重试'
const networkError = () => new OfflineError(offlineMessage)
export class HttpsTransport implements TransportAdapter {
  readonly maxImageBytes = 10 * 1024 * 1024
  private token = ''
  private refresh?: Promise<void>
  constructor(
    private base: string,
    private devOpenId = '',
  ) {}
  private headers(token: string): Record<string, string> {
    if (this.devOpenId) return { 'X-Dev-OpenId': this.devOpenId }
    return token ? { Authorization: 'Bearer ' + token } : {}
  }
  private raw(path: string, method: Method, data?: object, token = '') {
    return new Promise<Reply>((resolve, reject) =>
      uni.request({
        url: this.base + path,
        method: method as UniApp.RequestOptions['method'],
        data,
        header: this.headers(token),
        success: resolve,
        fail: () => reject(networkError()),
      }),
    )
  }
  private async login() {
    const code = await new Promise<string>((resolve, reject) => {
      if (typeof wx === 'undefined' || !wx.login) {
        reject(new Error('请在微信小程序中登录'))
        return
      }
      wx.login({
        success: (result) => (result.code ? resolve(result.code) : reject(new Error('微信登录失败'))),
        fail: () => reject(networkError()),
      })
    })
    const response = await this.raw('/auth/wx-login', 'POST', { code })
    const body = response.data as { data?: { token?: string }; message?: string }
    if (response.statusCode !== 200 || !body.data?.token) throw new Error(body.message || '微信登录失败')
    this.token = body.data.token
  }
  private async authorized(send: (token: string) => Promise<Reply>) {
    const token = this.token
    const response = await send(token)
    if (response.statusCode !== 401 || this.devOpenId) return response
    if (this.token === token) {
      this.refresh ??= this.login().finally(() => {
        this.refresh = undefined
      })
      await this.refresh
    }
    return send(this.token)
  }
  request(path: string, method: Method, data?: object) {
    return this.authorized((token) => this.raw(path, method, data, token))
  }
}
export class CloudContainerTransport implements TransportAdapter {
  // The container gateway limits the entire request to 100 KB, including JSON and Base64 expansion.
  readonly maxImageBytes = 72 * 1024
  private initialized = false
  constructor(
    private env: string,
    private service: string,
  ) {}
  async request(path: string, method: Method, data?: object): Promise<Reply> {
    if (typeof wx === 'undefined' || !wx.cloud) throw new Error('请在微信小程序中访问云托管')
    if (!this.service) throw new Error('未配置云托管服务名称')
    if (!this.initialized) {
      wx.cloud.init({ env: this.env })
      this.initialized = true
    }
    return new Promise((resolve, reject) =>
      wx.cloud.callContainer({
        config: { env: this.env },
        path: '/api/v1' + path,
        method,
        timeout: 30000,
        header: { 'X-WX-SERVICE': this.service },
        data,
        success: resolve,
        fail: (error) => {
          const err = error as { errCode?: number; errMsg?: string }
          if (err.errCode === -606001) {
            reject(new Error('图片上传请求过大，请重新选图'))
            return
          }
          const msg = String(err.errMsg || '')
          const isOffline =
            /fail\s*(net|network|offline|disconnected|resolve|connect)|ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED/i.test(
              msg,
            )
          reject(
            isOffline
              ? networkError()
              : new Error(msg.includes('timeout') ? '服务响应较慢，请稍后再试' : '服务暂时繁忙，请稍后重试'),
          )
        },
      }),
    )
  }
}
export function createTransport(env: Partial<ImportMetaEnv>) {
  let fallback = 'httpsRequest'
  // #ifdef MP-WEIXIN
  fallback = 'cloudContainer'
  // #endif
  const mode = env.VITE_TRANSPORT_MODE || fallback
  if (mode === 'cloudContainer')
    return new CloudContainerTransport(
      env.VITE_CLOUD_ENV || 'prod-d6gewrkh984537197',
      env.VITE_CLOUD_SERVICE || '',
    )
  if (mode !== 'httpsRequest') throw new Error('未知的传输模式')
  return new HttpsTransport(
    (env.VITE_API_BASE_URL || '/api/v1').replace(/\/$/, ''),
    env.DEV ? env.VITE_DEV_OPEN_ID : '',
  )
}
