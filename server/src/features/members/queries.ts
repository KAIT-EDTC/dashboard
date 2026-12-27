import { eq } from 'drizzle-orm'
import type { Db } from '../../db'
import { users } from '../../db/schema'

/** 通知に載せる名前（姓と名） */
export async function findUserName(db: Db, userId: string): Promise<string> {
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
