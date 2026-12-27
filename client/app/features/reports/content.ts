import {
  COMMENTABLE_FIELDS,
  isEditableStatus,
  type CommentableField,
  type ReportDraftInput,
  type ReportStatus,
  type SummaryDraftInput,
} from '@edtc/shared'
import { buildAnnualReportPath, formatAnnualReportTitle } from '~/features/annual-reports/content'
import type { AnnualReviewItem } from '~/features/annual-reports/types'
import type { ReportContext, ReportDetail, ReportReview, ReviewItem } from './types'

export type ReportContent = Required<ReportDraftInput>
export type SummaryContent = Required<SummaryDraftInput>

export function pickReportContent(report: ReportDetail): ReportContent {
  return {
    division: report.division,
    role: report.role,
    content: report.content,
    reflection: report.reflection,
    rating: report.rating,
    notes: report.notes,
    approverId: report.approverId,
  }
}

export function pickSummaryContent(report: ReportDetail): SummaryContent {
  return {
    division: report.division,
    content: report.content,
    hosting: report.hosting,
    analyses: report.analyses,
    overview: report.overview,
    impressions: report.impressions,
    rating: report.rating,
    notes: report.notes,
    approverId: report.approverId,
  }
}

export function pickReportContext(report: ReportDetail): ReportContext {
  return {
    event: report.event,
    author: report.author,
    submittedAt: report.submittedAt,
    kind: report.kind,
  }
}

/** サーバーは前後の空白を除いて保存するので、それを無視して比べる */
export function isSameContent<Content>(current: Content, saved: Content): boolean {
  const normalize = (content: Content) =>
    JSON.stringify(content, (_key, value) => (typeof value === 'string' ? value.trim() : value))
  return normalize(current) === normalize(saved)
}

/** 修正依頼を番号順（項目の順、同じ項目なら本文の位置の順）に並べるための比較 */
export function compareByPosition(
  a: { field: CommentableField; start: number },
  b: { field: CommentableField; start: number },
): number {
  if (a.field === b.field) return a.start - b.start
  return COMMENTABLE_FIELDS.indexOf(a.field) - COMMENTABLE_FIELDS.indexOf(b.field)
}

/** いちばん新しい差し戻し（本人が直すときに見る） */
export function findLatestRejection(reviews: ReportReview[]): ReportReview | undefined {
  return [...reviews].reverse().find((review) => review.decision === 'reject')
}

/** まだ出していない（未作成・下書き・修正依頼）か */
export const isUnsubmitted = (status: ReportStatus | null) => !status || isEditableStatus(status)

/** 本人が「戻る」で開くタブ。その報告書が載っているほうにする */
export function buildAuthorBackLink(status: ReportStatus) {
  if (isUnsubmitted(status)) return { to: '/reports', label: '未提出' }
  return { to: '/reports?tab=mine', label: '提出済み' }
}

/** 活動報告書のリンク先。まだ書いていなければ、そのイベントの作成ページ */
export function buildReportPath(reportId: string | null, eventId: string): string {
  if (reportId) return `/reports/${reportId}`
  return `/reports/new?eventId=${encodeURIComponent(eventId)}`
}

/** まとめ報告書のリンク先。まだ書いていなければ、そのイベントの作成ページ */
export function buildSummaryPath(reportId: string | null, eventId: string): string {
  if (reportId) return `/reports/${reportId}`
  return `/reports/summaries/new?eventId=${encodeURIComponent(eventId)}`
}

/** 承認待ちの報告書と年間報告書を、同じ形の行にそろえて、提出の古い順に混ぜて並べる */
export function buildReviewRows(reports: ReviewItem[], annual: AnnualReviewItem[]) {
  const reportRows = reports.map((report) => ({
    key: report.id,
    to: `/reports/${report.id}`,
    author: report.author,
    title: report.event.title,
    kind: report.kind,
    division: report.division,
    status: report.status,
    step: report.approvalSteps[report.currentStep],
    submittedAt: report.submittedAt,
  }))
  const annualRows = annual.map((report) => ({
    key: report.id,
    to: buildAnnualReportPath(report.id),
    author: report.author,
    title: formatAnnualReportTitle(report.fiscalYear),
    kind: 'annual' as const,
    division: report.division,
    status: report.status,
    step: report.approvalSteps[report.currentStep],
    submittedAt: report.submittedAt,
  }))
  return [...reportRows, ...annualRows].sort((a, b) =>
    (a.submittedAt ?? '').localeCompare(b.submittedAt ?? ''),
  )
}
