import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { css } from 'styled-system/css'

const tabStyle = css.raw({
  position: 'relative',
  px: 'md',
  h: '34px',
  display: 'inline-flex',
  flexGrow: 1,
  alignItems: 'center',
  justifyContent: 'center',
  gap: '6px',
  fontSize: 'sm',
  fontWeight: '600',
  color: 'fg.muted',
  borderRadius: 'md',
  minW: '44px',
  whiteSpace: 'nowrap',
  flexShrink: 0,
  _hover: { color: 'fg' },
})
const activeStyle = css.raw({ bg: 'surface', color: 'fg', shadow: 'card', _hover: { color: 'fg' } })

/** スマホ幅で、アイコンの下に小さく文字を並べるタブ。md 以上は tabStyle のまま */
const stackedTabStyle = css.raw({
  flexDirection: { base: 'column', md: 'row' },
  // 文字数や件数に関係なく、どのタブも同じ幅にする
  flexBasis: { base: 0, md: 'auto' },
  h: { base: '54px', md: '34px' },
  px: { base: '2px', md: 'md' },
  gap: { base: '4px', md: '6px' },
  fontSize: { base: 'xs', md: 'sm' },
})

/** タブの右上に重ねる、件数の赤い丸（スマホアプリの通知バッジと同じ見た目） */
const countStyle = css.raw({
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
/** アイコンの下に文字を並べるタブでは、スマホ幅のとき件数をアイコンの右上に重ねる */
const stackedCountStyle = css.raw({
  top: { base: '2px', md: '-8px' },
  left: { base: 'calc(50% + 4px)', md: 'auto' },
  right: { base: 'auto', md: '-2px' },
})

type TabItem = {
  to: string
  label: string
  active: boolean
  /** あるとスマホ幅（md 未満）ではアイコンだけを出す（文字は読み上げ用に残す。stacked なら文字も出す） */
  icon?: ReactNode
  /** 右上のバッジに出す件数。0 件か、渡さなければバッジを出さない */
  count?: number
}

/**
 * URL（クエリ）で切り替えるタブ。
 * 入りきらない幅（スマホ）では横スクロールにせず折り返す（スクロールだと隠れたタブに気づけない）
 */
export function TabLinks({
  items,
  stacked = false,
}: {
  items: TabItem[]
  /** スマホ幅で、アイコンの下に文字も出すか。アイコンだけでは意味が伝わりにくいタブに使う */
  stacked?: boolean
}) {
  return (
    <nav
      className={css({
        // スマホ幅では横いっぱいに広げ、タブを均等に並べる（横並びのタブ同士では幅を分け合う）
        display: { base: 'flex', md: 'inline-flex' },
        flexGrow: { base: 1, md: 0 },
        flexWrap: 'wrap',
        maxW: 'full',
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
          className={css(tabStyle, stacked && stackedTabStyle, item.active && activeStyle)}
        >
          {item.icon}
          {item.icon && !stacked ? (
            <span className={css({ srOnly: { base: true, md: false } })}>{item.label}</span>
          ) : (
            item.label
          )}
          {!!item.count && (
            <span className={css(countStyle, stacked && stackedCountStyle)}>
              {item.count}
              <span className={css({ srOnly: true })}>件</span>
            </span>
          )}
        </Link>
      ))}
    </nav>
  )
}
