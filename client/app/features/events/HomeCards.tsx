import { Link } from 'react-router'
import { css } from 'styled-system/css'
import { Badge } from '~/components/ui/Badge'
import { Card } from '~/components/ui/Card'
import { EmptyState } from '~/components/ui/EmptyState'
import { CalendarIcon, ClockIcon, PackageIcon } from '~/components/ui/Icons'
import { formatDate, formatDateTime } from '~/lib/format'
import { RsvpBadge } from './EventBadges'
import type { EventListItem, MyItem, MyShift } from './types'

const rowLink = css({
  display: 'flex',
  alignItems: 'center',
  gap: 'sm',
  px: 'lg',
  py: '12px',
  color: 'fg',
  borderTopWidth: '1px',
  _hover: { bg: 'surface.subtle', color: 'fg' },
})

export function UpcomingEventsCard({ events }: { events: EventListItem[] }) {
  // 対象外のイベントは催促しない
  const unanswered = events.filter((event) => !event.myStatus && event.isTarget).length
  return (
    <Card
      title="これからのイベント"
      action={
        <Link to="/events" className={css({ fontSize: 'sm' })}>
          すべて見る
        </Link>
      }
      padded={false}
    >
      {unanswered > 0 && (
        <p
          className={css({
            px: 'lg',
            py: 'sm',
            fontSize: 'sm',
            bg: 'danger.subtle',
            color: 'danger.fg',
          })}
        >
          未回答のイベントが {unanswered} 件あります
        </p>
      )}
      {events.length === 0 ? (
        <EmptyState icon={<CalendarIcon size={28} />} title="予定されているイベントはありません" />
      ) : (
        <ul>
          {events.slice(0, 6).map((event) => (
            <li key={event.id}>
              <Link to={`/events/${event.id}`} className={rowLink}>
                {/* スマホ幅では日時をタイトルの下に回し、タイトルの幅を確保する */}
                <span
                  className={css({
                    flex: 1,
                    minW: 0,
                    display: 'flex',
                    flexDirection: { base: 'column', md: 'row' },
                    alignItems: { md: 'center' },
                    gap: { md: 'sm' },
                  })}
                >
                  <span
                    className={css({
                      order: { base: 1, md: 0 },
                      fontSize: { base: 'xs', md: 'sm' },
                      color: 'fg.muted',
                      minW: { md: '112px' },
                      flexShrink: 0,
                    })}
                  >
                    {formatDateTime(event.startsAt)}
                  </span>
                  <span className={css({ minW: 0, fontWeight: '500', truncate: true })}>
                    {event.title}
                  </span>
                </span>
                <RsvpBadge status={event.myStatus} isTarget={event.isTarget} />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

export function MyItemsCard({ items }: { items: MyItem[] }) {
  return (
    <Card title="自分が用意する持ち物" padded={false}>
      {items.length === 0 ? (
        <EmptyState icon={<PackageIcon size={28} />} title="担当している持ち物はありません" />
      ) : (
        <ul>
          {items.map((item) => (
            <li key={item.id}>
              <Link to={`/events/${item.eventId}`} className={rowLink}>
                <span className={css({ flex: 1, minW: 0 })}>
                  <span className={css({ display: 'block', fontWeight: '500' })}>
                    {item.name}
                    {item.quantity > 1 && ` ×${item.quantity}`}
                  </span>
                  <span
                    className={css({
                      display: 'block',
                      fontSize: 'xs',
                      color: 'fg.muted',
                      truncate: true,
                    })}
                  >
                    {formatDateTime(item.startsAt)} {item.eventTitle}
                  </span>
                </span>
                {item.prepared ? (
                  <Badge tone="success">準備済み</Badge>
                ) : (
                  <Badge tone="warning">未準備</Badge>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

/** シフトに入っているときだけ出す */
export function MyShiftsCard({ shifts }: { shifts: MyShift[] }) {
  if (shifts.length === 0) return null
  return (
    <Card title="自分のシフト" padded={false}>
      <ul>
        {shifts.map((shift) => (
          <li key={shift.id}>
            <Link to={`/events/${shift.eventId}`} className={rowLink}>
              <ClockIcon size={16} />
              <span className={css({ flex: 1, minW: 0 })}>
                <span className={css({ display: 'block', fontWeight: '500' })}>
                  {formatDate(shift.startsAt)} {shift.startsAt.slice(11)}〜{shift.endsAt.slice(11)}{' '}
                  {shift.label}
                </span>
                <span
                  className={css({
                    display: 'block',
                    fontSize: 'xs',
                    color: 'fg.muted',
                    truncate: true,
                  })}
                >
                  {shift.eventTitle}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  )
}
