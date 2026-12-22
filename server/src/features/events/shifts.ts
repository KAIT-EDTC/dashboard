import { and, asc, eq, inArray, ne, sql } from 'drizzle-orm'
import type { BatchItem } from 'drizzle-orm/batch'
import { Hono } from 'hono'
import {
  availabilitySchema,
  toDateTime,
  listShiftDays,
  listShiftHours,
  shiftJoinSchema,
  isOverlapping,
} from '@edtc/shared'
import { createDb, type Db } from '../../db'
import { eventParticipants, events, eventShiftMembers, eventShifts } from '../../db/schema'
import type { AppEnv } from '../../env'
import { badRequest, conflict, notFound } from '../../lib/errors'
import { validate } from '../../lib/validator'
import { findEvent } from './queries'

type ShiftSettings = Pick<
  typeof events.$inferSelect,
  'startsAt' | 'endsAt' | 'hasShifts' | 'shiftStartHour' | 'shiftEndHour' | 'shiftSplitHour'
>

type ShiftTime = { label: string; startsAt: string; endsAt: string }

/** イベントの設定から、作るシフトの名前と時間を決める。1 日ごとに、区切りの時刻があれば午前と午後の 2 つ、無ければ 1 つ作る */
function buildShiftTimes(event: ShiftSettings): ShiftTime[] {
  const { shiftStartHour, shiftEndHour, shiftSplitHour } = event
  if (!event.hasShifts || shiftStartHour === null || shiftEndHour === null) return []

  const shiftTimes: ShiftTime[] = []
  for (const day of listShiftDays(event)) {
    if (shiftSplitHour === null) {
      shiftTimes.push(buildShiftTime('シフト', day, shiftStartHour, shiftEndHour))
    } else {
      shiftTimes.push(buildShiftTime('午前', day, shiftStartHour, shiftSplitHour))
      shiftTimes.push(buildShiftTime('午後', day, shiftSplitHour, shiftEndHour))
    }
  }
  return shiftTimes
}

function buildShiftTime(label: string, day: string, startHour: number, endHour: number): ShiftTime {
  return { label, startsAt: toDateTime(day, startHour), endsAt: toDateTime(day, endHour) }
}

/** 2 つの設定から作るシフトが、名前も時間もすべて同じか */
function hasSameShiftTimes(settings: ShiftSettings, otherSettings: ShiftSettings): boolean {
  const shiftTimes = JSON.stringify(buildShiftTimes(settings))
  const otherShiftTimes = JSON.stringify(buildShiftTimes(otherSettings))
  return shiftTimes === otherShiftTimes
}

/**
 * イベントを保存するときに一緒に実行する、シフトを作り直す文を作る（ここではまだ実行しない）。
 *
 * - シフトを使わない設定にした: 今あるシフトを消す
 * - シフトの時間が変わっていない: 何もしない
 * - シフトの時間が変わった: 今あるシフトを消して作り直し、入っていた人を新しいシフトに入れ直す
 *
 * previous は保存する前の設定。新しく作るイベントなら null
 */
export async function buildShiftStatements(
  db: Db,
  eventId: string,
  next: ShiftSettings,
  previous: ShiftSettings | null,
): Promise<BatchItem<'sqlite'>[]> {
  const deleteShifts = db.delete(eventShifts).where(eq(eventShifts.eventId, eventId))
  if (!next.hasShifts) return previous?.hasShifts ? [deleteShifts] : []
  if (previous?.hasShifts && hasSameShiftTimes(previous, next)) return []

  const currentMembers = previous ? await listShiftMembers(db, eventId) : []
  const newShifts = buildShiftTimes(next).map((shiftTime) => ({
    ...shiftTime,
    id: crypto.randomUUID(),
    eventId,
  }))
  const newMembers = assignToNewShifts(currentMembers, newShifts)

  // 0 件の insert はエラーになるので、入れるものがあるときだけ足す
  const statements: BatchItem<'sqlite'>[] = [deleteShifts]
  if (newShifts.length > 0) statements.push(db.insert(eventShifts).values(newShifts))
  if (newMembers.length > 0) statements.push(db.insert(eventShiftMembers).values(newMembers))
  return statements
}

