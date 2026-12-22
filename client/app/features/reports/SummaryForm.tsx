import {
  HOSTING_LABELS,
  HOSTINGS,
  isDivisionHead,
  SUMMARY_FIELD_LABELS,
  SUMMARY_LIMITS,
  summarySubmitSchema,
  type ReportStatus,
} from '@edtc/shared'
import { useState, type ReactNode } from 'react'
import { useFetcher } from 'react-router'
import { css } from 'styled-system/css'
import { Avatar } from '~/components/ui/Avatar'
import { Badge } from '~/components/ui/Badge'
import { Button } from '~/components/ui/Button'
import { Card } from '~/components/ui/Card'
import { TextareaField } from '~/components/ui/Field'
import { useCurrentUser } from '~/features/auth/use-current-user'
import { RoleBadge } from '~/features/events/EventBadges'
import { getErrorMessage } from '~/lib/form'
import { formatFullName } from '~/lib/format'
import type { Autosave } from './autosave'
import { CharCount } from './CharCount'
import { isSameContent, type SummaryContent } from './content'
import {
  DivisionApproverFields,
  FormAlerts,
  getPendingIntent,
  SubmitCard,
  useAutosaveOnLeave,
  useRevisionRequests,
  type ReportIntent,
} from './form-parts'
import { choiceStyle, RatingInput, RatingMeter } from './Rating'
import { SummaryPhotos } from './SummaryPhotos'
import type { ReportActionData } from './ReportForm'
import { ReportInfo } from './ReportInfo'
import { ReportStatusBadge } from './ReportStatusBadge'
import {
  hasSubmitted,
  type ApproverCandidate,
  type ReportContext,
  type ReportReview,
  type SummaryMember,
} from './types'

/** まとめ報告書の、範囲コメントできる項目 */
type SummaryTextField = 'content' | 'overview' | 'impressions' | 'notes'

type Props = {
  context: ReportContext
  initial: SummaryContent
  /** 参加者と、それぞれの活動報告書の提出状況・評価・事後報告 */
  members: SummaryMember[]
  /** 活動写真のファイル名。作成ページでは reportId が null で、まだ追加できない */
  photos: string[]
  reportId: string | null
  /** 作成ページではまだないので draft 扱い */
  status: ReportStatus
  canDelete: boolean
  rejection?: ReportReview
  aside?: ReactNode
  approvers: ApproverCandidate[]
  autosave: Autosave<SummaryContent>
}

/** 自己分析を参加者の並びにそろえる（あとから参加者が増えても欄が出るように） */
function alignAnalyses(content: SummaryContent, members: SummaryMember[]): SummaryContent {
  return {
    ...content,
    analyses: members.map((member) => ({
      userId: member.user.id,
      text: content.analyses.find((analysis) => analysis.userId === member.user.id)?.text ?? '',
    })),
  }
}

/** 提出できない理由。空なら提出できる */
function listProblems({
  content,
  needsApprover,
  submitted,
  required,
}: {
  content: SummaryContent
  needsApprover: boolean
  /** 活動報告書を提出した人数 */
  submitted: number
  /** 活動報告書を提出する必要がある人数 */
  required: number
}): string[] {
  const problems: string[] = []
  if (submitted < required)
    problems.push(`活動報告書を提出していない参加者がいます（${submitted} / ${required}人）`)

  const checked = summarySubmitSchema.safeParse(content)
  if (!checked.success) problems.push(...checked.error.issues.map((issue) => issue.message))

  const hasEmptyAnalysis = content.analyses.some((analysis) => !analysis.text.trim())
  if (hasEmptyAnalysis) problems.push('自己分析を入力していない参加者がいます')
  if (needsApprover && !content.approverId) problems.push('承認者を選んでください')

  // 同じ理由が何度も並ばないように、Set で重複を除く
  return [...new Set(problems)]
}

