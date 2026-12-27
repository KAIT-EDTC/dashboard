import { getFiscalYear, getTodayInJst } from './date'

/**
 * 年間報告書（KAIT EDTC 年間振り返り の Word 様式）。年度ごとに1人1枚。
 * 学部学科・学籍番号・氏名はプロフィールから自動で入り、本人は所属部署と3つの振り返りを書く。
 * 承認の流れ（部署長以外は所属部署の部署長、部署長は選んだ承認者）と範囲コメントは活動報告書と同じ
 */
export const ANNUAL_REPORT_LABEL = '年間報告書'

/** 本人が書く文章の項目（様式の順） */
export const ANNUAL_REPORT_FIELDS = ['activities', 'learnings', 'outlook'] as const
export type AnnualReportField = (typeof ANNUAL_REPORT_FIELDS)[number]
export const ANNUAL_REPORT_FIELD_LABELS: Record<AnnualReportField, string> = {
  activities: '活動内容',
  learnings: '学び・技術',
  outlook: '今後の展望',
}
/** 様式の設問 */
export const ANNUAL_REPORT_FIELD_PROMPTS: Record<AnnualReportField, string> = {
  activities: 'EDTCで活動した内容や部署での仕事について記入してください。',
  learnings: '活動する中で得た学びや技術を記入してください。',
  outlook: '今後の展望や身に着けたい技術について記入してください。',
}

/** それぞれの項目の文字数 */
export const ANNUAL_REPORT_LIMITS = { min: 200, max: 500 } as const

/** 年度の提出期限（翌年の1月15日。日本時間でこの日のうちなら期限内）。期限を過ぎても提出はできる */
export function getAnnualReportDeadline(fiscalYear: number): string {
  return `${fiscalYear + 1}-01-15`
}

/** 年間報告書をホームなどに出し始める日（その年の11月の第2金曜日） */
export function getAnnualReportOpenDate(fiscalYear: number): string {
  // 11月1日の曜日（0: 日曜）から、最初の金曜日を求めて1週足す
  const weekday = new Date(Date.UTC(fiscalYear, 10, 1)).getUTCDay()
  const FRIDAY = 5
  const daysUntilFriday = (FRIDAY - weekday + 7) % 7
  const firstFriday = 1 + daysUntilFriday
  const secondFriday = firstFriday + 7
  return `${fiscalYear}-11-${String(secondFriday).padStart(2, '0')}`
}

/** いま書く年度（4月始まりの今年度） */
export const getCurrentAnnualReportYear = (now: Date = new Date()) => getFiscalYear(now)

/** 年間報告書を始めた年度（これより前の年度は書かない） */
export const ANNUAL_REPORT_FIRST_YEAR = 2026

/** 出し始めた年度のうち、いちばん新しいもの（4月〜11月の第2金曜日の前日は去年度） */
export function getLatestOpenAnnualReportYear(now: Date = new Date()): number {
  const year = getFiscalYear(now)
  return getTodayInJst(now) >= getAnnualReportOpenDate(year) ? year : year - 1
}

/**
 * その年度の年間報告書を書く人か。その年度のうち（3月31日まで）に入部していれば書く（期限を過ぎてから入部しても書ける）。
 * joinedOn は入部（ダッシュボードに登録）した日（日本時間の YYYY-MM-DD）
 */
export function writesAnnualReport(joinedOn: string, fiscalYear: number): boolean {
  return fiscalYear >= ANNUAL_REPORT_FIRST_YEAR && getFiscalYear(joinedOn) <= fiscalYear
}

/** その人が書く年度（新しい順）。出し始めた年度のうち、writesAnnualReport にあてはまるもの */
export function listAnnualReportYears(joinedOn: string, now: Date = new Date()): number[] {
  const years: number[] = []
  for (let year = getLatestOpenAnnualReportYear(now); year >= ANNUAL_REPORT_FIRST_YEAR; year--) {
    if (writesAnnualReport(joinedOn, year)) years.push(year)
  }
  return years
}

/** 期限を過ぎたか */
export function isPastAnnualReportDeadline(fiscalYear: number, now: Date = new Date()): boolean {
  return getTodayInJst(now) > getAnnualReportDeadline(fiscalYear)
}
