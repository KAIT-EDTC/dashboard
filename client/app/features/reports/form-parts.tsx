import type { CommentableField, Division, ReportStatus } from '@edtc/shared'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useBlocker } from 'react-router'
import { css } from 'styled-system/css'
import { Alert } from '~/components/ui/Alert'
import { Badge } from '~/components/ui/Badge'
import { Button } from '~/components/ui/Button'
import { Card } from '~/components/ui/Card'
import { SelectField } from '~/components/ui/Field'
import { CheckIcon, SaveIcon, SendIcon, TrashIcon } from '~/components/ui/Icons'
import { useCurrentUser } from '~/features/auth/use-current-user'
import { useBeforeUnloadWarning } from '~/components/ui/UnsavedGuard'
import { formatTimestamp, formatFullName } from '~/lib/format'
import type { Autosave } from './autosave'
import { compareByPosition } from './content'
import { RequestCard } from './InlineComment'
import { MarkedTextarea } from './MarkedTextarea'
import { ReportStatusBadge } from './ReportStatusBadge'
import type { ApproverCandidate, ReportComment, ReportReview } from './types'

/** 活動報告書・まとめ報告書の入力フォームで共通の部品 */

export type ReportIntent = 'save' | 'submit' | 'delete' | 'review' | 'withdraw'

/**
 * 未保存のままほかのページへ移ろうとしたら（戻るボタンも含む）、自動で保存してから移る。
 * 保存・提出の後の移動は対象外。保存できなかったら移動をやめて理由を出す。
 * タブを閉じる・再読み込みは自動保存できないので、ブラウザの確認を出す
 */
export function useAutosaveOnLeave<Content>({
  dirty,
  idle,
  content,
  autosave,
}: {
  /** 保存していない変更があるか */
  dirty: boolean
  /** 保存・提出などを送っている途中でないか */
  idle: boolean
  content: Content
  autosave: Autosave<Content>
}) {
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && idle && currentLocation.pathname !== nextLocation.pathname,
  )
  const [error, setError] = useState<string | null>(null)
  // 二重に保存しないための印。画面には出さず、変えても描き直さなくてよいので useRef に持つ
  const autosaving = useRef(false)

  // 移動が止められたら保存し、できたら移動を続ける。できなければ移動をやめる
  useEffect(() => {
    if (blocker.state !== 'blocked' || autosaving.current) return
    autosaving.current = true
    autosave(content).then((message) => {
      autosaving.current = false
      if (message) {
        setError(message)
        blocker.reset()
      } else {
        blocker.proceed()
      }
    })
  }, [blocker, autosave, content])

  useBeforeUnloadWarning(dirty)

  return { saving: blocker.state === 'blocked', error, clearError: () => setError(null) }
}

/** いま送っている操作（保存・提出など）。何も送っていなければ null */
export function getPendingIntent(fetcher: { state: string; json: unknown }) {
  if (fetcher.state === 'idle') return null
  return (fetcher.json as { intent?: ReportIntent } | undefined)?.intent
}

/** 本文の中の範囲（先頭から数えた文字数） */
type Range = { start: number; end: number }

/** 修正依頼の範囲を、いまの本文の中で探す（位置がずれていれば引用文で探し直す） */
function findRange(value: string, comment: ReportComment): Range | null {
  if (value.slice(comment.start, comment.end) === comment.quote)
    return { start: comment.start, end: comment.end }
  const index = value.indexOf(comment.quote)
  if (index < 0) return null
  return { start: index, end: index + comment.quote.length }
}

/**
 * 修正依頼（いちばん新しい差し戻し）を、本文の赤い印と依頼カードにする。
 * 番号は項目の順・本文の位置の順。書き直し案は「反映」で本文に入る
 */
