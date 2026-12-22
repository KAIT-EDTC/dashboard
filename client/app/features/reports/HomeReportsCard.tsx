import { isEditableStatus, type ReportStatus } from '@edtc/shared'
import { Link } from 'react-router'
import { css } from 'styled-system/css'
import { Avatar } from '~/components/ui/Avatar'
import { Badge } from '~/components/ui/Badge'
import { Card } from '~/components/ui/Card'
import { EmptyState } from '~/components/ui/EmptyState'
import { CheckIcon, FileTextIcon } from '~/components/ui/Icons'
import { DeadlineBadge } from '~/features/annual-reports/AnnualReportInfo'
import { buildAnnualReportPath, formatAnnualReportTitle } from '~/features/annual-reports/content'
import type { AnnualReviewItem, AnnualTarget } from '~/features/annual-reports/types'
import { formatDateTime, formatTimestamp, formatFullName } from '~/lib/format'
import { buildReportPath, buildSummaryPath } from './content'
import { ReportStatusBadge } from './ReportStatusBadge'
import type { ReportTarget, ReviewItem, SummaryTarget } from './types'

const rowLink = css({
  display: 'flex',
  alignItems: 'center',
  gap: 'sm',
  px: 'lg',
  py: '12px',
  color: 'fg',
  borderTopWidth: '1px',
  _hover: { bg: 'surface.subtle', color: 'fg' },
})

/** まだ出していない（未作成・下書き・修正依頼） */
const needsAction = (status: ReportStatus | null) => !status || isEditableStatus(status)

type Row = {
  key: string
  to: string
  /** 並べる日付（年間報告書は出し始めた日） */
  startsAt: string
  title: string
  status: ReportStatus | null
  summary?: SummaryTarget
  annual?: AnnualTarget
}

/** 3 種類の報告書のうちまだ出していないものを、同じ形の行にそろえて、新しい順に混ぜて並べる */
function buildRows(
  targets: ReportTarget[],
  summaries: SummaryTarget[],
  annual: AnnualTarget[],
): Row[] {
  const annualRows = annual
    .filter((target) => needsAction(target.reportStatus))
    .map((target) => ({
      key: `annual-${target.fiscalYear}`,
      to: buildAnnualReportPath(target.reportId, target.fiscalYear),
      startsAt: target.opensOn,
      title: formatAnnualReportTitle(target.fiscalYear),
      status: target.reportStatus,
      annual: target,
    }))
  const summaryRows = summaries
    .filter((summary) => needsAction(summary.reportStatus))
    .map((summary) => ({
      key: `summary-${summary.eventId}`,
      to: buildSummaryPath(summary.reportId, summary.eventId),
      startsAt: summary.startsAt,
      title: summary.eventTitle,
      status: summary.reportStatus,
      summary,
    }))
  const activityRows = targets
    .filter((target) => needsAction(target.reportStatus))
    .map((target) => ({
      key: `activity-${target.eventId}`,
      to: buildReportPath(target.reportId, target.eventId),
      startsAt: target.startsAt,
      title: target.eventTitle,
      status: target.reportStatus,
    }))
  return [...annualRows, ...summaryRows, ...activityRows].sort((a, b) =>
    b.startsAt.localeCompare(a.startsAt),
  )
}

