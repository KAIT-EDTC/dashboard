import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  gte,
  inArray,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import {
  DIVISIONS,
  eventInputSchema,
  MY_RSVP_FILTERS,
  nowInJst,
  type CategoryTone,
  type Division,
  type RsvpStatus,
} from '@edtc/shared'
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
import { eventLightReportsRoute, lightReportBlocker, lightReportsOf } from './light-reports'
import { notifyEventCreated } from './notifications'
import { eventAttachmentsRoute } from './attachments'
import { eventItemsRoute } from './items'
import { eventParticipantsRoute, eventRsvpRoute } from './participants'
import { findEvent } from './queries'
import { eventShiftsRoute, myUpcomingShifts, syncShifts } from './shifts'

/** 終了日時が無いイベントは開始日の終わりまでを開催中とみなす */
const effectiveEnd = sql`coalesce(${events.endsAt}, substr(${events.startsAt}, 1, 10) || 'T23:59')`

const listQuerySchema = z.object({
  scope: z.enum(['upcoming', 'past']).optional(),
  /** カレンダー表示用: 開始日で絞り込む (YYYY-MM-DD) */
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  /** event_categories の id で絞り込む */
  category: z.string().optional(),
  mine: z.enum(MY_RSVP_FILTERS).optional(),
})

// --- 対象者 -----------------------------------------------------------------

const td = eventTargetDivisions
const tu = eventTargetUsers

/** 部署は表示順（DIVISIONS の順）にそろえる */
const sortDivisions = (divisions: string[]) =>
  DIVISIONS.filter((division) => divisions.includes(division))

/** 一覧で、そのユーザーがイベントの対象か（対象の指定が無ければ全員が対象） */
const isTargetOf = (userId: string) =>
  sql<boolean>`(
    (not exists (select 1 from ${td} where ${td.eventId} = ${events.id}) and not exists (select 1 from ${tu} where ${tu.eventId} = ${events.id}))
    or exists (select 1 from ${tu} where ${tu.eventId} = ${events.id} and ${tu.userId} = ${userId})
    or exists (select 1 from ${td} inner join ${userDivisions} on ${userDivisions.division} = ${td.division} where ${td.eventId} = ${events.id} and ${userDivisions.userId} = ${userId})
  )`.mapWith(Boolean)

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
        inArray(users.id, db.select({ id: tu.userId }).from(tu).where(eq(tu.eventId, eventId))),
        inArray(
          users.id,
          db
            .select({ id: userDivisions.userId })
            .from(userDivisions)
            .where(
              inArray(
                userDivisions.division,
                db.select({ division: td.division }).from(td).where(eq(td.eventId, eventId)),
              ),
            ),
        ),
      ),
    )
    .orderBy(asc(users.enrollmentYear), asc(users.lastNameKana), asc(users.firstNameKana))
}

/** 通知などに使う対象の表記（例: 広報部・企画部 ＋ 2人）。全員向けなら null */
function targetLabel(divisions: Division[], userCount: number): string | null {
  const parts = [divisions.join('・'), userCount > 0 ? `${userCount}人` : ''].filter(Boolean)
  return parts.length > 0 ? parts.join(' ＋ ') : null
}

/** 一覧・詳細で種類の表示名と色を添える（種類が見つからなければ id と灰色） */
const categoryLabelSql = sql<string>`coalesce((select ${eventCategories.label} from ${eventCategories} where ${eventCategories.id} = ${events.category}), ${events.category})`
const categoryToneSql = sql<CategoryTone>`coalesce((select ${eventCategories.tone} from ${eventCategories} where ${eventCategories.id} = ${events.category}), 'neutral')`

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
function replaceTargets(db: Db, eventId: string, divisions: Division[], userIds: string[]) {
  return [
    db.delete(td).where(eq(td.eventId, eventId)),
    db.delete(tu).where(eq(tu.eventId, eventId)),
    ...(divisions.length > 0
      ? [db.insert(td).values(divisions.map((division) => ({ eventId, division })))]
      : []),
    ...(userIds.length > 0
      ? [db.insert(tu).values(userIds.map((userId) => ({ eventId, userId })))]
      : []),
  ]
}

