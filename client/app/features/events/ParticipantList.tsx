import { RSVP_STATUS_LABELS, RSVP_STATUSES } from '@edtc/shared'
import { Link, useFetcher } from 'react-router'
import { css } from 'styled-system/css'
import { Avatar } from '~/components/ui/Avatar'
import { Badge } from '~/components/ui/Badge'
import { Card } from '~/components/ui/Card'
import { Checkbox } from '~/components/ui/Field'
import { formatYen, formatFullName } from '~/lib/format'
import type { EventDetail, EventDetailResponse, EventParticipant, PendingMember } from './types'

/** 出席・支払いのチェック（主催者・管理者のみ） */
function ParticipantToggles({
  participant,
  showPaid,
}: {
  participant: EventParticipant
  showPaid: boolean
}) {
  const fetcher = useFetcher()
  // 送信中は送信した値を表示して、チェックの反応を即座に見せる
  const pending = fetcher.formData
  const isChecked = (name: 'attended' | 'paid') => {
    // フォームで送る値は文字列なので、チェックありは 'true' になっている
    if (pending?.has(name)) return pending.get(name) === 'true'
    return participant[name]
  }
  const toggle = (name: 'attended' | 'paid', checked: boolean) =>
    fetcher.submit(
      { intent: 'update-participant', userId: participant.userId, [name]: String(checked) },
      { method: 'post' },
    )

  return (
    <div className={css({ display: 'flex', gap: 'md', flexShrink: 0 })}>
      <Checkbox
        label="出席"
        checked={isChecked('attended')}
        onChange={(e) => toggle('attended', e.currentTarget.checked)}
      />
      {showPaid && (
        <Checkbox
          label="支払済"
          checked={isChecked('paid')}
          onChange={(e) => toggle('paid', e.currentTarget.checked)}
        />
      )}
    </div>
  )
}

type Props = {
  event: EventDetail
  pending: PendingMember[]
  canManage: boolean
  summary: EventDetailResponse['summary']
}

export function ParticipantList({ event, pending, canManage, summary }: Props) {
  const writerId = summary.writer?.id
  const going = event.participants.filter((participant) => participant.status === 'going')
  const paidCount = going.filter((participant) => participant.paid).length

  return (
    <Card title="参加者" padded={false}>
      {event.fee && going.length > 0 ? (
        <p
          className={css({
            px: 'lg',
            py: 'sm',
            fontSize: 'sm',
            bg: 'surface.subtle',
            borderBottomWidth: '1px',
          })}
        >
          集金: {paidCount} / {going.length}人（{formatYen(paidCount * event.fee)} /{' '}
          {formatYen(going.length * event.fee)}）
        </p>
      ) : null}
      {RSVP_STATUSES.map((status) => {
        const participants = event.participants.filter(
          (participant) => participant.status === status,
        )
        if (participants.length === 0) return null
        return (
          <section
            key={status}
            className={css({
              px: 'lg',
              py: 'md',
              borderTopWidth: '1px',
              _first: { borderTopWidth: '0' },
            })}
          >
            <h3
              className={css({ fontSize: 'xs', fontWeight: '700', color: 'fg.subtle', mb: 'sm' })}
            >
              {RSVP_STATUS_LABELS[status]}（{participants.length}人）
            </h3>
            <ul className={css({ display: 'flex', flexDirection: 'column', gap: 'sm' })}>
              {participants.map((participant) => (
                <li
                  key={participant.userId}
                  className={css({
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    gap: 'sm',
                  })}
                >
                  <Link
                    to={`/members/${participant.userId}`}
                    className={css({
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      columnGap: 'sm',
                      rowGap: 'xs',
                      flex: 1,
                      minW: 0,
                      color: 'fg',
                      _hover: { color: 'accent' },
                    })}
                  >
                    <Avatar user={participant.user} size={28} />
                    <span
                      className={css({ fontSize: 'sm', fontWeight: '500', whiteSpace: 'nowrap' })}
                    >
                      {formatFullName(participant.user)}
                    </span>
                    {participant.userId === writerId && <Badge tone="accent">まとめ担当</Badge>}
                    {participant.comment && (
                      <span className={css({ fontSize: 'xs', color: 'fg.muted', truncate: true })}>
                        「{participant.comment}」
                      </span>
                    )}
                  </Link>
                  {canManage && status === 'going' && (
                    <ParticipantToggles participant={participant} showPaid={!!event.fee} />
                  )}
                </li>
              ))}
            </ul>
          </section>
        )
      })}
      {pending.length > 0 && (
        <section
          className={css({
            px: 'lg',
            py: 'md',
            borderTopWidth: '1px',
            _first: { borderTopWidth: '0' },
          })}
        >
          <h3 className={css({ fontSize: 'xs', fontWeight: '700', color: 'danger.fg', mb: 'sm' })}>
            未回答の対象者（{pending.length}人）
          </h3>
          <ul className={css({ display: 'flex', flexWrap: 'wrap', gap: 'sm' })}>
            {pending.map((member) => (
              <li key={member.id}>
                <Link
                  to={`/members/${member.id}`}
                  className={css({
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 'xs',
                    fontSize: 'sm',
                    color: 'fg.muted',
                    _hover: { color: 'accent' },
                  })}
                >
                  <Avatar user={member} size={22} />
                  {formatFullName(member)}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      {event.participants.length === 0 && pending.length === 0 && (
        <p className={css({ p: 'lg', fontSize: 'sm', color: 'fg.subtle' })}>まだ回答がありません</p>
      )}
    </Card>
  )
}
