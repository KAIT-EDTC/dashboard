import { reportDraftSchema, summaryDraftSchema } from '@edtc/shared'
import type { z } from 'zod'
import { api, ApiError, unwrap } from '~/lib/api'
import type { ReportContent, SummaryContent } from './content'

/** 自動保存をする関数。失敗したら画面に出すメッセージを返す（成功なら null） */
export type Autosave<Content = ReportContent> = (content: Content) => Promise<string | null>

/** 作成済みの報告書を上書き保存する */
export async function saveDraft(reportId: string, content: ReportContent): Promise<string | null> {
  const parsed = reportDraftSchema.safeParse(content)
  if (!parsed.success) return getFirstMessage(parsed.error)
  return trySave(() =>
    unwrap(api.reports[':id'].$put({ param: { id: reportId }, json: parsed.data })),
  )
}

/** 作成ページ: 初めての保存で報告書を作る */
export async function createDraft(eventId: string, content: ReportContent): Promise<string | null> {
  const parsed = reportDraftSchema.safeParse(content)
  if (!parsed.success) return getFirstMessage(parsed.error)
  return trySave(() => unwrap(api.reports.$post({ json: { ...parsed.data, eventId } })))
}

/** まとめ報告書を上書き保存する */
export async function saveSummaryDraft(
  reportId: string,
  content: SummaryContent,
): Promise<string | null> {
  const parsed = summaryDraftSchema.safeParse(content)
  if (!parsed.success) return getFirstMessage(parsed.error)
  return trySave(() =>
    unwrap(api.reports.summaries[':id'].$put({ param: { id: reportId }, json: parsed.data })),
  )
}

/** まとめ報告書の作成ページ: 初めての保存で作る */
export async function createSummaryDraft(
  eventId: string,
  content: SummaryContent,
): Promise<string | null> {
  const parsed = summaryDraftSchema.safeParse(content)
  if (!parsed.success) return getFirstMessage(parsed.error)
  return trySave(() => unwrap(api.reports.summaries.$post({ json: { ...parsed.data, eventId } })))
}

/** 入力内容の検査で見つかった、最初の問題のメッセージ */
export function getFirstMessage(error: z.ZodError): string {
  return error.issues[0]?.message ?? '入力内容を確認してください'
}

/** 保存の API を呼ぶ。失敗しても例外を投げず、理由のメッセージを返す（成功なら null） */
export async function trySave(callApi: () => Promise<unknown>): Promise<string | null> {
  try {
    await callApi()
    return null
  } catch (error) {
    if (error instanceof ApiError) return error.message
    // ログインが切れていると、unwrap がログイン画面へのリダイレクト（302）を投げる
    if (error instanceof Response && error.status === 302)
      return 'ログインの期限が切れました。もう一度ログインしてください。'
    return '保存できませんでした。通信状況を確認してください。'
  }
}
