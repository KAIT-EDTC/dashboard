import { annualReportDraftSchema, todayInJst } from '@edtc/shared'
import { api, unwrap } from '~/lib/api'
import { attemptSave, type Autosave } from '~/features/reports/autosave'
import type { AnnualCurrent, AnnualReportContent, AnnualReportContext, AnnualReportDetail } from './types'

export function annualContentOf(report: AnnualReportDetail): AnnualReportContent {
  return {
    division: report.division,
    activities: report.activities,
    learnings: report.learnings,
    outlook: report.outlook,
    approverId: report.approverId,
  }
}

export function annualContextOf(report: AnnualReportDetail): AnnualReportContext {
  return { fiscalYear: report.fiscalYear, deadline: report.deadline, author: report.author, submittedAt: report.submittedAt }
}

/** 今年度の年間報告書を出す時期か（11月の第2金曜日から3月31日まで。4月に年度が変わると次の11月まで出さない） */
export const isAnnualReportOpen = (current: Pick<AnnualCurrent, 'opensOn'>) => todayInJst() >= current.opensOn

export const annualReportTitle = (fiscalYear: number) => `${fiscalYear}年度 年間報告書`

/** 作成済みの年間報告書を上書き保存する */
export const saveAnnualDraft =
  (reportId: string): Autosave<AnnualReportContent> =>
  (content) =>
    attemptSave(annualReportDraftSchema, content, (json) => unwrap(api['annual-reports'][':id'].$put({ param: { id: reportId }, json })))

/** 作成ページ: 初めての保存で作る */
export const createAnnualDraft: Autosave<AnnualReportContent> = (content) =>
  attemptSave(annualReportDraftSchema, content, (json) => unwrap(api['annual-reports'].$post({ json })))
