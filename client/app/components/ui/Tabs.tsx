import { Link } from 'react-router'
import { css } from 'styled-system/css'

const tabStyle = css.raw({
  position: 'relative',
  px: 'md',
  h: '34px',
  display: 'inline-flex',
  alignItems: 'center',
  fontSize: 'sm',
  fontWeight: '600',
  color: 'fg.muted',
  borderRadius: 'md',
  whiteSpace: 'nowrap',
  flexShrink: 0,
  _hover: { color: 'fg' },
})
const activeStyle = css.raw({ bg: 'surface', color: 'fg', shadow: 'card', _hover: { color: 'fg' } })

/** タブの右上に重ねる、件数の赤い丸（スマホアプリの通知バッジと同じ見た目） */
const countStyle = css({
  position: 'absolute',
  top: '-8px',
  right: '-2px',
  // 右隣のタブより手前に出す
  zIndex: 1,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  minW: '18px',
  h: '18px',
  px: '5px',
  fontSize: '11px',
  fontWeight: '700',
  lineHeight: '1',
  color: 'fg.inverted',
  bg: 'danger.hover',
  borderRadius: 'full',
})

type TabItem = {
  to: string
  label: string
  active: boolean
  /** 右上のバッジに出す件数。0 件か、渡さなければバッジを出さない */
  count?: number
}

/** URL（クエリ）で切り替えるタブ */
export function TabLinks({ items }: { items: TabItem[] }) {
  return (
    // 横にスクロールする要素は、はみ出したものを上下も切り取る。
    // バッジが切れないように上に余白を取り、そのぶん全体を上へずらして見た目の位置を変えない
    <nav
      className={css({
        display: 'inline-flex',
        maxW: 'full',
        overflowX: 'auto',
        scrollbarWidth: 'none',
        pt: '8px',
        mt: '-8px',
      })}
    >
      <div
        className={css({
          display: 'inline-flex',
          flexShrink: 0,
          gap: '2px',
          p: '3px',
          bg: 'surface.muted',
          borderRadius: 'lg',
        })}
      >
        {items.map((item) => (
          <Link
            key={item.to}
            to={item.to}
            replace
            preventScrollReset
            aria-current={item.active ? 'page' : undefined}
            className={css(tabStyle, item.active && activeStyle)}
          >
            {item.label}
            {!!item.count && (
              <span className={countStyle}>
                {item.count}
                <span className={css({ srOnly: true })}>件</span>
              </span>
            )}
          </Link>
        ))}
      </div>
    </nav>
  )
}
