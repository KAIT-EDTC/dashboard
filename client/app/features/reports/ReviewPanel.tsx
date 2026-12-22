import {
  REPORT_LIMITS,
  type CommentableField,
  type InlineCommentInput,
  type ReportReviewInput,
} from '@edtc/shared'
import { useState } from 'react'
import { useFetcher } from 'react-router'
import { css } from 'styled-system/css'
import { Alert } from '~/components/ui/Alert'
import { Button } from '~/components/ui/Button'
import { Card } from '~/components/ui/Card'
import { TextareaField } from '~/components/ui/Field'
import { CheckIcon, EditIcon, TrashIcon, XIcon } from '~/components/ui/Icons'
import { getErrorMessage } from '~/lib/form'
import { CharCount } from './CharCount'
import { CommentableText, type Mark, type RequestMode, type TextRange } from './CommentableText'
import { compareByPosition } from './content'
import { RequestCard, RequestComposer } from './InlineComment'
import type { ReportActionData } from './ReportForm'
import { choiceStyle } from './Rating'
import { ReportStatusBadge } from './ReportStatusBadge'
import { ReportView } from './ReportView'
import { ReviewProgress } from './ReviewHistory'
import { SummaryView } from './SummaryView'
import type { ReportDetailResponse, ReviewedReport } from './types'

/** まだ送っていない修正依頼 */
type PendingRequest = Required<InlineCommentInput> & { key: string }
type Decision = ReportReviewInput['decision']
/** いま書いている途中の修正依頼の、箇所と書き方 */
type Draft = TextRange & { field: CommentableField; mode: RequestMode }

const DECISION_OPTIONS = [
  { value: 'reject', label: '修正を依頼', icon: <XIcon size={16} /> },
  { value: 'approve', label: '承認', icon: <CheckIcon size={16} /> },
] as const

/**
 * 確認する人の画面の中身。本文を選ぶとその場でコメント・書き直し案を付けられ、まとめて承認・差し戻しする。
 * 返す renderText / renderAfter / aside を報告書の表示（ReportView など）に渡す。送信はいまのページの clientAction に intent: 'review' で届く
 */
export function useReviewWorkspace(report: ReviewedReport) {
  const [requests, setRequests] = useState<PendingRequest[]>([])
  const [draft, setDraft] = useState<Draft | null>(null)

  /** 付けた修正依頼に、いま書いている途中のものも足した一覧 */
  const allRequests: (TextRange & { field: CommentableField; key: string })[] = [...requests]
  if (draft) allRequests.push({ ...draft, key: 'draft' })
  // 番号は項目の順・本文の位置の順に付ける
  const ordered = [...allRequests].sort(compareByPosition)
  const getRequestNumber = (key: string) => ordered.findIndex((request) => request.key === key) + 1

  /** 本文に付ける印。付けた修正依頼は赤、いま書いている箇所は青 */
  const buildMarks = (field: CommentableField): Mark[] =>
    allRequests
      .filter((request) => request.field === field)
      .map((request) => ({
        start: request.start,
        end: request.end,
        tone: request.key === 'draft' ? 'selecting' : 'request',
        number: getRequestNumber(request.key),
      }))

  const addRequest = (draft: Draft, written: { body: string; suggestion: string | null }) => {
    const { field, start, end, quote } = draft
    const key = crypto.randomUUID()
    setRequests((prev) => [...prev, { field, start, end, quote, ...written, key }])
    setDraft(null)
  }
  const removeRequest = (key: string) =>
    setRequests((prev) => prev.filter((request) => request.key !== key))

  const renderText = (field: CommentableField, text: string) => (
    <CommentableText
      text={text}
      marks={buildMarks(field)}
      onRequest={(range, mode) => setDraft({ field, mode, ...range })}
    />
  )

  /** 項目の下に出す、付けた修正依頼と、いま書いている修正依頼の入力欄 */
  const renderAfter = (field: CommentableField) => {
    const fieldRequests = requests
      .filter((request) => request.field === field)
      .sort(compareByPosition)
    const fieldDraft = draft?.field === field ? draft : null
    if (fieldRequests.length === 0 && !fieldDraft) return null
    return (
      <div className={css({ display: 'flex', flexDirection: 'column', gap: 'sm', mt: 'xs' })}>
        {fieldRequests.map((request) => (
          <RequestCard
            key={request.key}
            number={getRequestNumber(request.key)}
            quote={request.quote}
            suggestion={request.suggestion}
            body={request.body}
            actions={
              <Button size="sm" variant="ghost" onClick={() => removeRequest(request.key)}>
                <TrashIcon size={14} />
                取り消す
              </Button>
            }
          />
        ))}
        {fieldDraft && (
          <RequestComposer
            key={`${fieldDraft.start}-${fieldDraft.end}-${fieldDraft.mode}`}
            number={getRequestNumber('draft')}
            quote={fieldDraft.quote}
            mode={fieldDraft.mode}
            onCancel={() => setDraft(null)}
            onAdd={(written) => addRequest(fieldDraft, written)}
          />
        )}
      </div>
    )
  }

  const aside = (
    <>
      <ReviewForm requests={requests} isWriting={draft !== null} />
      <ReviewProgress report={report} />
    </>
  )
  return { renderText, renderAfter, aside }
}

