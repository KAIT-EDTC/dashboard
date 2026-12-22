import { annualReportDraftSchema } from '@edtc/shared'
import { api, unwrap } from '~/lib/api'
import { getFirstMessage, trySave } from '~/features/reports/autosave'
import type { AnnualReportContent, AnnualReportContext, AnnualReportDetail } from './types'

export function pickAnnualContent(report: AnnualReportDetail): AnnualReportContent {
  return {
    division: report.division,
    activities: report.activities,
    learnings: report.learnings,
    outlook: report.outlook,
    approverId: report.approverId,
  }
}

export function pickAnnualContext(report: AnnualReportDetail): AnnualReportContext {
  return {
    fiscalYear: report.fiscalYear,
    deadline: report.deadline,
    author: report.author,
    submittedAt: report.submittedAt,
  }
}

/** 書く・続きを書く・見るのリンク先（未作成なら、その年度の作成ページ） */
export function buildAnnualReportPath(reportId: string | null, fiscalYear?: number): string {
  if (reportId) return `/reports/annual/${reportId}`
  if (fiscalYear) return `/reports/annual/new?fiscalYear=${fiscalYear}`
  return '/reports/annual/new'
}

export const formatAnnualReportTitle = (fiscalYear: number) => `${fiscalYear}年度 年間報告書`

/** 作成済みの年間報告書を上書き保存する。失敗したら画面に出すメッセージを返す（成功なら null） */
export async function saveAnnualDraft(
  reportId: string,
  content: AnnualReportContent,
): Promise<string | null> {
  const parsed = annualReportDraftSchema.safeParse(content)
  if (!parsed.success) return getFirstMessage(parsed.error)
  return trySave(() =>
    unwrap(api['annual-reports'][':id'].$put({ param: { id: reportId }, json: parsed.data })),
  )
}

/** 作成ページ: 初めての保存で作る。失敗したら画面に出すメッセージを返す（成功なら null） */
export async function createAnnualDraft(
  fiscalYear: number,
  content: AnnualReportContent,
): Promise<string | null> {
  const parsed = annualReportDraftSchema.safeParse(content)
  if (!parsed.success) return getFirstMessage(parsed.error)
  return trySave(() =>
    unwrap(api['annual-reports'].$post({ json: { ...parsed.data, fiscalYear } })),
  )
}
