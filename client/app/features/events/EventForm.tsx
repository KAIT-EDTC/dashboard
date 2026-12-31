import {
  EVENT_REPORT_MODES,
  EVENT_REPORT_MODE_LABELS,
  formatHour,
  type Division,
  type EventInput,
  type EventReportMode,
} from '@edtc/shared'
import { useState, type ReactNode } from 'react'
import { Form } from 'react-router'
import { css } from 'styled-system/css'
import { Alert } from '~/components/ui/Alert'
import { Button } from '~/components/ui/Button'
import { Card } from '~/components/ui/Card'
import { Checkbox, SelectField, TextareaField, TextField } from '~/components/ui/Field'
import { AttachmentField } from '~/features/events/AttachmentField'
import { DivisionPicker } from '~/features/members/DivisionPicker'
import { MemberPicker } from '~/features/members/MemberPicker'
import type { MemberListItem } from '~/features/members/types'
import type { FormErrors } from '~/lib/form'
import type { EventAttachment } from './types'

type EventFormProps = {
  defaultValue?: Partial<EventInput>
  /** 編集時の、すでに添付されているファイルとイベントID */
  attachments?: EventAttachment[]
  eventId?: string
  /** 種類の選択肢（管理者が管理する） */
  categories: { id: string; label: string }[]
  /** 対象者の選択と人数の表示に使う */
  members: MemberListItem[]
  errors?: FormErrors
  submitting: boolean
  submitLabel: string
  /** 送信ボタンの左に並べる要素（キャンセルなど） */
  secondaryActions?: ReactNode
}

const REPORT_MODE_DESCRIPTIONS: Record<EventReportMode, string> = {
  full: '参加者が活動報告書を、担当者がまとめ報告書を書きます。提出すると承認を受けます。',
  light:
    '参加者が事後報告だけを書きます。承認はなく、書いた人の名前付きでイベントページに載ります。',
  none: '報告書を書きません（ミーティングなど）。',
}

/** 書く報告書を1つ選ぶ。報告書と簡易報告書はどちらか一方 */
function ReportModeSettings({
  defaultValue,
  error,
}: {
  defaultValue: EventReportMode
  error?: string
}) {
  return (
    <Card title="報告書">
      <div
        role="radiogroup"
        aria-label="報告書"
        className={css({ display: 'flex', flexDirection: 'column', gap: 'sm' })}
      >
        {EVENT_REPORT_MODES.map((mode) => (
          <label
            key={mode}
            className={css({
              display: 'flex',
              alignItems: 'flex-start',
              gap: 'sm',
              p: '12px',
              borderWidth: '1px',
              borderColor: 'border',
              borderRadius: 'md',
              cursor: 'pointer',
              _hover: { borderColor: 'border.strong' },
              '&:has(input:checked)': { bg: 'accent.subtle', borderColor: 'accent' },
            })}
          >
            <input
              type="radio"
              name="reportMode"
              value={mode}
              defaultChecked={mode === defaultValue}
              className={css({ mt: '3px', accentColor: 'accent' })}
            />
            <span className={css({ display: 'flex', flexDirection: 'column', gap: '2px' })}>
              <span className={css({ fontSize: 'sm', fontWeight: '600' })}>
                {EVENT_REPORT_MODE_LABELS[mode]}
              </span>
              <span className={css({ fontSize: 'xs', color: 'fg.muted' })}>
                {REPORT_MODE_DESCRIPTIONS[mode]}
              </span>
            </span>
          </label>
        ))}
        {error && <p className={css({ fontSize: 'xs', color: 'danger.fg' })}>{error}</p>}
      </div>
    </Card>
  )
}

/** 時刻の選択肢（0〜24 時） */
const HOURS = Array.from({ length: 25 }, (_, hour) => hour)

/** 選んだ時刻から、どんなシフトができるかを説明する。時刻の前後が逆のあいだは何も出さない */
function describeShifts(start: number, end: number, split: number | null): string {
  if (end <= start) return ''
  const hasValidSplit = split !== null && split > start && split < end
  if (!hasValidSplit) {
    return `イベントの日ごとに ${formatHour(start)}〜${formatHour(end)} の枠を1つ作ります。`
  }
  const morning = `午前 ${formatHour(start)}〜${formatHour(split)}`
  const afternoon = `午後 ${formatHour(split)}〜${formatHour(end)}`
  return `イベントの日ごとに「${morning}」「${afternoon}」の枠を作ります。`
}