type ShiftMember = ShiftTime & { userId: string }

/** イベントのシフトに入っている人と、入っているシフトの名前・時間を取得する */
function listShiftMembers(db: Db, eventId: string): Promise<ShiftMember[]> {
  return db
    .select({
      userId: eventShiftMembers.userId,
      label: eventShifts.label,
      startsAt: eventShifts.startsAt,
      endsAt: eventShifts.endsAt,
    })
    .from(eventShiftMembers)
    .innerJoin(eventShifts, eq(eventShifts.id, eventShiftMembers.shiftId))
    .where(eq(eventShifts.eventId, eventId))
}

/**
 * 前のシフトに入っていた人を、新しいシフトに割り当てる。
 * 同じ日の同じ名前（午前・午後）のシフトに入れる。それが無ければ（区切りの時刻を足した・外したとき）、
 * 同じ日の時間が重なるシフトに入れる。どちらも無ければ外れる
 */
function assignToNewShifts(members: ShiftMember[], newShifts: (ShiftTime & { id: string })[]) {
  const assigned: { shiftId: string; userId: string }[] = []

  for (const member of members) {
    const day = member.startsAt.slice(0, 10)
    const sameDayShifts = newShifts.filter((shift) => shift.startsAt.slice(0, 10) === day)
    const newShift =
      sameDayShifts.find((shift) => shift.label === member.label) ??
      sameDayShifts.find((shift) => isOverlapping(shift, member))
    if (!newShift) continue

    // 午前と午後の両方に入っていた人は、同じシフトに 2 回割り当たることがあるので、1 回だけ入れる
    const isAssigned = assigned.some(
      ({ shiftId, userId }) => shiftId === newShift.id && userId === member.userId,
    )
    if (!isAssigned) assigned.push({ shiftId: newShift.id, userId: member.userId })
  }
  return assigned
}

/** シフトを 1 つ取得する。そのイベントのシフトでなければ 404 */
async function findShift(db: Db, eventId: string, shiftId: string) {
  const shift = await db
    .select()
    .from(eventShifts)
    .where(and(eq(eventShifts.id, shiftId), eq(eventShifts.eventId, eventId)))
    .get()
  if (!shift) throw notFound('シフトが見つかりません')
  return shift
}

/** シフトに入れるのは、参加か未定と回答した人だけ */
async function assertParticipating(db: Db, eventId: string, userId: string) {
  const participant = await db
    .select({ status: eventParticipants.status })
    .from(eventParticipants)
    .where(and(eq(eventParticipants.eventId, eventId), eq(eventParticipants.userId, userId)))
    .get()
  if (!participant || participant.status === 'declined')
    throw badRequest('シフトに入るには、先に出欠で「参加」か「未定」と回答してください')
}

/** 同じイベントの別のシフトと時間が重ならないか（1人が同時に2か所には入れない） */
async function assertNoOverlap(
  db: Db,
  eventId: string,
  shift: typeof eventShifts.$inferSelect,
  userId: string,
) {
  // このイベントで、すでに入っている別のシフト
  const otherShifts = await db
    .select({
      label: eventShifts.label,
      startsAt: eventShifts.startsAt,
      endsAt: eventShifts.endsAt,
    })
    .from(eventShiftMembers)
    .innerJoin(eventShifts, eq(eventShifts.id, eventShiftMembers.shiftId))
    .where(
      and(
        eq(eventShifts.eventId, eventId),
        eq(eventShiftMembers.userId, userId),
        ne(eventShifts.id, shift.id),
      ),
    )
  const overlapping = otherShifts.find((otherShift) => isOverlapping(otherShift, shift))
  if (!overlapping) return

  const startTime = overlapping.startsAt.slice(11)
  const endTime = overlapping.endsAt.slice(11)
  throw conflict(`同じ時間帯の「${overlapping.label}」（${startTime}〜${endTime}）に入っています`)
}