/** ホーム用: 自分が出す活動報告書・まとめ報告書・年間報告書（まだ出していないもの。年間報告書は年度が変わっても残る） */
export function HomeReportsCard({
  targets,
  summaries,
  annual,
}: {
  targets: ReportTarget[]
  summaries: SummaryTarget[]
  annual: AnnualTarget[]
}) {
  const rows = buildRows(targets, summaries, annual)

  return (
    <Card
      title="自分が出す報告書"
      action={
        <Link to="/reports" className={css({ fontSize: 'sm' })}>
          すべて見る
        </Link>
      }
      padded={false}
    >
      {rows.length === 0 ? (
        <EmptyState icon={<FileTextIcon size={28} />} title="出す報告書はありません" />
      ) : (
        <ul>
          {rows.map((row) => (
            <li key={row.key}>
              <Link to={row.to} className={rowLink}>
                <span className={css({ flex: 1, minW: 0 })}>
                  <span
                    className={css({
                      display: 'flex',
                      alignItems: 'center',
                      gap: 'xs',
                      fontWeight: '500',
                    })}
                  >
                    {row.summary && <Badge tone="accent">まとめ</Badge>}
                    {row.annual && <Badge tone="accent">年間</Badge>}
                    <span className={css({ truncate: true })}>{row.title}</span>
                  </span>
                  {row.annual ? (
                    <span className={css({ display: 'block', mt: '2px' })}>
                      <DeadlineBadge
                        fiscalYear={row.annual.fiscalYear}
                        deadline={row.annual.deadline}
                        status={row.annual.reportStatus}
                      />
                    </span>
                  ) : (
                    <span className={css({ display: 'block', fontSize: 'xs', color: 'fg.muted' })}>
                      {formatDateTime(row.startsAt)}
                      {row.summary &&
                        `・活動報告書 ${row.summary.submitted} / ${row.summary.total}`}
                    </span>
                  )}
                </span>
                <ReportStatusBadge status={row.status} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

/** 承認待ちの報告書と年間報告書を、同じ形の行にそろえて、提出の古い順に混ぜて並べる */
function buildReviewRows(reports: ReviewItem[], annual: AnnualReviewItem[]) {
  const annualRows = annual.map((report) => ({
    key: `annual-${report.id}`,
    to: buildAnnualReportPath(report.id),
    author: report.author,
    kind: 'annual' as const,
    title: formatAnnualReportTitle(report.fiscalYear),
    submittedAt: report.submittedAt,
  }))
  const reportRows = reports.map((report) => ({
    key: report.id,
    to: `/reports/${report.id}`,
    author: report.author,
    kind: report.kind,
    title: report.event.title,
    submittedAt: report.submittedAt,
  }))
  return [...annualRows, ...reportRows].sort((a, b) =>
    (a.submittedAt ?? '').localeCompare(b.submittedAt ?? ''),
  )
}

/** ホーム用: 自分が確認する（承認待ちの）報告書。承認する立場の人だけに出す */
export function HomeReviewCard({
  reports,
  annual,
}: {
  reports: ReviewItem[]
  annual: AnnualReviewItem[]
}) {
  // ホームには 5 件だけ出す。残りは「すべて見る」から
  const rows = buildReviewRows(reports, annual).slice(0, 5)
  return (
    <Card
      title="承認待ちの報告書"
      action={
        <Link to="/reports?tab=review" className={css({ fontSize: 'sm' })}>
          すべて見る
        </Link>
      }
      padded={false}
    >
      {rows.length === 0 ? (
        <EmptyState icon={<CheckIcon size={28} />} title="承認待ちの報告書はありません" />
      ) : (
        <ul>
          {rows.map((report) => (
            <li key={report.key}>
              <Link to={report.to} className={rowLink}>
                <Avatar user={report.author} size={24} />
                <span className={css({ flex: 1, minW: 0 })}>
                  <span
                    className={css({
                      display: 'flex',
                      alignItems: 'center',
                      gap: 'xs',
                      fontWeight: '500',
                    })}
                  >
                    {report.kind === 'summary' && <Badge tone="accent">まとめ</Badge>}
                    {report.kind === 'annual' && <Badge tone="accent">年間</Badge>}
                    <span className={css({ truncate: true })}>{report.title}</span>
                  </span>
                  <span
                    className={css({
                      display: 'block',
                      fontSize: 'xs',
                      color: 'fg.muted',
                      truncate: true,
                    })}
                  >
                    {formatFullName(report.author)}
                    {report.submittedAt && `・${formatTimestamp(report.submittedAt)} 提出`}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
