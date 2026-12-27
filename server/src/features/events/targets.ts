import { asc, eq, inArray, or } from 'drizzle-orm'
import type { BatchItem } from 'drizzle-orm/batch'
import type { Division } from '@edtc/shared'
import type { Db } from '../../db'
import { eventTargetDivisions, eventTargetUsers, userDivisions, users } from '../../db/schema'
import { badRequest } from '../../lib/errors'

/** イベントの対象者を取得する（対象に指定された個人と、対象の部署に今所属している人）。対象の指定が無ければ空 */
export function findTargetMembers(db: Db, eventId: string) {
  // 対象に指定された個人
  const targetUserIds = db
    .select({ id: eventTargetUsers.userId })
    .from(eventTargetUsers)
    .where(eq(eventTargetUsers.eventId, eventId))
  // 対象に指定された部署
  const targetDivisions = db
    .select({ division: eventTargetDivisions.division })
    .from(eventTargetDivisions)
    .where(eq(eventTargetDivisions.eventId, eventId))
  // その部署に所属している人
  const divisionMemberIds = db
    .select({ id: userDivisions.userId })
    .from(userDivisions)
    .where(inArray(userDivisions.division, targetDivisions))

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
    .where(or(inArray(users.id, targetUserIds), inArray(users.id, divisionMemberIds)))
    .orderBy(asc(users.enrollmentYear), asc(users.lastNameKana), asc(users.firstNameKana))
}

/** 通知などに使う対象の表記（例: 広報部・企画部 ＋ 2人）。全員向けなら null */
export function formatTargetLabel(divisions: Division[], userCount: number): string | null {
  const parts: string[] = []
  if (divisions.length > 0) parts.push(divisions.join('・'))
  if (userCount > 0) parts.push(`${userCount}人`)
  return parts.length > 0 ? parts.join(' ＋ ') : null
}

/** 対象に指定されたメンバーが、すべて登録されているか確かめる */
export async function assertUsersExist(db: Db, userIds: string[]) {
  if (userIds.length === 0) return
  const found = await db.select({ id: users.id }).from(users).where(inArray(users.id, userIds))
  if (found.length !== userIds.length)
    throw badRequest('対象のメンバーが見つかりません。画面を読み込み直してください')
}

/** 対象の指定を、送られた内容に置き換える文を作る（イベントの保存と一緒に実行する） */
export function buildTargetStatements(
  db: Db,
  eventId: string,
  divisions: Division[],
  userIds: string[],
): BatchItem<'sqlite'>[] {
  const statements: BatchItem<'sqlite'>[] = [
    db.delete(eventTargetDivisions).where(eq(eventTargetDivisions.eventId, eventId)),
    db.delete(eventTargetUsers).where(eq(eventTargetUsers.eventId, eventId)),
  ]
  // 0 件の insert はエラーになるので、指定があるときだけ足す
  if (divisions.length > 0) {
    const rows = divisions.map((division) => ({ eventId, division }))
    statements.push(db.insert(eventTargetDivisions).values(rows))
  }
  if (userIds.length > 0) {
    const rows = userIds.map((userId) => ({ eventId, userId }))
    statements.push(db.insert(eventTargetUsers).values(rows))
  }
  return statements
}
