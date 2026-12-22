import {
  annualReportDraftSchema,
  annualReportSubmitSchema,
  isLeader,
  reportReviewSchema,
} from '@edtc/shared'
import { useCallback } from 'react'
import { redirect } from 'react-router'
import { css } from 'styled-system/css'
import { PageHeader } from '~/components/ui/PageHeader'
import { useCurrentUser } from '~/features/auth/use-current-user'
import { AnnualReportForm } from '~/features/annual-reports/AnnualReportForm'
import { DeadlineBadge } from '~/features/annual-reports/AnnualReportInfo'
import { AnnualExportButton } from '~/features/annual-reports/AnnualReportLists'
import { AnnualReportView } from '~/features/annual-reports/AnnualReportView'
import {
  pickAnnualContent,
  pickAnnualContext,
  formatAnnualReportTitle,
  saveAnnualDraft,
} from '~/features/annual-reports/content'
import type { AnnualReportContent, AnnualReportDetail } from '~/features/annual-reports/types'
import { findLatestRejection } from '~/features/reports/content'
import type { ReportActionData, ReportIntent } from '~/features/reports/ReportForm'
import { ReportStatusBadge } from '~/features/reports/ReportStatusBadge'
import { ReviewProgress } from '~/features/reports/ReviewHistory'
import { ReviewStatus, useReviewWorkspace } from '~/features/reports/ReviewPanel'
import { api, unwrap } from '~/lib/api'
import { catchApiError, toFormErrors } from '~/lib/form'
import { formatFullName } from '~/lib/format'
import type { Route } from './+types/detail'

export const meta: Route.MetaFunction = ({ loaderData: data }) => [
  {
    title: `${data ? `${formatAnnualReportTitle(data.report.fiscalYear)}: ${formatFullName(data.report.author)}` : '年間報告書'} | EDTC ダッシュボード`,
  },
]

export async function clientLoader({ params }: Route.ClientLoaderArgs) {
  const [detail, { approvers }] = await Promise.all([
    unwrap(api['annual-reports'][':id'].$get({ param: { id: params.reportId } })),
    unwrap(api.reports.approvers.$get()),
  ])
  return { ...detail, approvers }
}

/** フォームから JSON で { intent, content } か { intent: 'review', review } が送られてくる */
export async function clientAction({
  request,
  params,
}: Route.ClientActionArgs): Promise<ReportActionData | Response> {
  const { intent, content, review } = (await request.json()) as {
    intent: ReportIntent
    content?: unknown
    review?: unknown
  }
  const param = { id: params.reportId }
  const reports = api['annual-reports'][':id']

  const run = async (callApi: () => Promise<unknown>): Promise<ReportActionData> => {
    const result = await catchApiError(callApi)
    return result.errors ? { ...result.errors, intent } : { ok: true, intent }
  }

  switch (intent) {
    case 'delete': {
      const result = await run(() => unwrap(reports.$delete({ param })))
      return 'ok' in result ? redirect('/reports') : result
    }
    case 'save': {
      const parsed = annualReportDraftSchema.safeParse(content)
      if (!parsed.success) return { ...toFormErrors(parsed.error), intent }
      return run(() => unwrap(reports.$put({ param, json: parsed.data })))
    }
    case 'submit': {
      const parsed = annualReportSubmitSchema.safeParse(content)
      if (!parsed.success) return { ...toFormErrors(parsed.error), intent }
      return run(() => unwrap(reports.submit.$post({ param, json: parsed.data })))
    }
    case 'withdraw':
      return run(() => unwrap(reports.withdraw.$post({ param })))
    case 'review': {
      const parsed = reportReviewSchema.safeParse(review)
      if (!parsed.success) return { ...toFormErrors(parsed.error), intent }
      return run(() => unwrap(reports.review.$post({ param, json: parsed.data })))
    }
  }
}

export { RouteErrorBoundary as ErrorBoundary } from '~/components/layout/RouteErrorBoundary'

/** 確認する人の画面（本文を選んでコメント・書き直し案を付け、承認・差し戻しする） */
function AnnualReviewWorkspace({ report }: { report: AnnualReportDetail }) {
  const viewProps = useReviewWorkspace(report)
  return <AnnualReportView report={report} {...viewProps} />
}

export default function AnnualReportPage({ loaderData }: Route.ComponentProps) {
  const { report, canEdit, canDelete, canReview, canWithdraw, approvers } = loaderData
  const me = useCurrentUser()
  const isAuthor = report.authorId === me.id
  // 描き直すたびに自動保存の処理が動かないよう、useCallback で同じ関数を使い回す
  const autosave = useCallback(
    (content: AnnualReportContent) => saveAnnualDraft(report.id, content),
    [report.id],
  )

  return (
    <>
      <PageHeader
        title={formatAnnualReportTitle(report.fiscalYear)}
        description={
          <span
            className={css({
              display: 'inline-flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 'sm',
            })}
          >
            <ReportStatusBadge
              status={report.status}
              step={report.approvalSteps[report.currentStep]}
            />
            <DeadlineBadge
              fiscalYear={report.fiscalYear}
              deadline={report.deadline}
              status={report.status}
            />
            {formatFullName(report.author)}
          </span>
        }
        actions={report.status === 'approved' && <AnnualExportButton reportId={report.id} />}
        back={
          isAuthor
            ? { to: '/reports', label: '対象イベント' }
            : canReview
              ? { to: '/reports?tab=review', label: '承認待ち' }
              : { to: '/reports?tab=status', label: '提出状況' }
        }
      />
      {canEdit ? (
        <AnnualReportForm
          key={report.updatedAt}
          context={pickAnnualContext(report)}
          initial={pickAnnualContent(report)}
          status={report.status}
          divisions={me.divisions}
          canDelete={canDelete}
          rejection={findLatestRejection(report.reviews)}
          isLeader={isLeader(me)}
          approvers={approvers}
          autosave={autosave}
          aside={<ReviewProgress report={report} />}
        />
      ) : canReview ? (
        <AnnualReviewWorkspace key={`${report.id}-${report.currentStep}`} report={report} />
      ) : (
        <AnnualReportView
          report={report}
          aside={<ReviewStatus report={report} canWithdraw={canWithdraw} />}
        />
      )}
    </>
  )
}
