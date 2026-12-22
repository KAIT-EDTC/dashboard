import type { z } from 'zod'
import { catchApiError, toFormErrors } from '~/lib/form'
import type { ReportActionData, ReportIntent } from './ReportForm'

/** 報告書の API を呼び、結果を画面に返す形にする（どの操作の結果かがわかるように intent も付ける） */
export async function callReportApi(
  intent: ReportIntent,
  callApi: () => Promise<unknown>,
): Promise<ReportActionData> {
  const result = await catchApiError(callApi)
  if (result.errors) return { ...result.errors, intent }
  return { ok: true, intent }
}

/** 入力内容の検査で見つかった問題を、画面に返す形にする */
export const toActionErrors = (intent: ReportIntent, error: z.ZodError): ReportActionData => ({
  ...toFormErrors(error),
  intent,
})
