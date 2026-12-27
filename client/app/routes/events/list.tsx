import { MY_RSVP_FILTER_LABELS, MY_RSVP_FILTERS, getTodayInJst } from '@edtc/shared'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { css } from 'styled-system/css'
import { Button, ButtonLink, buttonStyle } from '~/components/ui/Button'
import { EmptyState } from '~/components/ui/EmptyState'
import { inputStyleRaw } from '~/components/ui/Field'
import { CalendarIcon, FilterIcon, ListIcon, PlusIcon } from '~/components/ui/Icons'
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

/** 絞り込んでいることを示す、アイコンの右上の青い点 */
const filterDotStyle = css({
  position: 'absolute',
  top: '6px',
  right: '10px',
  w: '8px',
  h: '8px',
  bg: 'accent',
  borderRadius: 'full',
})

/** スマホ幅で、リストとカレンダーを切り替えるアイコン。今とは反対の見せ方へ移る */
function ViewSwitchLink({
  view,
  buildHref,
}: {
  view: View
  buildHref: (query: Record<string, string>) => string
}) {
  const isList = view.kind === 'list'
  return (
    <Link
      to={isList ? buildHref({ view: 'calendar' }) : buildHref({})}
      replace
      preventScrollReset
      aria-label={isList ? 'カレンダーで見る' : 'リストで見る'}
      className={buttonStyle({ variant: 'ghost' })}
    >
      {isList ? <CalendarIcon size={20} /> : <ListIcon size={20} />}
    </Link>
  )
}

export default function EventsPage({ loaderData }: Route.ComponentProps) {
  const { view, filter, events, categories } = loaderData
  const [, setParams] = useSearchParams()
  const isMobile = useIsMobile()
  // スマホ幅では絞り込みをしまっておき、アイコンを押すと出す（PC ではいつも出す）
  const [isFilterOpen, setIsFilterOpen] = useState(false)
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
      <div
        className={css({
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 'sm',
          mb: 'lg',
        })}
      >
        {view.kind === 'list' && (
          <div className={css({ minW: { base: '150px', md: 'auto' } })}>
            <TabLinks
              items={[
                {
                  to: buildHref({}),
                  label: 'これから',
                  active: view.scope === 'upcoming',
                },
                {
                  to: buildHref({ scope: 'past' }),
                  // スマホ幅では、右のアイコンと1行に収まるように短くする
                  label: isMobile ? '終了' : '終了したイベント',
                  active: view.scope === 'past',
                },
              ]}
            />
          </div>
        )}
        {isMobile && (
          <div className={css({ display: 'flex', ml: 'auto' })}>
            <Button
              variant="ghost"
              aria-label={isFiltered ? '絞り込み（絞り込み中）' : '絞り込み'}
              aria-expanded={isFilterOpen}
              onClick={() => setIsFilterOpen(!isFilterOpen)}
              className={css({ position: 'relative' })}
            >
              <FilterIcon size={20} />
              {isFiltered && <span className={filterDotStyle} />}
            </Button>
            <ViewSwitchLink view={view} buildHref={buildHref} />
          </div>
        )}
        <div
          role="search"
          className={css({
            // スマホ幅では、タブとアイコンの下の行に出す
            w: { base: 'full', md: 'auto' },
            display: isMobile && !isFilterOpen ? 'none' : 'flex',
            flexWrap: 'wrap',
            gap: 'sm',
          })}
        >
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
        {!isMobile && (
          <div className={css({ ml: 'auto' })}>
            <TabLinks
              items={[
                {
                  to: buildHref({}),
                  label: 'リスト',
                  active: view.kind === 'list',
                },
                {
                  to: buildHref({ view: 'calendar' }),
                  label: 'カレンダー',
                  active: view.kind === 'calendar',
                },
              ]}
            />
          </div>
        )}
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
