import { isLeader } from '@edtc/shared'
import { css } from 'styled-system/css'
import { PageHeader } from '~/components/ui/PageHeader'
import { TabLinks } from '~/components/ui/Tabs'
import { useCurrentUser } from '~/features/auth/use-current-user'
import { AnnualReviewList, AnnualStatusCard, CurrentAnnualReportCard, MyAnnualReportList } from '~/features/annual-reports/AnnualReportLists'
import { MyReportList, ReviewList, SummaryTargetList, TargetList } from '~/features/reports/ReportLists'
import { SubmissionStatus } from '~/features/reports/SubmissionStatus'
import { api, unwrap } from '~/lib/api'
import type { Route } from './+types/list'

export const meta: Route.MetaFunction = () => [{ title: '活動報告書 | EDTC ダッシュボード' }]

const TABS = ['targets', 'annual', 'mine', 'review', 'status'] as const
type Tab = (typeof TABS)[number]

export async function clientLoader({ request }: Route.ClientLoaderArgs) {
  const param = new URL(request.url).searchParams.get('tab')
  const tab: Tab = (TABS as readonly string[]).includes(param ?? '') ? (param as Tab) : 'targets'
  // 承認待ちの件数はタブに出すので常に読む（承認する立場でなければ空）。提出状況・年間報告書の一覧はそのタブを開いたときだけ
  const annual = api['annual-reports']
  const [{ targets, summaries }, { reports: mine }, { reports: review }, { reports: annualReview }, annualCurrent, status, annualMine, annualStatus] =
    await Promise.all([
      unwrap(api.reports.targets.$get()),
      unwrap(api.reports.mine.$get()),
      unwrap(api.reports.review.$get()),
      unwrap(annual.review.$get()),
      unwrap(annual.current.$get()),
      tab === 'status' ? unwrap(api.reports.status.$get()) : Promise.resolve({ events: [] }),
      tab === 'annual' ? unwrap(annual.mine.$get()) : Promise.resolve({ reports: [] }),
      tab === 'annual' ? unwrap(annual.status.$get({ query: {} })) : Promise.resolve(null),
    ])
  return { tab, targets, summaries, mine, review, annualReview, annualCurrent, annualMine: annualMine.reports, annualStatus, statusEvents: status.events }
}

export { RouteErrorBoundary as ErrorBoundary } from '~/components/layout/RouteErrorBoundary'

export default function ReportsPage({ loaderData }: Route.ComponentProps) {
  const { tab, targets, summaries, mine, review, annualReview, annualCurrent, annualMine, annualStatus, statusEvents } = loaderData
  const me = useCurrentUser()
  const isReviewer = isLeader(me)
  const unwritten = targets.filter((t) => !t.reportStatus).length + summaries.filter((s) => !s.reportStatus).length
  const reviewCount = review.length + annualReview.length
  const annualState = annualCurrent.report?.status
  const annualDone = annualState === 'submitted' || annualState === 'approved'

  return (
    <>
      <PageHeader title="活動報告書" />
      <div className={css({ mb: 'lg' })}>
        <TabLinks
          items={[
            { to: '?', label: unwritten > 0 ? `対象イベント（未作成 ${unwritten}）` : '対象イベント', active: tab === 'targets' },
            { to: '?tab=annual', label: annualDone ? '年間報告書' : '年間報告書（未提出）', active: tab === 'annual' },
            { to: '?tab=mine', label: '自分の報告書', active: tab === 'mine' },
            ...(isReviewer ? [{ to: '?tab=review', label: `承認待ち（${reviewCount}）`, active: tab === 'review' }] : []),
            { to: '?tab=status', label: '提出状況', active: tab === 'status' },
          ]}
        />
      </div>
      {tab === 'targets' && (
        <div className={css({ display: 'flex', flexDirection: 'column', gap: 'lg' })}>
          <SummaryTargetList summaries={summaries} />
          <TargetList targets={targets} />
        </div>
      )}
      {tab === 'annual' && (
        <div className={css({ display: 'flex', flexDirection: 'column', gap: 'lg' })}>
          <CurrentAnnualReportCard current={annualCurrent} />
          <MyAnnualReportList reports={annualMine.filter((r) => r.fiscalYear !== annualCurrent.fiscalYear)} />
          {annualStatus && <AnnualStatusCard status={annualStatus} />}
        </div>
      )}
      {tab === 'mine' && <MyReportList reports={mine} />}
      {tab === 'review' && (
        <div className={css({ display: 'flex', flexDirection: 'column', gap: 'lg' })}>
          <AnnualReviewList reports={annualReview} />
          {(review.length > 0 || annualReview.length === 0) && <ReviewList reports={review} />}
        </div>
      )}
      {tab === 'status' && <SubmissionStatus events={statusEvents} />}
    </>
  )
}
