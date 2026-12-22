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
import { callReportApi, toActionErrors } from '~/features/reports/action'
import { findLatestRejection } from '~/features/reports/content'
import type { ReportActionData, ReportIntent } from '~/features/reports/ReportForm'
import { ReportStatusBadge } from '~/features/reports/ReportStatusBadge'
import { ReviewProgress } from '~/features/reports/ReviewHistory'
import { ReviewStatus, useReviewWorkspace } from '~/features/reports/ReviewPanel'
import { api, unwrap } from '~/lib/api'
import { formatFullName } from '~/lib/format'
import type { Route } from './+types/detail'

/** 年間報告書 1 件の API（/api/annual-reports/:id） */
const annualReportApi = api['annual-reports'][':id']

export const meta: Route.MetaFunction = ({ loaderData: data }) => [
  {
    title: `${data ? `${formatAnnualReportTitle(data.report.fiscalYear)}: ${formatFullName(data.report.author)}` : '年間報告書'} | EDTC ダッシュボード`,
  },
]

export async function clientLoader({ params }: Route.ClientLoaderArgs) {
  const [detail, { approvers }] = await Promise.all([
    unwrap(annualReportApi.$get({ param: { id: params.reportId } })),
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
  const reportId = params.reportId

  switch (intent) {
    case 'save':
      return saveReport(reportId, content)
    case 'submit':
      return submitReport(reportId, content)
    case 'review':
      return reviewReport(reportId, review)
    case 'withdraw':
      return callReportApi('withdraw', () =>
        unwrap(annualReportApi.withdraw.$post({ param: { id: reportId } })),
      )
    case 'delete': {
      const result = await callReportApi('delete', () =>
        unwrap(annualReportApi.$delete({ param: { id: reportId } })),
      )
      return 'ok' in result ? redirect('/reports') : result
    }
  }
}

/** 下書き保存する */
async function saveReport(reportId: string, content: unknown): Promise<ReportActionData> {
  const parsed = annualReportDraftSchema.safeParse(content)
  if (!parsed.success) return toActionErrors('save', parsed.error)
  return callReportApi('save', () =>
    unwrap(annualReportApi.$put({ param: { id: reportId }, json: parsed.data })),
  )
}

/** 提出する */
async function submitReport(reportId: string, content: unknown): Promise<ReportActionData> {
  const parsed = annualReportSubmitSchema.safeParse(content)
  if (!parsed.success) return toActionErrors('submit', parsed.error)
  return callReportApi('submit', () =>
    unwrap(annualReportApi.submit.$post({ param: { id: reportId }, json: parsed.data })),
  )
}

/** 承認・修正依頼を送る */
async function reviewReport(reportId: string, review: unknown): Promise<ReportActionData> {
  const parsed = reportReviewSchema.safeParse(review)
  if (!parsed.success) return toActionErrors('review', parsed.error)
  return callReportApi('review', () =>
    unwrap(annualReportApi.review.$post({ param: { id: reportId }, json: parsed.data })),
  )
}

export { RouteErrorBoundary as ErrorBoundary } from '~/components/layout/RouteErrorBoundary'

/** 確認する人の画面（本文を選んでコメント・書き直し案を付け、承認・差し戻しする） */
function AnnualReviewWorkspace({ report }: { report: AnnualReportDetail }) {
  const viewProps = useReviewWorkspace(report)
  return <AnnualReportView report={report} {...viewProps} />
}

/** 左上の「戻る」の行き先。書いた人・確認する人・そのほかの人で変える */
function buildBackLink(isAuthor: boolean, canReview: boolean) {
  if (isAuthor) return { to: '/reports', label: '対象イベント' }
  if (canReview) return { to: '/reports?tab=review', label: '承認待ち' }
  return { to: '/reports?tab=status', label: '提出状況' }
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
        back={buildBackLink(isAuthor, canReview)}
      />
      {canEdit && (
        <AnnualReportForm
          // 保存すると updatedAt が変わるので、key に使って、保存した内容でフォームを作り直す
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
      )}
      {!canEdit && canReview && (
        <AnnualReviewWorkspace key={`${report.id}-${report.currentStep}`} report={report} />
      )}
      {!canEdit && !canReview && (
        <AnnualReportView
          report={report}
          aside={<ReviewStatus report={report} canWithdraw={canWithdraw} />}
        />
      )}
    </>
  )
}
