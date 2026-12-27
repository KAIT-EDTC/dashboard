import type { ReactNode } from 'react'
import { Link, NavLink } from 'react-router'
import { css } from 'styled-system/css'
import { Avatar } from '../ui/Avatar'
import { Badge } from '../ui/Badge'
import { Button } from '../ui/Button'
import { LogOutIcon } from '../ui/Icons'
import { Logo } from './Logo'
import { MobileTabBar } from './MobileTabBar'
import {
  ADMIN_NAV_ITEMS,
  NAV_ITEMS,
  adminHeadingStyle,
  navLinkActiveStyle,
  navLinkStyle,
} from './navigation'

type ShellUser = {
  id: string
  discordUsername: string
  discordAvatar: string | null
  lastName: string
  firstName: string
  role: 'member' | 'admin'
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
