import { css } from 'styled-system/css'
import {
  BellIcon,
  CalendarIcon,
  FileTextIcon,
  HomeIcon,
  ListIcon,
  PenIcon,
  UserIcon,
  UsersIcon,
} from '../ui/Icons'

export const NAV_ITEMS = [
  { to: '/', label: 'ホーム', icon: HomeIcon, end: true },
  { to: '/events', label: 'イベント', icon: CalendarIcon, end: false },
  { to: '/reports', label: '報告書', icon: FileTextIcon, end: false },
  { to: '/blog', label: 'ブログ', icon: PenIcon, end: false },
  { to: '/members', label: 'メンバー', icon: UsersIcon, end: false },
]
export const ADMIN_NAV_ITEMS = [
  { to: '/admin/users', label: 'ユーザー管理', icon: UserIcon, end: false },
  { to: '/admin/notifications', label: '通知設定', icon: BellIcon, end: false },
  { to: '/admin/event-settings', label: 'イベント設定', icon: ListIcon, end: false },
]

export const navLinkStyle = css.raw({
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
export const navLinkActiveStyle = css.raw({
  bg: 'surface.selected',
  color: 'accent.fg',
  fontWeight: '600',
  _hover: { bg: 'surface.selected', color: 'accent.fg' },
})

/** 管理者だけが開けるメニューの見出し */
export const adminHeadingStyle = css({
  px: 'md',
  pt: 'sm',
  pb: 'xs',
  fontSize: 'xs',
  fontWeight: '600',
  color: 'fg.subtle',
})
