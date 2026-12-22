import { MY_RSVP_FILTER_LABELS, MY_RSVP_FILTERS, getTodayInJst } from '@edtc/shared'
import { useSearchParams } from 'react-router'
import { css } from 'styled-system/css'
import { ButtonLink } from '~/components/ui/Button'
import { EmptyState } from '~/components/ui/EmptyState'
import { inputStyleRaw } from '~/components/ui/Field'
import { CalendarIcon, PlusIcon } from '~/components/ui/Icons'
import { PageHeader } from '~/components/ui/PageHeader'
import { TabLinks } from '~/components/ui/Tabs'
import { getCalendarRange, EventCalendar } from '~/features/events/EventCalendar'
import { EventCard } from '~/features/events/EventCard'
import { api, unwrap } from '~/lib/api'
import type { Route } from './+types/list'

export const meta: Route.MetaFunction = () => [{ title: 'イベント | EDTC ダッシュボード' }]

type View = { kind: 'list'; scope: 'upcoming' | 'past' } | { kind: 'calendar'; month: string }

function parseView(url: URL): View {
  const params = url.searchParams
  if (params.get('view') === 'calendar') {
    const month = params.get('month')
    return {
      kind: 'calendar',
      month: month && /^\d{4}-\d{2}$/.test(month) ? month : getTodayInJst().slice(0, 7),
    }
  }
  return { kind: 'list', scope: params.get('scope') === 'past' ? 'past' : 'upcoming' }
}

export async function clientLoader({ request }: Route.ClientLoaderArgs) {
  const url = new URL(request.url)
  const view = parseView(url)
  const category = url.searchParams.get('category') || undefined
  const mineParam = url.searchParams.get('mine')
  const mine = MY_RSVP_FILTERS.find((value) => value === mineParam)
  const { from, to } =
    view.kind === 'calendar' ? getCalendarRange(view.month) : { from: undefined, to: undefined }
  const query =
    view.kind === 'calendar' ? { from, to, category, mine } : { scope: view.scope, category, mine }
  const [{ events }, { categories }] = await Promise.all([
    unwrap(api.events.$get({ query })),
    unwrap(api.events.categories.$get()),
  ])
  return { view, filter: { category: category ?? '', mine: mine ?? '' }, events, categories }
}

export { RouteErrorBoundary as ErrorBoundary } from '~/components/layout/RouteErrorBoundary'

export default function EventsPage({ loaderData }: Route.ComponentProps) {
  const { view, filter, events, categories } = loaderData
  const [, setParams] = useSearchParams()
  // 表示を切り替えても絞り込みは残す
  const filterQuery = Object.fromEntries(Object.entries(filter).filter(([, value]) => value))
  const buildHref = (query: Record<string, string>) =>
    `?${new URLSearchParams({ ...query, ...filterQuery })}`
  const setFilter = (key: keyof typeof filter, value: string) => {
    setParams(
      (params) => {
        if (value) params.set(key, value)
        else params.delete(key)
        return params
      },
      { replace: true, preventScrollReset: true },
    )
  }
  const filterStyle = css(inputStyleRaw, { w: 'auto' })
  return (
    <>
      <PageHeader
        title="イベント"
        description="活動・ミーティング・親睦会などの予定と出欠、持ち物をまとめて管理します。"
        actions={
          <ButtonLink to="/events/new" variant="primary">
            <PlusIcon size={16} />
            イベントを作成
          </ButtonLink>
        }
      />
      <div className={css({ display: 'flex', flexWrap: 'wrap', gap: 'sm', mb: 'lg' })}>
        {view.kind === 'list' && (
          <TabLinks
            items={[
              { to: buildHref({}), label: 'これから', active: view.scope === 'upcoming' },
              {
                to: buildHref({ scope: 'past' }),
                label: '終了したイベント',
                active: view.scope === 'past',
              },
            ]}
          />
        )}
        <div role="search" className={css({ display: 'flex', flexWrap: 'wrap', gap: 'sm' })}>
          <select
            aria-label="種類"
            key={`category-${filter.category}`}
            defaultValue={filter.category}
            onChange={(e) => setFilter('category', e.target.value)}
            className={filterStyle}
          >
            <option value="">すべての種類</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.label}
              </option>
            ))}
          </select>
          <select
            aria-label="自分の出欠"
            key={`mine-${filter.mine}`}
            defaultValue={filter.mine}
            onChange={(e) => setFilter('mine', e.target.value)}
            className={filterStyle}
          >
            <option value="">すべての出欠</option>
            {MY_RSVP_FILTERS.map((value) => (
              <option key={value} value={value}>
                {MY_RSVP_FILTER_LABELS[value]}
              </option>
            ))}
          </select>
        </div>
        {/* カレンダーではこれから/終了が消えるので、右端に置いて位置を変えない */}
        <div className={css({ ml: 'auto' })}>
          <TabLinks
            items={[
              { to: buildHref({}), label: 'リスト', active: view.kind === 'list' },
              {
                to: buildHref({ view: 'calendar' }),
                label: 'カレンダー',
                active: view.kind === 'calendar',
              },
            ]}
          />
        </div>
      </div>

      {view.kind === 'calendar' ? (
        <EventCalendar
          month={view.month}
          events={events}
          monthHref={(month) => buildHref({ view: 'calendar', month })}
        />
      ) : events.length === 0 ? (
        <EmptyState
          icon={<CalendarIcon size={32} />}
          title={
            Object.keys(filterQuery).length > 0
              ? '該当するイベントはありません'
              : view.scope === 'upcoming'
                ? '予定されているイベントはありません'
                : '終了したイベントはありません'
          }
        />
      ) : (
        <div
          className={css({
            display: 'grid',
            gridTemplateColumns: { base: '1fr', xl: '1fr 1fr' },
            gap: 'md',
          })}
        >
          {events.map((event) => (
            <EventCard key={event.id} event={event} />
          ))}
        </div>
      )}
    </>
  )
}
