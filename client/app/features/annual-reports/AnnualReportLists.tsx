import { isEditableStatus, isPastAnnualReportDeadline } from '@edtc/shared'
import { useState } from 'react'
import { Link } from 'react-router'
import { css, cx } from 'styled-system/css'
import { Avatar } from '~/components/ui/Avatar'
import { Badge } from '~/components/ui/Badge'
import { Button, ButtonLink } from '~/components/ui/Button'
import { Card } from '~/components/ui/Card'
import { DownloadIcon, EditIcon, FileTextIcon, PenIcon } from '~/components/ui/Icons'
import { ReportStatusBadge } from '~/features/reports/ReportStatusBadge'
import { ApiError } from '~/lib/api'
import { formatDate, formatTimestamp, fullName } from '~/lib/format'
import { DeadlineBadge } from './AnnualReportInfo'
import { annualReportTitle } from './content'
import { exportAnnualReports } from './export'
import type { AnnualCurrent, AnnualReviewItem, AnnualStatus, MyAnnualReport } from './types'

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
  _hover: { bg: 'surface.subtle', color: 'fg' },
})
const titleStyle = css({ flex: 1, minW: '160px', fontWeight: '500', truncate: true })

/** 書く・続きを書く・見るのリンク先 */
export const annualReportPath = (reportId: string | null) => (reportId ? `/reports/annual/${reportId}` : '/reports/annual/new')

