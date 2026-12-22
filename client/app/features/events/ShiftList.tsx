import { listShiftHours } from '@edtc/shared'
import { useFetcher } from 'react-router'
import { css } from 'styled-system/css'
import { Avatar } from '~/components/ui/Avatar'
import { Button } from '~/components/ui/Button'
import { Card } from '~/components/ui/Card'
import { ClockIcon } from '~/components/ui/Icons'
import { EmptyState } from '~/components/ui/EmptyState'
import type { FormErrors } from '~/lib/form'
import { formatDate, formatFullName } from '~/lib/format'
import { AvailabilityGrid } from './AvailabilityGrid'
import type { EventDetail, EventShift } from './types'

type Props = { event: EventDetail; userId: string }

/** 「13:00〜15:00」のような表記。日をまたぐときは、終わりに日付も付ける */
function formatShiftTime(shift: EventShift): string {
  const startTime = shift.startsAt.slice(11)
  const endTime = shift.endsAt.slice(11)
  const sameDay = shift.startsAt.slice(0, 10) === shift.endsAt.slice(0, 10)
  if (sameDay) return `${startTime}〜${endTime}`
  return `${startTime}〜${formatDate(shift.endsAt)} ${endTime}`
}

/** 出られない時間（1時間ごと）を続いている範囲ごとにまとめる（例: 11〜13時） */
function formatHourRanges(slots: string[]): string[] {
  const ranges: { start: number; end: number }[] = []
  for (const slot of slots) {
    const hour = Number(slot.slice(11, 13))
    const lastRange = ranges.at(-1)
    // 直前の範囲の終わりから始まる時間なら、その範囲を 1 時間のばす
    if (lastRange && lastRange.end === hour) lastRange.end = hour + 1
    else ranges.push({ start: hour, end: hour + 1 })
  }
  return ranges.map((range) => `${range.start}〜${range.end}時`)
}

/** 入っている人。自分なら色を変える */
function MemberChip({
  member,
  mine,
  awaySlots,
}: {
  member: EventShift['members'][number]
  mine: boolean
  /** 入っている時間のうち、出られないもの（1 時間ごとの開始日時） */
  awaySlots: string[]
}) {
  return (
    <li
      className={css({
        display: 'inline-flex',
        alignItems: 'center',
        gap: 'xs',
        py: '2px',
        pl: '2px',
        pr: 'sm',
        fontSize: 'sm',
        borderRadius: 'full',
        borderWidth: '1px',
        borderColor: mine ? 'accent' : 'border',
        bg: mine ? 'accent.subtle' : 'surface',
      })}
    >
      <Avatar user={member.user} size={20} />
      {formatFullName(member.user)}
      {awaySlots.length > 0 && (
        <span className={css({ fontSize: 'xs', color: 'danger.fg' })}>
          {formatHourRanges(awaySlots).join('・')} 不在
        </span>
      )}
    </li>
  )
}

function ShiftRow({
  shift,
  userId,
  canJoin,
  findUnavailableSlots,
}: {
  shift: EventShift
  userId: string
  canJoin: boolean
  findUnavailableSlots: (userId: string) => string[]
}) {
  const fetcher = useFetcher<FormErrors>()
  const busy = fetcher.state !== 'idle'
  const shiftSlots = new Set(listShiftHours(shift))
  const joined = shift.members.some((member) => member.userId === userId)
  /** true で入る、false で外れる */
  const submitJoined = (value: boolean) =>
    fetcher.submit(
      { intent: 'join-shift', shiftId: shift.id, joined: String(value) },
      { method: 'post' },
    )

  return (
    <li
      className={css({
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'flex-start',
        gap: 'sm',
        py: 'sm',
        borderTopWidth: '1px',
        _first: { borderTopWidth: '0' },
      })}
    >
      <span
        className={css({
          minW: '104px',
          fontSize: 'sm',
          fontWeight: '600',
          fontVariantNumeric: 'tabular-nums',
          pt: '2px',
        })}
      >
        {formatShiftTime(shift)}
      </span>
      <div
        className={css({
          flex: 1,
          minW: '180px',
          display: 'flex',
          flexDirection: 'column',
          gap: 'xs',
        })}
      >
        <p
          className={css({
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 'xs',
            fontWeight: '600',
            fontSize: 'sm',
          })}
        >
          {shift.label}
          <span className={css({ color: 'fg.muted', fontWeight: '400' })}>
            {shift.members.length}人
          </span>
        </p>
        {shift.note && <p className={css({ fontSize: 'xs', color: 'fg.muted' })}>{shift.note}</p>}
        {shift.members.length > 0 && (
          <ul className={css({ display: 'flex', flexWrap: 'wrap', gap: 'xs' })}>
            {shift.members.map((member) => (
              <MemberChip
                key={member.userId}
                member={member}
                mine={member.userId === userId}
                awaySlots={findUnavailableSlots(member.userId).filter((slot) =>
                  shiftSlots.has(slot),
                )}
              />
            ))}
          </ul>
        )}
        {joined && <AvailabilityGrid shift={shift} unavailable={findUnavailableSlots(userId)} />}
        {fetcher.data?.error && (
          <p className={css({ fontSize: 'xs', color: 'danger.fg' })}>{fetcher.data.error}</p>
        )}
      </div>
      {joined ? (
        <Button variant="danger" loading={busy} onClick={() => submitJoined(false)}>
          外れる
        </Button>
      ) : (
        canJoin && (
          <Button variant="primary" loading={busy} onClick={() => submitJoined(true)}>
            入る
          </Button>
        )
      )}
    </li>
  )
}

/** シフト（イベントの設定から作る、担当する時間の区切り）と、入っている人。参加・未定の人は自分で入る／外れる */
export function ShiftList({ event, userId }: Props) {
  // シフトなしのイベントには出さない（イベントの編集で「シフトを組む」にする）
  if (!event.hasShifts) return null

  const participants = event.participants.filter((participant) => participant.status !== 'declined')
  const canJoin = participants.some((participant) => participant.userId === userId)
  const findUnavailableSlots = (memberId: string) =>
    participants.find((participant) => participant.userId === memberId)?.unavailable ?? []
  const days = [...new Set(event.shifts.map((shift) => shift.startsAt.slice(0, 10)))]

  return (
    <Card title="シフト">
      {event.shifts.length === 0 ? (
        <EmptyState icon={<ClockIcon size={28} />} title="シフトの枠はまだありません" />
      ) : (
        <div className={css({ display: 'flex', flexDirection: 'column', gap: 'lg' })}>
          {days.map((day) => (
            <section key={day}>
              {days.length > 1 && (
                <h3 className={css({ fontSize: 'sm', fontWeight: '700', mb: 'xs' })}>
                  {formatDate(day)}
                </h3>
              )}
              <ul>
                {event.shifts
                  .filter((shift) => shift.startsAt.startsWith(day))
                  .map((shift) => (
                    <ShiftRow
                      key={shift.id}
                      shift={shift}
                      userId={userId}
                      canJoin={canJoin}
                      findUnavailableSlots={findUnavailableSlots}
                    />
                  ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </Card>
  )
}
