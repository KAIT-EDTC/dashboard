import { listReferencedImages, type BlogPostContent } from '@edtc/shared'
import type { blogPosts } from '../../db/schema'

type PostRow = typeof blogPosts.$inferSelect

/** DBの行から記事の中身だけを取り出す（キー順を固定して比較できるようにする） */
export function pickContent(post: Pick<PostRow, keyof BlogPostContent>): BlogPostContent {
  return {
    title: post.title,
    eventDate: post.eventDate,
    category: post.category,
    description: post.description,
    authorName: post.authorName,
    pickup: post.pickup,
    thumbnail: post.thumbnail,
    body: post.body,
  }
}

/** 記事が使っている画像のファイル名。まだ提出していない（content が無い）記事なら空 */
export function listImages(content: BlogPostContent | null | undefined): string[] {
  return content ? listReferencedImages(content) : []
}

/** 前の形式で保存された記事の中身。今は無い項目（series・tags）が入っていることがある */
type LegacySnapshot = Omit<BlogPostContent, 'category' | 'pickup'> & {
  category?: string
  series?: string
  pickup?: boolean
  tags?: string[]
}

/** 前の形式で使っていたイベント種別の、今のカテゴリでの id。event と other は、学内か学外か決められないので未選択にする */
const LEGACY_CATEGORY_IDS: Record<string, string> = {
  outreach: 'offcampus',
  event: '',
  other: '',
}

/**
 * 古い形式で提出した内容を今の形に揃える。
 * - series（category の旧名）で保存されている / category も series もなく slug がある（最初の形式）
 * - タグとイベント種別が別だった形式（tags があり pickup がない。種別 outreach は学外イベントに、event / other は未選択に）
 */
export function normalizeSnapshot(snapshot: BlogPostContent): BlogPostContent {
  const legacy = snapshot as LegacySnapshot
  const savedCategory = legacy.category ?? legacy.series ?? ''
  const category = LEGACY_CATEGORY_IDS[savedCategory] ?? savedCategory
  const hasPickupTag = legacy.tags?.includes('ピックアップ') ?? false

  return pickContent({
    ...snapshot,
    category,
    pickup: legacy.pickup ?? hasPickupTag,
  })
}

/** 最後に提出したときから、記事の中身を変えたか */
export function hasUnsubmittedChanges(post: PostRow): boolean {
  if (!post.submittedContent) return false

  const currentContent = JSON.stringify(pickContent(post))
  const submittedContent = JSON.stringify(normalizeSnapshot(post.submittedContent))
  return currentContent !== submittedContent
}
