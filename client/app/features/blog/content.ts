import type { BlogPostContent } from '@edtc/shared'

/** APIの記事データから編集対象の部分だけを取り出す（キー順はサーバーと同じ） */
export function pickContent(post: BlogPostContent): BlogPostContent {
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
