import { and, asc, eq, inArray, or, sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { eventInputSchema, getNowInJst, type CategoryTone, type Division } from '@edtc/shared'
import { createDb, memberSummaryColumns, type Db } from '../../db'
import {
  eventAttachments,
  eventCategories,
  eventItems,
  eventParticipants,
  events,
  eventShiftMembers,
  eventShifts,
  eventTargetDivisions,
  eventTargetUsers,
  userDivisions,
  users,
} from '../../db/schema'
import type { AppEnv } from '../../env'
import { runInBackground } from '../../lib/background'
import { badRequest, notFound } from '../../lib/errors'
import { validate } from '../../lib/validator'
import { assertCanManage, canManage, requireAuth } from '../../middleware/auth'
import { reportSectionOf, summaryPhotoKeysOf } from '../reports/for-events'
import { eventSummaryWriterRoute } from '../reports/summary-writer'
import { eventCategoriesRoute } from './categories'
import { eventLightReportsRoute, findLightReportBlocker, listLightReports } from './light-reports'
import { notifyEventCreated } from './notifications'
import { eventAttachmentsRoute } from './attachments'
import { eventItemsRoute } from './items'
import { eventParticipantsRoute, eventRsvpRoute } from './participants'
import { eventEndsAt, eventListFilterSchema, findEventList, sortDivisions } from './event-list'
import { findEvent } from './queries'
import { eventShiftsRoute, listMyUpcomingShifts, buildShiftStatements } from './shifts'

// --- 対象者 -----------------------------------------------------------------

/** 対象の個人と、対象の部署に今所属している人。対象の指定が無ければ空 */
function findTargetMembers(db: Db, eventId: string) {
  return db
    .select({
      id: users.id,
      discordUsername: users.discordUsername,
      discordAvatar: users.discordAvatar,
      lastName: users.lastName,
      firstName: users.firstName,
      nickname: users.nickname,
    })
    .from(users)
    .where(
      or(
        inArray(
          users.id,
          db
            .select({ id: eventTargetUsers.userId })
            .from(eventTargetUsers)
            .where(eq(eventTargetUsers.eventId, eventId)),
        ),
        inArray(
          users.id,
          db
            .select({ id: userDivisions.userId })
            .from(userDivisions)
            .where(
              inArray(
                userDivisions.division,
                db
                  .select({ division: eventTargetDivisions.division })
                  .from(eventTargetDivisions)
                  .where(eq(eventTargetDivisions.eventId, eventId)),
              ),
            ),
        ),
      ),
    )
    .orderBy(asc(users.enrollmentYear), asc(users.lastNameKana), asc(users.firstNameKana))
}

/** 通知などに使う対象の表記（例: 広報部・企画部 ＋ 2人）。全員向けなら null */
function formatTargetLabel(divisions: Division[], userCount: number): string | null {
  const parts = [divisions.join('・'), userCount > 0 ? `${userCount}人` : ''].filter(Boolean)
  return parts.length > 0 ? parts.join(' ＋ ') : null
}

/** イベントの種類が今あるものか確かめて、その行を返す */
async function findCategory(db: Db, id: string) {
  const category = await db.select().from(eventCategories).where(eq(eventCategories.id, id)).get()
  if (!category) throw badRequest('イベントの種類が正しくありません。画面を読み込み直してください')
  return category
}

async function assertUsersExist(db: Db, userIds: string[]) {
  if (userIds.length === 0) return
  const found = await db.select({ id: users.id }).from(users).where(inArray(users.id, userIds))
  if (found.length !== userIds.length)
    throw badRequest('対象のメンバーが見つかりません。画面を読み込み直してください')
}

/** 対象の指定を送られた内容に置き換える文（イベントの保存と同じ batch で実行する） */
function buildTargetStatements(db: Db, eventId: string, divisions: Division[], userIds: string[]) {
  return [
    db.delete(eventTargetDivisions).where(eq(eventTargetDivisions.eventId, eventId)),
    db.delete(eventTargetUsers).where(eq(eventTargetUsers.eventId, eventId)),
    ...(divisions.length > 0
      ? [
          db
            .insert(eventTargetDivisions)
            .values(divisions.map((division) => ({ eventId, division }))),
        ]
      : []),
    ...(userIds.length > 0
      ? [db.insert(eventTargetUsers).values(userIds.map((userId) => ({ eventId, userId })))]
      : []),
  ]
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

  // 自分が担当している、これからのイベントの持ち物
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

  // 自分が入っている、これからのシフト
  .get('/my-shifts', async (c) => {
    const shifts = await listMyUpcomingShifts(
      createDb(c.env),
      c.get('session').userId,
      getNowInJst(),
    )
    return c.json({ shifts })
  })

  .post('/', validate('json', eventInputSchema), async (c) => {
    const { targetDivisions, targetUserIds: sentUserIds, ...input } = c.req.valid('json')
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

    const organizer = await db
      .select({ lastName: users.lastName, firstName: users.firstName })
      .from(users)
      .where(eq(users.id, userId))
      .get()
    const label = formatTargetLabel(targetDivisions, targetUserIds.length)
    const mentionIds = label
      ? (await findTargetMembers(db, id))
          .map((member) => member.id)
          .filter((memberId) => memberId !== userId)
      : []
    runInBackground(
      c,
      notifyEventCreated(
        c.env,
        db,
        { id, ...input, categoryLabel: category.label },
        organizer ? `${organizer.lastName} ${organizer.firstName}` : '',
        {
          label,
          mentionIds,
        },
      ),
    )

    return c.json({ id }, 201)
  })

  .get('/:id', async (c) => {
    const db = createDb(c.env)
    const { userId } = c.get('session')
    const found = await db.query.events.findFirst({
      where: eq(events.id, c.req.param('id')),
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
    if (!found) throw notFound('イベントが見つかりません')

    const { targetDivisions, targetUsers, ...event } = found
    const category = await db
      .select()
      .from(eventCategories)
      .where(eq(eventCategories.id, event.category))
      .get()
    const [reportSection, lightReports] = await Promise.all([
      reportSectionOf(db, event, event.reportMode === 'full', userId),
      listLightReports(db, event.id),
    ])
    const targeted = targetDivisions.length > 0 || targetUsers.length > 0
    const targetMembers = targeted ? await findTargetMembers(db, event.id) : []
    const answered = new Set(event.participants.map((participant) => participant.userId))
    const myAnswer = event.participants.find((participant) => participant.userId === userId)
    return c.json({
      event: {
        ...event,
        categoryLabel: category?.label ?? event.category,
        categoryTone: category?.tone ?? ('neutral' as CategoryTone),
        targetDivisions: sortDivisions(targetDivisions.map((target) => target.division)),
        targetUsers: targetUsers.map((target) => target.user),
      },
      canManage: canManage(c.get('session'), event.createdBy),
      /** 自分が対象か（全員向けなら常に true） */
      isTarget: !targeted || targetMembers.some((member) => member.id === userId),
      /** 対象者のうち、まだ出欠を回答していない人 */
      pending: targetMembers.filter((member) => !answered.has(member.id)),
      /** 活動報告書・まとめ報告書（reports / myReport / canWriteReport / summary） */
      ...reportSection,
      /** 簡易報告書（承認なし。書いた人の名前付きで全員に見せる）と、自分が書けるか */
      lightReports,
      canWriteLightReport: findLightReportBlocker(event, myAnswer) === null,
    })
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
    // 添付ファイルとまとめ報告書の写真は、D1の行はイベントと一緒に消えるので、R2の実体を先に集めておく
    const [files, photoKeys] = await Promise.all([
      db
        .select({ r2Key: eventAttachments.r2Key })
        .from(eventAttachments)
        .where(eq(eventAttachments.eventId, event.id)),
      summaryPhotoKeysOf(db, event.id),
    ])
    await db.delete(events).where(eq(events.id, event.id))
    // 行は先に消えているので、R2の削除に失敗しても画面上は残らない（実体だけが残る）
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