/** 承認か修正の依頼かを選んで送るカード */
function ReviewForm({
  requests,
  isWriting,
}: {
  requests: PendingRequest[]
  /** 書きかけの修正依頼があるか */
  isWriting: boolean
}) {
  const fetcher = useFetcher<ReportActionData>()
  const [comment, setComment] = useState('')
  const [chosen, setChosen] = useState<Decision | null>(null)
  const sending = fetcher.state !== 'idle'
  const result = sending ? undefined : fetcher.data
  const error = getErrorMessage(result)

  // 修正依頼を書いている間（範囲コメントがある・書きかけがある）は承認を選べない
  const writingRequests = requests.length > 0 || isWriting
  const decision: Decision | null = writingRequests ? 'reject' : chosen
  // 修正を依頼するときは、直してほしいことを 1 つは書いてもらう
  const hasReason = comment.trim().length > 0 || requests.length > 0
  const canSubmit = decision === 'approve' || (decision === 'reject' && hasReason)

  const send = () => {
    const review: ReportReviewInput =
      decision === 'approve'
        ? { decision: 'approve', comment }
        : { decision: 'reject', comment, comments: requests.map(toCommentInput) }
    fetcher.submit({ intent: 'review', review }, { method: 'post', encType: 'application/json' })
  }

  return (
    <Card title="確認">
      <div className={css({ display: 'flex', flexDirection: 'column', gap: 'md', fontSize: 'sm' })}>
        {error && <Alert>{error}</Alert>}
        {/* 先にどちらにするかを選んでから送る（修正依頼を書いたまま承認してしまわないように） */}
        <fieldset className={css({ display: 'flex', flexDirection: 'column', gap: 'xs' })}>
          <legend className={css({ srOnly: true })}>確認の結果</legend>
          <div className={css({ display: 'flex', gap: 'sm' })}>
            {DECISION_OPTIONS.map((option) => (
              <label key={option.value} className={choiceStyle}>
                <input
                  type="radio"
                  name="decision"
                  value={option.value}
                  checked={decision === option.value}
                  disabled={sending || (option.value === 'approve' && writingRequests)}
                  onChange={() => setChosen(option.value)}
                  className={css({ srOnly: true })}
                />
                <span
                  className={css({
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 'xs',
                    fontSize: 'sm',
                  })}
                >
                  {option.icon}
                  {option.label}
                </span>
              </label>
            ))}
          </div>
          {writingRequests && (
            <p className={css({ fontSize: 'xs', color: 'fg.subtle' })}>
              修正依頼を付けている間は承認できません
            </p>
          )}
        </fieldset>
        <TextareaField
          label={decision === 'approve' ? 'コメント（任意）' : '全体へのコメント'}
          value={comment}
          onChange={(e) => setComment(e.currentTarget.value)}
          rows={3}
          error={result && 'fieldErrors' in result ? result.fieldErrors?.comment : undefined}
          hint={<CharCount value={comment} max={REPORT_LIMITS.reviewComment.max} />}
        />
        <Button
          variant={decision === 'approve' ? 'primary' : 'danger'}
          block
          loading={sending}
          disabled={!canSubmit}
          onClick={send}
        >
          <SendLabel decision={decision} requestCount={requests.length} />
        </Button>
      </div>
    </Card>
  )
}

/** 送信ボタンの中身 */
function SendLabel({
  decision,
  requestCount,
}: {
  decision: Decision | null
  requestCount: number
}) {
  if (!decision) return '送信'
  if (decision === 'approve') {
    return (
      <>
        <CheckIcon size={16} />
        承認する
      </>
    )
  }
  return (
    <>
      <XIcon size={16} />
      修正を依頼する{requestCount > 0 && `（${requestCount}件）`}
    </>
  )
}

/** 画面の中だけで使う key を除いて、API に送る形にする */
function toCommentInput(request: PendingRequest): InlineCommentInput {
  const { field, start, end, quote, body, suggestion } = request
  return { field, start, end, quote, body, suggestion }
}

/** 活動報告書・まとめ報告書を確認する人の画面 */
export function ReviewWorkspace({
  report,
  members,
  photos,
}: Pick<ReportDetailResponse, 'report' | 'members' | 'photos'>) {
  const viewProps = useReviewWorkspace(report)
  return report.kind === 'summary' ? (
    <SummaryView report={report} members={members} photos={photos} {...viewProps} />
  ) : (
    <ReportView report={report} {...viewProps} />
  )
}

/** 本人向け: 承認待ちの間に提出を取り消して、下書きに戻す */
function WithdrawButton() {
  const fetcher = useFetcher<ReportActionData>()
  const sending = fetcher.state !== 'idle'
  const error = sending ? undefined : getErrorMessage(fetcher.data)
  const withdraw = () => {
    if (!confirm('提出を取り消して下書きに戻しますか？')) return
    fetcher.submit({ intent: 'withdraw' }, { method: 'post', encType: 'application/json' })
  }
  return (
    <>
      {error && <Alert>{error}</Alert>}
      <Button loading={sending} onClick={withdraw}>
        <EditIcon size={16} />
        提出を取り消して編集する
      </Button>
    </>
  )
}

/** 確認する権限がない人・本人向けの右側の列 */
export function ReviewStatus({
  report,
  canWithdraw,
}: {
  report: ReviewedReport
  canWithdraw: boolean
}) {
  const step = report.approvalSteps[report.currentStep]
  return (
    <>
      <Card title="状態">
        <div
          className={css({ display: 'flex', flexDirection: 'column', gap: 'sm', fontSize: 'sm' })}
        >
          <div>
            <ReportStatusBadge status={report.status} step={step} />
          </div>
          {canWithdraw && <WithdrawButton />}
        </div>
      </Card>
      <ReviewProgress report={report} />
    </>
  )
}
