import { isLeader } from '@edtc/shared'
import { css } from 'styled-system/css'
import { PageHeader } from '~/components/ui/PageHeader'
import { TabLinks } from '~/components/ui/Tabs'
import { useCurrentUser } from '~/features/auth/use-current-user'
import { AnnualReviewList, AnnualStatusCard, CurrentAnnualReportCard } from '~/features/annual-reports/AnnualReportLists'
import { isAnnualReportOpen } from '~/features/annual-reports/content'
import { showsAnnual } from '~/features/reports/HomeReportsCard'
import { MyReportList, ReviewList, SummaryTargetList, TargetList } from '~/features/reports/ReportLists'
import { SubmissionStatus } from '~/features/reports/SubmissionStatus'
import { api, unwrap } from '~/lib/api'
import type { Route } from './+types/list'

export const meta: Route.MetaFunction = () => [{ title: '活動報告書 | EDTC ダッシュボード' }]

const TABS = ['targets', 'mine', 'review', 'status'] as const
type Tab = (typeof TABS)[number]

export async function clientLoader({ request }: Route.ClientLoaderArgs) {
  const params = new URL(request.url).searchParams
  const param = params.get('tab')
  // 提出状況タブで見る年間報告書の年度（未指定なら今年度）
  const year = params.get('year') ?? undefined
  const tab: Tab = (TABS as readonly string[]).includes(param ?? '') ? (param as Tab) : 'targets'
  // 承認待ちの件数はタブに出すので常に読む（承認する立場でなければ空）。提出状況（活動報告書・年間報告書）はそのタブを開いたときだけ
  const annual = api['annual-reports']
  const [{ targets, summaries }, { reports: mine }, { reports: review }, { reports: annualReview }, annualCurrent, status, annualStatus] =
    await Promise.all([
      unwrap(api.reports.targets.$get()),
      unwrap(api.reports.mine.$get()),
      unwrap(api.reports.review.$get()),
      unwrap(annual.review.$get()),
      unwrap(annual.current.$get()),
      tab === 'status' ? unwrap(api.reports.status.$get()) : Promise.resolve({ events: [] }),
      tab === 'status' ? unwrap(annual.status.$get({ query: year ? { fiscalYear: year } : {} })) : Promise.resolve(null),
    ])
  return { tab, targets, summaries, mine, review, annualReview, annualCurrent, annualStatus, statusEvents: status.events }
}

export { RouteErrorBoundary as ErrorBoundary } from '~/components/layout/RouteErrorBoundary'

export default function ReportsPage({ loaderData }: Route.ComponentProps) {
  const { tab, targets, summaries, mine, review, annualReview, annualCurrent, annualStatus, statusEvents } = loaderData
  const me = useCurrentUser()
  const isReviewer = isLeader(me)
  // 年間報告書は、出す時期（11月の第2金曜日から）にまだ書いていなければ数える
  const unwrittenAnnual = showsAnnual(annualCurrent) && !annualCurrent.report ? 1 : 0
  const unwritten = targets.filter((t) => !t.reportStatus).length + summaries.filter((s) => !s.reportStatus).length + unwrittenAnnual
  const reviewCount = review.length + annualReview.length

  return (
    <>
      <PageHeader title="活動報告書" />
      <div className={css({ mb: 'lg' })}>
        <TabLinks
          items={[
            { to: '?', label: unwritten > 0 ? `対象イベント（未作成 ${unwritten}）` : '対象イベント', active: tab === 'targets' },
            { to: '?tab=mine', label: '自分の報告書', active: tab === 'mine' },
            ...(isReviewer ? [{ to: '?tab=review', label: `承認待ち（${reviewCount}）`, active: tab === 'review' }] : []),
            { to: '?tab=status', label: '提出状況', active: tab === 'status' },
          ]}
        />
      </div>
      {tab === 'targets' && (
        <div className={css({ display: 'flex', flexDirection: 'column', gap: 'lg' })}>
          {/* 4月に年度が変わったら、11月の第2金曜日まで出さない（それより前に書き始めていれば出す） */}
          {(isAnnualReportOpen(annualCurrent) || annualCurrent.report) && <CurrentAnnualReportCard current={annualCurrent} />}
          <SummaryTargetList summaries={summaries} />
          <TargetList targets={targets} />
        </div>
      )}
      {tab === 'mine' && <MyReportList reports={mine} />}
      {tab === 'review' && (
        <div className={css({ display: 'flex', flexDirection: 'column', gap: 'lg' })}>
          <AnnualReviewList reports={annualReview} />
          {(review.length > 0 || annualReview.length === 0) && <ReviewList reports={review} />}
        </div>
      )}
      {tab === 'status' && (
        <div className={css({ display: 'flex', flexDirection: 'column', gap: 'lg' })}>
          {annualStatus && <AnnualStatusCard status={annualStatus} />}
          <SubmissionStatus events={statusEvents} />
        </div>
      )}
    </>
  )
}