/** シフトの有無と時間帯。区切りがあれば日ごとに午前・午後の 2 つ、無ければ 1 つのシフトを作る */
function ShiftSettings({
  defaultValue,
  errors,
}: {
  defaultValue: Partial<EventInput>
  errors: Record<string, string>
}) {
  const [enabled, setEnabled] = useState(defaultValue.hasShifts ?? false)
  const [start, setStart] = useState(defaultValue.shiftStartHour ?? 9)
  const [end, setEnd] = useState(defaultValue.shiftEndHour ?? 17)
  const [split, setSplit] = useState<number | null>(
    defaultValue.hasShifts ? (defaultValue.shiftSplitHour ?? null) : 12,
  )
  const gridStyle = css({
    display: 'grid',
    gridTemplateColumns: { base: '1fr 1fr', md: 'repeat(3, 1fr)' },
    gap: 'md',
  })

  return (
    <Card title="シフト">
      <div className={css({ display: 'flex', flexDirection: 'column', gap: 'md' })}>
        <Checkbox
          label="シフトを組む（文化祭の店番など）"
          name="hasShifts"
          value="true"
          checked={enabled}
          onChange={(e) => setEnabled(e.currentTarget.checked)}
        />
        {enabled && (
          <>
            <div className={gridStyle}>
              <SelectField
                label="開始時刻"
                name="shiftStartHour"
                value={start}
                onChange={(e) => setStart(Number(e.currentTarget.value))}
                error={errors.shiftStartHour}
              >
                {HOURS.slice(0, 24).map((hour) => (
                  <option key={hour} value={hour}>
                    {formatHour(hour)}
                  </option>
                ))}
              </SelectField>
              <SelectField
                label="終了時刻"
                name="shiftEndHour"
                value={end}
                onChange={(e) => setEnd(Number(e.currentTarget.value))}
                error={errors.shiftEndHour}
              >
                {HOURS.slice(1).map((hour) => (
                  <option key={hour} value={hour}>
                    {formatHour(hour)}
                  </option>
                ))}
              </SelectField>
              <SelectField
                label="午前・午後の区切り"
                name="shiftSplitHour"
                value={split ?? ''}
                onChange={(e) =>
                  setSplit(e.currentTarget.value === '' ? null : Number(e.currentTarget.value))
                }
                error={errors.shiftSplitHour}
              >
                <option value="">区切らない</option>
                {HOURS.filter((hour) => hour > start && hour < end).map((hour) => (
                  <option key={hour} value={hour}>
                    {formatHour(hour)}
                  </option>
                ))}
              </SelectField>
            </div>
            <p className={css({ fontSize: 'sm', color: 'fg.muted' })}>
              {describeShifts(start, end, split)}
            </p>
          </>
        )}
      </div>
    </Card>
  )
}

