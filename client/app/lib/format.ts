/** Date の getDay() の値（0 が日曜）で引く */
export const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土']

/** 「2026-10-10」か「2026-10-10T13:00」を、年月日・曜日・時刻に分ける */
function parseDate(value: string) {
  const [date, time] = value.split('T')
  const [year, month, day] = date.split('-').map(Number)
  return { year, month, day, time, weekday: WEEKDAYS[new Date(year, month - 1, day).getDay()] }
}

/** 2026-10-10 → 10/10(土)。今年でなければ年も付ける */
export function formatDate(value: string, { withYear }: { withYear?: boolean } = {}): string {
  const { year, month, day, weekday } = parseDate(value)
  const showYear = withYear ?? year !== new Date().getFullYear()
  const yearText = showYear ? `${year}/` : ''
  return `${yearText}${month}/${day}(${weekday})`
}

/** 2026-10-10T13:00 → 10/10(土) 13:00 */
export function formatDateTime(value: string, options?: { withYear?: boolean }): string {
  const { time } = parseDate(value)
  const date = formatDate(value, options)
  return time ? `${date} ${time}` : date
}

/** 開始〜終了。同じ日なら終了は時刻だけ */
export function formatRange(startsAt: string, endsAt: string | null): string {
  if (!endsAt) return formatDateTime(startsAt)
  const sameDay = startsAt.slice(0, 10) === endsAt.slice(0, 10)
  const endText = sameDay ? endsAt.slice(11) : formatDateTime(endsAt)
  return `${formatDateTime(startsAt)} 〜 ${endText}`
}

/** ISO8601 (UTC) → 2026/10/10 13:00（ローカル時刻） */
export function formatTimestamp(iso: string): string {
  return new Date(iso).toLocaleString('ja-JP', { dateStyle: 'medium', timeStyle: 'short' })
}

/** バイト数 → 1.2 MB のような表記 */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export const formatYen = (value: number) => `${value.toLocaleString('ja-JP')}円`

type NamedMember = { lastName: string; firstName: string; nickname?: string }

export function formatFullName(member: NamedMember): string {
  return `${member.lastName} ${member.firstName}`
}

/** 呼び名があれば「山田 太郎（たろう）」 */
export function formatDisplayName(member: NamedMember): string {
  const fullName = formatFullName(member)
  return member.nickname ? `${fullName}（${member.nickname}）` : fullName
}
