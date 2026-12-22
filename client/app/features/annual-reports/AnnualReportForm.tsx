import {
  ANNUAL_REPORT_FIELD_LABELS,
  ANNUAL_REPORT_FIELD_PROMPTS,
  ANNUAL_REPORT_FIELDS,
  ANNUAL_REPORT_LIMITS,
  annualReportSubmitSchema,
  isPastAnnualReportDeadline,
  type AnnualReportField,
  type Division,
  type ReportStatus,
} from '@edtc/shared'
import { useState, type ReactNode } from 'react'
import { useFetcher } from 'react-router'
import { css } from 'styled-system/css'
import { Alert } from '~/components/ui/Alert'
import { Card } from '~/components/ui/Card'
import { CharCount } from '~/features/reports/CharCount'
import { isSameContent } from '~/features/reports/content'
import {
  DivisionApproverFields,
  FormAlerts,
  SubmitCard,
  useAutosaveOnLeave,
  useRevisionRequests,
  type ReportIntent,
} from '~/features/reports/form-parts'
import type { ReportActionData } from '~/features/reports/ReportForm'
import type { ApproverCandidate, ReportReview } from '~/features/reports/types'
import type { Autosave } from '~/features/reports/autosave'
import { formatDate } from '~/lib/format'
import { AnnualReportInfo } from './AnnualReportInfo'
import type { AnnualReportContent, AnnualReportContext } from './types'

type Props = {
  context: AnnualReportContext
  initial: AnnualReportContent
  /** 作成ページではまだ報告書がないので draft 扱い */
  status: ReportStatus
  /** 本人の所属部署（プロフィール） */
  divisions: Division[]
  canDelete: boolean
  /** いちばん新しい差し戻し */
  rejection?: ReportReview
  /** 右側の列に追加で出すもの（承認の流れ・履歴） */
  aside?: ReactNode
  /** 役職者（部署長・本部長・代表）なら承認者を選ぶ */
  isLeader: boolean
  approvers: ApproverCandidate[]
  /** ほかのページへ移るときに、未保存の変更を保存する */
  autosave: Autosave<AnnualReportContent>
}

const ROWS: Record<AnnualReportField, number> = { activities: 8, learnings: 8, outlook: 8 }

/** 年間報告書の入力フォーム（活動報告書のフォームと同じ部品を使う） */
export function AnnualReportForm({
  context,
  initial,
  status,
  divisions,
  canDelete,
  rejection,
  aside,
  isLeader,
  approvers,
  autosave,
}: Props) {
  const [content, setContent] = useState<AnnualReportContent>(initial)
  const fetcher = useFetcher<ReportActionData>()
  const pendingIntent =
    fetcher.state === 'idle'
      ? null
      : (fetcher.json as { intent?: ReportIntent } | undefined)?.intent
  const dirty = !isSameContent(content, initial)
  const fieldErrors =
    fetcher.data && 'fieldErrors' in fetcher.data ? (fetcher.data.fieldErrors ?? {}) : {}
  const check = annualReportSubmitSchema.safeParse(content)
  const problems = [
    ...new Set([
      ...(check.success ? [] : check.error.issues.map((issue) => issue.message)),
      ...(isLeader && !content.approverId ? ['承認者を選んでください'] : []),
    ]),
  ]
  const rejected = status === 'rejected' && !!rejection
  const late =
    (status === 'draft' || status === 'rejected') && isPastAnnualReportDeadline(context.fiscalYear)

  const set = <K extends keyof AnnualReportContent>(key: K, value: AnnualReportContent[K]) =>
    setContent((prev) => ({ ...prev, [key]: value }))
  const leave = useAutosaveOnLeave({ dirty, idle: fetcher.state === 'idle', content, autosave })
  const send = (intent: ReportIntent) => {
    if (intent === 'save') leave.clearError()
    fetcher.submit({ intent, content }, { method: 'post', encType: 'application/json' })
  }
  const { textarea } = useRevisionRequests<AnnualReportField>({
    rejection: rejected ? rejection : undefined,
    value: (field) => content[field],
    update: (field, value) => set(field, value),
  })

  return (
    <div className={css({ display: 'flex', flexDirection: 'column', gap: 'lg' })}>
      <FormAlerts
        autosave={leave}
        rejection={rejected ? rejection : undefined}
        error={
          fetcher.state === 'idle' && fetcher.data && 'error' in fetcher.data
            ? fetcher.data.error
            : undefined
        }
      />
      {late && (
        <Alert tone="warning">
          提出期限（{formatDate(context.deadline, { withYear: true })}
          ）を過ぎていますが、このまま提出できます。できるだけ早めに提出してください。
        </Alert>
      )}

      <div
        className={css({
          display: 'grid',
          gridTemplateColumns: { base: '1fr', xl: 'minmax(0, 3fr) minmax(0, 2fr)' },
          gap: 'lg',
          alignItems: 'start',
        })}
      >
        <Card title="報告内容">
          <div className={css({ display: 'flex', flexDirection: 'column', gap: 'lg' })}>
            <DivisionApproverFields
              division={content.division}
              approverId={content.approverId}
              divisions={divisions}
              isLeader={isLeader}
              approvers={approvers}
              errors={fieldErrors}
              onChange={(next) => setContent((prev) => ({ ...prev, ...next }))}
            />
            {ANNUAL_REPORT_FIELDS.map((field) => (
              <div key={field}>
                {textarea(field, {
                  label: ANNUAL_REPORT_FIELD_LABELS[field],
                  rows: ROWS[field],
                  placeholder: ANNUAL_REPORT_FIELD_PROMPTS[field],
                  required: true,
                  error: fieldErrors[field],
                  hint: (
                    <span
                      className={css({
                        display: 'flex',
                        justifyContent: 'space-between',
                        gap: 'sm',
                      })}
                    >
                      <span>{ANNUAL_REPORT_FIELD_PROMPTS[field]}</span>
                      <CharCount
                        value={content[field]}
                        min={ANNUAL_REPORT_LIMITS.min}
                        max={ANNUAL_REPORT_LIMITS.max}
                      />
                    </span>
                  ),
                })}
              </div>
            ))}
          </div>
        </Card>

        <div className={css({ display: 'flex', flexDirection: 'column', gap: 'lg' })}>
          <SubmitCard
            status={status}
            dirty={dirty}
            canDelete={canDelete}
            pendingIntent={pendingIntent}
            problems={problems}
            resubmit={rejected}
            onSend={send}
          />
          {aside}
          <AnnualReportInfo context={context} />
        </div>
      </div>
    </div>
  )
}
