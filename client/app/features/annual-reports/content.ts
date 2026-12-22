import { annualReportDraftSchema } from '@edtc/shared'
import { api, unwrap } from '~/lib/api'
import { attemptSave, type Autosave } from '~/features/reports/autosave'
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
export const buildAnnualReportPath = (reportId: string | null, fiscalYear?: number) =>
  reportId
    ? `/reports/annual/${reportId}`
    : `/reports/annual/new${fiscalYear ? `?fiscalYear=${fiscalYear}` : ''}`

export const formatAnnualReportTitle = (fiscalYear: number) => `${fiscalYear}年度 年間報告書`

/** 作成済みの年間報告書を上書き保存する */
export const saveAnnualDraft =
  (reportId: string): Autosave<AnnualReportContent> =>
  (content) =>
    attemptSave(annualReportDraftSchema, content, (json) =>
      unwrap(api['annual-reports'][':id'].$put({ param: { id: reportId }, json })),
    )

/** 作成ページ: 初めての保存で作る */
export const createAnnualDraft =
  (fiscalYear: number): Autosave<AnnualReportContent> =>
  (content) =>
    attemptSave(annualReportDraftSchema, content, (json) =>
      unwrap(api['annual-reports'].$post({ json: { ...json, fiscalYear } })),
    )
