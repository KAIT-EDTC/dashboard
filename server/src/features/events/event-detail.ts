import { asc, eq } from 'drizzle-orm'
import type { CategoryTone } from '@edtc/shared'
import { memberSummaryColumns, type Db } from '../../db'
import {
  eventAttachments,
  eventCategories,
  eventItems,
  eventParticipants,
  events,
  eventShiftMembers,
  eventShifts,
} from '../../db/schema'
import type { Session } from '../../env'
import { notFound } from '../../lib/errors'
import { canManage } from '../../middleware/auth'
import { buildReportSection } from '../reports/for-events'
import { sortDivisions } from './event-list'
import { findLightReportBlocker, listLightReports } from './light-reports'
import { findTargetMembers } from './targets'

/** イベント詳細のページに出す情報を、見ている人（session）に合わせてまとめる */
export async function loadEventDetail(db: Db, eventId: string, session: Session) {
  const { userId } = session
  const found = await findEventWithRelations(db, eventId)
  if (!found) throw notFound('イベントが見つかりません')
  const { targetDivisions, targetUsers, ...event } = found

  const [category, reportSection, lightReports] = await Promise.all([
    findCategoryDisplay(db, event.category),
    buildReportSection(db, event, event.reportMode === 'full', userId),
    listLightReports(db, event.id),
  ])

  // 対象の指定が無いイベントは、全員が対象
  const isForEveryone = targetDivisions.length === 0 && targetUsers.length === 0
  const targetMembers = isForEveryone ? [] : await findTargetMembers(db, event.id)
  const isTarget = isForEveryone || targetMembers.some((member) => member.id === userId)

  const answeredIds = event.participants.map((participant) => participant.userId)
  const pending = targetMembers.filter((member) => !answeredIds.includes(member.id))
  const myAnswer = event.participants.find((participant) => participant.userId === userId)

  return {
    event: {
      ...event,
      categoryLabel: category.label,
      categoryTone: category.tone,
      targetDivisions: sortDivisions(targetDivisions.map((target) => target.division)),
      targetUsers: targetUsers.map((target) => target.user),
    },
    canManage: canManage(session, event.createdBy),
    /** 自分が対象か（全員向けなら常に true） */
    isTarget,
    /** 対象者のうち、まだ出欠を回答していない人 */
    pending,
    /** 活動報告書・まとめ報告書（reports / myReport / canWriteReport / summary） */
    ...reportSection,
    /** 簡易報告書（承認なし。書いた人の名前付きで全員に見せる）と、自分が書けるか */
    lightReports,
    canWriteLightReport: findLightReportBlocker(event, myAnswer) === null,
  }
}

/** イベントを、対象・作成者・参加者・持ち物・添付ファイル・シフトと一緒に取得する */
function findEventWithRelations(db: Db, eventId: string) {
  return db.query.events.findFirst({
    where: eq(events.id, eventId),
    with: {
      targetDivisions: { columns: { division: true } },
      targetUsers: { with: { user: { columns: memberSummaryColumns } } },
      creator: { columns: memberSummaryColumns },
      participants: {
        with: { user: { columns: memberSummaryColumns } },
        orderBy: asc(eventParticipants.createdAt),
      },
      items: {
        with: { assignee: { columns: memberSummaryColumns } },
        orderBy: [asc(eventItems.kind), asc(eventItems.createdAt)],
      },
      attachments: {
        columns: {
          id: true,
          name: true,
          size: true,
          contentType: true,
          uploadedBy: true,
          createdAt: true,
        },
        orderBy: asc(eventAttachments.createdAt),
      },
      shifts: {
        with: {
          members: {
            columns: { userId: true },
            with: { user: { columns: memberSummaryColumns } },
            orderBy: asc(eventShiftMembers.createdAt),
          },
        },
        orderBy: [asc(eventShifts.startsAt), asc(eventShifts.endsAt), asc(eventShifts.label)],
      },
    },
  })
}

/** イベントの種類の表示名と色。種類が消されていたら、名前は id をそのまま、色は灰色（neutral）にする */
async function findCategoryDisplay(
  db: Db,
  categoryId: string,
): Promise<{ label: string; tone: CategoryTone }> {
  const category = await db
    .select({
      label: eventCategories.label,
      tone: eventCategories.tone,
    })
    .from(eventCategories)
    .where(eq(eventCategories.id, categoryId))
    .get()
  return category ?? { label: categoryId, tone: 'neutral' }
}
