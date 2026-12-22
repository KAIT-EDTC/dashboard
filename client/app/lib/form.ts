import type { z } from 'zod'
import { ApiError } from './api'

/** フォームを持つルートの clientAction が返すエラー */
export type FormErrors = {
  error?: string
  fieldErrors?: Record<string, string>
}

export function toFormErrors(error: z.ZodError): FormErrors {
  const fieldErrors: Record<string, string> = {}
  for (const issue of error.issues) {
    fieldErrors[issue.path.join('.')] ??= issue.message
  }
  return { error: '入力内容を確認してください', fieldErrors }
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

export function readText(form: FormData, name: string): string {
  const value = form.get(name)
  return typeof value === 'string' ? value.trim() : ''
}

export function readOptionalText(form: FormData, name: string): string | null {
  return readText(form, name) || null
}

export function readOptionalInt(form: FormData, name: string): number | null {
  const value = readText(form, name)
  return value === '' ? null : Number(value)
}

export function readTexts(form: FormData, name: string): string[] {
  return form.getAll(name).filter((value): value is string => typeof value === 'string')
}
