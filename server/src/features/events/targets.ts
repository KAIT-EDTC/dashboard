import { asc, eq, inArray, or } from 'drizzle-orm'
import type { Division } from '@edtc/shared'
import type { Db } from '../../db'
import { eventTargetDivisions, eventTargetUsers, userDivisions, users } from '../../db/schema'
import { badRequest } from '../../lib/errors'

/** 対象の個人と、対象の部署に今所属している人。対象の指定が無ければ空 */
export function findTargetMembers(db: Db, eventId: string) {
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
export function formatTargetLabel(divisions: Division[], userCount: number): string | null {
  const parts = [divisions.join('・'), userCount > 0 ? `${userCount}人` : ''].filter(Boolean)
  return parts.length > 0 ? parts.join(' ＋ ') : null
}

export async function assertUsersExist(db: Db, userIds: string[]) {
  if (userIds.length === 0) return
  const found = await db.select({ id: users.id }).from(users).where(inArray(users.id, userIds))
  if (found.length !== userIds.length)
    throw badRequest('対象のメンバーが見つかりません。画面を読み込み直してください')
}

/** 対象の指定を送られた内容に置き換える文（イベントの保存と同じ batch で実行する） */
export function buildTargetStatements(
  db: Db,
  eventId: string,
  divisions: Division[],
  userIds: string[],
) {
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
