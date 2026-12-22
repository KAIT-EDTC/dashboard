import { isEditableStatus, type ReportStatus } from '@edtc/shared'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { css, cx } from 'styled-system/css'
import { Avatar } from '~/components/ui/Avatar'
import { Badge } from '~/components/ui/Badge'
import { Card } from '~/components/ui/Card'
import { EmptyState } from '~/components/ui/EmptyState'
import { CalendarIcon, CheckIcon, EditIcon, FileTextIcon, PenIcon } from '~/components/ui/Icons'
import { formatDateTime, formatTimestamp, formatFullName } from '~/lib/format'
import { buildReportPath, buildSummaryPath } from './content'
import { ReportStatusBadge } from './ReportStatusBadge'
import { DeadlineBadge } from '~/features/annual-reports/AnnualReportInfo'
import { buildAnnualReportPath, formatAnnualReportTitle } from '~/features/annual-reports/content'
import type { AnnualReviewItem, AnnualTarget } from '~/features/annual-reports/types'
import type { MyReport, ReportTarget, ReviewItem, SummaryTarget } from './types'

const rowStyle = css({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: 'sm',
  px: 'lg',
  py: '12px',
  color: 'fg',
  borderTopWidth: '1px',
  _first: { borderTopWidth: '0' },
})
const rowLinkStyle = css({ _hover: { bg: 'surface.subtle', color: 'fg' } })
const dateStyle = css({ fontSize: 'sm', color: 'fg.muted', minW: '112px', flexShrink: 0 })
const titleStyle = css({ flex: 1, minW: '160px', fontWeight: '500', truncate: true })

function ListCard({
  title,
  empty,
  children,
}: {
  title?: ReactNode
  /** 1 件もないときに、一覧の代わりに出すもの */
  empty: ReactNode | null
  children: ReactNode
}) {
  return (
    <Card title={title} padded={false}>
      {empty ?? <ul>{children}</ul>}
    </Card>
  )
}

const actionStyle = css({
  display: 'inline-flex',
  alignItems: 'center',
  gap: 'xs',
  fontSize: 'sm',
  fontWeight: '600',
  color: 'accent.fg',
  minW: '84px',
  justifyContent: 'flex-end',
})

/** 書く・続きを書く・見る */
function RowAction({ exists, editable }: { exists: boolean; editable: boolean }) {
  if (!exists) {
    return (
      <span className={actionStyle}>
        <PenIcon size={14} />
        書く
      </span>
    )
  }
  if (editable) {
    return (
      <span className={actionStyle}>
        <EditIcon size={14} />
        続きを書く
      </span>
    )
  }
  return (
    <span className={actionStyle}>
      <FileTextIcon size={14} />
      見る
    </span>
  )
}

/** 書いてあり、まだ直せる（下書き・修正依頼） */
const isEditable = (status: ReportStatus | null) => !!status && isEditableStatus(status)

/** 自分が担当するまとめ報告書。参加者全員の活動報告書の提出状況も出す */
export function SummaryTargetList({ summaries }: { summaries: SummaryTarget[] }) {
  if (summaries.length === 0) return null
  return (
    <ListCard title="まとめ報告書" empty={null}>
      {summaries.map((summary) => (
        <li key={summary.eventId}>
          <Link
            to={buildSummaryPath(summary.reportId, summary.eventId)}
            className={cx(rowStyle, rowLinkStyle)}
          >
            <span className={dateStyle}>{formatDateTime(summary.startsAt)}</span>
            <span className={titleStyle}>{summary.eventTitle}</span>
            <Badge
              tone={
                summary.submitted === summary.total && summary.total > 0 ? 'success' : 'neutral'
              }
            >
              活動報告書 {summary.submitted} / {summary.total}
            </Badge>
            <ReportStatusBadge status={summary.reportStatus} />
            <RowAction exists={!!summary.reportId} editable={isEditable(summary.reportStatus)} />
          </Link>
        </li>
      ))}
    </ListCard>
  )
}

