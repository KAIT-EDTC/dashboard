import { getTodayInJst } from '@edtc/shared'
import { Link } from 'react-router'
import { css, cx } from 'styled-system/css'
import { buttonStyle } from '~/components/ui/Button'
import { ChevronLeftIcon, ChevronRightIcon } from '~/components/ui/Icons'
import { WEEKDAYS } from '~/lib/format'
import { buildCategoryStyle } from './EventBadges'
import type { EventListItem } from './types'

function padTwoDigits(value: number): string {
  return String(value).padStart(2, '0')
}

function formatIsoDate(date: Date): string {
  return `${date.getFullYear()}-${padTwoDigits(date.getMonth() + 1)}-${padTwoDigits(date.getDate())}`
}

/** YYYY-MM の前後の月 */
export function addMonths(month: string, diff: number): string {
  const [year, monthNumber] = month.split('-').map(Number)
  const date = new Date(year, monthNumber - 1 + diff, 1)
  return `${date.getFullYear()}-${padTwoDigits(date.getMonth() + 1)}`
}

/** カレンダーに表示する範囲（前後の月の端数を含む6週間） */
export function getCalendarRange(month: string): { from: string; to: string; days: string[] } {
  const [year, monthNumber] = month.split('-').map(Number)
  const first = new Date(year, monthNumber - 1, 1)
  // 左上のマスは、1 日を含む週の日曜日（前の月になることが多い。Date は 0 日や負の日も前の月として数える）
  const start = new Date(year, monthNumber - 1, 1 - first.getDay())
  // 7 日 × 6 週間 = 42 日分の日付を、左上から順に作る
  const days = Array.from({ length: 42 }, (_, index) => {
    const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index)
    return formatIsoDate(date)
  })
  return { from: days[0], to: days[days.length - 1], days }
}

export function EventCalendar({
  month,
  events,
  monthHref,
}: {
  month: string
  events: EventListItem[]
  monthHref: (month: string) => string
}) {
  const { days } = getCalendarRange(month)
  const today = getTodayInJst()
  const [year, monthNumber] = month.split('-').map(Number)
  const eventsByDay = new Map<string, EventListItem[]>()
  for (const event of events) {
    const day = event.startsAt.slice(0, 10)
    eventsByDay.set(day, [...(eventsByDay.get(day) ?? []), event])
  }

  return (
    <div>
      <div
        className={css({
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          mb: 'md',
        })}
      >
        <Link
          to={monthHref(addMonths(month, -1))}
          replace
          className={buttonStyle({ variant: 'ghost', size: 'sm' })}
          aria-label="前の月"
        >
          <ChevronLeftIcon size={16} />
        </Link>
        <h2 className={css({ fontSize: 'lg', fontWeight: '700' })}>
          {year}年{monthNumber}月
        </h2>
        <Link
          to={monthHref(addMonths(month, 1))}
          replace
          className={buttonStyle({ variant: 'ghost', size: 'sm' })}
          aria-label="次の月"
        >
          <ChevronRightIcon size={16} />
        </Link>
      </div>
      <div
        className={css({
          display: 'grid',
          gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
          borderWidth: '1px',
          borderColor: 'border',
          borderRadius: 'lg',
          overflow: 'hidden',
        })}
      >
        {WEEKDAYS.map((weekday, index) => (
          <div
            key={weekday}
            className={css(
              {
                py: 'xs',
                textAlign: 'center',
                fontSize: 'xs',
                fontWeight: '600',
                bg: 'surface.muted',
                color: 'fg.muted',
              },
              index === 0 && { color: 'danger.fg' }, // 日曜
              index === 6 && { color: 'accent.fg' }, // 土曜
            )}
          >
            {weekday}
          </div>
        ))}
        {days.map((day) => (
          <DayCell
            key={day}
            day={day}
            inMonth={day.startsWith(month)}
            isToday={day === today}
            events={eventsByDay.get(day) ?? []}
          />
        ))}
      </div>
    </div>
  )
}

/** カレンダーの 1 日分。日付と、その日に始まるイベントを並べる */
function DayCell({
  day,
  inMonth,
  isToday,
  events,
}: {
  day: string
  /** 表示している月の日か（前後の月の日は色を薄くする） */
  inMonth: boolean
  isToday: boolean
  events: EventListItem[]
}) {
  return (
    <div
      className={cx(
        css({
          minH: { base: '64px', md: '104px' },
          p: '4px',
          borderTopWidth: '1px',
          borderLeftWidth: '1px',
          display: 'flex',
          flexDirection: 'column',
          gap: '2px',
          minW: 0,
        }),
        !inMonth && css({ bg: 'surface.subtle' }),
      )}
    >
      <span
        className={css(
          {
            fontSize: 'xs',
            fontWeight: '600',
            w: '22px',
            h: '22px',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 'full',
            color: inMonth ? 'fg' : 'fg.subtle',
          },
          isToday && { bg: 'accent', color: 'fg.inverted' },
        )}
      >
        {Number(day.slice(8))}
      </span>
      {events.map((event) => (
        <Link
          key={event.id}
          to={`/events/${event.id}`}
          title={event.title}
          className={css({
            display: 'block',
            px: { base: '2px', md: '4px' },
            fontSize: { base: '10px', md: '11px' },
            fontWeight: '600',
            borderRadius: 'sm',
            // スマホ幅のマスは数文字分しかないので、時刻を省いてタイトルを2行まで出す
            base: { lineClamp: 2, wordBreak: 'break-all', lineHeight: '1.3' },
            md: { truncate: true },
            _hover: { opacity: 0.8 },
          })}
          style={buildCategoryStyle(event.categoryTone)}
        >
          <span className={css({ display: { base: 'none', md: 'inline' } })}>
            {event.startsAt.slice(11)}{' '}
          </span>
          {event.title}
        </Link>
      ))}
    </div>
  )
}
