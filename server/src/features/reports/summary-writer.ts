import { and, eq, inArray, isNull, not, or, sql, type SQL } from 'drizzle-orm'
import { Hono } from 'hono'
import { summaryWriterSchema } from '@edtc/shared'
import { createDb, type Db } from '../../db'
import { activityReports, eventParticipants, events } from '../../db/schema'
import type { AppEnv } from '../../env'
import { badRequest, conflict, notFound } from '../../lib/errors'
import { validate } from '../../lib/validator'
import { assertCanManage } from '../../middleware/auth'
import { eventHasLecturer, rulesOf } from '../events/category-rules'
import { isTargetParticipant, summaryReportOf } from './queries'

/**
 * まとめ報告書の担当者の決め方。担当者に関わる判定と更新はこのファイルにまとめる。
 *
 * 1. 書き始めた（まとめ報告書がある）なら、書いている人
 * 2. まだなら、講師を置く種類は講師（参加の対象者に限る）、置かない種類は主催者が指名した人（events.summaryWriterId）
 *
 * 担当者が替わったとき（講師の変更・指名の変更）、書きかけ（下書き・修正依頼）のまとめ報告書は新しい担当者に引き継ぐ。
 * 提出後は替わらない。
 */

type SummaryRow = { id: string; authorId: string; status: string }

/** 担当者を決める（読み込み済みの値から。いなければ null） */
export function pickSummaryWriter(input: {
  summaryAuthorId: string | null | undefined
  hasLecturer: boolean
  lecturerId: string | null | undefined
  designatedId: string | null
}): string | null {
  return input.summaryAuthorId ?? (input.hasLecturer ? (input.lecturerId ?? null) : input.designatedId)
}

/** イベントのまとめ報告書と、その担当者 */
export async function summaryWriterOf(db: Db, event: { id: string; category: string; summaryWriterId: string | null }) {
  const [summary, { hasLecturer }, lecturer] = await Promise.all([
    summaryReportOf(db, event.id),
    rulesOf(db, event.category),
    db
      .select({ userId: eventParticipants.userId })
      .from(eventParticipants)
      .where(and(eq(eventParticipants.eventId, event.id), eq(eventParticipants.role, 'lecturer'), isTargetParticipant))
      .get(),
  ])
  const writerId = pickSummaryWriter({ summaryAuthorId: summary?.authorId, hasLecturer, lecturerId: lecturer?.userId, designatedId: event.summaryWriterId })
  return { summary, writerId }
}

/**
 * events を from しているクエリで、そのユーザーが（書き始める前の）担当者になるイベント。
 * まとめ報告書を書き始めた後は author で判定する
 */
export function isDefaultSummaryWriter(db: Db, userId: string): SQL {
  const lecturing = db
    .select({ eventId: eventParticipants.eventId })
    .from(eventParticipants)
    .where(and(eq(eventParticipants.userId, userId), eq(eventParticipants.role, 'lecturer'), isTargetParticipant))
  return or(and(eventHasLecturer, inArray(events.id, lecturing)), and(not(eventHasLecturer), eq(events.summaryWriterId, userId)))!
}

const isEditable = (summary: SummaryRow) => summary.status === 'draft' || summary.status === 'rejected'

/**
 * 書きかけのまとめ報告書を新しい担当者に引き継ぐ文（batch に入れる）。
 * 所属部署と承認者は前の担当者が選んだものなので外す。提出後や担当者が変わらないときは何もしない
 */
function handOverSummary(db: Db, summary: SummaryRow | undefined, nextWriterId: string | null) {
  if (!summary || !nextWriterId || nextWriterId === summary.authorId || !isEditable(summary)) return []
  return [db.update(activityReports).set({ authorId: nextWriterId, division: null, approverId: null }).where(eq(activityReports.id, summary.id))]
}

/** 講師を替えたときの文（batch に入れる）。書きかけのまとめ報告書を新しい講師に引き継ぐ */
export async function onLecturerChanged(db: Db, eventId: string, lecturerId: string) {
  return handOverSummary(db, await summaryReportOf(db, eventId), lecturerId)
}

/**
 * 講師を置かない種類になったイベントから講師を外す文（batch に入れる）。
 * まとめ報告書の担当者が未指名なら、講師だった人を指名したことにして担当を引き継ぐ
 */
export function dropLecturers(db: Db, target: SQL) {
  const ep = eventParticipants
  return [
    db
      .update(events)
      .set({ summaryWriterId: sql`(select ${ep.userId} from ${ep} where ${ep.eventId} = ${events.id} and ${ep.role} = 'lecturer' limit 1)` })
      .where(and(target, isNull(events.summaryWriterId))),
    db
      .update(ep)
      .set({ role: 'assistant' })
      .where(and(eq(ep.role, 'lecturer'), inArray(ep.eventId, db.select({ id: events.id }).from(events).where(target)))),
  ] as const
}

/**
 * /api/events/:id/summary-writer — まとめ報告書の担当者を指名する（講師を置かない種類のイベントで、主催者・管理者）。
 * null で未定に戻す。書きかけのまとめ報告書は新しい担当者に引き継ぐ。提出後は替えられない
 */
export const eventSummaryWriterRoute = new Hono<AppEnv>().put('/', validate('json', summaryWriterSchema), async (c) => {
  const { userId } = c.req.valid('json')
  const db = createDb(c.env)
  const event = await db
    .select({ id: events.id, category: events.category, createdBy: events.createdBy })
    .from(events)
    .where(eq(events.id, c.req.param('id')!))
    .get()
  if (!event) throw notFound('イベントが見つかりません')
  assertCanManage(c.get('session'), event.createdBy)
  if ((await rulesOf(db, event.category)).hasLecturer) throw badRequest('講師を置く種類のイベントは、講師がまとめ報告書を書きます')

  if (userId) {
    const participant = await db
      .select({ userId: eventParticipants.userId })
      .from(eventParticipants)
      .where(and(eq(eventParticipants.eventId, event.id), eq(eventParticipants.userId, userId), isTargetParticipant))
      .get()
    if (!participant) throw badRequest('担当者は参加者から選んでください')
  }
  const summary = await summaryReportOf(db, event.id)
  if (summary && !isEditable(summary)) throw conflict('提出済みのまとめ報告書があるため、担当者を変更できません')

  await db.batch([db.update(events).set({ summaryWriterId: userId }).where(eq(events.id, event.id)), ...handOverSummary(db, summary, userId)])
  return c.json({ ok: true })
})