/** 年間報告書の行に付ける印と期限 */
function AnnualBadges({
  target,
}: {
  target: Pick<AnnualTarget, 'fiscalYear' | 'deadline' | 'reportStatus'>
}) {
  return (
    <>
      <Badge tone="accent">年間</Badge>
      <DeadlineBadge
        fiscalYear={target.fiscalYear}
        deadline={target.deadline}
        status={target.reportStatus}
      />
    </>
  )
}

/** 報告書を書けるイベント 1 件分の行 */
function EventTargetRow({ target }: { target: ReportTarget }) {
  return (
    <Link
      to={buildReportPath(target.reportId, target.eventId)}
      className={cx(rowStyle, rowLinkStyle)}
    >
      <span className={dateStyle}>{formatDateTime(target.startsAt)}</span>
      <span className={titleStyle}>{target.eventTitle}</span>
      <ReportStatusBadge status={target.reportStatus} />
      <RowAction exists={!!target.reportId} editable={isEditable(target.reportStatus)} />
    </Link>
  )
}

/** 年間報告書 1 年度分の行 */
function AnnualTargetRow({ target }: { target: AnnualTarget }) {
  return (
    <Link
      to={buildAnnualReportPath(target.reportId, target.fiscalYear)}
      className={cx(rowStyle, rowLinkStyle)}
    >
      <span className={dateStyle}>{formatDateTime(target.opensOn)}</span>
      <span className={titleStyle}>{formatAnnualReportTitle(target.fiscalYear)}</span>
      <AnnualBadges target={target} />
      <ReportStatusBadge
        status={target.reportStatus}
        step={target.approvalSteps[target.currentStep]}
      />
      <RowAction exists={!!target.reportId} editable={isEditable(target.reportStatus)} />
    </Link>
  )
}

/**
 * 報告書を書けるイベント（参加した・開始済み）と、年間報告書（出し始めた年度。日付は出し始めた日）を日付の新しい順に。
 * 選ぶと作成ページ（書いていればその報告書）へ
 */
export function TargetList({
  targets,
  annual,
}: {
  targets: ReportTarget[]
  annual: AnnualTarget[]
}) {
  // イベントと年間報告書では出すものが違うので、行を作ってから日付の新しい順に混ぜる
  const targetRows = targets.map((target) => ({
    key: `event-${target.eventId}`,
    date: target.startsAt,
    row: <EventTargetRow target={target} />,
  }))
  const annualRows = annual.map((year) => ({
    key: `annual-${year.fiscalYear}`,
    date: year.opensOn,
    row: <AnnualTargetRow target={year} />,
  }))
  const rows = [...targetRows, ...annualRows].sort((a, b) => b.date.localeCompare(a.date))
  return (
    <ListCard
      empty={
        rows.length === 0 ? (
          <EmptyState
            icon={<CalendarIcon size={28} />}
            title="報告書を書けるイベントはありません"
          />
        ) : null
      }
    >
      {rows.map((row) => (
        <li key={row.key}>{row.row}</li>
      ))}
    </ListCard>
  )
}

