import type { AnnualReportDraftInput } from '@edtc/shared'
import type { InferResponseType } from 'hono/client'
import type { api } from '~/lib/api'

type AnnualApi = (typeof api)['annual-reports']

export type AnnualCurrent = InferResponseType<AnnualApi['current']['$get'], 200>
export type MyAnnualReport = InferResponseType<AnnualApi['mine']['$get'], 200>['reports'][number]
export type AnnualReviewItem = InferResponseType<AnnualApi['review']['$get'], 200>['reports'][number]
export type AnnualStatus = InferResponseType<AnnualApi['status']['$get'], 200>
export type AnnualStatusMember = AnnualStatus['members'][number]
export type AnnualReportDetailResponse = InferResponseType<AnnualApi[':id']['$get'], 200>
export type AnnualReportDetail = AnnualReportDetailResponse['report']
export type NewAnnualReportDraft = NonNullable<InferResponseType<AnnualApi['new']['$get'], 200>['draft']>
export type AnnualReportExport = InferResponseType<AnnualApi['export']['$get'], 200>['reports'][number]

/** 本人が書く内容 */
export type AnnualReportContent = Required<AnnualReportDraftInput>

/** 自動で入る欄（年度・期限・本人）。作成前と作成後で共通。学籍番号は見られる人にだけ届く */
export type AnnualReportContext = {
  fiscalYear: number
  deadline: string
  author: Omit<NewAnnualReportDraft['author'], 'studentId'> & { studentId: string | null }
  submittedAt: string | null
}
