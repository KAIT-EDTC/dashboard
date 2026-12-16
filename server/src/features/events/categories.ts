import { asc, count, eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { eventCategoriesSaveSchema } from '@edtc/shared'
import { createDb } from '../../db'
import { eventCategories, events } from '../../db/schema'
import type { AppEnv } from '../../env'
import { badRequest, conflict } from '../../lib/errors'
import { validate } from '../../lib/validator'
import { assertAdmin } from '../../middleware/auth'

/** イベントの種類。誰でも読めて、変更は管理者だけが一括で保存する */
export const eventCategoriesRoute = new Hono<AppEnv>()
  .get('/', async (c) => {
    const categories = await createDb(c.env)
      .select({
        id: eventCategories.id,
        label: eventCategories.label,
        tone: eventCategories.tone,
        hasReport: eventCategories.hasReport,
        hasLightReport: eventCategories.hasLightReport,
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
    const { categories: next } = c.req.valid('json')
    const db = createDb(c.env)

    const current = await db.select().from(eventCategories)
    const currentById = new Map(current.map((category) => [category.id, category]))
    const keptIds = new Set<string>()
    for (const category of next) {
      if (!category.id) continue
      if (!currentById.has(category.id)) throw badRequest('種類が見つかりません。画面を読み込み直してください')
      if (keptIds.has(category.id)) throw badRequest('同じ種類が重複しています')
      keptIds.add(category.id)
    }
    const duplicated = next.map((category) => category.label).find((label, index, labels) => labels.indexOf(label) !== index)
    if (duplicated) throw conflict(`同じ名前の種類があります: ${duplicated}`)

    const removed = current.filter((category) => !keptIds.has(category.id))
    for (const category of removed) {
      const used = await db.select({ id: events.id }).from(events).where(eq(events.category, category.id)).all()
      if (used.length > 0) throw conflict(`「${category.label}」は${used.length}件のイベントで使われているため削除できません`)
    }

    const renamed = new Set(
      next.flatMap((category) => {
        const before = category.id ? currentById.get(category.id) : undefined
        return before && before.label !== category.label ? [before.id] : []
      }),
    )
    // 名前以外の設定（色・報告書・簡易報告書）
    const rules = (category: (typeof next)[number]) => ({
      tone: category.tone,
      hasReport: category.hasReport,
      hasLightReport: category.hasLightReport,
    })
    // 名前の入れ替えなどでも一意制約に当たらないよう、先に仮の名前へ退避してから確定させる
    const statements = [
      ...[...renamed].map((id) => db.update(eventCategories).set({ label: `__renaming__${id}` }).where(eq(eventCategories.id, id))),
      ...removed.map((category) => db.delete(eventCategories).where(eq(eventCategories.id, category.id))),
      ...next.map((category, index) =>
        category.id
          ? db
              .update(eventCategories)
              .set({ label: category.label, ...rules(category), sortOrder: index })
              .where(eq(eventCategories.id, category.id))
          : db.insert(eventCategories).values({ id: crypto.randomUUID(), label: category.label, ...rules(category), sortOrder: index }),
      ),
    ]
    await db.batch(statements as [(typeof statements)[number], ...typeof statements])
    return c.json({ ok: true })
  })
