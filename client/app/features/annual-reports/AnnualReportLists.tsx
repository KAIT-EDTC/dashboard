import { useState } from 'react'
import { Link } from 'react-router'
import { css, cx } from 'styled-system/css'
import { Avatar } from '~/components/ui/Avatar'
import { Badge } from '~/components/ui/Badge'
import { Button } from '~/components/ui/Button'
import { Card } from '~/components/ui/Card'
import { DownloadIcon } from '~/components/ui/Icons'
import { ReportStatusBadge } from '~/features/reports/ReportStatusBadge'
import { ApiError } from '~/lib/api'
import { formatDate, formatFullName } from '~/lib/format'
import { buildAnnualReportPath, formatAnnualReportTitle } from './content'
import { exportAnnualReports } from './export'
import type { AnnualStatusYear } from './types'

/** 承認済みの年間報告書を Word 様式で書き出すボタン */
export function AnnualExportButton({
  fiscalYear,
  reportId,
  size,
}: {
  fiscalYear?: number
  reportId?: string
  size?: 'sm' | 'md'
}) {
  const [busy, setBusy] = useState(false)
  const exportFile = async () => {
    setBusy(true)
    try {
      const count = await exportAnnualReports(
        { fiscalYear, reportId },
        `${fiscalYear ?? ''}年度_年間報告書.zip`,
      )
      if (count === 0) alert('承認済みの年間報告書はまだありません')
    } catch (error) {
      alert(error instanceof ApiError ? error.message : '書き出せませんでした')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Button size={size} onClick={exportFile} loading={busy}>
      <DownloadIcon size={size === 'sm' ? 14 : 16} />
      Wordで書き出す
    </Button>
  )
}

const memberStyle = css({
  display: 'flex',
  alignItems: 'center',
  gap: 'sm',
  px: 'sm',
  py: 'xs',
  borderRadius: 'md',
  color: 'fg',
  fontSize: 'sm',
})

const memberLinkStyle = css({ _hover: { bg: 'surface.subtle', color: 'fg' } })

/** 1 人分の状況。報告書があれば、その報告書へのリンクにする */
function MemberStatus({ member }: { member: AnnualStatusYear['members'][number] }) {
  const body = (
    <>
      <Avatar user={member.user} size={24} />
      <span className={css({ flex: 1, minW: 0, truncate: true })}>
        {formatFullName(member.user)}
      </span>
      <ReportStatusBadge status={member.status} emptyLabel="未提出" />
    </>
  )
  if (!member.reportId) return <div className={memberStyle}>{body}</div>
  return (
    <Link to={buildAnnualReportPath(member.reportId)} className={cx(memberStyle, memberLinkStyle)}>
      {body}
    </Link>
  )
}

/** 提出状況: 1年度分の、書く人全員の年間報告書の状況（下書きは未提出として扱う）。イベントの提出状況と同じ形 */
export function AnnualStatusCard({ year }: { year: AnnualStatusYear }) {
  const { fiscalYear, deadline, members } = year
  const countByStatus = (status: string | null) =>
    members.filter((member) => member.status === status).length
  const approved = countByStatus('approved')
  return (
    <Card
      title={
        <span
          className={css({ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 'sm' })}
        >
          <span className={css({ display: 'inline-flex', alignItems: 'center', gap: 'xs' })}>
            <Badge tone="accent">年間</Badge>
            {formatAnnualReportTitle(fiscalYear)}
          </span>
          <span className={css({ fontSize: 'xs', fontWeight: '400', color: 'fg.muted' })}>
            期限 {formatDate(deadline, { withYear: true })}
          </span>
        </span>
      }
      action={
        <span
          className={css({
            display: 'flex',
            flexWrap: 'wrap',
            gap: '4px',
            justifyContent: 'flex-end',
          })}
        >
          <Badge tone={approved === members.length && members.length > 0 ? 'success' : 'neutral'}>
            承認済み {approved} / {members.length}
          </Badge>
          {countByStatus('submitted') > 0 && (
            <Badge tone="warning">承認待ち {countByStatus('submitted')}</Badge>
          )}
          {countByStatus('rejected') > 0 && (
            <Badge tone="danger">修正依頼 {countByStatus('rejected')}</Badge>
          )}
          {countByStatus(null) > 0 && <Badge>未提出 {countByStatus(null)}</Badge>}
          {approved > 0 && <AnnualExportButton size="sm" fiscalYear={fiscalYear} />}
        </span>
      }
    >
      {members.length === 0 ? (
        <p className={css({ fontSize: 'sm', color: 'fg.subtle' })}>書く人がいません</p>
      ) : (
        <ul
          className={css({
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))',
            gap: 'xs',
          })}
        >
          {members.map((member) => (
            <li key={member.user.id}>
              <MemberStatus member={member} />
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
