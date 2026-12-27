import { and, eq, ne } from 'drizzle-orm'
import { buildArticleIdBase, matchesArticleIdBase, type BlogPostContent } from '@edtc/shared'
import type { Db } from '../../db'
import { blogPosts } from '../../db/schema'
import { badRequest } from '../../lib/errors'
import type { BlogPublisher } from './publisher'

/**
 * 提出する記事の記事IDを決める。
 *
 * - 公開済みなら変わらない
 * - すでに今の日付・カテゴリに合うID（または旧ルールで提出済みのID）を持っていれば、そのまま使う
 * - それ以外は「YY-MM-DD-カテゴリ」から始めて、使用済みなら -2, -3… と連番を付ける
 *   （使用済み = 他の提出済み記事のID、または EDTCHP にすでにあるフォルダ）
 */
export async function resolveArticleId(
  db: Db,
  publisher: BlogPublisher,
  post: { id: string; articleId: string | null; publishedAt: string | null },
  content: BlogPostContent,
): Promise<string> {
  if (post.publishedAt && post.articleId) return post.articleId

  const base = buildArticleIdBase(content.eventDate, content.category)
  if (post.articleId) {
    const canKeep = !content.category || matchesArticleIdBase(post.articleId, base)
    if (canKeep) return post.articleId
  }
  if (!base) throw badRequest('イベント実施日とカテゴリを入力してください')

  for (let number = 1; number <= 99; number++) {
    const candidate = number === 1 ? base : `${base}-${number}`
    const isUsed =
      (await isUsedByOtherPost(db, candidate, post.id)) || (await publisher.hasArticle(candidate))
    if (!isUsed) return candidate
  }
  throw badRequest('同じ日付・カテゴリの記事が多すぎます')
}

/** ほかの提出済みの記事が、その記事IDを使っているか */
async function isUsedByOtherPost(db: Db, articleId: string, postId: string): Promise<boolean> {
  const otherPost = await db
    .select({ id: blogPosts.id })
    .from(blogPosts)
    .where(
      and(
        eq(blogPosts.articleId, articleId),
        ne(blogPosts.id, postId),
        ne(blogPosts.status, 'draft'),
      ),
    )
    .get()
  return otherPost !== undefined
}