export function useRevisionRequests<FieldName extends CommentableField>({
  rejection,
  getValue,
  onChange,
}: {
  rejection: ReportReview | undefined
  getValue: (field: FieldName) => string
  onChange: (field: FieldName, value: string) => void
}) {
  const requests = rejection ? [...rejection.comments].sort(compareByPosition) : []
  /** 「反映」を押した修正依頼の id */
  const [applied, setApplied] = useState<ReadonlySet<string>>(new Set())
  // 該当箇所を選択するために、項目ごとの入力欄を覚えておく（まだ描かれていない項目もあるので Partial）
  const textareaRefs = useRef<Partial<Record<FieldName, HTMLTextAreaElement | null>>>({})

  /** まだ反映していない修正依頼の、いまの本文での範囲。見つからなければ null */
  const findOpenRange = (field: FieldName, request: ReportComment): Range | null =>
    applied.has(request.id) ? null : findRange(getValue(field), request)

  const selectInField = (field: FieldName, range: Range) => {
    const textarea = textareaRefs.current[field]
    if (!textarea) return
    textarea.focus()
    textarea.setSelectionRange(range.start, range.end)
  }

  /** 書き直し案を、該当箇所と入れ替える */
  const applySuggestion = (field: FieldName, range: Range, request: ReportComment) => {
    const current = getValue(field)
    const before = current.slice(0, range.start)
    const after = current.slice(range.end)
    onChange(field, before + (request.suggestion ?? '') + after)
    setApplied((prev) => new Set(prev).add(request.id))
  }

  const renderCard = (field: FieldName, request: ReportComment) => {
    const range = findOpenRange(field, request)
    return (
      <RequestCard
        key={request.id}
        number={requests.indexOf(request) + 1}
        quote={request.quote}
        suggestion={request.suggestion}
        body={request.body}
        state={getCardState(applied.has(request.id), range)}
        actions={
          range && (
            <>
              <Button size="sm" variant="ghost" onClick={() => selectInField(field, range)}>
                該当箇所を選択
              </Button>
              {request.suggestion !== null && (
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => applySuggestion(field, range, request)}
                >
                  <CheckIcon size={14} />
                  反映
                </Button>
              )}
            </>
          )
        }
      />
    )
  }

  /** 修正依頼の印と依頼カードが付いた入力欄 */
  const renderTextarea = (
    field: FieldName,
    props: {
      label: string
      rows: number
      placeholder?: string
      required?: boolean
      hint: ReactNode
      error?: string
    },
  ) => {
    const fieldRequests = requests.filter((request) => request.field === field)
    const openRanges = fieldRequests
      .map((request) => findOpenRange(field, request))
      .filter((range) => range !== null)
    return (
      <div className={css({ display: 'flex', flexDirection: 'column', gap: 'sm' })}>
        <MarkedTextarea
          textareaRef={(element) => {
            textareaRefs.current[field] = element
          }}
          label={<RequestCountLabel text={props.label} count={openRanges.length} />}
          value={getValue(field)}
          onChange={(value) => onChange(field, value)}
          marks={openRanges}
          rows={props.rows}
          placeholder={props.placeholder}
          required={props.required}
          error={props.error}
          hint={props.hint}
        />
        {fieldRequests.length > 0 && (
          <div className={css({ display: 'flex', flexDirection: 'column', gap: 'sm' })}>
            {fieldRequests.map((request) => renderCard(field, request))}
          </div>
        )}
      </div>
    )
  }

  return { renderTextarea }
}

/** 修正依頼カードの状態（反映済み・まだ・本文が書き換わって箇所が見つからない） */
function getCardState(isApplied: boolean, range: Range | null) {
  if (isApplied) return 'applied'
  if (range) return 'open'
  return 'outdated'
}

/** 項目名と、まだ直していない修正依頼の数 */
function RequestCountLabel({ text, count }: { text: string; count: number }) {
  return (
    <span className={css({ display: 'inline-flex', alignItems: 'center', gap: 'sm' })}>
      {text}
      {count > 0 && <Badge tone="danger">修正依頼 {count}</Badge>}
    </span>
  )
}

