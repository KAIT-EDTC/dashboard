/**
 * ブログ記事の形式。ダッシュボードが EDTCHP に PR する記事は次の形になる:
 *
 *   <BLOG_CONTENT_DIR>/<記事ID>/index.md        … frontmatter + Markdown本文
 *   <BLOG_CONTENT_DIR>/<記事ID>/img-xxxxxxxx.webp … 本文・サムネイルの画像（index.md から相対参照）
 *
 * 記事IDは「YY-MM-DD-カテゴリ」（例: 26-05-16-yugyou）。同じ日に同じカテゴリの記事が複数あるときは
 * 「26-05-16-yugyou-2」のように連番が付く（採番はサーバーが提出時に行う）。
 * 旧ルール（YY-MM-DD-slug、例: 26-05-16-yugyou01）で提出済みの記事IDはそのまま使い続ける。
 */

/**
 * 記事のカテゴリ（記事ごとに1つ）。id は記事IDの末尾・EDTCHPのフォルダ名と、サイトの一覧ページのURLになる。
 * サイトはこのカテゴリごとに記事を並べる。遊行塾・レク以外は、学内か学外かで選ぶ。
 * EDTCHP_v2 の src/lib/categories.ts の BLOG_CATEGORIES と必ず同じにする（増やすときは両方のリポジトリを直す）
 */
export const BLOG_CATEGORIES = [
  { id: 'yugyou', label: '遊行塾' },
  { id: 'offcampus', label: '学外イベント' },
  { id: 'oncampus', label: '学内イベント' },
  { id: 'play', label: 'レク' },
] as const
export type BlogCategoryId = (typeof BLOG_CATEGORIES)[number]['id']
export const BLOG_CATEGORY_IDS = BLOG_CATEGORIES.map((category) => category.id) as [
  BlogCategoryId,
  ...BlogCategoryId[],
]
export const isBlogCategoryId = (value: string): value is BlogCategoryId =>
  (BLOG_CATEGORY_IDS as readonly string[]).includes(value)
export const getCategoryLabel = (id: string) =>
  BLOG_CATEGORIES.find((category) => category.id === id)?.label ?? ''

export const BLOG_STATUSES = ['draft', 'in_review', 'published'] as const
export type BlogStatus = (typeof BLOG_STATUSES)[number]
export const BLOG_STATUS_LABELS: Record<BlogStatus, string> = {
  draft: '下書き',
  in_review: 'レビュー中',
  published: '公開済み',
}

/** アップロードした画像のファイル名。記事フォルダの中にこの名前で置かれる */
export const IMAGE_FILE_PATTERN = /^img-[a-z0-9]{8}\.webp$/

export type BlogPostContent = {
  title: string
  /** イベント実施日 YYYY-MM-DD */
  eventDate: string
  /** カテゴリID（BLOG_CATEGORIES）。未選択（下書き）は '' */
  category: BlogCategoryId | ''
  /** 記事一覧・OGPに使う短い説明 */
  description: string
  authorName: string
  /** サイトの「ピックアップ」に載せるか */
  pickup: boolean
  /** サムネイル画像のファイル名 */
  thumbnail: string | null
  /** Markdown。画像は ![説明](./img-xxxxxxxx.webp) で参照する */
  body: string
}

/** 2026-05-16 + yugyou → 26-05-16-yugyou（連番を付ける前の記事ID） */
export function buildArticleIdBase(eventDate: string, category: string): string {
  const isDate = /^\d{4}-\d{2}-\d{2}$/.test(eventDate)
  if (!isDate || !isBlogCategoryId(category)) return ''

  // 西暦の上 2 桁を除く（2026-05-16 → 26-05-16）
  const shortDate = eventDate.slice(2)
  return `${shortDate}-${category}`
}

/** buildArticleIdBase の形に連番を付けた形（base または base-2, base-3…）か */
export function matchesArticleIdBase(articleId: string, base: string): boolean {
  if (!base) return false
  if (articleId === base) return true

  // base-2 のように、2 以上の番号が後ろに付いた形か
  const numberedPattern = new RegExp(`^${base}-[2-9]\\d*$`)
  return numberedPattern.test(articleId)
}

