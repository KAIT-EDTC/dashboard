import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { css } from 'styled-system/css'

const tabStyle = css.raw({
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
  whiteSpace: 'nowrap',
  flexShrink: 0,
  _hover: { color: 'fg' },
})
const activeStyle = css.raw({ bg: 'surface', color: 'fg', shadow: 'card', _hover: { color: 'fg' } })

/**
 * URL（クエリ）で切り替えるタブ。
 * 入りきらない幅（スマホ）では横スクロールにせず折り返す（スクロールだと隠れたタブに気づけない）
 */
export function TabLinks({ items }: { items: { to: string; label: string; active: boolean; icon?: ReactNode }[] }) {
  return (
    <nav className={css({ display: 'inline-flex', flexWrap: 'wrap', maxW: 'full', gap: '2px', p: '3px', bg: 'surface.muted', borderRadius: 'lg' })}>
      {items.map((item) => (
        <Link
          key={item.to}
          to={item.to}
          replace
          preventScrollReset
          aria-current={item.active ? 'page' : undefined}
          className={css(tabStyle, item.active && activeStyle)}
        >
          {item.icon}
          {item.label}
        </Link>
      ))}
    </nav>
  )
}
