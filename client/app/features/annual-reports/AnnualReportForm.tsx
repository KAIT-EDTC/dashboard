import {
  ANNUAL_REPORT_FIELD_LABELS,
  ANNUAL_REPORT_FIELD_PROMPTS,
  ANNUAL_REPORT_FIELDS,
  ANNUAL_REPORT_LIMITS,
  annualReportSubmitSchema,
  isDivisionHead,
  isPastAnnualReportDeadline,
  type AnnualReportField,
  type ReportStatus,
} from '@edtc/shared'
import { useState, type ReactNode } from 'react'
import { useFetcher } from 'react-router'
import { css } from 'styled-system/css'
import { Alert } from '~/components/ui/Alert'
import { Card } from '~/components/ui/Card'
import { useCurrentUser } from '~/features/auth/use-current-user'
import { CharCount } from '~/features/reports/CharCount'
import { isSameContent } from '~/features/reports/content'
import {
  DivisionApproverFields,
  FormAlerts,
  getPendingIntent,
  SubmitCard,
  useAutosaveOnLeave,
  useRevisionRequests,
  type ReportIntent,
} from '~/features/reports/form-parts'
import type { ReportActionData } from '~/features/reports/ReportForm'
import type { ApproverCandidate, ReportReview } from '~/features/reports/types'
import type { Autosave } from '~/features/reports/autosave'
import { getErrorMessage } from '~/lib/form'
import { formatDate } from '~/lib/format'
import { AnnualReportInfo } from './AnnualReportInfo'
import type { AnnualReportContent, AnnualReportContext } from './types'

type Props = {
  context: AnnualReportContext
  initial: AnnualReportContent
  /** 作成ページではまだ報告書がないので draft 扱い */
  status: ReportStatus
  canDelete: boolean
  /** いちばん新しい差し戻し */
  rejection?: ReportReview
  /** 右側の列に追加で出すもの（承認の流れ・履歴） */
  aside?: ReactNode
  /** 承認者の候補（自分以外の本部長・代表）。部署長だけが使う */
  approvers: ApproverCandidate[]
  /** ほかのページへ移るときに、未保存の変更を保存する */
  autosave: Autosave<AnnualReportContent>
}

const ROWS: Record<AnnualReportField, number> = { activities: 8, learnings: 8, outlook: 8 }

/** 提出できない理由。空なら提出できる */
function listProblems(content: AnnualReportContent, needsApprover: boolean): string[] {
  const checked = annualReportSubmitSchema.safeParse(content)
  const problems = checked.success ? [] : checked.error.issues.map((issue) => issue.message)
  if (needsApprover && !content.approverId) problems.push('承認者を選んでください')
  // 同じ理由が何度も並ばないように、Set で重複を除く
  return [...new Set(problems)]
}

/** 年間報告書の入力フォーム（活動報告書のフォームと同じ部品を使う） */
export function AnnualReportForm({
  context,
  initial,
  status,
  canDelete,
  rejection,
  aside,
  approvers,
  autosave,
}: Props) {
  // 部署長なら承認者（本部長・代表）を選ぶ。ほかの人は所属部署の部署長が承認する
  const needsApprover = isDivisionHead(useCurrentUser())
  const [content, setContent] = useState<AnnualReportContent>(initial)
  const fetcher = useFetcher<ReportActionData>()
  const idle = fetcher.state === 'idle'
  const dirty = !isSameContent(content, initial)
  const fieldErrors =
    fetcher.data && 'fieldErrors' in fetcher.data ? (fetcher.data.fieldErrors ?? {}) : {}
  const problems = listProblems(content, needsApprover)
  const rejected = status === 'rejected' && !!rejection
  const late =
    (status === 'draft' || status === 'rejected') && isPastAnnualReportDeadline(context.fiscalYear)

  /** 入力内容の一部だけを書き換える（Partial は「一部の項目だけでよい」という型） */
  const updateContent = (changes: Partial<AnnualReportContent>) =>
    setContent((prev) => ({ ...prev, ...changes }))
  const autosaveOnLeave = useAutosaveOnLeave({ dirty, idle, content, autosave })
  const send = (intent: ReportIntent) => {
    if (intent === 'save') autosaveOnLeave.clearError()
    fetcher.submit({ intent, content }, { method: 'post', encType: 'application/json' })
  }
  const { renderTextarea } = useRevisionRequests<AnnualReportField>({
    rejection: rejected ? rejection : undefined,
    getValue: (field) => content[field],
    onChange: (field, value) => updateContent({ [field]: value }),
  })

  return (
    <div className={css({ display: 'flex', flexDirection: 'column', gap: 'lg' })}>
      <FormAlerts
        autosave={autosaveOnLeave}
        rejection={rejected ? rejection : undefined}
        error={idle ? getErrorMessage(fetcher.data) : undefined}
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
              needsApprover={needsApprover}
              approvers={approvers}
              errors={fieldErrors}
              onChange={updateContent}
            />
            {ANNUAL_REPORT_FIELDS.map((field) => (
              <div key={field}>
                {renderTextarea(field, {
                  label: ANNUAL_REPORT_FIELD_LABELS[field],
                  rows: ROWS[field],
                  placeholder: ANNUAL_REPORT_FIELD_PROMPTS[field],
                  required: true,
                  error: fieldErrors[field],
                  hint: (
                    // 幅が足りないときは文字数を説明の下に折り返す（文字数の表示を細切れにしない）
                    <span
                      className={css({
                        display: 'flex',
                        flexWrap: 'wrap',
                        justifyContent: 'space-between',
                        columnGap: 'sm',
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
            pendingIntent={getPendingIntent(fetcher)}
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
