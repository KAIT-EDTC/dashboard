import type { AppType } from '@edtc/server'
import { hc, type ClientResponse } from 'hono/client'
import type { SuccessStatusCode } from 'hono/utils/http-status'
import { redirect } from 'react-router'

function resolveApiUrl(): string {
  // 別のホストに置く場合だけ、ビルド時に VITE_API_URL で指定する
  if (import.meta.env.VITE_API_URL !== undefined) return import.meta.env.VITE_API_URL
  // 開発時は、画面とは別のポートで動いている Worker を呼ぶ
  if (import.meta.env.DEV) return 'http://localhost:8787'
  // ビルド中に index.html を書き出すときはブラウザの外で動くので、location が無い
  if (typeof location === 'undefined') return ''
  // 本番は、画面を配信している Worker が API も返す
  return location.origin
}

export const API_URL = resolveApiUrl()

export const api = hc<AppType>(API_URL, { init: { credentials: 'include' } }).api

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly fieldErrors: Record<string, string> = {},
  ) {
    super(message)
  }
}

/** API のレスポンスの型から、成功したとき（ステータスが 2xx）の本文の型だけを取り出す */
type SuccessBody<ApiResponse> =
  ApiResponse extends ClientResponse<infer Body, infer Status, string>
    ? Status extends SuccessStatusCode
      ? Body
      : never
    : never

/**
 * APIのレスポンスを検査して成功時の本文を返す。
 * 401 はログイン画面へのリダイレクトとして投げるので、clientLoader / clientAction の中で使う。
 */
export async function unwrap<ApiResponse extends ClientResponse<unknown, number, string>>(
  request: Promise<ApiResponse>,
): Promise<SuccessBody<ApiResponse>> {
  const response = await request
  if (response.status === 401) throw redirect('/login')
  if (!response.ok) {
    // 本文が JSON でないエラー（通信経路のエラーなど）は、空の本文として扱う
    const body = (await response.json().catch(() => ({}))) as {
      error?: string
      fieldErrors?: Record<string, string>
    }
    throw new ApiError(response.status, body.error ?? 'エラーが発生しました', body.fieldErrors)
  }
  return (await response.json()) as SuccessBody<ApiResponse>
}
