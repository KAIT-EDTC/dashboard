import { useState } from 'react'
import { NavLink, useLocation } from 'react-router'
import { css } from 'styled-system/css'
import { SlidersIcon } from '../ui/Icons'
import {
  ADMIN_NAV_ITEMS,
  NAV_ITEMS,
  adminHeadingStyle,
  navLinkActiveStyle,
  navLinkStyle,
} from './navigation'

const tabStyle = css.raw({
  // カプセルより手前に出す
  position: 'relative',
  flex: 1,
  minW: 0,
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  justifyContent: 'center',
  gap: '2px',
  minH: '52px',
  fontSize: '11px',
  whiteSpace: 'nowrap',
  fontWeight: '500',
  // 後ろの内容が透けるので、文字は濃くして読めるようにする
  color: 'fg',
  bg: 'transparent',
  cursor: 'pointer',
  transition: 'transform 0.2s',
  _hover: { color: 'fg' },
  _active: { transform: 'scale(0.92)' },
})
const tabActiveStyle = css.raw({
  color: 'accent.fg',
  fontWeight: '600',
  _hover: { color: 'accent.fg' },
})

/** iPhone のリキッドグラス風のバー。後ろの内容をぼかして透かし、ふちを白く光らせてガラスの厚みを出す */
const glassBarStyle = css({
  position: 'relative',
  display: 'flex',
  p: '4px',
  borderRadius: 'full',
  borderWidth: '1px',
  borderColor: 'rgba(255, 255, 255, 0.7)',
  bg: 'rgba(255, 255, 255, 0.3)',
  backdropFilter: 'blur(7px) saturate(180%)',
  boxShadow:
    '0 8px 24px rgba(15, 23, 42, 0.18), 0 0 0 1px rgba(15, 23, 42, 0.06), inset 0 1px 1px rgba(255, 255, 255, 0.9), inset 0 -1px 1px rgba(255, 255, 255, 0.5)',
})

/** 開いているページのタブの後ろに敷くカプセル。ページを移ると、次のタブへ滑って動く */
const glassCapsuleStyle = css({
  position: 'absolute',
  top: '4px',
  bottom: '4px',
  left: '4px',
  borderRadius: 'full',
  bg: 'rgba(59, 130, 246, 0.14)',
  boxShadow: 'inset 0 1px 1px rgba(255, 255, 255, 0.8), inset 0 0 0 1px rgba(255, 255, 255, 0.35)',
  // 少し行きすぎてから戻る動き
  transition: 'transform 0.45s cubic-bezier(0.34, 1.3, 0.64, 1)',
  _motionReduce: { transition: 'none' },
})

/** スマホ幅の下部タブバー（管理者メニューは「管理」から開く） */
export function MobileTabBar({ isAdmin }: { isAdmin: boolean }) {
  const [open, setOpen] = useState(false)
  const { pathname } = useLocation()
  const adminActive = pathname.startsWith('/admin')

  // 開いているページのタブが左から何番目か。どのタブのページでもなければ -1（「管理」は最後に並ぶ）
  const tabCount = isAdmin ? NAV_ITEMS.length + 1 : NAV_ITEMS.length
  const activeIndex = adminActive
    ? NAV_ITEMS.length
    : NAV_ITEMS.findIndex(({ to, end }) => (end ? pathname === to : pathname.startsWith(to)))

  return (
    <div
      className={css({
        display: { base: 'block', md: 'none' },
        // 画面の下に浮かせる（本文は後ろを通ってスクロールする）
        position: 'fixed',
        left: '20px',
        right: '20px',
        bottom: '12px',
        zIndex: 20,
      })}
    >
      {open && (
        <>
          <button
            type="button"
            aria-label="メニューを閉じる"
            onClick={() => setOpen(false)}
            className={css({
              position: 'fixed',
              inset: 0,
              zIndex: 10,
              bg: 'transparent',
              cursor: 'default',
            })}
          />
          <div
            className={css({
              position: 'absolute',
              right: 0,
              bottom: '100%',
              mb: 'sm',
              zIndex: 11,
              minW: '200px',
              p: 'xs',
              display: 'flex',
              flexDirection: 'column',
              bg: 'surface',
              borderWidth: '1px',
              borderRadius: 'lg',
              shadow: 'island',
            })}
          >
            <p className={adminHeadingStyle}>管理者メニュー</p>
            {ADMIN_NAV_ITEMS.map(({ to, label, icon: Icon }) => (
              <NavLink
                key={to}
                to={to}
                onClick={() => setOpen(false)}
                className={({ isActive }) =>
                  css(navLinkStyle, { py: 'md' }, isActive && navLinkActiveStyle)
                }
              >
                <Icon size={18} />
                {label}
              </NavLink>
            ))}
          </div>
        </>
      )}
      <nav aria-label="メインメニュー" className={glassBarStyle}>
        {activeIndex >= 0 && (
          <span
            aria-hidden="true"
            className={glassCapsuleStyle}
            style={{
              // 8px はバーの左右の余白（4px ずつ）
              width: `calc((100% - 8px) / ${tabCount})`,
              transform: `translateX(${activeIndex * 100}%)`,
            }}
          />
        )}
        {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) => css(tabStyle, isActive && tabActiveStyle)}
          >
            <Icon size={22} />
            {label}
          </NavLink>
        ))}
        {isAdmin && (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((isOpen) => !isOpen)}
            className={css(tabStyle, (open || adminActive) && tabActiveStyle)}
          >
            <SlidersIcon size={22} />
            管理
          </button>
        )}
      </nav>
    </div>
  )
}
