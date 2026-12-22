/** イベントの種類のID。管理者が「種類・種別の管理」で増減するので、固定の一覧は持たない */
export type EventCategory = string

/** 種類の色の見本（バッジ・カレンダーで使う）。並びはイベント設定の色見本の順 */
export const CATEGORY_TONES = [
  'accent',
  'cyan',
  'success',
  'warning',
  'danger',
  'pink',
  'purple',
  'neutral',
] as const
export type CategoryPresetTone = (typeof CATEGORY_TONES)[number]
/** 見本の名前か、自由に選んだ色（`#rrggbb`） */
export type CategoryTone = CategoryPresetTone | `#${string}`
export const CATEGORY_CUSTOM_TONE_PATTERN = /^#[0-9a-f]{6}$/
export const isPresetTone = (tone: CategoryTone): tone is CategoryPresetTone =>
  (CATEGORY_TONES as readonly string[]).includes(tone)
export const CATEGORY_TONE_LABELS: Record<CategoryPresetTone, string> = {
  accent: '青',
  cyan: '水色',
  success: '緑',
  warning: '黄',
  danger: '赤',
  pink: '桃',
  purple: '紫',
  neutral: '灰',
}

/**
 * イベントで書く報告書。none: 書かない / light: 簡易報告書（参加者の事後報告だけ・承認なし）/ full: 活動報告書とまとめ報告書（承認あり）。
 * 報告書と簡易報告書はどちらか一方
 */
export const EVENT_REPORT_MODES = ['full', 'light', 'none'] as const
export type EventReportMode = (typeof EVENT_REPORT_MODES)[number]
export const EVENT_REPORT_MODE_LABELS: Record<EventReportMode, string> = {
  full: '報告書',
  light: '簡易報告書',
  none: 'なし',
}

export const RSVP_STATUSES = ['going', 'maybe', 'declined'] as const
export type RsvpStatus = (typeof RSVP_STATUSES)[number]
export const RSVP_STATUS_LABELS: Record<RsvpStatus, string> = {
  going: '参加',
  maybe: '未定',
  declined: '不参加',
}

/** イベント一覧の「自分の出欠」での絞り込み。未回答は自分が対象で出欠をまだ出していないもの */
export const MY_RSVP_FILTERS = ['target', 'unanswered', 'going'] as const
export type MyRsvpFilter = (typeof MY_RSVP_FILTERS)[number]
export const MY_RSVP_FILTER_LABELS: Record<MyRsvpFilter, string> = {
  target: '自分が対象',
  unanswered: '未回答',
  going: '参加する',
}

/** personal: 参加者全員がそれぞれ持ってくるもの / shared: 誰か1人が持ってくるもの（担当者を決める。未定なら募集） */
export const ITEM_KINDS = ['personal', 'shared'] as const
export type ItemKind = (typeof ITEM_KINDS)[number]

/** 2つの時間帯が重なるか（`YYYY-MM-DDTHH:mm` の文字列比較。終わりと始まりが同じ時刻なら重ならない） */
export const isOverlapping = (
  first: { startsAt: string; endsAt: string },
  second: { startsAt: string; endsAt: string },
) => first.startsAt < second.endsAt && second.startsAt < first.endsAt

/** シフトの時間帯で選べる時刻（時）。終了は 24 まで */
export const SHIFT_HOUR_MIN = 0
export const SHIFT_HOUR_MAX = 24
/** シフトを組める日数の上限（イベントの開始日から終了日まで） */
export const SHIFT_DAYS_MAX = 7

const padToTwoDigits = (value: number) => String(value).padStart(2, '0')

/** 時（9）→ 09:00。24 は 24:00 と書く */
export const formatHour = (hour: number) => `${padToTwoDigits(hour)}:00`

/** 日付と時から日時を作る（`YYYY-MM-DDTHH:00`）。シフトに出られない1時間は、その始まりをこの形で保存する */
export const toHourStart = (day: string, hour: number) => `${day}T${padToTwoDigits(hour)}:00`

/** toHourStart と同じだが、24時は翌日の0時にする（文字列比較で前後が分かるように）。シフトの終わりに使う */
export function toDateTime(day: string, hour: number): string {
  if (hour < 24) return toHourStart(day, hour)
  const next = new Date(`${day}T00:00:00Z`)
  next.setUTCDate(next.getUTCDate() + 1)
  return `${next.toISOString().slice(0, 10)}T00:00`
}

/** シフトを組む日（イベントの開始日〜終了日。終了日が無ければ開始日だけ）。多すぎる分は切る */
export function listShiftDays(event: { startsAt: string; endsAt: string | null }): string[] {
  const first = event.startsAt.slice(0, 10)
  const last = (event.endsAt ?? event.startsAt).slice(0, 10)
  const days: string[] = []

  // 開始日から1日ずつ進める。文字列のまま計算するため、UTC として扱う（時差の計算は入らない）
  const date = new Date(`${first}T00:00:00Z`)
  while (days.length < SHIFT_DAYS_MAX) {
    const day = date.toISOString().slice(0, 10)
    if (day > last) break
    days.push(day)
    date.setUTCDate(date.getUTCDate() + 1)
  }
  return days
}

/** シフトの時間帯を1時間ごとに区切った、それぞれの始まり（`YYYY-MM-DDTHH:00`）。出られない時間はこの中から選ぶ */
export function listShiftHours(range: { startsAt: string; endsAt: string }): string[] {
  const hours: string[] = []

  // 始まりの時刻から1時間ずつ進める。listShiftDays と同じく UTC として扱う
  const date = new Date(`${range.startsAt.slice(0, 13)}:00:00Z`)
  while (hours.length < SHIFT_DAYS_MAX * 24) {
    const hour = date.toISOString().slice(0, 16)
    if (hour >= range.endsAt) break
    hours.push(hour)
    date.setUTCHours(date.getUTCHours() + 1)
  }
  return hours
}

/** イベントに添付できるファイルの上限（1ファイルあたりのバイト数と、1イベントあたりの個数） */
export const ATTACHMENT_MAX_BYTES = 10 * 1024 * 1024
export const ATTACHMENT_MAX_COUNT = 10
