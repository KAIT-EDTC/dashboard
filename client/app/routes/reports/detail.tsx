import {
  isDivisionHead,
  REPORT_KIND_LABELS,
  reportDraftSchema,
  reportReviewSchema,
  reportSubmitSchema,
  summaryDraftSchema,
  summarySubmitSchema,
} from '@edtc/shared'
import { useCallback } from 'react'
import { redirect } from 'react-router'
import { css } from 'styled-system/css'
import { PageHeader } from '~/components/ui/PageHeader'
import { useCurrentUser } from '~/features/auth/use-current-user'
import { callReportApi, toActionErrors } from '~/features/reports/action'
import { ExportButton } from '~/features/reports/ExportButton'
import { saveDraft, saveSummaryDraft } from '~/features/reports/autosave'
import {
  pickReportContent,
  pickReportContext,
  findLatestRejection,
  pickSummaryContent,
  type ReportContent,
  type SummaryContent,
} from '~/features/reports/content'
import { ReportForm, type ReportActionData, type ReportIntent } from '~/features/reports/ReportForm'
import { ReportStatusBadge } from '~/features/reports/ReportStatusBadge'
import { ReportView } from '~/features/reports/ReportView'
import { ReviewProgress } from '~/features/reports/ReviewHistory'
import { ReviewStatus, ReviewWorkspace } from '~/features/reports/ReviewPanel'
import { SummaryForm } from '~/features/reports/SummaryForm'
import { SummaryView } from '~/features/reports/SummaryView'
import type { ReportDetail, ReportDetailResponse } from '~/features/reports/types'
import { api, unwrap } from '~/lib/api'
import { formatFullName } from '~/lib/format'
import type { Route } from './+types/detail'

export const meta: Route.MetaFunction = ({ loaderData: data }) => [
  {
    title: `${REPORT_KIND_LABELS[data?.report.kind ?? 'activity']}: ${data?.report.event.title ?? ''} | EDTC ダッシュボード`,
  },
]

export async function clientLoader({ params }: Route.ClientLoaderArgs) {
  const [detail, { approvers }] = await Promise.all([
    unwrap(api.reports[':id'].$get({ param: { id: params.reportId } })),
    unwrap(api.reports.approvers.$get()),
  ])
  return { ...detail, approvers }
}

/** フォームから JSON で { intent, kind, content } か { intent: 'review', review } が送られてくる */
export async function clientAction({
  request,
  params,
}: Route.ClientActionArgs): Promise<ReportActionData | Response> {
  const { intent, kind, content, review } = (await request.json()) as {
    intent: ReportIntent
    kind?: 'summary'
    content?: unknown
    review?: unknown
  }
  const reportId = params.reportId
  const isSummary = kind === 'summary'

  switch (intent) {
    case 'save':
      return isSummary ? saveSummary(reportId, content) : saveReport(reportId, content)
    case 'submit':
      return isSummary ? submitSummary(reportId, content) : submitReport(reportId, content)
    case 'review':
      return reviewReport(reportId, review)
    case 'withdraw':
      return callReportApi('withdraw', () =>
        unwrap(api.reports[':id'].withdraw.$post({ param: { id: reportId } })),
      )
    case 'delete': {
      const result = await callReportApi('delete', () =>
        unwrap(api.reports[':id'].$delete({ param: { id: reportId } })),
      )
      return 'ok' in result ? redirect('/reports') : result
    }
  }
}

/** 活動報告書を下書き保存する */
async function saveReport(reportId: string, content: unknown): Promise<ReportActionData> {
  const parsed = reportDraftSchema.safeParse(content)
  if (!parsed.success) return toActionErrors('save', parsed.error)
  return callReportApi('save', () =>
    unwrap(api.reports[':id'].$put({ param: { id: reportId }, json: parsed.data })),
  )
}

/** まとめ報告書を下書き保存する */
async function saveSummary(reportId: string, content: unknown): Promise<ReportActionData> {
  const parsed = summaryDraftSchema.safeParse(content)
  if (!parsed.success) return toActionErrors('save', parsed.error)
  return callReportApi('save', () =>
    unwrap(api.reports.summaries[':id'].$put({ param: { id: reportId }, json: parsed.data })),
  )
}

/** 活動報告書を提出する */
async function submitReport(reportId: string, content: unknown): Promise<ReportActionData> {
  const parsed = reportSubmitSchema.safeParse(content)
  if (!parsed.success) return toActionErrors('submit', parsed.error)
  return callReportApi('submit', () =>
    unwrap(api.reports[':id'].submit.$post({ param: { id: reportId }, json: parsed.data })),
  )
}

