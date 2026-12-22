import {
  and,
  asc,
  desc,
  eq,
  exists,
  getTableColumns,
  gte,
  lt,
  lte,
  not,
  notExists,
  or,
  sql,
  type SQL,
} from 'drizzle-orm'
import { z } from 'zod'
import {
  DIVISIONS,
  MY_RSVP_FILTERS,
  getNowInJst,
  type CategoryTone,
  type RsvpStatus,
} from '@edtc/shared'
import type { Db } from '../../db'
import {
  eventCategories,
  eventParticipants,
  events,
  eventTargetDivisions,
  eventTargetUsers,
  userDivisions,
} from '../../db/schema'

/** 一覧の絞り込み条件（URL の ?scope=upcoming&category=… で受け取る） */
export const eventListFilterSchema = z.object({
  /** upcoming: これからのイベント / past: 終わったイベント */
  scope: z.enum(['upcoming', 'past']).optional(),
  /** カレンダー表示用: 開始日で絞り込む (YYYY-MM-DD) */
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  /** event_categories の id で絞り込む */
  category: z.string().optional(),
  /** 自分に関係するイベントだけにする（自分が対象・未回答・参加する） */
  mine: z.enum(MY_RSVP_FILTERS).optional(),
})
type EventListFilter = z.output<typeof eventListFilterSchema>

/** イベントが終わる日時。終了日時が無いイベントは、開始日の終わりまで続くとみなす */
export const eventEndsAt = sql<string>`coalesce(${events.endsAt}, substr(${events.startsAt}, 1, 10) || 'T23:59')`

/** 部署を表示順（DIVISIONS の順）に並べる */
export function sortDivisions(divisions: string[]) {
  return DIVISIONS.filter((division) => divisions.includes(division))
}

/** イベントの一覧を取得する。出欠の人数と、見ている人（userId）の回答も付ける */
export function findEventList(db: Db, filter: EventListFilter, userId: string) {
  const isPast = filter.scope === 'past'
  return (
    db
      .select({
        ...getTableColumns(events),
        goingCount: countAnswers('going'),
        maybeCount: countAnswers('maybe'),
        myStatus: selectMyStatus(userId),
        targetDivisions: selectTargetDivisions(),
        targetUserCount: countTargetUsers(),
        isTarget: sql<boolean>`${isTargetUser(db, userId)}`.mapWith(Boolean),
        categoryLabel: selectCategoryLabel(),
        categoryTone: selectCategoryTone(),
      })
      .from(events)
      // 出欠の人数を数えるため、イベントに全員の回答をつなげてから、イベントごとに 1 行へまとめる
      .leftJoin(eventParticipants, eq(eventParticipants.eventId, events.id))
      .where(and(...buildConditions(db, filter, userId)))
      .groupBy(events.id)
      .orderBy(isPast ? desc(events.startsAt) : asc(events.startsAt))
      .limit(isPast ? 50 : 200)
  )
}

/** 絞り込み条件を、DB に渡す条件の一覧に直す。指定が無いものは入れない */
function buildConditions(db: Db, filter: EventListFilter, userId: string) {
  const now = getNowInJst()
  const conditions: (SQL | undefined)[] = []

  // 時期: 開催中のイベントは「これから」に入れる
  if (filter.scope === 'upcoming') conditions.push(gte(eventEndsAt, now))
  if (filter.scope === 'past') conditions.push(lt(eventEndsAt, now))

  // カレンダー: 表示している期間に始まるイベント
  if (filter.from) conditions.push(gte(events.startsAt, filter.from))
  if (filter.to) conditions.push(lte(events.startsAt, `${filter.to}T23:59`))

  // イベントの種類
  if (filter.category) conditions.push(eq(events.category, filter.category))

  // 自分に関係するイベント
  if (filter.mine === 'target') conditions.push(isTargetUser(db, userId))
  if (filter.mine === 'unanswered') {
    conditions.push(isTargetUser(db, userId), not(hasAnswered(db, userId)))
  }
  if (filter.mine === 'going') conditions.push(hasAnswered(db, userId, 'going'))

  return conditions
}

/** そのユーザーがイベントの対象か。対象の指定が無いイベントは、全員が対象 */
function isTargetUser(db: Db, userId: string) {
  // イベントの対象に指定された部署
  const targetDivisions = db
    .select()
    .from(eventTargetDivisions)
    .where(eq(eventTargetDivisions.eventId, events.id))
  // イベントの対象に指定された個人
  const targetUsers = db
    .select()
    .from(eventTargetUsers)
    .where(eq(eventTargetUsers.eventId, events.id))
  // 対象の個人のうち、このユーザー
  const targetedAsUser = db
    .select()
    .from(eventTargetUsers)
    .where(and(eq(eventTargetUsers.eventId, events.id), eq(eventTargetUsers.userId, userId)))
  // 対象の部署のうち、このユーザーが所属している部署
  const targetedByDivision = db
    .select()
    .from(eventTargetDivisions)
    .innerJoin(userDivisions, eq(userDivisions.division, eventTargetDivisions.division))
    .where(and(eq(eventTargetDivisions.eventId, events.id), eq(userDivisions.userId, userId)))

  const isForEveryone = and(notExists(targetDivisions), notExists(targetUsers))
  return or(isForEveryone, exists(targetedAsUser), exists(targetedByDivision))
}

/** そのユーザーが出欠を回答したか。status を渡すと、その回答をしたか */
function hasAnswered(db: Db, userId: string, status?: RsvpStatus) {
  const answers = db
    .select()
    .from(eventParticipants)
    .where(
      and(
        eq(eventParticipants.eventId, events.id),
        eq(eventParticipants.userId, userId),
        status ? eq(eventParticipants.status, status) : undefined,
      ),
    )
  return exists(answers)
}

// --- 一覧の 1 行に付ける値（SQL で計算する） ---------------------------------------

/** その回答をした人の数 */
function countAnswers(status: RsvpStatus) {
  return sql`count(case when ${eventParticipants.status} = ${status} then 1 end)`.mapWith(Number)
}

/** 見ている人の回答。まだ回答していなければ null */
function selectMyStatus(userId: string) {
  return sql<RsvpStatus | null>`max(case when ${eventParticipants.userId} = ${userId} then ${eventParticipants.status} end)`
}

/** 対象に指定された部署。DB からは JSON の文字列で届くので、配列に直して並べる */
function selectTargetDivisions() {
  return sql`(
    select json_group_array(${eventTargetDivisions.division})
    from ${eventTargetDivisions}
    where ${eventTargetDivisions.eventId} = ${events.id}
  )`.mapWith((json: string) => sortDivisions(JSON.parse(json)))
}

/** 対象に指定された個人の数 */
function countTargetUsers() {
  return sql`(
    select count(*) from ${eventTargetUsers} where ${eventTargetUsers.eventId} = ${events.id}
  )`.mapWith(Number)
}

/** イベントの種類の表示名。種類が消されていたら id をそのまま出す */
function selectCategoryLabel() {
  return sql<string>`coalesce(
    (select ${eventCategories.label} from ${eventCategories} where ${eventCategories.id} = ${events.category}),
    ${events.category}
  )`
}

/** イベントの種類の色。種類が消されていたら灰色（neutral）にする */
function selectCategoryTone() {
  return sql<CategoryTone>`coalesce(
    (select ${eventCategories.tone} from ${eventCategories} where ${eventCategories.id} = ${events.category}),
    'neutral'
  )`
}
