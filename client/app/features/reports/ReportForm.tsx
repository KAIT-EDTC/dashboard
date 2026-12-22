import {
  isDivisionHead,
  REPORT_FIELD_LABELS,
  REPORT_LIMITS,
  REPORT_ROLE_MAX,
  reportSubmitSchema,
  type ReportStatus,
} from '@edtc/shared'
import { useState, type ReactNode } from 'react'
import { useFetcher } from 'react-router'
import { css } from 'styled-system/css'
import { Card } from '~/components/ui/Card'
import { TextField } from '~/components/ui/Field'
import { useCurrentUser } from '~/features/auth/use-current-user'
import { getErrorMessage, type FormErrors } from '~/lib/form'
import type { Autosave } from './autosave'
import { CharCount } from './CharCount'
import { isSameContent, type ReportContent } from './content'
import {
  DivisionApproverFields,
  FormAlerts,
  getPendingIntent,
  SubmitCard,
  useAutosaveOnLeave,
  useRevisionRequests,
  type ReportIntent,
} from './form-parts'
import { RatingInput } from './Rating'
import { ReportInfo } from './ReportInfo'
import type { ApproverCandidate, ReportContext, ReportReview } from './types'

export type { ReportIntent } from './form-parts'
export type ReportActionData =
  (FormErrors & { intent: ReportIntent }) | { ok: true; intent: ReportIntent }

/** 活動報告書の、範囲コメントできる項目 */
type ActivityField = 'content' | 'reflection' | 'notes'

type Props = {
  context: ReportContext
  initial: ReportContent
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
  autosave: Autosave
}

/** 提出できない理由。空なら提出できる */
function listProblems(content: ReportContent, needsApprover: boolean): string[] {
  const checked = reportSubmitSchema.safeParse(content)
  const problems = checked.success ? [] : checked.error.issues.map((issue) => issue.message)
  if (needsApprover && !content.approverId) problems.push('承認者を選んでください')
  // 同じ理由が何度も並ばないように、Set で重複を除く
  return [...new Set(problems)]
}

/** 活動報告書の入力フォーム */
export function ReportForm({
  context,
  initial,
  status,
  canDelete,
  rejection,
  aside,
  approvers,
  autosave,
}: Props) {
  // 部署長なら承認者（本部長・代表）を選ぶ
  const needsApprover = isDivisionHead(useCurrentUser())
  const [content, setContent] = useState<ReportContent>(initial)
  const fetcher = useFetcher<ReportActionData>()
  const idle = fetcher.state === 'idle'
  const dirty = !isSameContent(content, initial)
  const fieldErrors =
    fetcher.data && 'fieldErrors' in fetcher.data ? (fetcher.data.fieldErrors ?? {}) : {}
  const problems = listProblems(content, needsApprover)
  const rejected = status === 'rejected' && !!rejection

  /** 入力内容の一部だけを書き換える（Partial は「一部の項目だけでよい」という型） */
  const updateContent = (changes: Partial<ReportContent>) =>
    setContent((prev) => ({ ...prev, ...changes }))
  const autosaveOnLeave = useAutosaveOnLeave({
    dirty,
    idle,
    content,
    autosave,
  })
  const send = (intent: ReportIntent) => {
    if (intent === 'save') autosaveOnLeave.clearError()
    fetcher.submit({ intent, content }, { method: 'post', encType: 'application/json' })
  }
  const { renderTextarea } = useRevisionRequests<ActivityField>({
    rejection: rejected ? rejection : undefined,
    getValue: (field) => content[field],
    onChange: (field, value) => updateContent({ [field]: value }),
  })
  const renderField = (
    name: ActivityField,
    props: { rows: number; placeholder: string; required?: boolean; min?: number; max: number },
  ) =>
    renderTextarea(name, {
      label: REPORT_FIELD_LABELS[name],
      rows: props.rows,
      placeholder: props.placeholder,
      required: props.required,
      error: fieldErrors[name],
      hint: <CharCount value={content[name]} min={props.min} max={props.max} />,
    })

  return (
    <div className={css({ display: 'flex', flexDirection: 'column', gap: 'lg' })}>
      <FormAlerts
        autosave={autosaveOnLeave}
        rejection={rejected ? rejection : undefined}
        error={idle ? getErrorMessage(fetcher.data) : undefined}
      />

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
            <TextField
              label="役割"
              value={content.role}
              onChange={(e) => updateContent({ role: e.currentTarget.value })}
              maxLength={REPORT_ROLE_MAX}
              placeholder="講師・講師補助・展示説明員など"
              required
              error={fieldErrors.role}
            />
            {renderField('content', {
              rows: 5,
              required: true,
              placeholder: '計画していた活動内容（担当する作業・進行など）',
              max: REPORT_LIMITS.content.max,
            })}
            {renderField('reflection', {
              rows: 10,
              required: true,
              placeholder: '準備段階でなにを行ったか・計画とどう違ったか・反省点・次回に向けて',
              min: REPORT_LIMITS.reflection.min,
              max: REPORT_LIMITS.reflection.max,
            })}
            <RatingInput
              label={REPORT_FIELD_LABELS.rating}
              value={content.rating}
              onChange={(rating) => updateContent({ rating })}
              error={fieldErrors.rating}
            />
            {renderField('notes', {
              rows: 3,
              placeholder: '次回の担当者への引き継ぎ、忘れ物、備品の不具合など（任意）',
              max: REPORT_LIMITS.notes.max,
            })}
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
          <ReportInfo context={context} />
        </div>
      </div>
    </div>
  )
}