/** まとめ報告書を提出する */
async function submitSummary(reportId: string, content: unknown): Promise<ReportActionData> {
  const parsed = summarySubmitSchema.safeParse(content)
  if (!parsed.success) return toActionErrors('submit', parsed.error)
  return callReportApi('submit', () =>
    unwrap(
      api.reports.summaries[':id'].submit.$post({ param: { id: reportId }, json: parsed.data }),
    ),
  )
}

/** 承認・修正依頼を送る（活動報告書とまとめ報告書で共通） */
async function reviewReport(reportId: string, review: unknown): Promise<ReportActionData> {
  const parsed = reportReviewSchema.safeParse(review)
  if (!parsed.success) return toActionErrors('review', parsed.error)
  return callReportApi('review', () =>
    unwrap(api.reports[':id'].review.$post({ param: { id: reportId }, json: parsed.data })),
  )
}

export { RouteErrorBoundary as ErrorBoundary } from '~/components/layout/RouteErrorBoundary'

/** 左上の「戻る」の行き先。書いた人・確認する人・そのほかの人で変える */
function buildBackLink(report: ReportDetail, isAuthor: boolean, canReview: boolean) {
  if (isAuthor) return { to: '/reports?tab=mine', label: '自分の報告書' }
  if (canReview) return { to: '/reports?tab=review', label: '承認待ち' }
  return { to: `/events/${report.event.id}`, label: 'イベント' }
}

export default function ReportPage({ loaderData }: Route.ComponentProps) {
  const { report, members, photos, canEdit, canReview, canWithdraw } = loaderData
  const me = useCurrentUser()

  return (
    <>
      <PageHeader
        title={report.event.title}
        description={
          <span className={css({ display: 'inline-flex', alignItems: 'center', gap: 'sm' })}>
            <ReportStatusBadge
              status={report.status}
              step={report.approvalSteps[report.currentStep]}
            />
            {REPORT_KIND_LABELS[report.kind]} · {formatFullName(report.author)}
          </span>
        }
        actions={report.status === 'approved' && <ExportButton reportId={report.id} />}
        back={buildBackLink(report, report.authorId === me.id, canReview)}
      />
      {canEdit && <ReportEditor {...loaderData} />}
      {!canEdit && canReview && (
        <ReviewWorkspace
          key={`${report.id}-${report.currentStep}`}
          report={report}
          members={members}
          photos={photos}
        />
      )}
      {!canEdit && !canReview && (
        <ReadOnlyReport
          report={report}
          members={members}
          photos={photos}
          canWithdraw={canWithdraw}
        />
      )}
    </>
  )
}

/** 書いた人が直す画面。活動報告書とまとめ報告書で、入力フォームが違う */
function ReportEditor({
  report,
  members,
  photos,
  canDelete,
  approvers,
}: Route.ComponentProps['loaderData']) {
  const me = useCurrentUser()
  // 描き直すたびに自動保存の処理が動かないよう、useCallback で同じ関数を使い回す
  const autosave = useCallback(
    (content: ReportContent) => saveDraft(report.id, content),
    [report.id],
  )
  const autosaveSummary = useCallback(
    (content: SummaryContent) => saveSummaryDraft(report.id, content),
    [report.id],
  )
  /** どちらのフォームにも渡すもの */
  const formProps = {
    context: pickReportContext(report),
    status: report.status,
    divisions: me.divisions,
    canDelete,
    rejection: findLatestRejection(report.reviews),
    isLeader: isDivisionHead(me),
    approvers,
    aside: <ReviewProgress report={report} />,
  }

  // 保存すると updatedAt が変わるので、key に使って、保存した内容でフォームを作り直す
  if (report.kind === 'summary') {
    return (
      <SummaryForm
        key={report.updatedAt}
        initial={pickSummaryContent(report)}
        members={members}
        photos={photos}
        reportId={report.id}
        autosave={autosaveSummary}
        {...formProps}
      />
    )
  }
  return (
    <ReportForm
      key={report.updatedAt}
      initial={pickReportContent(report)}
      autosave={autosave}
      {...formProps}
    />
  )
}

/** 読むだけの画面（提出した後の本人と、確認する権限がない人） */
function ReadOnlyReport({
  report,
  members,
  photos,
  canWithdraw,
}: Pick<ReportDetailResponse, 'report' | 'members' | 'photos' | 'canWithdraw'>) {
  const aside = <ReviewStatus report={report} canWithdraw={canWithdraw} />
  if (report.kind === 'summary') {
    return <SummaryView report={report} members={members} photos={photos} aside={aside} />
  }
  return <ReportView report={report} aside={aside} />
}
