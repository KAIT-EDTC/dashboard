import { and, count, eq, ne } from 'drizzle-orm'
import { Hono } from 'hono'
import { getNowInJst, participantUpdateSchema, rsvpSchema } from '@edtc/shared'
import { createDb } from '../../db'
import { eventItems, eventParticipants } from '../../db/schema'
import type { AppEnv } from '../../env'
import { badRequest, conflict, notFound } from '../../lib/errors'
import { validate } from '../../lib/validator'
import { assertCanManage, canManage } from '../../middleware/auth'
import { releaseSummaryWriter } from '../reports/summary-writer'
import { findEvent } from './queries'
import { leaveAllShifts } from './shifts'

/** /api/events/:id/rsvp — 自分の出欠を回答する */
export const eventRsvpRoute = new Hono<AppEnv>().put(
  '/',
  validate('json', rsvpSchema),
  async (c) => {
    const { status, comment } = c.req.valid('json')
    const session = c.get('session')
    const db = createDb(c.env)
    const event = await findEvent(db, c.req.param('id')!)

    const nowJst = getNowInJst()
    if (event.rsvpDeadline && nowJst > event.rsvpDeadline && !canManage(session, event.createdBy)) {
      // 回答し忘れたまま始まったイベントは、後から報告書を書けるように期限後でも回答できる
      const answered = await db
        .select({ userId: eventParticipants.userId })
        .from(eventParticipants)
        .where(
          and(
            eq(eventParticipants.eventId, event.id),
            eq(eventParticipants.userId, session.userId),
          ),
        )
        .get()
      const lateAnswer = !answered && event.startsAt <= nowJst
      if (!lateAnswer)
        throw badRequest(
          '出欠の回答期限を過ぎています。主催者に回答期限を延長するように依頼してください。',
        )
    }
    if (status === 'going' && event.capacity) {
      const others = await db
        .select({ n: count() })
        .from(eventParticipants)
        .where(
          and(
            eq(eventParticipants.eventId, event.id),
            eq(eventParticipants.status, 'going'),
            ne(eventParticipants.userId, session.userId),
          ),
        )
        .get()
      if ((others?.n ?? 0) >= event.capacity) throw conflict('定員に達しています')
    }

    const now = new Date().toISOString()
    await db
      .insert(eventParticipants)
      .values({ eventId: event.id, userId: session.userId, status, comment })
      .onConflictDoUpdate({
        target: [eventParticipants.eventId, eventParticipants.userId],
        set: { status, comment, updatedAt: now },
      })

    // 不参加にしたら担当していた持ち物・シフトとまとめ報告書の担当を手放す
    if (status === 'declined') {
      await db.batch([
        db
          .update(eventItems)
          .set({ assigneeId: null, prepared: false })
          .where(and(eq(eventItems.eventId, event.id), eq(eventItems.assigneeId, session.userId))),
        leaveAllShifts(db, event.id, session.userId),
        releaseSummaryWriter(db, event.id, session.userId),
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
