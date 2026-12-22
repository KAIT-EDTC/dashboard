import { asc, count, eq } from 'drizzle-orm'
import type { BatchItem } from 'drizzle-orm/batch'
import { Hono } from 'hono'
import type { z } from 'zod'
import { eventCategoriesSaveSchema } from '@edtc/shared'
import { createDb, type Db } from '../../db'
import { eventCategories, events } from '../../db/schema'
import type { AppEnv } from '../../env'
import { badRequest, conflict } from '../../lib/errors'
import { validate } from '../../lib/validator'
import { assertAdmin } from '../../middleware/auth'

type CategoryRow = typeof eventCategories.$inferSelect
type SentCategory = z.output<typeof eventCategoriesSaveSchema>['categories'][number]
/** まとめて実行する（batch に渡す）DB の変更 1 つ分 */
type Statement = BatchItem<'sqlite'>

/** 送られた種類が、今あるものか新しいもので、id と名前が重なっていないか確かめる */
function assertValidCategories(sentCategories: SentCategory[], currentCategories: CategoryRow[]) {
  const currentIds = new Set(currentCategories.map((category) => category.id))
  const checkedIds = new Set<string>()
  for (const category of sentCategories) {
    // 新しく追加する種類には、まだ id が無い
    if (!category.id) continue
    if (!currentIds.has(category.id))
      throw badRequest('種類が見つかりません。画面を読み込み直してください')
    if (checkedIds.has(category.id)) throw badRequest('同じ種類が重複しています')
    checkedIds.add(category.id)
  }

  const labels = sentCategories.map((category) => category.label)
  // 同じ名前が前にもあれば、indexOf は前の方の位置を返す
  const duplicatedLabel = labels.find((label, index) => labels.indexOf(label) !== index)
  if (duplicatedLabel) throw conflict(`同じ名前の種類があります: ${duplicatedLabel}`)
}

/** 削除する種類が、どのイベントでも使われていないか確かめる */
async function assertUnused(db: Db, removedCategories: CategoryRow[]) {
  for (const category of removedCategories) {
    // その種類のイベント
    const usedEvents = await db
      .select({ id: events.id })
      .from(events)
      .where(eq(events.category, category.id))
    if (usedEvents.length > 0)
      throw conflict(
        `「${category.label}」は${usedEvents.length}件のイベントで使われているため削除できません`,
      )
  }
}

/**
 * 名前を変える種類を、先に仮の名前にしておく文。
 * 同じ名前の種類は 2 つ作れないので、2 つの名前を入れ替えるときなどに、途中で重なってエラーになるのを防ぐ
 */
function buildRenameStatements(
  db: Db,
  sentCategories: SentCategory[],
  currentCategories: CategoryRow[],
): Statement[] {
  const renamedCategories = sentCategories.filter((sent) => {
    const current = currentCategories.find((category) => category.id === sent.id)
    return current !== undefined && current.label !== sent.label
  })
  return renamedCategories.map((category) =>
    db
      .update(eventCategories)
      .set({ label: `__renaming__${category.id}` })
      .where(eq(eventCategories.id, category.id!)),
  )
}

function buildDeleteStatements(db: Db, removedCategories: CategoryRow[]): Statement[] {
  return removedCategories.map((category) =>
    db.delete(eventCategories).where(eq(eventCategories.id, category.id)),
  )
}

/** 送られた順番どおりに並ぶように、今ある種類は書き換え、新しい種類は追加する文 */
function buildSaveStatements(db: Db, sentCategories: SentCategory[]): Statement[] {
  return sentCategories.map((category, index) => {
    const values = { label: category.label, tone: category.tone, sortOrder: index }
    if (category.id) {
      return db.update(eventCategories).set(values).where(eq(eventCategories.id, category.id))
    }
    return db.insert(eventCategories).values({ id: crypto.randomUUID(), ...values })
  })
}

/** イベントの種類。誰でも読めて、変更は管理者だけが一括で保存する */
export const eventCategoriesRoute = new Hono<AppEnv>()
  .get('/', async (c) => {
    // すべての種類と、その種類のイベントの数を、並び順どおりに取得する
    const categories = await createDb(c.env)
      .select({
        id: eventCategories.id,
        label: eventCategories.label,
        tone: eventCategories.tone,
        // 使用中の種類は削除できないので、設定画面で先に知らせる
        eventCount: count(events.id),
      })
      .from(eventCategories)
      .leftJoin(events, eq(events.category, eventCategories.id))
      .groupBy(eventCategories.id)
      .orderBy(asc(eventCategories.sortOrder), asc(eventCategories.createdAt))
    return c.json({ categories })
  })

  /**
   * 送られた一覧どおりに種類を追加・名前変更・色変更・並べ替え・削除する（すべて成功するか、何も変わらないか）。
   * イベントは id で種類を持つので、名前を変えてもイベントはそのまま。使用中の種類は削除できない。
   */
  .put('/', validate('json', eventCategoriesSaveSchema), async (c) => {
    assertAdmin(c.get('session'))
    const { categories: sentCategories } = c.req.valid('json')
    const db = createDb(c.env)

    const currentCategories = await db.select().from(eventCategories)
    assertValidCategories(sentCategories, currentCategories)

    const sentIds = sentCategories.map((category) => category.id)
    const removedCategories = currentCategories.filter((category) => !sentIds.includes(category.id))
    await assertUnused(db, removedCategories)

    const statements = [
      ...buildRenameStatements(db, sentCategories, currentCategories),
      ...buildDeleteStatements(db, removedCategories),
      ...buildSaveStatements(db, sentCategories),
    ]
    // batch は 1 件以上あることを型で求める。種類は必ず 1 つ以上送られてくる（スキーマで確かめている）
    await db.batch(statements as [Statement, ...Statement[]])
    return c.json({ ok: true })
  })
