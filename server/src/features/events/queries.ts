import { eq } from 'drizzle-orm'
import type { Db } from '../../db'
import { events } from '../../db/schema'
import { notFound } from '../../lib/errors'

/** イベントを読む。なければ 404 */
export async function findEvent(db: Db, id: string) {
  const event = await db.select().from(events).where(eq(events.id, id)).get()
  if (!event) throw notFound('イベントが見つかりません')
  return event
}
