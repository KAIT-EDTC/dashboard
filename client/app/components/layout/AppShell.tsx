import { type ReactNode, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router'
import { css } from 'styled-system/css'
import { Avatar } from '../ui/Avatar'
import { Badge } from '../ui/Badge'
import { Button } from '../ui/Button'
import {
  BellIcon,
  CalendarIcon,
  FileTextIcon,
  HomeIcon,
  ListIcon,
  LogOutIcon,
  PenIcon,
  SlidersIcon,
  UserIcon,
  UsersIcon,
} from '../ui/Icons'
import { Logo } from './Logo'

const NAV_ITEMS = [
  { to: '/', label: 'ホーム', icon: HomeIcon, end: true },
  { to: '/events', label: 'イベント', icon: CalendarIcon, end: false },
  { to: '/reports', label: '報告書', icon: FileTextIcon, end: false },
  { to: '/blog', label: 'ブログ', icon: PenIcon, end: false },
  { to: '/members', label: 'メンバー', icon: UsersIcon, end: false },
]
const ADMIN_NAV_ITEMS = [
  { to: '/admin/users', label: 'ユーザー管理', icon: UserIcon, end: false },
  { to: '/admin/notifications', label: '通知設定', icon: BellIcon, end: false },
  { to: '/admin/event-settings', label: 'イベント設定', icon: ListIcon, end: false },
]

type ShellUser = {
  id: string
  discordUsername: string
  discordAvatar: string | null
  lastName: string
  firstName: string
  role: 'member' | 'admin'
}

const navLinkStyle = css.raw({
  display: 'flex',
  alignItems: 'center',
  gap: 'sm',
  px: 'md',
  py: 'sm',
  flexShrink: 0,
  borderRadius: 'md',
  fontSize: 'sm',
  fontWeight: '500',
  color: 'fg.muted',
  _hover: { bg: 'surface.hover', color: 'fg' },
})
const navLinkActiveStyle = css.raw({
  bg: 'surface.selected',
  color: 'accent.fg',
  fontWeight: '600',
  _hover: { bg: 'surface.selected', color: 'accent.fg' },
})

/** 管理者だけが開けるメニューの見出し */
const adminHeadingStyle = css({
  px: 'md',
  pt: 'sm',
  pb: 'xs',
  fontSize: 'xs',
  fontWeight: '600',
  color: 'fg.subtle',
})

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
function MobileTabBar({ isAdmin }: { isAdmin: boolean }) {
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

/**
 * ログイン後の画面の枠（ヘッダー・ナビゲーション・本文）。
 * スマホ幅では、ページそのものをスクロールさせる。画面を固定して中の枠だけをスクロールさせると、
 * iPhone の Safari が指の動きを枠ではなくページに渡してしまい、スクロールできないことがある。
 * PC では画面を固定し、本文の枠だけをスクロールさせる
 */
export function AppShell({
  user,
  onLogout,
  children,
}: {
  user: ShellUser
  onLogout: () => void
  children: ReactNode
}) {
  return (
    <div
      className={css({
        display: 'flex',
        flexDirection: 'column',
        minH: { base: '100dvh', md: 'auto' },
        md: { position: 'fixed', inset: 0, overflow: 'hidden' },
      })}
    >
      <header
        className={css({
          // スマホ幅では、スクロールしても画面の上に残す
          position: { base: 'sticky', md: 'static' },
          top: 0,
          zIndex: 20,
          h: '56px',
          px: { base: 'md', md: 'lg' },
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 'md',
          bg: 'surface',
          shadow: 'header',
          flexShrink: 0,
        })}
      >
        <Link to="/" className={css({ display: 'flex', minW: 0 })}>
          <Logo />
        </Link>
        <div className={css({ display: 'flex', alignItems: 'center', gap: 'sm', flexShrink: 0 })}>
          <Link
            to={`/members/${user.id}`}
            className={css({
              display: 'flex',
              alignItems: 'center',
              gap: 'sm',
              color: 'fg',
              _hover: { color: 'fg' },
            })}
          >
            <Avatar user={user} size={30} />
            <span
              className={css({
                display: { base: 'none', sm: 'inline' },
                fontSize: 'sm',
                fontWeight: '600',
              })}
            >
              {user.lastName} {user.firstName}
            </span>
            {user.role === 'admin' && (
              // スマホ幅ではロゴが折り返さないよう隠す（ホームやプロフィールには出る）
              <span className={css({ display: { base: 'none', sm: 'inline-flex' } })}>
                <Badge tone="accent">管理者</Badge>
              </span>
            )}
          </Link>
          <Button variant="ghost" size="sm" onClick={onLogout} aria-label="ログアウト">
            <LogOutIcon size={16} />
            <span className={css({ display: { base: 'none', md: 'inline' } })}>ログアウト</span>
          </Button>
        </div>
      </header>

      <main className={css({ flex: 1, display: 'flex', p: { base: 'sm', md: 'lg' }, minH: 0 })}>
        <div
          className={css({
            flex: 1,
            display: 'flex',
            flexDirection: { base: 'column', md: 'row' },
            bg: 'surface',
            borderRadius: '2xl',
            shadow: 'island',
            overflow: 'hidden',
          })}
        >
          <nav
            aria-label="メインメニュー"
            className={css({
              display: { base: 'none', md: 'flex' },
              flexDirection: 'column',
              gap: 'xs',
              p: 'sm',
              pt: 'md',
              w: '220px',
              flexShrink: 0,
              bg: 'sidebar',
              borderRightWidth: '1px',
            })}
          >
            {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) => css(navLinkStyle, isActive && navLinkActiveStyle)}
              >
                <Icon size={18} />
                {label}
              </NavLink>
            ))}
            {user.role === 'admin' && (
              <>
                <div className={css({ mt: 'sm', borderTopWidth: '1px' })} />
                <p className={adminHeadingStyle}>管理者メニュー</p>
                {ADMIN_NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
                  <NavLink
                    key={to}
                    to={to}
                    end={end}
                    className={({ isActive }) => css(navLinkStyle, isActive && navLinkActiveStyle)}
                  >
                    <Icon size={18} />
                    {label}
                  </NavLink>
                ))}
              </>
            )}
          </nav>
          <div
            className={css({
              flex: 1,
              minW: 0,
              overflowY: { md: 'auto' },
              p: { base: 'md', md: '2xl' },
              // スマホ幅では、いちばん下の内容が下部タブバーに隠れないように空ける
              pb: { base: '96px', md: '2xl' },
            })}
          >
            {children}
          </div>
        </div>
      </main>
      <MobileTabBar isAdmin={user.role === 'admin'} />
    </div>
  )
}
