import type { z } from 'zod'
import { ApiError } from './api'

/** フォームを持つルートの clientAction が返すエラー */
export type FormErrors = {
  error?: string
  fieldErrors?: Record<string, string>
}

/** zod の検証エラーを、入力欄の名前ごとのメッセージにする（同じ欄に複数あれば最初の 1 つ） */
export function toFormErrors(error: z.ZodError): FormErrors {
  const fieldErrors: Record<string, string> = {}
  for (const issue of error.issues) {
    fieldErrors[issue.path.join('.')] ??= issue.message
  }
  return { error: '入力内容を確認してください', fieldErrors }
}

/** 送信の結果がエラーなら、そのメッセージを取り出す（まだ送っていない・成功したときは undefined） */
export function getErrorMessage(result: FormErrors | { ok: true } | undefined): string | undefined {
  if (!result || !('error' in result)) return undefined
  return result.error
}

/** API呼び出しのエラーをフォームに表示できる形にする（リダイレクトなどのResponseはそのまま投げる） */
export async function catchApiError<T>(
  callApi: () => Promise<T>,
): Promise<{ data: T; errors?: undefined } | { errors: FormErrors }> {
  try {
    return { data: await callApi() }
  } catch (error) {
    if (error instanceof ApiError)
      return { errors: { error: error.message, fieldErrors: error.fieldErrors } }
    throw error
  }
}

/** フォームの入力欄を、前後の空白を除いた文字列で読む。無ければ空文字 */
export function readText(form: FormData, name: string): string {
  const value = form.get(name)
  return typeof value === 'string' ? value.trim() : ''
}

/** 空の欄を null として読む */
export function readOptionalText(form: FormData, name: string): string | null {
  return readText(form, name) || null
}

/** 数値の欄を読む。空なら null */
export function readOptionalInt(form: FormData, name: string): number | null {
  const value = readText(form, name)
  return value === '' ? null : Number(value)
}

/** 同じ名前の欄（複数選べるチェックボックスなど）を、すべて配列で読む */
export function readTexts(form: FormData, name: string): string[] {
  return form.getAll(name).filter((value): value is string => typeof value === 'string')
}
