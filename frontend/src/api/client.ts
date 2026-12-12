import { createTransport, type Method, type Reply } from '../transport'
import type { components, paths } from './schema'
export type Schemas = components['schemas']
type Operation<P extends keyof paths, M extends Method> =
  Lowercase<M> extends keyof paths[P] ? NonNullable<paths[P][Lowercase<M>]> : never
type Json<T> = T extends { content: { 'application/json': infer J } } ? J : never
type Body<T> = T extends { requestBody?: infer B } ? Json<B> : undefined
type Result<T> = T extends { responses: infer R }
  ? Json<R[keyof R & (200 | 201)]> extends infer J
    ? J extends { data?: infer D }
      ? D
      : unknown
    : never
  : never
export const conflictMessage = '家人刚刚更新了内容，已为你刷新到最新版本'
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly data: unknown,
    readonly fieldErrors?: Schemas['FieldErrorItem'][],
  ) {
    super(message)
  }
}
export function unwrap<T>(reply: Reply): T {
  let body: { code?: string; message?: string; data?: T; fieldErrors?: Schemas['FieldErrorItem'][] }
  try {
    body = typeof reply.data === 'string' ? JSON.parse(reply.data) : (reply.data as typeof body)
  } catch {
    throw new Error('服务返回了无法读取的数据')
  }
  if (reply.statusCode < 200 || reply.statusCode >= 300) {
    throw new ApiError(
      reply.statusCode,
      body?.code || '',
      body?.code === 'CONFLICT_REFRESHED' ? conflictMessage : body?.message || '请求失败，请稍后重试',
      body?.data,
      body?.fieldErrors,
    )
  }
  return body?.data as T
}
const transport = createTransport(import.meta.env)
export const maxImageBytes = transport.maxImageBytes
export function urlFor(
  path: string,
  params?: Record<string, string | number>,
  query?: Record<string, string | number | undefined>,
) {
  const url = path.replace(/\{(\w+)\}/g, (_, key: string) => {
    if (params?.[key] == null) throw new Error('缺少路径参数 ' + key)
    return encodeURIComponent(params[key])
  })
  const search = Object.entries(query || {})
    .filter(([, val]) => val !== undefined && val !== '')
    .map(([key, val]) => encodeURIComponent(key) + '=' + encodeURIComponent(String(val)))
    .join('&')
  return search ? url + '?' + search : url
}
export async function api<P extends keyof paths, M extends Method>(
  path: P,
  method: M,
  options: {
    body?: Body<Operation<P, M>>
    params?: Record<string, string | number>
    query?: Record<string, string | number | undefined>
  } = {},
): Promise<Result<Operation<P, M>>> {
  return unwrap(
    await transport.request(
      urlFor(path, options.params, options.query),
      method,
      options.body as object | undefined,
    ),
  )
}

export function assetUrl(url: string, apiBase: string = import.meta.env.VITE_API_BASE_URL || '') {
  if (!url.startsWith('/api/v1/assets/')) return url
  const origin = /^https?:\/\/[^/]+/i.exec(apiBase)?.[0]
  return origin ? origin + url : url
}
