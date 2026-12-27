import {
  RSVP_STATUS_LABELS,
  isPresetTone,
  type CategoryPresetTone,
  type CategoryTone,
  type Division,
  type RsvpStatus,
} from '@edtc/shared'
import type { CSSProperties } from 'react'
import { token } from 'styled-system/tokens'
import { Badge, badgeStyle, type BadgeTone } from '~/components/ui/Badge'

const PRESET_COLORS: Record<CategoryPresetTone, string> = {
  accent: token.var('colors.accent'),
  cyan: token.var('colors.category.cyan'),
  success: token.var('colors.success'),
  warning: token.var('colors.warning'),
  danger: token.var('colors.danger'),
  pink: token.var('colors.category.pink'),
  purple: token.var('colors.category.purple'),
  neutral: token.var('colors.fg.subtle'),
}

/** 種類の色そのもの（色見本の丸に使う）。自由に選んだ色はそのまま */
export function getCategoryColor(tone: CategoryTone): string {
  return isPresetTone(tone) ? PRESET_COLORS[tone] : tone
}

/**
 * バッジ・カレンダー用の、薄い背景と濃い文字。どんな色を選ばれても文字が読めるよう、文字は明るさを抑える。
 * 色は管理者が自由に決めるので、クラスではなく style で渡す
 */
export function buildCategoryStyle(tone: CategoryTone): CSSProperties {
  const color = getCategoryColor(tone)
  return {
    background: `color-mix(in srgb, ${color} 14%, transparent)`,
    color: `oklch(from ${color} min(l, 0.5) c h)`,
  }
}

/** イベントの種類。表示名と色はAPIが返す（管理者がイベント設定で決める） */
export function CategoryBadge({ label, tone }: { label: string; tone: CategoryTone }) {
  return (
    <span className={badgeStyle()} style={buildCategoryStyle(tone)}>
      {label}
    </span>
  )
}

const RSVP_TONES: Record<RsvpStatus, BadgeTone> = {
  going: 'success',
  maybe: 'warning',
  declined: 'neutral',
}

/** 対象外のイベントは、回答していなくても「未回答」を出さない */
export function RsvpBadge({
  status,
  isTarget = true,
}: {
  status: RsvpStatus | null
  isTarget?: boolean
}) {
  if (status) return <Badge tone={RSVP_TONES[status]}>{RSVP_STATUS_LABELS[status]}</Badge>
  return isTarget ? <Badge tone="danger">未回答</Badge> : null
}

/** 対象を指定したイベントの印（全員向けなら何も出さない） */
export function TargetBadge({
  divisions,
  userCount,
}: {
  divisions: Division[]
  userCount: number
}) {
  if (divisions.length > 0)
    return (
      <Badge>
        {divisions.join('・')}
        {userCount > 0 && ' ほか'}向け
      </Badge>
    )
  return userCount > 0 ? <Badge>対象者限定</Badge> : null
}

/** 活動報告書に書いた役割（自由記述） */
export function RoleBadge({ role }: { role: string }) {
  return <Badge>{role}</Badge>
}
