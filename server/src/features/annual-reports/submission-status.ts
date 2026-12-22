import { asc } from 'drizzle-orm'
import {
  ANNUAL_REPORT_FIRST_YEAR,
  getLatestOpenAnnualReportYear,
  writesAnnualReport,
} from '@edtc/shared'
import { memberSummaryColumns, type Db } from '../../db'
import { annualReports, users } from '../../db/schema'
import { buildYearInfo, getJoinedDate } from './year'

type StatusMember = Awaited<ReturnType<typeof listMembersWithJoinedAt>>[number]
type StatusReport = Awaited<ReturnType<typeof listReportStatuses>>[number]

/** 提出状況の画面に出す内容を作る。年度ごとに、書く人全員の状態を返す（報告書の本文は返さない） */
export async function getAnnualSubmissionStatus(db: Db, viewerId: string) {
  const [members, reports] = await Promise.all([
    listMembersWithJoinedAt(db),
    listReportStatuses(db),
  ])
  return listStatusYears(reports).map((fiscalYear) =>
    buildYearStatus(fiscalYear, members, reports, viewerId),
  )
}

/** メンバー全員と、登録した日時を、五十音順に取得する */
function listMembersWithJoinedAt(db: Db) {
  return db.query.users.findMany({
    columns: {
      ...memberSummaryColumns,
      createdAt: true,
    },
    orderBy: [asc(users.lastNameKana), asc(users.firstNameKana)],
  })
}

/** すべての年間報告書の状態を取得する（本文は取らない） */
function listReportStatuses(db: Db) {
  return db
    .select({
      id: annualReports.id,
      fiscalYear: annualReports.fiscalYear,
      authorId: annualReports.authorId,
      status: annualReports.status,
      submittedAt: annualReports.submittedAt,
    })
    .from(annualReports)
}

/** 提出状況に出す年度（新しい順）。これまでに出し始めたすべての年度と、報告書がある年度 */
function listStatusYears(reports: StatusReport[]): number[] {
  const latestYear = getLatestOpenAnnualReportYear()
  // まだ出し始めていない年度は、報告書があっても出さない
  const writtenYears = reports
    .map((report) => report.fiscalYear)
    .filter((year) => year <= latestYear)

  // 同じ年度が重なるので Set で 1 つにまとめる
  const years = new Set(writtenYears)
  for (let year = latestYear; year >= ANNUAL_REPORT_FIRST_YEAR; year--) years.add(year)
  return [...years].sort((a, b) => b - a)
}

/**
 * 1 つの年度の、書く人全員の提出状況を作る。
 * 書く人は、その年度の期限までに入部していた人と、その年度の報告書がある人
 */
function buildYearStatus(
  fiscalYear: number,
  members: StatusMember[],
  reports: StatusReport[],
  viewerId: string,
) {
  const reportsOfYear = reports.filter((report) => report.fiscalYear === fiscalYear)
  const writers = members.filter((member) => {
    const hasReport = reportsOfYear.some((report) => report.authorId === member.id)
    return hasReport || writesAnnualReport(getJoinedDate(member.createdAt), fiscalYear)
  })

  const memberStatuses = writers.map(({ createdAt: _, ...user }) => {
    const report = reportsOfYear.find(({ authorId }) => authorId === user.id)
    // 下書きは未提出として扱う
    const submittedReport = report?.status === 'draft' ? undefined : report
    // 開けるのは承認済みと自分の報告書だけ
    const canOpen = report?.status === 'approved' || report?.authorId === viewerId
    return {
      user,
      status: submittedReport?.status ?? null,
      submittedAt: submittedReport?.submittedAt ?? null,
      reportId: report && canOpen ? report.id : null,
    }
  })
  return { ...buildYearInfo(fiscalYear), members: memberStatuses }
}
