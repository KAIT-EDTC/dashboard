import { isLeader } from '@edtc/shared'
import { useSearchParams, type ShouldRevalidateFunction } from 'react-router'
import { css } from 'styled-system/css'
import { PageHeader } from '~/components/ui/PageHeader'
import { CheckIcon, FileTextIcon, ListIcon, PenIcon } from '~/components/ui/Icons'
import { TabLinks } from '~/components/ui/Tabs'
import { useCurrentUser } from '~/features/auth/use-current-user'
import {
  MyReportList,
  ReviewList,
  SummaryTargetList,
  TargetList,
} from '~/features/reports/ReportLists'
import { SubmissionStatus } from '~/features/reports/SubmissionStatus'
import { api, unwrap } from '~/lib/api'
import type { Route } from './+types/list'

export const meta: Route.MetaFunction = () => [{ title: '活動報告書 | EDTC ダッシュボード' }]

const TABS = ['targets', 'mine', 'review', 'status'] as const
type Tab = (typeof TABS)[number]

/** URL の ?tab= から、開くタブを決める。無い・知らない名前なら「対象イベント」 */
function readTab(params: URLSearchParams): Tab {
  const param = params.get('tab')
  return TABS.find((tab) => tab === param) ?? 'targets'
}

export async function clientLoader({ request }: Route.ClientLoaderArgs) {
  const tab = readTab(new URL(request.url).searchParams)
  // 承認待ちの件数はタブに出すので常に読む（承認する立場でなければ空）。提出状況はそのタブを開いたときだけ
  // 年間報告書はイベントと同じ扱いで、それぞれのタブに混ぜて出す
  const annual = api['annual-reports']
  const [
    { targets, summaries },
    { reports: mine },
    { reports: review },
    { targets: annualTargets },
    { reports: annualReview },
    status,
    annualStatus,
  ] = await Promise.all([
    unwrap(api.reports.targets.$get()),
    unwrap(api.reports.mine.$get()),
    unwrap(api.reports.review.$get()),
    unwrap(annual.targets.$get()),
    unwrap(annual.review.$get()),
    tab === 'status' ? unwrap(api.reports.status.$get()) : Promise.resolve({ events: [] }),
    tab === 'status' ? unwrap(annual.status.$get()) : Promise.resolve({ years: [] }),
  ])
  return {
    targets,
    summaries,
    mine,
    review,
    annualTargets,
    annualReview,
    statusEvents: status.events,
    annualStatus: annualStatus.years,
  }
}

/** 提出状況のほかは全タブ分を読んであるので、タブを切り替えただけでは読み直さない（提出状況を開くときだけ読む） */
export const shouldRevalidate: ShouldRevalidateFunction = ({
  currentUrl,
  nextUrl,
  formMethod,
  defaultShouldRevalidate,
}) => {
  // フォームの送信でなく、同じページの中で ? の後ろだけが変わったなら、タブの切り替え
  const isTabChange =
    !formMethod && currentUrl.pathname === nextUrl.pathname && currentUrl.search !== nextUrl.search
  if (isTabChange && readTab(nextUrl.searchParams) !== 'status') return false
  return defaultShouldRevalidate
}

export { RouteErrorBoundary as ErrorBoundary } from '~/components/layout/RouteErrorBoundary'

export default function ReportsPage({ loaderData }: Route.ComponentProps) {
  const {
    targets,
    summaries,
    mine,
    review,
    annualTargets,
    annualReview,
    statusEvents,
    annualStatus,
  } = loaderData
  // 読み直さずにタブを切り替えることがあるので、表示するタブは loaderData でなく URL から決める
  const tab = readTab(useSearchParams()[0])
  const me = useCurrentUser()
  const isReviewer = isLeader(me)
  const unwritten =
    targets.filter((target) => !target.reportStatus).length +
    summaries.filter((summary) => !summary.reportStatus).length +
    annualTargets.filter((target) => !target.reportStatus).length
  const reviewCount = review.length + annualReview.length

  return (
    <>
      <PageHeader title="活動報告書" />
      <div className={css({ mb: 'lg' })}>
        <TabLinks
          items={[
            {
              to: '?',
              label: unwritten > 0 ? `対象イベント（未作成 ${unwritten}）` : '対象イベント',
              icon: <PenIcon size={16} />,
              count: unwritten,
              active: tab === 'targets',
            },
            {
              to: '?tab=mine',
              label: '自分の報告書',
              icon: <FileTextIcon size={16} />,
              active: tab === 'mine',
            },
            ...(isReviewer
              ? [
                  {
                    to: '?tab=review',
                    label: `承認待ち（${reviewCount}）`,
                    icon: <CheckIcon size={16} />,
                    count: reviewCount,
                    active: tab === 'review',
                  },
                ]
              : []),
            {
              to: '?tab=status',
              label: '提出状況',
              icon: <ListIcon size={16} />,
              active: tab === 'status',
            },
          ]}
        />
      </div>
      {tab === 'targets' && (
        <div className={css({ display: 'flex', flexDirection: 'column', gap: 'lg' })}>
          <SummaryTargetList summaries={summaries} />
          <TargetList targets={targets} annual={annualTargets} />
        </div>
      )}
      {tab === 'mine' && <MyReportList reports={mine} annual={annualTargets} />}
      {tab === 'review' && <ReviewList reports={review} annual={annualReview} />}
      {tab === 'status' && <SubmissionStatus events={statusEvents} annual={annualStatus} />}
    </>
  )
}