/** /api/events/:id/shifts — シフトはイベントの設定から作る。参加者は自分で入る／外れると、入ったシフトの中で出られない時間を決める */
export const eventShiftsRoute = new Hono<AppEnv>()
  // 入っているシフトの中で、自分が出られない時間（1時間ごと）を置き換える。シフトの外の時間は捨てる
  .put('/availability', validate('json', availabilitySchema), async (c) => {
    const { userId } = c.get('session')
    const db = createDb(c.env)
    const event = await findEvent(db, c.req.param('id')!)
    if (!event.hasShifts) throw badRequest('このイベントにはシフトがありません')

    // 自分が入っているシフト
    const myShifts = await db
      .select({
        startsAt: eventShifts.startsAt,
        endsAt: eventShifts.endsAt,
      })
      .from(eventShiftMembers)
      .innerJoin(eventShifts, eq(eventShifts.id, eventShiftMembers.shiftId))
      .where(and(eq(eventShifts.eventId, event.id), eq(eventShiftMembers.userId, userId)))
    // シフトごとの 1 時間刻みの一覧を、1 つの配列にまとめる
    const myShiftHours = myShifts.flatMap((shift) => listShiftHours(shift))
    // 同じ時間が 2 回送られてきても、Set で 1 つにする
    const sentHours = [...new Set(c.req.valid('json').unavailable)]
    const unavailable = sentHours.filter((hour) => myShiftHours.includes(hour)).sort()

    await db
      .update(eventParticipants)
      .set({ unavailable })
      .where(and(eq(eventParticipants.eventId, event.id), eq(eventParticipants.userId, userId)))
    return c.json({ ok: true })
  })

  // 自分がシフトに入る／外れる
  .put('/:shiftId/me', validate('json', shiftJoinSchema), async (c) => {
    const { joined } = c.req.valid('json')
    const { userId } = c.get('session')
    const db = createDb(c.env)
    const event = await findEvent(db, c.req.param('id')!)
    const shift = await findShift(db, event.id, c.req.param('shiftId'))

    if (!joined) {
      await db
        .delete(eventShiftMembers)
        .where(and(eq(eventShiftMembers.shiftId, shift.id), eq(eventShiftMembers.userId, userId)))
      return c.json({ ok: true })
    }

    await assertParticipating(db, event.id, userId)
    await assertNoOverlap(db, event.id, shift, userId)
    await db.insert(eventShiftMembers).values({ shiftId: shift.id, userId }).onConflictDoNothing()
    return c.json({ ok: true })
  })

/** 自分が入っている、まだ終わっていないシフトを、早い順に取得する（ホーム用） */
export function listMyUpcomingShifts(db: Db, userId: string, now: string) {
  return db
    .select({
      id: eventShifts.id,
      label: eventShifts.label,
      startsAt: eventShifts.startsAt,
      endsAt: eventShifts.endsAt,
      eventId: events.id,
      eventTitle: events.title,
    })
    .from(eventShiftMembers)
    .innerJoin(eventShifts, eq(eventShifts.id, eventShiftMembers.shiftId))
    .innerJoin(events, eq(events.id, eventShifts.eventId))
    .where(and(eq(eventShiftMembers.userId, userId), sql`${eventShifts.endsAt} >= ${now}`))
    .orderBy(asc(eventShifts.startsAt))
}

/** 不参加にした人を、そのイベントのシフトから外す文（ほかの変更と一緒に実行する） */
export function buildLeaveShiftsStatement(db: Db, eventId: string, userId: string) {
  const shiftIds = db
    .select({ id: eventShifts.id })
    .from(eventShifts)
    .where(eq(eventShifts.eventId, eventId))
  return db
    .delete(eventShiftMembers)
    .where(and(eq(eventShiftMembers.userId, userId), inArray(eventShiftMembers.shiftId, shiftIds)))
}
