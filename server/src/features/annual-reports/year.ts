import { getAnnualReportDeadline, getAnnualReportOpenDate, getTodayInJst } from '@edtc/shared'

/** 年度と、その提出期限・出し始める日 */
export function buildYearInfo(fiscalYear: number) {
  return {
    fiscalYear,
    deadline: getAnnualReportDeadline(fiscalYear),
    opensOn: getAnnualReportOpenDate(fiscalYear),
  }
}

/** 入部した（ダッシュボードに登録した）日。日本時間の日付にする */
export function getJoinedDate(createdAt: string): string {
  return getTodayInJst(new Date(createdAt))
}
