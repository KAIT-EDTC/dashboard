import { and, asc, desc, eq, inArray, lte } from 'drizzle-orm'
import { getNowInJst, SUBMISSION_STATUS_EVENT_LIMIT } from '@edtc/shared'
import { memberSummaryColumns, type Db } from '../../db'
import { activityReports, eventParticipants, events } from '../../db/schema'
import { isTargetParticipant } from './queries'
import { pickSummaryWriter } from './summary-writer'

type RecentEvent = Awaited<ReturnType<typeof findRecentEvents>>[number]
type Participant = Awaited<ReturnType<typeof findParticipants>>[number]
type Report = Awaited<ReturnType<typeof findReports>>[number]

/**
 * 提出状況の画面に出す内容を作る。
 * 始まったイベントごとに、参加者全員の活動報告書とまとめ報告書の状態を返す（報告書の本文は返さない）
 */
export async function getSubmissionStatus(db: Db, viewerId: string) {
  const recentEvents = await findRecentEvents(db)
  if (recentEvents.length === 0) return []

  const eventIds = recentEvents.map((event) => event.id)
  const [participants, reports] = await Promise.all([
    findParticipants(db, eventIds),
    findReports(db, eventIds),
  ])

  return recentEvents.map((event) => {
    const participantsOfEvent = participants.filter(
      (participant) => participant.eventId === event.id,
    )
    const reportsOfEvent = reports.filter((report) => report.eventId === event.id)
    return buildEventStatus(event, participantsOfEvent, reportsOfEvent, viewerId)
  })
}

/** すでに始まっていて、報告書を書くことになっているイベントを新しい順に取得する */
function findRecentEvents(db: Db) {
  return db
    .select({
      id: events.id,
      title: events.title,
      startsAt: events.startsAt,
      endsAt: events.endsAt,
      summaryWriterId: events.summaryWriterId,
    })
    .from(events)
    .where(and(lte(events.startsAt, getNowInJst()), eq(events.reportMode, 'full')))
    .orderBy(desc(events.startsAt))
    .limit(SUBMISSION_STATUS_EVENT_LIMIT)
}

/** イベントに参加した人（参加と回答したか、当日出席した人）を、回答した順に取得する */
function findParticipants(db: Db, eventIds: string[]) {
  return db.query.eventParticipants.findMany({
    columns: {
      eventId: true,
      userId: true,
    },
    with: { user: { columns: memberSummaryColumns } },
    where: and(inArray(eventParticipants.eventId, eventIds), isTargetParticipant),
    orderBy: asc(eventParticipants.createdAt),
  })
}

/** イベントの活動報告書とまとめ報告書を、下書きも含めて取得する */
function findReports(db: Db, eventIds: string[]) {
  return db
    .select({
      id: activityReports.id,
      kind: activityReports.kind,
      eventId: activityReports.eventId,
      authorId: activityReports.authorId,
      status: activityReports.status,
      role: activityReports.role,
    })
    .from(activityReports)
    .where(inArray(activityReports.eventId, eventIds))
}

/** イベント 1 つ分の提出状況を組み立てる */
function buildEventStatus(
  event: RecentEvent,
  participants: Participant[],
  reports: Report[],
  viewerId: string,
) {
  const { summaryWriterId: assignedWriterId, ...eventInfo } = event

  // まとめ報告書は、書き始めた人がいればその人、いなければ指名された人が担当者になる
  const summaryReport = reports.find((report) => report.kind === 'summary')
  const summaryWriterId = pickSummaryWriter({
    summaryAuthorId: summaryReport?.authorId,
    designatedId: assignedWriterId,
  })
  const summaryWriter = participants.find((participant) => participant.userId === summaryWriterId)

  const members = participants.map((participant) => {
    const activityReport = reports.find(
      (report) => report.kind === 'activity' && report.authorId === participant.userId,
    )
    return {
      user: participant.user,
      role: isSubmitted(activityReport) ? activityReport.role : '',
      ...toVisibleReport(activityReport, viewerId),
      /** まとめ報告書の担当者（活動報告書は書かなくてよい） */
      isSummaryWriter: participant.userId === summaryWriterId,
    }
  })

  return {
    ...eventInfo,
    members,
    summary: {
      writer: summaryWriter?.user ?? null,
      ...toVisibleReport(summaryReport, viewerId),
    },
  }
}

/** 下書きではない報告書か。下書きは画面では「未提出」として扱う */
function isSubmitted(report: Report | undefined): report is Report {
  return report !== undefined && report.status !== 'draft'
}

/** 画面に出してよい状態と ID。ID を渡す（開ける）のは、承認済みか自分の報告書だけ */
function toVisibleReport(report: Report | undefined, viewerId: string) {
  const canOpen = report?.status === 'approved' || report?.authorId === viewerId
  return {
    status: isSubmitted(report) ? report.status : null,
    reportId: report && canOpen ? report.id : null,
  }
}
