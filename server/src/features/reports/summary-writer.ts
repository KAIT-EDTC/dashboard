import { and, eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { summaryWriterSchema } from '@edtc/shared'
import { createDb, type Db } from '../../db'
import { activityReports, eventParticipants, events } from '../../db/schema'
import type { AppEnv } from '../../env'
import { badRequest, conflict, notFound } from '../../lib/errors'
import { validate } from '../../lib/validator'
import { assertCanManage } from '../../middleware/auth'
import { isTargetParticipant, findSummaryReport } from './queries'

/**
 * まとめ報告書の担当者の決め方。担当者に関わる判定と更新はこのファイルにまとめる。
 *
 * 1. 書き始めた（まとめ報告書がある）なら、書いている人
 * 2. まだなら、主催者が指名した人（events.summaryWriterId）
 *
 * 指名を替えたとき、書きかけ（下書き・修正依頼）のまとめ報告書は新しい担当者に引き継ぐ。
 * 提出後は替わらない。
 */

type SummaryRow = { id: string; authorId: string; status: string }

/** 担当者を決める（読み込み済みの値から。いなければ null） */
export function pickSummaryWriter(input: {
  summaryAuthorId: string | null | undefined
  designatedId: string | null
}): string | null {
  return input.summaryAuthorId ?? input.designatedId
}

/** イベントのまとめ報告書と、その担当者 */
export async function loadSummaryAndWriter(
  db: Db,
  event: { id: string; summaryWriterId: string | null },
) {
  const summary = await findSummaryReport(db, event.id)
  const writerId = pickSummaryWriter({
    summaryAuthorId: summary?.authorId,
    designatedId: event.summaryWriterId,
  })
  return { summary, writerId }
}

/**
 * events を from しているクエリで、そのユーザーが（書き始める前の）担当者になるイベント。
 * まとめ報告書を書き始めた後は author で判定する
 */
export const isDefaultSummaryWriter = (userId: string) => eq(events.summaryWriterId, userId)

/** 不参加にした人の指名を外す文（batch に入れる）。書き始めていれば作成者が担当者なので影響しない */
export const buildReleaseWriterStatement = (db: Db, eventId: string, userId: string) =>
  db
    .update(events)
    .set({ summaryWriterId: null })
    .where(and(eq(events.id, eventId), eq(events.summaryWriterId, userId)))

const isEditable = (summary: SummaryRow) =>
  summary.status === 'draft' || summary.status === 'rejected'

/**
 * 書きかけのまとめ報告書を新しい担当者に引き継ぐ文（batch に入れる）。
 * 所属部署と承認者は前の担当者が選んだものなので外す。提出後や担当者が変わらないときは何もしない
 */
function buildHandOverStatements(
  db: Db,
  summary: SummaryRow | undefined,
  nextWriterId: string | null,
) {
  if (!summary || !isEditable(summary)) return []
  if (!nextWriterId || nextWriterId === summary.authorId) return []
  return [
    db
      .update(activityReports)
      .set({ authorId: nextWriterId, division: null, approverId: null })
      .where(eq(activityReports.id, summary.id)),
  ]
}

/** 担当者にする人が、イベントに参加した人か確かめる */
async function assertParticipated(db: Db, eventId: string, userId: string) {
  const participant = await db
    .select({ userId: eventParticipants.userId })
    .from(eventParticipants)
    .where(
      and(
        eq(eventParticipants.eventId, eventId),
        eq(eventParticipants.userId, userId),
        isTargetParticipant,
      ),
    )
    .get()
  if (!participant) throw badRequest('担当者は参加者から選んでください')
}

/**
 * /api/events/:id/summary-writer — まとめ報告書の担当者を指名する（主催者・管理者）。
 * null で未定に戻す。書きかけのまとめ報告書は新しい担当者に引き継ぐ。提出後は替えられない
 */
export const eventSummaryWriterRoute = new Hono<AppEnv>().put(
  '/',
  validate('json', summaryWriterSchema),
  async (c) => {
    const { userId } = c.req.valid('json')
    const db = createDb(c.env)
    const event = await db
      .select({
        id: events.id,
        createdBy: events.createdBy,
      })
      .from(events)
      .where(eq(events.id, c.req.param('id')!))
      .get()
    if (!event) throw notFound('イベントが見つかりません')
    assertCanManage(c.get('session'), event.createdBy)

    if (userId) await assertParticipated(db, event.id, userId)
    const summary = await findSummaryReport(db, event.id)
    if (summary && !isEditable(summary))
      throw conflict('提出済みのまとめ報告書があるため、担当者を変更できません')

    await db.batch([
      db.update(events).set({ summaryWriterId: userId }).where(eq(events.id, event.id)),
      ...buildHandOverStatements(db, summary, userId),
    ])
    return c.json({ ok: true })
  },
)