/** 参加者1人分の自己分析。評価と提出状況は本人の活動報告書から */
function AnalysisInput({
  member,
  value,
  rating,
  error,
  onChange,
}: {
  member: SummaryMember
  value: string
  rating: number | null
  error?: string
  onChange: (value: string) => void
}) {
  const reflection = member.report?.reflection
  /** 本人の事後報告をそのまま入れる。すでに入力があれば、消してよいかを確かめる */
  const insertReflection = (text: string) => {
    if (value.trim() && !confirm('入力した内容を事後報告で置き換えますか？')) return
    onChange(text)
  }
  return (
    <li
      className={css({
        display: 'flex',
        flexDirection: 'column',
        gap: 'xs',
        py: 'md',
        borderTopWidth: '1px',
        _first: { borderTopWidth: '0', pt: '0' },
      })}
    >
      <div className={css({ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 'sm' })}>
        <Avatar user={member.user} size={24} />
        <span className={css({ fontSize: 'sm', fontWeight: '600' })}>
          {formatFullName(member.user)}
        </span>
        {member.report?.role && <RoleBadge role={member.report.role} />}
        {member.isWriter && !member.report ? (
          <Badge tone="accent">担当者</Badge>
        ) : (
          <ReportStatusBadge status={member.report?.status ?? null} emptyLabel="未提出" />
        )}
        <span className={css({ ml: 'auto' })}>
          <RatingMeter value={rating} />
        </span>
      </div>
      <p className={css({ fontSize: 'sm', fontWeight: '600', color: 'fg.muted' })}>
        {formatFullName(member.user)}さんの自己分析
      </p>
      <p className={css({ fontSize: 'xs', color: 'fg.subtle' })}>
        {SUMMARY_LIMITS.analysis.min}~{SUMMARY_LIMITS.analysis.max}文字以内に要約してください
      </p>
      <TextareaField
        label={
          <span className={css({ srOnly: true })}>{formatFullName(member.user)}の自己分析</span>
        }
        value={value}
        onChange={(e) => onChange(e.currentTarget.value)}
        rows={3}
        placeholder="準備段階でなにを行ったか・計画とどう違ったか・反省点"
        error={error}
        hint={
          <span className={css({ display: 'flex', alignItems: 'center', gap: 'sm' })}>
            {reflection && value.trim() !== reflection.trim() && (
              <Button size="sm" variant="ghost" onClick={() => insertReflection(reflection)}>
                事後報告を入れる
              </Button>
            )}
            <span className={css({ ml: 'auto' })}>
              <CharCount
                value={value}
                min={SUMMARY_LIMITS.analysis.min}
                max={SUMMARY_LIMITS.analysis.max}
              />
            </span>
          </span>
        }
      />
    </li>
  )
}

/** 主催か参加かを、並んだボタンで選ぶ */
function HostingInput({
  value,
  error,
  onChange,
}: {
  value: SummaryContent['hosting']
  error?: string
  onChange: (hosting: SummaryContent['hosting']) => void
}) {
  return (
    <fieldset>
      <legend
        className={css({
          fontSize: 'sm',
          fontWeight: '600',
          color: 'fg.muted',
          mb: '6px',
        })}
      >
        {SUMMARY_FIELD_LABELS.hosting}
        <span className={css({ color: 'danger', ml: '2px' })}>*</span>
      </legend>
      <div className={css({ display: 'flex', gap: 'sm', maxW: '240px' })}>
        {HOSTINGS.map((hosting) => (
          <label key={hosting} className={choiceStyle}>
            <input
              type="radio"
              name="hosting"
              value={hosting}
              checked={value === hosting}
              onChange={() => onChange(hosting)}
              className={css({ srOnly: true })}
            />
            {HOSTING_LABELS[hosting]}
          </label>
        ))}
      </div>
      {error && <p className={css({ fontSize: 'xs', color: 'danger.fg', mt: '6px' })}>{error}</p>}
    </fieldset>
  )
}