/** Markdown の画像 ![説明](パス) と ![説明](パス "タイトル")。1 つ目の () が説明、2 つ目がパス */
const MARKDOWN_IMAGE_PATTERN = /!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g

/** 本文中の画像（![alt](src)）をすべて取り出す */
export function findImagesInBody(body: string): { alt: string; src: string }[] {
  const matches = [...body.matchAll(MARKDOWN_IMAGE_PATTERN)]
  return matches.map((matched) => ({ alt: matched[1].trim(), src: matched[2] }))
}

/** ./img-xxxxxxxx.webp → img-xxxxxxxx.webp（アップロード画像でなければ null） */
export function parseUploadedImageName(src: string): string | null {
  const name = src.replace(/^\.\//, '')
  return IMAGE_FILE_PATTERN.test(name) ? name : null
}

/** 記事が使っている画像のファイル名（サムネイル＋本文） */
export function listReferencedImages(
  content: Pick<BlogPostContent, 'thumbnail' | 'body'>,
): string[] {
  const names: string[] = []
  if (content.thumbnail) names.push(content.thumbnail)
  for (const image of findImagesInBody(content.body)) {
    const name = parseUploadedImageName(image.src)
    if (name) names.push(name)
  }

  // 同じ画像を何度も使っていても、1 回だけ数える
  return [...new Set(names)]
}

/** YAMLの文字列。JSONの文字列リテラルはそのままYAMLのダブルクォート文字列として読める */
const toYamlString = (value: string) => JSON.stringify(value)

/** index.md の中身（frontmatter + 本文） */
export function buildMarkdown(content: BlogPostContent): string {
  const frontmatter = [
    `title: ${toYamlString(content.title.trim())}`,
    `date: ${content.eventDate}`,
    `author: ${toYamlString(content.authorName.trim())}`,
    `description: ${toYamlString(content.description.trim())}`,
    `category: ${content.category}`,
  ]
  if (content.pickup) frontmatter.push('pickup: true')
  if (content.thumbnail) frontmatter.push(`thumbnail: ./${content.thumbnail}`)

  const body = content.body.replace(/\r\n/g, '\n').trim()
  return `---\n${frontmatter.join('\n')}\n---\n\n${body}\n`
}

/** PR作成（提出）前のチェック。サイトはカテゴリで記事を分けるので、旧ルールの記事IDを持つ記事もカテゴリは必須 */
export function validateForSubmit(content: BlogPostContent): string[] {
  return [...validateInfoForSubmit(content), ...validateBodyForSubmit(content)]
}

/** 提出前チェックのうち「記事の情報」（タイトル・日付・カテゴリ・説明文・執筆者・サムネイル）の分 */
export function validateInfoForSubmit(content: BlogPostContent): string[] {
  const errors: string[] = []
  if (!content.title.trim()) errors.push('タイトルを入力してください')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(content.eventDate))
    errors.push('イベント実施日を入力してください')
  if (!isBlogCategoryId(content.category)) errors.push('カテゴリを選択してください')
  if (!content.description.trim()) errors.push('一覧用の説明文を入力してください')
  if (!content.authorName.trim()) errors.push('執筆者名を入力してください')
  if (!content.thumbnail) errors.push('サムネイル画像を設定してください')
  return errors
}

/** 提出前チェックのうち「本文」（本文・画像）の分 */
export function validateBodyForSubmit(content: BlogPostContent): string[] {
  const errors: string[] = []
  if (!content.body.trim()) errors.push('本文を入力してください')
  if (/<\s*(img|script|iframe)\b/i.test(content.body)) {
    errors.push(
      '本文にHTMLの画像・スクリプトタグは使えません。画像は ![説明](...) の形で追加してください',
    )
  }
  for (const image of findImagesInBody(content.body)) {
    if (!parseUploadedImageName(image.src)) {
      errors.push(`外部の画像は使えません。アップロードしてください: ${image.src}`)
    } else if (!image.alt) {
      errors.push(`画像に説明（alt）を入力してください: ${image.src}`)
    }
  }
  return errors
}
