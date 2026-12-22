import {
  COMMENTABLE_FIELDS,
  type CommentableField,
  type ReportDraftInput,
  type SummaryDraftInput,
} from '@edtc/shared'
import type { ReportContext, ReportDetail, ReportReview } from './types'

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
