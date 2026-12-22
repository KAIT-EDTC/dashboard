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
export function isSameContent<T>(current: T, saved: T): boolean {
  const normalize = (content: T) =>
    JSON.stringify(content, (_key, value) => (typeof value === 'string' ? value.trim() : value))
  return normalize(current) === normalize(saved)
}

/** 修正依頼の番号順（項目の順・本文の位置の順） */
export const compareByPosition = (
  a: { field: CommentableField; start: number },
  b: { field: CommentableField; start: number },
) => COMMENTABLE_FIELDS.indexOf(a.field) - COMMENTABLE_FIELDS.indexOf(b.field) || a.start - b.start

/** いちばん新しい差し戻し（本人が直すときに見る） */
export function findLatestRejection(reviews: ReportReview[]): ReportReview | undefined {
  return [...reviews].reverse().find((review) => review.decision === 'reject')
}
