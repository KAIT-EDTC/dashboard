import { and, asc, eq, isNotNull, ne, or } from 'drizzle-orm'
import {
  canApproveStep,
  isOfficer,
  listPositionLabels,
  type ApprovalStep,
  type Division,
} from '@edtc/shared'
import { memberSummaryColumns, type Db } from '../../db'
import { activityReports, eventParticipants, events, userDivisions, users } from '../../db/schema'

/** 報告書の対象: 参加と回答した人か、当日出席した人 */
export const isTargetParticipant = or(
  eq(eventParticipants.status, 'going'),
  eq(eventParticipants.attended, true),
)

/** isTargetParticipant と同じ条件を、読み込んだ参加者に当てはめる */
export const isReportTarget = (
  participant: Pick<typeof eventParticipants.$inferSelect, 'status' | 'attended'>,
) => participant.status === 'going' || participant.attended

/** イベント詳細に載せる承認済みの報告書（伝言事項は連絡事項として表示する） */
export function listApprovedReports(db: Db, eventId: string) {
  return db.query.activityReports.findMany({
    columns: {
      id: true,
      authorId: true,
      division: true,
      role: true,
      content: true,
      rating: true,
      notes: true,
      approvedAt: true,
    },
    with: { author: { columns: memberSummaryColumns } },
    where: and(
      eq(activityReports.eventId, eventId),
      eq(activityReports.kind, 'activity'),
      eq(activityReports.status, 'approved'),
    ),
    orderBy: asc(activityReports.submittedAt),
  })
}

/** イベント詳細の「報告書を書く／見る」ボタン用 */
export function findMyReport(db: Db, eventId: string, userId: string) {
  return db
    .select({
      id: activityReports.id,
      status: activityReports.status,
    })
    .from(activityReports)
    .where(
      and(
        eq(activityReports.eventId, eventId),
        eq(activityReports.authorId, userId),
        eq(activityReports.kind, 'activity'),
      ),
    )
    .get()
}

// --- まとめ報告書 -------------------------------------------------------------

/** イベントのまとめ報告書（なければ undefined） */
export function findSummaryReport(db: Db, eventId: string) {
  return db
    .select({
      id: activityReports.id,
      authorId: activityReports.authorId,
      status: activityReports.status,
      approvalSteps: activityReports.approvalSteps,
      currentStep: activityReports.currentStep,
    })
    .from(activityReports)
    .where(and(eq(activityReports.eventId, eventId), eq(activityReports.kind, 'summary')))
    .get()
}

/**
 * まとめ報告書に載せる参加者と、それぞれの活動報告書（下書きは未提出として扱う）。
 * 並びは参加を回答した順
 */
export async function listSummaryMembers(db: Db, eventId: string) {
  const [participants, reports] = await Promise.all([
    // 参加した人
    db.query.eventParticipants.findMany({
      columns: { userId: true },
      with: {
        user: {
          columns: {
            ...memberSummaryColumns,
            lastNameKana: true,
            firstNameKana: true,
            studentId: true,
          },
        },
      },
      where: and(eq(eventParticipants.eventId, eventId), isTargetParticipant),
      orderBy: asc(eventParticipants.createdAt),
    }),
    // 参加した人が書いた活動報告書
    db
      .select({
        id: activityReports.id,
        authorId: activityReports.authorId,
        status: activityReports.status,
        role: activityReports.role,
        rating: activityReports.rating,
        reflection: activityReports.reflection,
      })
      .from(activityReports)
      .where(and(eq(activityReports.eventId, eventId), eq(activityReports.kind, 'activity'))),
  ])
  const submittedReports = reports.filter((report) => report.status !== 'draft')
  return participants.map((participant) => {
    const report = submittedReports.find(({ authorId }) => authorId === participant.userId)
    return { user: participant.user, report: report ?? null }
  })
}
/** listSummaryMembers が返す一覧の 1 人分 */
export type SummaryMember = Awaited<ReturnType<typeof listSummaryMembers>>[number]

/**
 * 提出済み（承認待ち・承認済み）の活動報告書の数と、提出が必要な人数。
 * まとめ報告書の担当者は活動報告書を書かなくてよいので数えない
 */
export function countSubmissions(members: SummaryMember[], writerId: string | null) {
  const reportWriters = members.filter((member) => member.user.id !== writerId)
  const submittedMembers = reportWriters.filter(({ report }) => {
    return report?.status === 'submitted' || report?.status === 'approved'
  })
  return { submitted: submittedMembers.length, total: reportWriters.length }
}

/** その段階を承認できるメンバー（DMの送り先） */
export async function listApproverIds(
  db: Db,
  step: ApprovalStep,
  report: { division: Division | null; approverId: string | null; authorId: string },
): Promise<string[]> {
  if (step === 'designated') return report.approverId ? [report.approverId] : []
  const leaders = await listOtherLeaders(db, report.authorId)
  return leaders.filter((user) => canApproveStep(user, step, report)).map((user) => user.id)
}

/** 役職者（部署長・本部長・代表）。自分以外 */
function listOtherLeaders(db: Db, userId: string) {
  return db
    .select({
      id: users.id,
      discordUsername: users.discordUsername,
      discordAvatar: users.discordAvatar,
      lastName: users.lastName,
      firstName: users.firstName,
      nickname: users.nickname,
      headOf: users.headOf,
      officer: users.officer,
    })
    .from(users)
    .where(and(ne(users.id, userId), or(isNotNull(users.officer), ne(users.headOf, []))))
}

/** 部署長が報告書の承認者として選べる人（自分以外の本部長・代表） */
export async function listApproverCandidates(db: Db, userId: string) {
  const leaders = await listOtherLeaders(db, userId)
  return leaders
    .filter(isOfficer)
    .map(({ headOf, officer, ...member }) => ({
      ...member,
      positions: listPositionLabels({ headOf, officer }),
    }))
    .sort((a, b) => a.positions.join().localeCompare(b.positions.join(), 'ja'))
}

/** 報告書の作成ページで最初から選んでおく部署。所属が 1 つだけならその部署、2 つ以上なら自分で選ぶので null */
export async function findDefaultDivision(db: Db, userId: string): Promise<Division | null> {
  const divisions = await db
    .select({ division: userDivisions.division })
    .from(userDivisions)
    .where(eq(userDivisions.userId, userId))
  return divisions.length === 1 ? divisions[0].division : null
}

/** 報告書の作成ページに出すイベントの情報 */
export function findEventInfo(db: Db, eventId: string) {
  return db
    .select({
      id: events.id,
      title: events.title,
      startsAt: events.startsAt,
      endsAt: events.endsAt,
      location: events.location,
    })
    .from(events)
    .where(eq(events.id, eventId))
    .get()
}