export const eventsRoute = new Hono<AppEnv>()
  .use(requireAuth)

  // /:id より先に登録する
  .route('/categories', eventCategoriesRoute)

  .get('/', validate('query', listQuerySchema), async (c) => {
    const { scope, from, to, category, mine } = c.req.valid('query')
    const { userId } = c.get('session')
    const now = nowInJst()

    const where: SQL[] = []
    if (scope === 'upcoming') where.push(sql`${effectiveEnd} >= ${now}`)
    if (scope === 'past') where.push(sql`${effectiveEnd} < ${now}`)
    if (from) where.push(gte(events.startsAt, from))
    if (to) where.push(lte(events.startsAt, `${to}T23:59`))
    if (category) where.push(eq(events.category, category))
    const myRsvp = (status?: RsvpStatus) =>
      sql`exists (select 1 from ${eventParticipants} where ${eventParticipants.eventId} = ${events.id} and ${eventParticipants.userId} = ${userId}${status ? sql` and ${eventParticipants.status} = ${status}` : sql``})`
    if (mine === 'target') where.push(isTargetOf(userId))
    if (mine === 'unanswered') where.push(sql`${isTargetOf(userId)} and not ${myRsvp()}`)
    if (mine === 'going') where.push(myRsvp('going'))

    const p = eventParticipants
    const rows = await createDb(c.env)
      .select({
        ...getTableColumns(events),
        goingCount: sql<number>`count(case when ${p.status} = 'going' then 1 end)`.mapWith(Number),
        maybeCount: sql<number>`count(case when ${p.status} = 'maybe' then 1 end)`.mapWith(Number),
        myStatus: sql<RsvpStatus | null>`max(case when ${p.userId} = ${userId} then ${p.status} end)`,
        targetDivisions:
          sql<string>`(select json_group_array(${td.division}) from ${td} where ${td.eventId} = ${events.id})`.mapWith(
            (value: string) => sortDivisions(JSON.parse(value)),
          ),
        targetUserCount:
          sql<number>`(select count(*) from ${tu} where ${tu.eventId} = ${events.id})`.mapWith(
            Number,
          ),
        isTarget: isTargetOf(userId),
        categoryLabel: categoryLabelSql,
        categoryTone: categoryToneSql,
      })
      .from(events)
      .leftJoin(p, eq(p.eventId, events.id))
      .where(and(...where))
      .groupBy(events.id)
      .orderBy(scope === 'past' ? desc(events.startsAt) : asc(events.startsAt))
      .limit(scope === 'past' ? 50 : 200)

    return c.json({ events: rows })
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
          sql`${effectiveEnd} >= ${nowInJst()}`,
        ),
      )
      .orderBy(asc(events.startsAt))
    return c.json({ items })
  })

  // 自分が入っている、これからのシフト
  .get('/my-shifts', async (c) => {
    const shifts = await myUpcomingShifts(createDb(c.env), c.get('session').userId, nowInJst())
    return c.json({ shifts })
  })

  .post('/', validate('json', eventInputSchema), async (c) => {
    const { targetDivisions, targetUserIds: rawUserIds, ...input } = c.req.valid('json')
    const targetUserIds = [...new Set(rawUserIds)]
    const { userId } = c.get('session')
    const db = createDb(c.env)
    const id = crypto.randomUUID()
    const category = await findCategory(db, input.category)
    await assertUsersExist(db, targetUserIds)

    // 作成者は主催者として参加扱いにする
    await db.batch([
      db.insert(events).values({ ...input, id, createdBy: userId }),
      db.insert(eventParticipants).values({ eventId: id, userId, status: 'going' }),
      ...replaceTargets(db, id, targetDivisions, targetUserIds),
      ...(await syncShifts(db, id, input, null)),
    ])

    const organizer = await db
      .select({ lastName: users.lastName, firstName: users.firstName })
      .from(users)
      .where(eq(users.id, userId))
      .get()
    const label = targetLabel(targetDivisions, targetUserIds.length)
    const mentionIds = label
      ? (await findTargetMembers(db, id)).map((m) => m.id).filter((memberId) => memberId !== userId)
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
      lightReportsOf(db, event.id),
    ])
    const targeted = targetDivisions.length > 0 || targetUsers.length > 0
    const targetMembers = targeted ? await findTargetMembers(db, event.id) : []
    const answered = new Set(event.participants.map((p) => p.userId))
    const mine = event.participants.find((p) => p.userId === userId)
    return c.json({
      event: {
        ...event,
        categoryLabel: category?.label ?? event.category,
        categoryTone: category?.tone ?? ('neutral' as CategoryTone),
        targetDivisions: sortDivisions(targetDivisions.map((t) => t.division)),
        targetUsers: targetUsers.map((t) => t.user),
      },
      canManage: canManage(c.get('session'), event.createdBy),
      /** 自分が対象か（全員向けなら常に true） */
      isTarget: !targeted || targetMembers.some((m) => m.id === userId),
      /** 対象者のうち、まだ出欠を回答していない人 */
      pending: targetMembers.filter((m) => !answered.has(m.id)),
      /** 活動報告書・まとめ報告書（reports / myReport / canWriteReport / summary） */
      ...reportSection,
      /** 簡易報告書（承認なし。書いた人の名前付きで全員に見せる）と、自分が書けるか */
      lightReports,
      canWriteLightReport: lightReportBlocker(event, mine) === null,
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
      ...replaceTargets(db, event.id, targetDivisions, targetUserIds),
      ...(await syncShifts(db, event.id, input, event)),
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
    const keys = [...files.map((f) => f.r2Key), ...photoKeys]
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