/** フォームの上に出す知らせ（自動保存中・自動保存の失敗・修正依頼・送信エラー） */
export function FormAlerts({
  autosave,
  rejection,
  error,
}: {
  autosave: { saving: boolean; error: string | null; clearError: () => void }
  rejection?: ReportReview
  error?: string
}) {
  return (
    <>
      {autosave.saving && <Alert tone="info">変更を下書きに保存しています…</Alert>}
      {autosave.error && !autosave.saving && (
        <Alert tone="warning">
          {`自動保存できなかったため、ページを移動しませんでした。\n${autosave.error}`}
          <span className={css({ display: 'inline-flex', gap: 'sm', ml: 'md' })}>
            <Button size="sm" onClick={autosave.clearError}>
              閉じる
            </Button>
          </span>
        </Alert>
      )}
      {rejection && (
        <Alert tone="warning">
          <strong>
            {rejection.reviewer ? `${formatFullName(rejection.reviewer)}さんから` : ''}修正依頼（
            {formatTimestamp(rejection.createdAt)}）
          </strong>
          {rejection.comment && `\n${rejection.comment}`}
        </Alert>
      )}
      {error && <Alert>{error}</Alert>}
    </>
  )
}

/** 提出のカード（状態・下書き保存・削除・提出できない理由・提出ボタン） */
export function SubmitCard({
  status,
  dirty,
  canDelete,
  pendingIntent,
  problems,
  resubmit,
  onSend,
  children,
}: {
  status: ReportStatus
  dirty: boolean
  canDelete: boolean
  pendingIntent: ReportIntent | null | undefined
  problems: string[]
  resubmit: boolean
  onSend: (intent: ReportIntent) => void
  /** 提出ボタンの上に出すもの */
  children?: ReactNode
}) {
  return (
    <Card title="提出">
      <div className={css({ display: 'flex', flexDirection: 'column', gap: 'md', fontSize: 'sm' })}>
        <div className={css({ display: 'flex', alignItems: 'center', gap: 'sm' })}>
          <ReportStatusBadge status={status} />
          <span className={css({ flex: 1, color: dirty ? 'warning.fg' : 'fg.subtle' })}>
            {dirty ? '未保存' : '保存済み'}
          </span>
          {canDelete && (
            <Button
              variant="ghost"
              size="sm"
              loading={pendingIntent === 'delete'}
              onClick={() => confirm('この下書きを削除しますか？') && onSend('delete')}
            >
              <TrashIcon size={14} />
              削除
            </Button>
          )}
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onSend('save')}
            loading={pendingIntent === 'save'}
            disabled={!dirty}
          >
            <SaveIcon size={14} />
            下書き保存
          </Button>
        </div>
        {children}
        {problems.length > 0 && (
          <ul
            className={css({
              display: 'flex',
              flexDirection: 'column',
              gap: '2px',
              color: 'warning.fg',
              listStyle: 'disc',
              pl: 'lg',
            })}
          >
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        )}
        <Button
          variant="primary"
          onClick={() => onSend('submit')}
          loading={pendingIntent === 'submit'}
          disabled={problems.length > 0}
        >
          <SendIcon size={16} />
          {resubmit ? '再提出' : '提出'}
        </Button>
      </div>
    </Card>
  )
}

/** 所属部署と、部署長なら承認者 */
export function DivisionApproverFields({
  division,
  approverId,
  needsApprover,
  approvers,
  errors,
  onChange,
}: {
  division: Division | null
  approverId: string | null
  needsApprover: boolean
  approvers: ApproverCandidate[]
  errors: Record<string, string>
  onChange: (changes: { division?: Division | null; approverId?: string | null }) => void
}) {
  const { divisions } = useCurrentUser()
  // 部署を抜けた後でも、前に選んだ部署は選択肢に残す
  const options = division && !divisions.includes(division) ? [...divisions, division] : divisions
  return (
    <>
      <SelectField
        label="所属部署"
        value={division ?? ''}
        onChange={(e) => onChange({ division: (e.currentTarget.value || null) as Division | null })}
        required
        error={errors.division}
        className={css({ maxW: '240px' })}
      >
        <option value="">選んでください</option>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </SelectField>
      {needsApprover && (
        <SelectField
          label="承認者"
          value={approverId ?? ''}
          onChange={(e) => onChange({ approverId: e.currentTarget.value || null })}
          required
          error={errors.approverId}
          className={css({ maxW: '360px' })}
        >
          <option value="">選んでください</option>
          {approvers.map((approver) => (
            <option key={approver.id} value={approver.id}>
              {formatFullName(approver)}（{approver.positions.join('・')}）
            </option>
          ))}
        </SelectField>
      )}
    </>
  )
}