export function EventForm({
  defaultValue = {},
  attachments,
  eventId,
  categories,
  members,
  errors,
  submitting,
  submitLabel,
  secondaryActions,
}: EventFormProps) {
  const fieldErrors = errors?.fieldErrors ?? {}
  const [targetDivisions, setTargetDivisions] = useState<Division[]>(
    defaultValue.targetDivisions ?? [],
  )
  const [targetUserIds, setTargetUserIds] = useState<string[]>(defaultValue.targetUserIds ?? [])
  // 部署で選ばれた人と、個別に選ばれた人の合計（両方に当てはまる人は 1 人と数える）
  const targetCount = members.filter(
    (member) =>
      targetUserIds.includes(member.id) ||
      member.divisions.some((division) => targetDivisions.includes(division)),
  ).length
  const hasTarget = targetDivisions.length > 0 || targetUserIds.length > 0
  const gridStyle = css({
    display: 'grid',
    gridTemplateColumns: { base: '1fr', md: '1fr 1fr' },
    gap: 'md',
  })
  return (
    <Form
      method="post"
      encType="multipart/form-data"
      className={css({ display: 'flex', flexDirection: 'column', gap: 'lg', maxW: '760px' })}
    >
      {errors?.error && <Alert>{errors.error}</Alert>}
      <Card title="基本情報">
        <div className={css({ display: 'flex', flexDirection: 'column', gap: 'md' })}>
          <TextField
            label="タイトル"
            name="title"
            required
            defaultValue={defaultValue.title}
            placeholder="例: 第3回 遊行塾"
            error={fieldErrors.title}
          />
          <div className={gridStyle}>
            <SelectField
              label="種類"
              name="category"
              defaultValue={defaultValue.category ?? categories[0]?.id}
              error={fieldErrors.category}
            >
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.label}
                </option>
              ))}
            </SelectField>
            <TextField
              label="場所"
              name="location"
              defaultValue={defaultValue.location}
              placeholder="例: 12号館 3F"
              error={fieldErrors.location}
            />
            <TextField
              label="開始日時"
              name="startsAt"
              type="datetime-local"
              required
              defaultValue={defaultValue.startsAt}
              error={fieldErrors.startsAt}
            />
            <TextField
              label="終了日時"
              name="endsAt"
              type="datetime-local"
              defaultValue={defaultValue.endsAt ?? ''}
              error={fieldErrors.endsAt}
            />
          </div>
          <TextareaField
            label="説明"
            name="description"
            rows={5}
            defaultValue={defaultValue.description}
            placeholder="内容・集合場所・服装など"
            error={fieldErrors.description}
          />
          <AttachmentField existing={attachments} eventId={eventId} />
        </div>
      </Card>

      <ReportModeSettings
        defaultValue={defaultValue.reportMode ?? 'full'}
        error={fieldErrors.reportMode}
      />

      <Card title="参加の受付">
        <div className={gridStyle}>
          <TextField
            label="出欠の回答期限"
            name="rsvpDeadline"
            type="datetime-local"
            defaultValue={defaultValue.rsvpDeadline ?? ''}
            error={fieldErrors.rsvpDeadline}
            hint="期限後は主催者のみ出欠を変更できます"
          />
          <TextField
            label="定員"
            name="capacity"
            type="number"
            min={1}
            defaultValue={defaultValue.capacity ?? ''}
            placeholder="なし"
            error={fieldErrors.capacity}
          />
          <TextField
            label="参加費（円）"
            name="fee"
            type="number"
            min={0}
            step={1}
            defaultValue={defaultValue.fee ?? ''}
            placeholder="なし"
            error={fieldErrors.fee}
            hint="設定すると参加者ごとに集金状況を記録できます"
          />
        </div>
      </Card>

      <ShiftSettings defaultValue={defaultValue} errors={fieldErrors} />

      <Card
        title="対象"
        action={
          <span
            className={css({
              fontSize: 'sm',
              fontWeight: '600',
              color: hasTarget ? 'accent.fg' : 'fg.subtle',
            })}
          >
            {hasTarget ? `対象 ${targetCount}人` : '指定なし（全員）'}
          </span>
        }
      >
        <div className={css({ display: 'flex', flexDirection: 'column', gap: 'md' })}>
          <p className={css({ fontSize: 'sm', color: 'fg.muted' })}>
            部署のミーティングなど、一部のメンバー向けのイベントは対象を指定してください。対象者だけに未回答の催促とDiscordのメンションが届きます（対象外の人も参加は回答できます）。部署で指定すると、あとからその部署に入った人も対象になります。
          </p>
          <DivisionPicker
            name="targetDivisions"
            label="部署"
            hint="選んだ部署のメンバー全員が対象"
            required={false}
            defaultValue={defaultValue.targetDivisions}
            onChange={setTargetDivisions}
            error={fieldErrors.targetDivisions}
          />
          <MemberPicker
            members={members}
            value={targetUserIds}
            onChange={setTargetUserIds}
            label="個人で追加"
          />
          {targetUserIds.map((id) => (
            <input key={id} type="hidden" name="targetUserIds" value={id} />
          ))}
          {fieldErrors.targetUserIds && (
            <p className={css({ fontSize: 'xs', color: 'danger.fg' })}>
              {fieldErrors.targetUserIds}
            </p>
          )}
        </div>
      </Card>

      {/* 編集では「削除」も並ぶので、入りきらない幅（スマホ）では折り返す */}
      <div
        className={css({
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'flex-end',
          gap: 'sm',
        })}
      >
        {secondaryActions}
        <Button type="submit" variant="primary" loading={submitting}>
          {submitLabel}
        </Button>
      </div>
    </Form>
  )
}
