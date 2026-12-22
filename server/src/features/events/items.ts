import { and, eq } from 'drizzle-orm'
import { Hono } from 'hono'
import type { z } from 'zod'
import { itemInputSchema, itemUpdateSchema } from '@edtc/shared'
import { createDb, type Db } from '../../db'
import { eventItems, users } from '../../db/schema'
import type { AppEnv } from '../../env'
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors'
import { validate } from '../../lib/validator'
import { assertCanManage, canManage } from '../../middleware/auth'
import { findEvent } from './queries'

type ItemRow = typeof eventItems.$inferSelect
type ItemUpdate = z.output<typeof itemUpdateSchema>

/** 担当者に指定されたメンバーが登録されているか確かめる */
async function assertAssigneeExists(db: Db, assigneeId: string) {
  const assignee = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, assigneeId))
    .get()
  if (!assignee) throw badRequest('担当者が見つかりません')
}

/**
 * 主催者・管理者でないメンバーがしてよい変更か確かめる。
 * できるのは「担当者がいないものを自分が担当する」「自分の担当をやめる」「自分の担当分の準備完了を変える」だけ
 */
function assertMemberCanUpdate(input: ItemUpdate, item: ItemRow, userId: string) {
  const isOnlyAllowedFields = Object.keys(input).every(
    (field) => field === 'assigneeId' || field === 'prepared',
  )

  const nextAssigneeId = input.assigneeId === undefined ? item.assigneeId : input.assigneeId
  const isAssigneeKept = nextAssigneeId === item.assigneeId
  const isTaking = item.assigneeId === null && nextAssigneeId === userId
  const isQuitting = item.assigneeId === userId && nextAssigneeId === null
  const canSetAssignee = isAssigneeKept || isTaking || isQuitting

  const canSetPrepared = input.prepared === undefined || nextAssigneeId === userId

  if (isOnlyAllowedFields && canSetAssignee && canSetPrepared) return

  const isTakenByOther = item.assigneeId !== null && item.assigneeId !== userId
  if (isTakenByOther) throw conflict('すでに他の人が担当しています')
  throw forbidden()
}

/** /api/events/:id/items — 持ち物。追加・削除は主催者・管理者 */
export const eventItemsRoute = new Hono<AppEnv>()
  .post('/', validate('json', itemInputSchema), async (c) => {
    const db = createDb(c.env)
    const event = await findEvent(db, c.req.param('id')!)
    assertCanManage(c.get('session'), event.createdBy)
    const input = c.req.valid('json')
    // 全員が持ってくるもの（personal）には担当者がいない
    if (input.kind === 'personal') input.assigneeId = null
    if (input.assigneeId) await assertAssigneeExists(db, input.assigneeId)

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
    // 変更する持ち物
    const item = await db
      .select()
      .from(eventItems)
      .where(and(eq(eventItems.id, c.req.param('itemId')), eq(eventItems.eventId, event.id)))
      .get()
    if (!item) throw notFound('持ち物が見つかりません')

    const isManager = canManage(session, event.createdBy)
    if (!isManager) assertMemberCanUpdate(input, item, session.userId)
    if (isManager && input.assigneeId) await assertAssigneeExists(db, input.assigneeId)

    const values = { ...input }
    // 担当者が替わったら、準備はやり直しになる
    const isAssigneeChanged = input.assigneeId !== undefined && input.assigneeId !== item.assigneeId
    if (isAssigneeChanged && input.prepared === undefined) values.prepared = false
    // 全員が持ってくるもの（personal）には、担当者も準備済みもない（種類を変えられるのは主催者・管理者だけ）
    const kind = input.kind ?? item.kind
    if (isManager && kind === 'personal') {
      values.assigneeId = null
      values.prepared = false
    }
    await db.update(eventItems).set(values).where(eq(eventItems.id, item.id))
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