/** 承認済みの年間報告書を Word 様式で書き出すボタン */
export function AnnualExportButton({ fiscalYear, reportId, size }: { fiscalYear?: number; reportId?: string; size?: 'sm' | 'md' }) {
  const [busy, setBusy] = useState(false)
  const run = async () => {
    setBusy(true)
    try {
      const count = await exportAnnualReports({ fiscalYear, reportId }, `${fiscalYear ?? ''}年度_年間報告書.zip`)
      if (count === 0) alert('承認済みの年間報告書はまだありません')
    } catch (error) {
      alert(error instanceof ApiError ? error.message : '書き出せませんでした')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Button size={size} onClick={run} loading={busy}>
      <DownloadIcon size={size === 'sm' ? 14 : 16} />
      Wordで書き出す
    </Button>
  )
}

/** 今年度の自分の年間報告書（期限と、書く・続きを書く・見る） */
export function CurrentAnnualReportCard({ current }: { current: AnnualCurrent }) {
  const { fiscalYear, deadline, report } = current
  const status = report?.status ?? null
  const editable = !status || isEditableStatus(status)
  return (
    <Card title={annualReportTitle(fiscalYear)}>
      <div className={css({ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'md' })}>
        <div className={css({ flex: 1, minW: '240px', display: 'flex', flexDirection: 'column', gap: 'xs', fontSize: 'sm' })}>
          <span className={css({ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'sm' })}>
            <ReportStatusBadge status={status} step={report?.approvalSteps[report.currentStep]} />
            <DeadlineBadge fiscalYear={fiscalYear} deadline={deadline} status={status} />
          </span>
          <span className={css({ color: 'fg.muted' })}>
            1年間の活動内容・学び・今後の展望を、それぞれ200〜500字で書きます。
            {editable && isPastAnnualReportDeadline(fiscalYear) && '期限を過ぎていても提出できます。'}
          </span>
        </div>
        <ButtonLink to={annualReportPath(report?.id ?? null)} variant={editable ? 'primary' : 'secondary'}>
          {!report ? (
            <>
              <PenIcon size={16} />
              書く
            </>
          ) : editable ? (
            <>
              <EditIcon size={16} />
              続きを書く
            </>
          ) : (
            <>
              <FileTextIcon size={16} />
              見る
            </>
          )}
        </ButtonLink>
      </div>
    </Card>
  )
}

/** 自分の年間報告書（今年度以外も） */
export function MyAnnualReportList({ reports }: { reports: MyAnnualReport[] }) {
  if (reports.length === 0) return null
  return (
    <Card title="自分の年間報告書" padded={false}>
      <ul>
        {reports.map((report) => (
          <li key={report.id}>
            <Link to={annualReportPath(report.id)} className={rowStyle}>
              <span className={titleStyle}>{annualReportTitle(report.fiscalYear)}</span>
              {report.division && <Badge>{report.division}</Badge>}
              <ReportStatusBadge status={report.status} step={report.approvalSteps[report.currentStep]} />
              <span className={css({ fontSize: 'xs', color: 'fg.subtle' })}>{formatTimestamp(report.updatedAt)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  )
}

/** 承認待ちの年間報告書（いまの段階を自分が担当しているもの） */
export function AnnualReviewList({ reports }: { reports: AnnualReviewItem[] }) {
  if (reports.length === 0) return null
  return (
    <Card title="年間報告書" padded={false}>
      <ul>
        {reports.map((report) => (
          <li key={report.id}>
            <Link to={annualReportPath(report.id)} className={rowStyle}>
              <span className={css({ display: 'flex', alignItems: 'center', gap: 'sm', minW: '140px' })}>
                <Avatar user={report.author} size={24} />
                <span className={css({ fontSize: 'sm', fontWeight: '500' })}>{fullName(report.author)}</span>
              </span>
              <span className={titleStyle}>{annualReportTitle(report.fiscalYear)}</span>
              {report.division && <Badge tone="accent">{report.division}</Badge>}
              <ReportStatusBadge status={report.status} step={report.approvalSteps[report.currentStep]} />
              {report.submittedAt && <span className={css({ fontSize: 'xs', color: 'fg.subtle' })}>{formatTimestamp(report.submittedAt)} 提出</span>}
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  )
}

const memberStyle = css({ display: 'flex', alignItems: 'center', gap: 'sm', px: 'sm', py: 'xs', borderRadius: 'md', color: 'fg', fontSize: 'sm' })

/** 提出状況: メンバー全員の、その年度の年間報告書の状況（下書きは未提出として扱う） */
export function AnnualStatusCard({ status }: { status: AnnualStatus }) {
  const { fiscalYear, deadline, members } = status
  const count = (value: string | null) => members.filter((m) => m.status === value).length
  const approved = count('approved')
  return (
    <Card
      title={
        <span className={css({ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 'sm' })}>
          提出状況
          <span className={css({ fontSize: 'xs', fontWeight: '400', color: 'fg.muted' })}>期限 {formatDate(deadline, { withYear: true })}</span>
        </span>
      }
      action={
        <span className={css({ display: 'flex', flexWrap: 'wrap', gap: '4px', justifyContent: 'flex-end' })}>
          <Badge tone={approved === members.length && members.length > 0 ? 'success' : 'neutral'}>
            承認済み {approved} / {members.length}
          </Badge>
          {count('submitted') > 0 && <Badge tone="warning">承認待ち {count('submitted')}</Badge>}
          {count('rejected') > 0 && <Badge tone="danger">修正依頼 {count('rejected')}</Badge>}
          {count(null) > 0 && <Badge>未提出 {count(null)}</Badge>}
          {approved > 0 && <AnnualExportButton size="sm" fiscalYear={fiscalYear} />}
        </span>
      }
    >
      <ul className={css({ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 'xs' })}>
        {members.map((member) => {
          const body = (
            <>
              <Avatar user={member.user} size={24} />
              <span className={css({ flex: 1, minW: 0, truncate: true })}>{fullName(member.user)}</span>
              <ReportStatusBadge status={member.status} emptyLabel="未提出" />
            </>
          )
          return (
            <li key={member.user.id}>
              {member.reportId ? (
                <Link to={annualReportPath(member.reportId)} className={cx(memberStyle, css({ _hover: { bg: 'surface.subtle', color: 'fg' } }))}>
                  {body}
                </Link>
              ) : (
                <div className={memberStyle}>{body}</div>
              )}
            </li>
          )
        })}
      </ul>
    </Card>
  )
}
