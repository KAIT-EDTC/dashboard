import { and, count, eq, ne } from 'drizzle-orm'
import { Hono } from 'hono'
import { getNowInJst, participantUpdateSchema, rsvpSchema } from '@edtc/shared'
import { createDb, type Db } from '../../db'
import { eventItems, eventParticipants, events } from '../../db/schema'
import type { AppEnv } from '../../env'
import { badRequest, conflict, notFound } from '../../lib/errors'
import { validate } from '../../lib/validator'
import { assertCanManage, canManage } from '../../middleware/auth'
import { buildReleaseWriterStatement } from '../reports/summary-writer'
import { findEvent } from './queries'
import { buildLeaveShiftsStatement } from './shifts'

type EventRow = typeof events.$inferSelect

/**
 * 出欠の回答期限を過ぎていないか確かめる。
 * 回答し忘れたまま始まったイベントは、後から報告書を書けるように、期限の後でも回答できる
 */
async function assertCanAnswer(db: Db, event: EventRow, userId: string) {
  const now = getNowInJst()
  if (!event.rsvpDeadline || now <= event.rsvpDeadline) return

  // 自分の前の回答
  const previousAnswer = await db
    .select({ userId: eventParticipants.userId })
    .from(eventParticipants)
    .where(and(eq(eventParticipants.eventId, event.id), eq(eventParticipants.userId, userId)))
    .get()
  const hasStarted = event.startsAt <= now
  if (!previousAnswer && hasStarted) return

  throw badRequest(
    '出欠の回答期限を過ぎています。主催者に回答期限を延長するように依頼してください。',
  )
}

/** 定員に空きがあるか確かめる。定員が無いイベントは何人でも参加できる */
async function assertCapacityLeft(db: Db, event: EventRow, userId: string) {
  if (!event.capacity) return

  // 自分以外で、参加と回答した人の数
  const others = await db
    .select({ goingCount: count() })
    .from(eventParticipants)
    .where(
      and(
        eq(eventParticipants.eventId, event.id),
        eq(eventParticipants.status, 'going'),
        ne(eventParticipants.userId, userId),
      ),
    )
    .get()
  const goingCount = others?.goingCount ?? 0
  if (goingCount >= event.capacity) throw conflict('定員に達しています')
}

/** /api/events/:id/rsvp — 自分の出欠を回答する */
export const eventRsvpRoute = new Hono<AppEnv>().put(
  '/',
  validate('json', rsvpSchema),
  async (c) => {
    const { status, comment } = c.req.valid('json')
    const session = c.get('session')
    const db = createDb(c.env)
    const event = await findEvent(db, c.req.param('id')!)

    if (!canManage(session, event.createdBy)) await assertCanAnswer(db, event, session.userId)
    if (status === 'going') await assertCapacityLeft(db, event, session.userId)

    // 初めての回答なら追加し、回答済みなら書き換える
    await db
      .insert(eventParticipants)
      .values({ eventId: event.id, userId: session.userId, status, comment })
      .onConflictDoUpdate({
        target: [eventParticipants.eventId, eventParticipants.userId],
        set: { status, comment, updatedAt: new Date().toISOString() },
      })

    // 不参加にしたら担当していた持ち物・シフトとまとめ報告書の担当を手放す
    if (status === 'declined') {
      await db.batch([
        db
          .update(eventItems)
          .set({ assigneeId: null, prepared: false })
          .where(and(eq(eventItems.eventId, event.id), eq(eventItems.assigneeId, session.userId))),
        buildLeaveShiftsStatement(db, event.id, session.userId),
        buildReleaseWriterStatement(db, event.id, session.userId),
      ])
    }
    return c.json({ ok: true })
  },
)

/** /api/events/:id/participants/:userId — 出席・支払いの記録（主催者・管理者） */
export const eventParticipantsRoute = new Hono<AppEnv>().patch(
  '/:userId',
  validate('json', participantUpdateSchema),
  async (c) => {
    const input = c.req.valid('json')
    const db = createDb(c.env)
    const event = await findEvent(db, c.req.param('id')!)
    assertCanManage(c.get('session'), event.createdBy)

    // 記録する相手の回答
    const target = and(
      eq(eventParticipants.eventId, event.id),
      eq(eventParticipants.userId, c.req.param('userId')),
    )
    const participant = await db
      .select({ userId: eventParticipants.userId })
      .from(eventParticipants)
      .where(target)
      .get()
    if (!participant) throw notFound('参加者が見つかりません')

    await db.update(eventParticipants).set(input).where(target)
    return c.json({ ok: true })
  },
)
