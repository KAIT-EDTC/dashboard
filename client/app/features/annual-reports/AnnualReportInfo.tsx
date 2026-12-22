import { isPastAnnualReportDeadline, type ReportStatus } from '@edtc/shared'
import type { ReactNode } from 'react'
import { css } from 'styled-system/css'
import { Badge } from '~/components/ui/Badge'
import { Card } from '~/components/ui/Card'
import { formatDate, formatTimestamp, formatFullName } from '~/lib/format'
import type { AnnualReportContext } from './types'

/** 提出期限。提出前に期限を過ぎていたら「期限切れ」（それでも提出はできる） */
export function DeadlineBadge({
  fiscalYear,
  deadline,
  status,
}: {
  fiscalYear: number
  deadline: string
  status: ReportStatus | null
}) {
  const label = formatDate(deadline, { withYear: true })
  const submitted = status === 'submitted' || status === 'approved'
  if (!submitted && isPastAnnualReportDeadline(fiscalYear))
    return <Badge tone="danger">期限切れ（{label}）</Badge>
  return <Badge tone={submitted ? 'neutral' : 'warning'}>期限 {label}</Badge>
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className={css({ fontSize: 'xs', color: 'fg.subtle', fontWeight: '600' })}>{label}</dt>
      <dd className={css({ fontSize: 'sm' })}>{children}</dd>
    </div>
  )
}

/** プロフィールから自動で入る欄（様式の上の表）と、年度・提出期限 */
export function AnnualReportInfo({ context }: { context: AnnualReportContext }) {
  const { fiscalYear, deadline, author, submittedAt } = context
  return (
    <Card title="報告書の情報">
      <dl className={css({ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'md' })}>
        <Row label="年度">{fiscalYear}年度</Row>
        <Row label="提出期限">{formatDate(deadline, { withYear: true })}</Row>
        <div className={css({ gridColumn: '1 / -1' })}>
          <Row label="学部学科">
            {author.faculty} {author.department}
          </Row>
        </div>
        <Row label="氏名">{formatFullName(author)}</Row>
        {author.studentId && <Row label="学籍番号">{author.studentId}</Row>}
        <Row label="提出日">{submittedAt ? formatTimestamp(submittedAt) : '未提出'}</Row>
      </dl>
      <p className={css({ mt: 'md', fontSize: 'xs', color: 'fg.subtle' })}>
        学部学科・学籍番号・氏名はプロフィールから入ります。
      </p>
    </Card>
  )
}