/** まとめ報告書の入力フォーム */
export function SummaryForm({
  context,
  initial: rawInitial,
  members,
  photos,
  reportId,
  status,
  canDelete,
  rejection,
  aside,
  approvers,
  autosave,
}: Props) {
  // 部署長なら承認者（本部長・代表）を選ぶ
  const needsApprover = isDivisionHead(useCurrentUser())
  const [initial] = useState(() => alignAnalyses(rawInitial, members))
  const [content, setContent] = useState<SummaryContent>(initial)
  const fetcher = useFetcher<ReportActionData>()
  const idle = fetcher.state === 'idle'
  const dirty = !isSameContent(content, initial)
  const fieldErrors =
    fetcher.data && 'fieldErrors' in fetcher.data ? (fetcher.data.fieldErrors ?? {}) : {}
  const rejected = status === 'rejected' && !!rejection

  // 担当者は活動報告書を書かなくてよい
  const requiredMembers = members.filter((member) => !member.isWriter)
  const required = requiredMembers.length
  const submitted = requiredMembers.filter(hasSubmitted).length
  const problems = listProblems({ content, needsApprover, submitted, required })

  /** 入力内容の一部だけを書き換える（Partial は「一部の項目だけでよい」という型） */
  const updateContent = (changes: Partial<SummaryContent>) =>
    setContent((prev) => ({ ...prev, ...changes }))
  const setAnalysis = (userId: string, text: string) =>
    setContent((prev) => ({
      ...prev,
      analyses: prev.analyses.map((analysis) =>
        analysis.userId === userId ? { ...analysis, text } : analysis,
      ),
    }))
  const autosaveOnLeave = useAutosaveOnLeave({
    dirty,
    idle,
    content,
    autosave,
  })
  const send = (intent: ReportIntent) => {
    if (intent === 'save') autosaveOnLeave.clearError()
    fetcher.submit(
      { intent, kind: 'summary', content },
      { method: 'post', encType: 'application/json' },
    )
  }
  const { renderTextarea } = useRevisionRequests<SummaryTextField>({
    rejection: rejected ? rejection : undefined,
    getValue: (field) => content[field],
    onChange: (field, value) => updateContent({ [field]: value }),
  })
  const renderField = (
    name: SummaryTextField,
    props: { rows: number; placeholder?: string; required?: boolean; max: number },
  ) =>
    renderTextarea(name, {
      label: SUMMARY_FIELD_LABELS[name],
      rows: props.rows,
      placeholder: props.placeholder,
      required: props.required,
      error: fieldErrors[name],
      hint: <CharCount value={content[name]} max={props.max} />,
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
        <div className={css({ display: 'flex', flexDirection: 'column', gap: 'lg', minW: 0 })}>
          <Card title="活動概要">
            <div className={css({ display: 'flex', flexDirection: 'column', gap: 'lg' })}>
              <DivisionApproverFields
                division={content.division}
                approverId={content.approverId}
                needsApprover={needsApprover}
                approvers={approvers}
                errors={fieldErrors}
                onChange={updateContent}
              />
              {renderField('content', {
                rows: 3,
                required: true,
                placeholder: `計画していた活動内容（担当する作業・進行など）。1行に1つ（${SUMMARY_LIMITS.content.lines}行まで）`,
                max: SUMMARY_LIMITS.content.max,
              })}
              <HostingInput
                value={content.hosting}
                error={fieldErrors.hosting}
                onChange={(hosting) => updateContent({ hosting })}
              />
            </div>
          </Card>

          <Card
            title={SUMMARY_FIELD_LABELS.analyses}
            action={
              <Badge tone={submitted === required ? 'success' : 'warning'}>
                活動報告書 提出 {submitted} / {required}人
              </Badge>
            }
          >
            {members.length === 0 ? (
              <p className={css({ fontSize: 'sm', color: 'fg.subtle' })}>参加者がいません</p>
            ) : (
              <ul>
                {members.map((member, index) => (
                  <AnalysisInput
                    key={member.user.id}
                    member={member}
                    value={content.analyses[index]?.text ?? ''}
                    // 担当者が活動報告書を書いていなければ、総合評価をその人の評価にする
                    rating={member.report?.rating ?? (member.isWriter ? content.rating : null)}
                    error={fieldErrors[`analyses.${index}.text`]}
                    onChange={(text) => setAnalysis(member.user.id, text)}
                  />
                ))}
              </ul>
            )}
          </Card>

          <SummaryPhotos reportId={reportId} photos={photos} editable />

          <Card title="評価">
            <div className={css({ display: 'flex', flexDirection: 'column', gap: 'lg' })}>
              {renderField('overview', {
                rows: 5,
                required: true,
                placeholder: '自己分析を自分の言葉でまとめてください',
                max: SUMMARY_LIMITS.overview.max,
              })}
              {renderField('impressions', {
                rows: 10,
                required: true,
                placeholder: '全体を通した、良かった点・反省点・次回に向けて改善したいこと',
                max: SUMMARY_LIMITS.impressions.max,
              })}
              <RatingInput
                label={SUMMARY_FIELD_LABELS.rating}
                value={content.rating}
                onChange={(rating) => updateContent({ rating })}
                error={fieldErrors.rating}
              />
              {renderField('notes', {
                rows: 3,
                placeholder: '任意',
                max: SUMMARY_LIMITS.notes.max,
              })}
            </div>
          </Card>
        </div>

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
