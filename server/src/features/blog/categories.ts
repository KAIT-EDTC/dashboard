import { z } from 'zod'
import { BLOG_CATEGORY_ID_PATTERN, type BlogCategory } from '@edtc/shared'
import type { Bindings } from '../../env'

const categoriesSchema = z.array(
  z.object({
    id: z.string().regex(BLOG_CATEGORY_ID_PATTERN),
    label: z.string().min(1),
  }),
)

/**
 * ブログのカテゴリの一覧を、HP（EDTCHP_v2）が公開している <BLOG_SITE_URL>/blog/categories.json から読む。
 * 一覧の元は EDTCHP_v2 の src/lib/categories.ts で、追加や表示名の変更は HP 側だけで行う。
 *
 * HP につながらないときや、形が正しくないときは空の配列を返す。
 * カテゴリが読めなくても、記事の閲覧や下書きの保存は続けられるようにするため
 */
export async function fetchBlogCategories(env: Bindings): Promise<BlogCategory[]> {
  try {
    const siteUrl = env.BLOG_SITE_URL.replace(/\/+$/, '')
    // HP の応答が遅いときに、編集画面を待たせすぎないよう 3 秒で打ち切る
    const res = await fetch(`${siteUrl}/blog/categories.json`, {
      signal: AbortSignal.timeout(3000),
    })
    if (!res.ok) throw new Error(`HP が ${res.status} を返しました`)
    return categoriesSchema.parse(await res.json())
  } catch (error) {
    console.error('ブログのカテゴリを読み込めませんでした', error)
    return []
  }
}
