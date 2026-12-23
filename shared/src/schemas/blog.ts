import { z } from 'zod'
import { BLOG_CATEGORY_ID_PATTERN, IMAGE_FILE_PATTERN, type BlogPostContent } from '../blog'

/** 下書き保存用。提出時のチェックは validateForSubmit で行う */
export const blogPostInputSchema = z.object({
  title: z.string().max(100, 'タイトルが長すぎます'),
  eventDate: z.union([z.literal(''), z.iso.date()]),
  /** カテゴリのID。下書きでは未選択（''）も許す。HP の一覧にあるかは、提出時にサーバーで確かめる */
  category: z.union([z.literal(''), z.string().regex(BLOG_CATEGORY_ID_PATTERN)]),
  description: z.string().max(300, '説明文が長すぎます'),
  authorName: z.string().max(50),
  pickup: z.boolean(),
  thumbnail: z.string().regex(IMAGE_FILE_PATTERN).nullable(),
  body: z.string().max(50_000, '本文が長すぎます'),
}) satisfies z.ZodType<BlogPostContent>

/** アップロード画像の上限（クライアント側でWebP・最大1600pxに変換してから送る） */
export const MAX_IMAGE_BYTES = 1_500_000
