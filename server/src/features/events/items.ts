import { and, eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { itemInputSchema, itemUpdateSchema } from '@edtc/shared'
import { createDb } from '../../db'
import { eventItems, users } from '../../db/schema'
import type { AppEnv } from '../../env'
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors'
import { validate } from '../../lib/validator'
import { assertCanManage, canManage } from '../../middleware/auth'
import { findEvent } from './queries'

/** /api/events/:id/items — 持ち物。追加・削除は主催者・管理者 */
export const eventItemsRoute = new Hono<AppEnv>()
  .post('/', validate('json', itemInputSchema), async (c) => {
    const db = createDb(c.env)
    const event = await findEvent(db, c.req.param('id')!)
    assertCanManage(c.get('session'), event.createdBy)
    const input = c.req.valid('json')
    if (input.kind === 'personal') input.assigneeId = null
    else if (input.assigneeId) {
      const assignee = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, input.assigneeId))
        .get()
      if (!assignee) throw badRequest('担当者が見つかりません')
    }
    const id = crypto.randomUUID()
    await db.insert(eventItems).values({ ...input, id, eventId: event.id })
    return c.json({ id }, 201)
  })

  /**
   * 主催者・管理者は全項目を編集できる。
   * それ以外のメンバーは共有の持ち物を「自分が担当する／やめる」と、自分の担当分の準備完了だけ変更できる
   */
  .patch('/:itemId', validate('json', itemUpdateSchema), async (c) => {
    const input = c.req.valid('json')
    const session = c.get('session')
    const db = createDb(c.env)
    const event = await findEvent(db, c.req.param('id')!)
    const item = await db
      .select()
      .from(eventItems)
      .where(and(eq(eventItems.id, c.req.param('itemId')), eq(eventItems.eventId, event.id)))
      .get()
    if (!item) throw notFound('持ち物が見つかりません')

    const assigneeChanged = input.assigneeId !== undefined && input.assigneeId !== item.assigneeId
    if (!canManage(session, event.createdBy)) {
      const onlyAssignment = Object.keys(input).every(
        (key) => key === 'assigneeId' || key === 'prepared',
      )
      const nextAssignee = input.assigneeId === undefined ? item.assigneeId : input.assigneeId
      const validAssignment =
        !assigneeChanged ||
        (input.assigneeId === session.userId && item.assigneeId === null) ||
        (input.assigneeId === null && item.assigneeId === session.userId)
      const validPrepared = input.prepared === undefined || nextAssignee === session.userId
      if (!onlyAssignment || !validAssignment || !validPrepared) {
        throw item.assigneeId && item.assigneeId !== session.userId
          ? conflict('すでに他の人が担当しています')
          : forbidden()
      }
    } else if (input.assigneeId) {
      const assignee = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, input.assigneeId))
        .get()
      if (!assignee) throw badRequest('担当者が見つかりません')
    }

    // 全員が持ってくるものには担当者も準備済みもない（非主催者は kind を変えられない）
    const toPersonal =
      canManage(session, event.createdBy) && (input.kind ?? item.kind) === 'personal'
    await db
      .update(eventItems)
      .set({
        ...input,
        ...(assigneeChanged && input.prepared === undefined && { prepared: false }),
        ...(toPersonal && { assigneeId: null, prepared: false }),
      })
      .where(eq(eventItems.id, item.id))
    return c.json({ ok: true })
  })

  .delete('/:itemId', async (c) => {
    const db = createDb(c.env)
    const event = await findEvent(db, c.req.param('id')!)
    assertCanManage(c.get('session'), event.createdBy)
    await db
      .delete(eventItems)
      .where(and(eq(eventItems.id, c.req.param('itemId')), eq(eventItems.eventId, event.id)))
    return c.json({ ok: true })
  })
