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
import { api, unwrap } from '~/lib/api'
import { catchApiError, toFormErrors } from '~/lib/form'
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
  const param = { id: params.reportId }

  const run = async (callApi: () => Promise<unknown>): Promise<ReportActionData> => {
    const result = await catchApiError(callApi)
    return result.errors ? { ...result.errors, intent } : { ok: true, intent }
  }

  switch (intent) {
    case 'delete': {
      const result = await run(() => unwrap(api.reports[':id'].$delete({ param })))
      return 'ok' in result ? redirect('/reports') : result
    }
    case 'save': {
      if (kind === 'summary') {
        const parsed = summaryDraftSchema.safeParse(content)
        if (!parsed.success) return { ...toFormErrors(parsed.error), intent }
        return run(() => unwrap(api.reports.summaries[':id'].$put({ param, json: parsed.data })))
      }
      const parsed = reportDraftSchema.safeParse(content)
      if (!parsed.success) return { ...toFormErrors(parsed.error), intent }
      return run(() => unwrap(api.reports[':id'].$put({ param, json: parsed.data })))
    }
    case 'submit': {
      if (kind === 'summary') {
        const parsed = summarySubmitSchema.safeParse(content)
        if (!parsed.success) return { ...toFormErrors(parsed.error), intent }
        return run(() =>
          unwrap(api.reports.summaries[':id'].submit.$post({ param, json: parsed.data })),
        )
      }
      const parsed = reportSubmitSchema.safeParse(content)
      if (!parsed.success) return { ...toFormErrors(parsed.error), intent }
      return run(() => unwrap(api.reports[':id'].submit.$post({ param, json: parsed.data })))
    }
    case 'withdraw':
      return run(() => unwrap(api.reports[':id'].withdraw.$post({ param })))
    case 'review': {
      const parsed = reportReviewSchema.safeParse(review)
      if (!parsed.success) return { ...toFormErrors(parsed.error), intent }
      return run(() => unwrap(api.reports[':id'].review.$post({ param, json: parsed.data })))
    }
  }
}

export { RouteErrorBoundary as ErrorBoundary } from '~/components/layout/RouteErrorBoundary'

export default function ReportPage({ loaderData }: Route.ComponentProps) {
  const { report, members, photos, canEdit, canDelete, canReview, canWithdraw, approvers } =
    loaderData
  const me = useCurrentUser()
  const isAuthor = report.authorId === me.id
  const isSummary = report.kind === 'summary'
  // 描き直すたびに自動保存の処理が動かないよう、useCallback で同じ関数を使い回す
  const autosave = useCallback(
    (content: ReportContent) => saveDraft(report.id, content),
    [report.id],
  )
  const autosaveSummary = useCallback(
    (content: SummaryContent) => saveSummaryDraft(report.id, content),
    [report.id],
  )
  const formProps = {
    status: report.status,
    divisions: me.divisions,
    canDelete,
    rejection: findLatestRejection(report.reviews),
    isLeader: isDivisionHead(me),
    approvers,
    aside: <ReviewProgress report={report} />,
  }
  const context = pickReportContext(report)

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
        back={
          isAuthor
            ? { to: '/reports?tab=mine', label: '自分の報告書' }
            : canReview
              ? { to: '/reports?tab=review', label: '承認待ち' }
              : { to: `/events/${report.event.id}`, label: 'イベント' }
        }
      />
      {canEdit ? (
        isSummary ? (
          <SummaryForm
            key={report.updatedAt}
            context={context}
            initial={pickSummaryContent(report)}
            members={members}
            photos={photos}
            reportId={report.id}
            autosave={autosaveSummary}
            {...formProps}
          />
        ) : (
          <ReportForm
            key={report.updatedAt}
            context={context}
            initial={pickReportContent(report)}
            autosave={autosave}
            {...formProps}
          />
        )
      ) : canReview ? (
        <ReviewWorkspace
          key={`${report.id}-${report.currentStep}`}
          report={report}
          members={members}
          photos={photos}
        />
      ) : isSummary ? (
        <SummaryView
          report={report}
          members={members}
          photos={photos}
          aside={<ReviewStatus report={report} canWithdraw={canWithdraw} />}
        />
      ) : (
        <ReportView
          report={report}
          aside={<ReviewStatus report={report} canWithdraw={canWithdraw} />}
        />
      )}
    </>
  )
}
