import { MY_RSVP_FILTER_LABELS, MY_RSVP_FILTERS, getTodayInJst } from '@edtc/shared'
import { useSearchParams } from 'react-router'
import { css } from 'styled-system/css'
import { ButtonLink } from '~/components/ui/Button'
import { EmptyState } from '~/components/ui/EmptyState'
import { inputStyleRaw } from '~/components/ui/Field'
import { CalendarIcon, ListIcon, PlusIcon } from '~/components/ui/Icons'
import { PageHeader } from '~/components/ui/PageHeader'
import { TabLinks } from '~/components/ui/Tabs'
import { getCalendarRange, EventCalendar } from '~/features/events/EventCalendar'
import { EventCard } from '~/features/events/EventCard'
import { api, unwrap } from '~/lib/api'
import { useIsMobile } from '~/lib/use-is-mobile'
import type { Route } from './+types/list'

export const meta: Route.MetaFunction = () => [{ title: 'イベント | EDTC ダッシュボード' }]

/** 画面の見せ方。イベントを並べたリストか、月ごとのカレンダー */
type View = { kind: 'list'; scope: 'upcoming' | 'past' } | { kind: 'calendar'; month: string }

/** URL の ?view= ・ ?scope= ・ ?month= から、どの見せ方にするかを決める */
function parseView(url: URL): View {
  const params = url.searchParams
  if (params.get('view') === 'calendar') {
    const month = params.get('month')
    const thisMonth = getTodayInJst().slice(0, 7)
    const isValidMonth = month !== null && /^\d{4}-\d{2}$/.test(month)
    return { kind: 'calendar', month: isValidMonth ? month : thisMonth }
  }
  return { kind: 'list', scope: params.get('scope') === 'past' ? 'past' : 'upcoming' }
}

/** API に、どの期間のイベントを頼むか。カレンダーは画面に出る 6 週間分、リストはこれからか終了したものだけ */
function buildPeriodQuery(view: View) {
  if (view.kind === 'list') return { scope: view.scope }
  const { from, to } = getCalendarRange(view.month)
  return { from, to }
}

export async function clientLoader({ request }: Route.ClientLoaderArgs) {
  const url = new URL(request.url)
  const view = parseView(url)
  const category = url.searchParams.get('category') || undefined
  const mineParam = url.searchParams.get('mine')
  const mine = MY_RSVP_FILTERS.find((value) => value === mineParam)
  const query = { ...buildPeriodQuery(view), category, mine }
  const [{ events }, { categories }] = await Promise.all([
    unwrap(api.events.$get({ query })),
    unwrap(api.events.categories.$get()),
  ])
  return { view, filter: { category: category ?? '', mine: mine ?? '' }, events, categories }
}

export { RouteErrorBoundary as ErrorBoundary } from '~/components/layout/RouteErrorBoundary'

/** 1 件もないときに出す文 */
function buildEmptyTitle(view: View, isFiltered: boolean): string {
  if (isFiltered) return '該当するイベントはありません'
  if (view.kind === 'list' && view.scope === 'past') return '終了したイベントはありません'
  return '予定されているイベントはありません'
}

export default function EventsPage({ loaderData }: Route.ComponentProps) {
  const { view, filter, events, categories } = loaderData
  const [, setParams] = useSearchParams()
  // スマホ幅では、1行に収まるように文言を短くする
  const isMobile = useIsMobile()
  // 表示を切り替えても絞り込みは残す
  const filterQuery = Object.fromEntries(Object.entries(filter).filter(([, value]) => value))
  const isFiltered = Object.keys(filterQuery).length > 0
  const buildHref = (query: Record<string, string>) =>
    `?${new URLSearchParams({ ...query, ...filterQuery })}`
  /** 絞り込みを URL に反映する。空（「すべて」）なら URL から消す */
  const setFilter = (key: keyof typeof filter, value: string) => {
    setParams(
      (prev) => {
        if (value) prev.set(key, value)
        else prev.delete(key)
        return prev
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
              {
                to: buildHref({}),
                label: 'これから',
                active: view.scope === 'upcoming',
              },
              {
                to: buildHref({ scope: 'past' }),
                label: isMobile ? '終了' : '終了したイベント',
                active: view.scope === 'past',
              },
            ]}
          />
        )}
        {/* スマホ幅では2つのタブで1行を分け合うように、絞り込みを次の行へ回す */}
        <div
          role="search"
          className={css({
            display: 'flex',
            flexWrap: 'wrap',
            gap: 'sm',
            order: { base: 1, md: 0 },
          })}
        >
          <select
            aria-label="種類"
            key={`category-${filter.category}`}
            defaultValue={filter.category}
            onChange={(e) => setFilter('category', e.target.value)}
            className={filterStyle}
          >
            <option value="">{isMobile ? '種類' : 'すべての種類'}</option>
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
            <option value="">{isMobile ? '出欠' : 'すべての出欠'}</option>
            {MY_RSVP_FILTERS.map((value) => (
              <option key={value} value={value}>
                {MY_RSVP_FILTER_LABELS[value]}
              </option>
            ))}
          </select>
        </div>
        {/* カレンダーではこれから/終了が消えるので、右端に置いて位置を変えない */}
        <div className={css({ display: 'flex', flexGrow: { base: 1, md: 0 }, ml: 'auto' })}>
          <TabLinks
            items={[
              {
                to: buildHref({}),
                label: 'リスト',
                icon: <ListIcon size={16} />,
                active: view.kind === 'list',
              },
              {
                to: buildHref({ view: 'calendar' }),
                label: 'カレンダー',
                icon: <CalendarIcon size={16} />,
                active: view.kind === 'calendar',
              },
            ]}
          />
        </div>
      </div>

      {view.kind === 'calendar' && (
        <EventCalendar
          month={view.month}
          events={events}
          monthHref={(month) => buildHref({ view: 'calendar', month })}
        />
      )}
      {view.kind === 'list' && events.length === 0 && (
        <EmptyState icon={<CalendarIcon size={32} />} title={buildEmptyTitle(view, isFiltered)} />
      )}
      {view.kind === 'list' && events.length > 0 && (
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