/** 自分の報告書と年間報告書を、同じ形の行にそろえて、更新の新しい順に混ぜて並べる */
function buildMyReportRows(reports: MyReport[], annual: AnnualTarget[]) {
  const reportRows = reports.map((report) => ({
    key: report.id,
    to: `/reports/${report.id}`,
    date: report.startsAt,
    title: report.eventTitle,
    kind: report.kind,
    division: report.division,
    status: report.status,
    step: report.approvalSteps[report.currentStep],
    updatedAt: report.updatedAt,
  }))
  // まだ書いていない年度は出さない。flatMap は、空の配列を返すとその分の行を作らない
  const annualRows = annual.flatMap((year) => {
    if (!year.reportId || !year.reportStatus || !year.updatedAt) return []
    const row = {
      key: year.reportId,
      to: buildAnnualReportPath(year.reportId),
      date: year.opensOn,
      title: formatAnnualReportTitle(year.fiscalYear),
      kind: 'annual' as const,
      division: year.division,
      status: year.reportStatus,
      step: year.approvalSteps[year.currentStep],
      updatedAt: year.updatedAt,
    }
    return [row]
  })
  return [...reportRows, ...annualRows].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

/** 自分の報告書（活動報告書・まとめ報告書・年間報告書）。更新の新しい順 */
export function MyReportList({ reports, annual }: { reports: MyReport[]; annual: AnnualTarget[] }) {
  const rows = buildMyReportRows(reports, annual)
  return (
    <ListCard
      empty={
        rows.length === 0 ? (
          <EmptyState icon={<FileTextIcon size={28} />} title="まだ報告書はありません" />
        ) : null
      }
    >
      {rows.map((row) => (
        <li key={row.key}>
          <Link to={row.to} className={cx(rowStyle, rowLinkStyle)}>
            <span className={dateStyle}>{formatDateTime(row.date)}</span>
            <span className={titleStyle}>{row.title}</span>
            {row.kind === 'summary' && <Badge tone="accent">まとめ</Badge>}
            {row.kind === 'annual' && <Badge tone="accent">年間</Badge>}
            {row.division && <Badge>{row.division}</Badge>}
            <ReportStatusBadge status={row.status} step={row.step} />
            <span className={css({ fontSize: 'xs', color: 'fg.subtle' })}>
              {formatTimestamp(row.updatedAt)}
            </span>
          </Link>
        </li>
      ))}
    </ListCard>
  )
}

/** 承認待ちの報告書と年間報告書を、同じ形の行にそろえて、提出の古い順に混ぜて並べる */
function buildReviewRows(reports: ReviewItem[], annual: AnnualReviewItem[]) {
  const reportRows = reports.map((report) => ({
    key: report.id,
    to: `/reports/${report.id}`,
    author: report.author,
    title: report.event.title,
    kind: report.kind,
    division: report.division,
    status: report.status,
    step: report.approvalSteps[report.currentStep],
    submittedAt: report.submittedAt,
  }))
  const annualRows = annual.map((report) => ({
    key: report.id,
    to: buildAnnualReportPath(report.id),
    author: report.author,
    title: formatAnnualReportTitle(report.fiscalYear),
    kind: 'annual' as const,
    division: report.division,
    status: report.status,
    step: report.approvalSteps[report.currentStep],
    submittedAt: report.submittedAt,
  }))
  return [...reportRows, ...annualRows].sort((a, b) =>
    (a.submittedAt ?? '').localeCompare(b.submittedAt ?? ''),
  )
}

/** 承認待ちの報告書（活動報告書・まとめ報告書・年間報告書）。提出の古い順 */
export function ReviewList({
  reports,
  annual,
}: {
  reports: ReviewItem[]
  annual: AnnualReviewItem[]
}) {
  const rows = buildReviewRows(reports, annual)
  return (
    <ListCard
      empty={
        rows.length === 0 ? (
          <EmptyState icon={<CheckIcon size={28} />} title="承認待ちの報告書はありません" />
        ) : null
      }
    >
      {rows.map((row) => (
        <li key={row.key}>
          <Link to={row.to} className={cx(rowStyle, rowLinkStyle)}>
            <span
              className={css({ display: 'flex', alignItems: 'center', gap: 'sm', minW: '140px' })}
            >
              <Avatar user={row.author} size={24} />
              <span className={css({ fontSize: 'sm', fontWeight: '500' })}>
                {formatFullName(row.author)}
              </span>
            </span>
            <span className={titleStyle}>{row.title}</span>
            {row.kind === 'summary' && <Badge tone="accent">まとめ</Badge>}
            {row.kind === 'annual' && <Badge tone="accent">年間</Badge>}
            {row.division && <Badge tone="accent">{row.division}</Badge>}
            <ReportStatusBadge status={row.status} step={row.step} />
            {row.submittedAt && (
              <span className={css({ fontSize: 'xs', color: 'fg.subtle' })}>
                {formatTimestamp(row.submittedAt)} 提出
              </span>
            )}
          </Link>
        </li>
      ))}
    </ListCard>
  )
}
