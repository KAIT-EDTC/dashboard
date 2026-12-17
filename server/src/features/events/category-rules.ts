import { eq, sql } from 'drizzle-orm'
import type { Db } from '../../db'
import { eventCategories, events } from '../../db/schema'

/**
 * イベントの種類ごとの決まり（「イベント設定」で管理者が変える）。
 * 報告書を書くか・簡易報告書を書くか。種類が見つからなければ報告書は「書く」、簡易報告書は「書かない」とみなす
 */

/** イベント（events を from/join しているクエリ）が報告書を書くか */
export const eventHasReport = sql<boolean>`coalesce((select ${eventCategories.hasReport} from ${eventCategories} where ${eventCategories.id} = ${events.category}), 1)`.mapWith(Boolean)

/** 1つの種類の決まり */
export async function rulesOf(db: Db, category: string): Promise<{ hasReport: boolean; hasLightReport: boolean }> {
  const row = await db
    .select({ hasReport: eventCategories.hasReport, hasLightReport: eventCategories.hasLightReport })
    .from(eventCategories)
    .where(eq(eventCategories.id, category))
    .get()
  return row ?? { hasReport: true, hasLightReport: false }
}
