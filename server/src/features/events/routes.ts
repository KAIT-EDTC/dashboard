import { and, asc, eq, sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { eventInputSchema, getNowInJst } from '@edtc/shared'
import { createDb, type Db } from '../../db'
import {
  eventAttachments,
  eventCategories,
  eventItems,
  eventParticipants,
  events,
  users,
} from '../../db/schema'
import type { AppEnv } from '../../env'
import { runInBackground } from '../../lib/background'
import { badRequest } from '../../lib/errors'
import { validate } from '../../lib/validator'
import { assertCanManage, requireAuth } from '../../middleware/auth'
import { listSummaryPhotoKeys } from '../reports/for-events'
import { eventSummaryWriterRoute } from '../reports/summary-writer'
import { eventCategoriesRoute } from './categories'
import { eventLightReportsRoute } from './light-reports'
import { notifyEventCreated } from './notifications'
import { eventAttachmentsRoute } from './attachments'
import { eventItemsRoute } from './items'
import { eventParticipantsRoute, eventRsvpRoute } from './participants'
import { loadEventDetail } from './event-detail'
import { eventEndsAt, eventListFilterSchema, findEventList } from './event-list'
import { findEvent } from './queries'
import {
  assertUsersExist,
  buildTargetStatements,
  findTargetMembers,
  formatTargetLabel,
} from './targets'
import { eventShiftsRoute, listMyUpcomingShifts, buildShiftStatements } from './shifts'

/** イベントの種類が今あるものか確かめて、その行を返す */
async function findCategory(db: Db, id: string) {
  const category = await db.select().from(eventCategories).where(eq(eventCategories.id, id)).get()
  if (!category) throw badRequest('イベントの種類が正しくありません。画面を読み込み直してください')
  return category
}

/** 通知に載せる名前（姓と名） */
async function findUserName(db: Db, userId: string): Promise<string> {
  const user = await db
    .select({
      lastName: users.lastName,
      firstName: users.firstName,
    })
    .from(users)
    .where(eq(users.id, userId))
    .get()
  return user ? `${user.lastName} ${user.firstName}` : ''
}

export const eventsRoute = new Hono<AppEnv>()
  .use(requireAuth)

  // /:id より先に登録する
  .route('/categories', eventCategoriesRoute)

  .get('/', validate('query', eventListFilterSchema), async (c) => {
    const db = createDb(c.env)
    const { userId } = c.get('session')
    const eventList = await findEventList(db, c.req.valid('query'), userId)
    return c.json({ events: eventList })
  })

  // 自分が担当している、まだ終わっていないイベントの持ち物
  .get('/my-items', async (c) => {
    const items = await createDb(c.env)
      .select({
        id: eventItems.id,
        name: eventItems.name,
        quantity: eventItems.quantity,
        prepared: eventItems.prepared,
        eventId: events.id,
        eventTitle: events.title,
        startsAt: events.startsAt,
      })
      .from(eventItems)
      .innerJoin(events, eq(events.id, eventItems.eventId))
      .where(
        and(
          eq(eventItems.assigneeId, c.get('session').userId),
          sql`${eventEndsAt} >= ${getNowInJst()}`,
        ),
      )
      .orderBy(asc(events.startsAt))
    return c.json({ items })
  })

  // 自分が入っている、まだ終わっていないシフト
  .get('/my-shifts', async (c) => {
    const { userId } = c.get('session')
    const shifts = await listMyUpcomingShifts(createDb(c.env), userId, getNowInJst())
    return c.json({ shifts })
  })

  .post('/', validate('json', eventInputSchema), async (c) => {
    const { targetDivisions, targetUserIds: sentUserIds, ...input } = c.req.valid('json')
    // 同じ人が 2 回送られてきても、Set で 1 人にする
    const targetUserIds = [...new Set(sentUserIds)]
    const { userId } = c.get('session')
    const db = createDb(c.env)
    const id = crypto.randomUUID()
    const category = await findCategory(db, input.category)
    await assertUsersExist(db, targetUserIds)

    // 作成者は主催者として参加扱いにする
    await db.batch([
      db.insert(events).values({ ...input, id, createdBy: userId }),
      db.insert(eventParticipants).values({ eventId: id, userId, status: 'going' }),
      ...buildTargetStatements(db, id, targetDivisions, targetUserIds),
      ...(await buildShiftStatements(db, id, input, null)),
    ])

    const summary = { id, ...input, categoryLabel: category.label }
    const organizerName = await findUserName(db, userId)
    const label = formatTargetLabel(targetDivisions, targetUserIds.length)
    // 対象の指定があれば、作成者以外の対象者にメンションする。全員向けならメンションしない
    const targetMembers = label ? await findTargetMembers(db, id) : []
    const mentionIds = targetMembers
      .map((member) => member.id)
      .filter((memberId) => memberId !== userId)
    runInBackground(c, notifyEventCreated(c.env, db, summary, organizerName, { label, mentionIds }))

    return c.json({ id }, 201)
  })

  .get('/:id', async (c) => {
    const detail = await loadEventDetail(createDb(c.env), c.req.param('id'), c.get('session'))
    return c.json(detail)
  })

  .put('/:id', validate('json', eventInputSchema), async (c) => {
    const db = createDb(c.env)
    const event = await findEvent(db, c.req.param('id'))
    assertCanManage(c.get('session'), event.createdBy)
    const { targetDivisions, targetUserIds: rawUserIds, ...input } = c.req.valid('json')
    const targetUserIds = [...new Set(rawUserIds)]
    await findCategory(db, input.category)
    await assertUsersExist(db, targetUserIds)
    await db.batch([
      db.update(events).set(input).where(eq(events.id, event.id)),
      ...buildTargetStatements(db, event.id, targetDivisions, targetUserIds),
      ...(await buildShiftStatements(db, event.id, input, event)),
    ])
    return c.json({ id: event.id })
  })

  .delete('/:id', async (c) => {
    const db = createDb(c.env)
    const event = await findEvent(db, c.req.param('id'))
    assertCanManage(c.get('session'), event.createdBy)
    // 添付ファイルとまとめ報告書の写真は、DBの記録がイベントと一緒に消える。
    // 記録が消えるとR2のどのファイルかわからなくなるので、先にファイルのキー（R2での名前）を集めておく
    const [files, photoKeys] = await Promise.all([
      db
        .select({ r2Key: eventAttachments.r2Key })
        .from(eventAttachments)
        .where(eq(eventAttachments.eventId, event.id)),
      listSummaryPhotoKeys(db, event.id),
    ])
    await db.delete(events).where(eq(events.id, event.id))
    // イベントは先に消えているので、R2の削除に失敗しても画面上は残らない（実体だけが残る）
    const keys = [...files.map((file) => file.r2Key), ...photoKeys]
    if (keys.length > 0) await c.env.FILES.delete(keys)
    return c.json({ ok: true })
  })

  // --- 添付ファイル・出欠・持ち物・シフト ---------------------------------------

  .route('/:id/attachments', eventAttachmentsRoute)
  .route('/:id/rsvp', eventRsvpRoute)
  .route('/:id/participants', eventParticipantsRoute)
  .route('/:id/items', eventItemsRoute)

  .route('/:id/shifts', eventShiftsRoute)

  // --- まとめ報告書の担当者 ---------------------------------------------------

  .route('/:id/summary-writer', eventSummaryWriterRoute)

  // --- 簡易報告書 -----------------------------------------------------------

  .route('/:id/light-report', eventLightReportsRoute)
