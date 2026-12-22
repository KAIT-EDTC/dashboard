import { and, desc, eq, inArray, lt, ne, notInArray, or } from 'drizzle-orm'
import { Hono } from 'hono'
import { HTTPException } from 'hono/http-exception'
import { z } from 'zod'
import {
  blogPostInputSchema,
  IMAGE_FILE_PATTERN,
  MAX_IMAGE_BYTES,
  listReferencedImages,
  validateForSubmit,
  type BlogPostContent,
} from '@edtc/shared'
import { createDb, memberSummaryColumns, type Db } from '../../db'
import { blogImages, blogPosts, events, users } from '../../db/schema'
import type { AppEnv, Bindings } from '../../env'
import { runInBackground } from '../../lib/background'
import { convertBase64ToBytes, convertBytesToBase64 } from '../../lib/base64'
import { badRequest, notFound } from '../../lib/errors'
import { isGitHubConfigured } from '../../lib/github'
import { validate } from '../../lib/validator'
import { assertCanManage, canManage, requireAuth } from '../../middleware/auth'
import { resolveArticleId } from './article-id'
import { pickContent, hasUnsubmittedChanges, listImages } from './content'
import { notifySubmitted } from './notifications'
import { BlogPublisher } from './publisher'
import { assertCanView, buildAuthorLabel, findPost, listReviewerIds } from './queries'

type PostRow = typeof blogPosts.$inferSelect

/** 送られてきたファイルが WebP 画像か。WebP は、先頭 4 バイトが RIFF、9〜12 バイト目が WEBP と決まっている */
function isWebp(bytes: Uint8Array): boolean {
  const first = String.fromCharCode(...bytes.subarray(0, 4))
  const format = String.fromCharCode(...bytes.subarray(8, 12))
  return first === 'RIFF' && format === 'WEBP'
}

/** img-xxxxxxxx.webp（記事フォルダ内で一意） */
function createImageFileName(): string {
  const randomBytes = [...crypto.getRandomValues(new Uint8Array(8))]
  // 0〜35 の数を 36 進数にすると、0〜9 と a〜z の 1 文字になる
  const randomName = randomBytes.map((byte) => (byte % 36).toString(36)).join('')
  return `img-${randomName}.webp`
}

/** 新しい記事の執筆者名の初期値（姓と名の間は全角の空白） */
async function buildDefaultAuthorName(db: Db, userId: string): Promise<string> {
  const author = await db
    .select({
      lastName: users.lastName,
      firstName: users.firstName,
    })
    .from(users)
    .where(eq(users.id, userId))
    .get()
  return author ? `${author.lastName}　${author.firstName}` : ''
}

/** 新しい記事に引き継ぐ、イベントのタイトルと日付。イベントから作らないときは空にする */
async function loadEventDefaults(db: Db, eventId: string | undefined) {
  const empty = { title: '', eventDate: '' }
  if (!eventId) return empty

  const event = await db
    .select({
      title: events.title,
      startsAt: events.startsAt,
    })
    .from(events)
    .where(eq(events.id, eventId))
    .get()
  if (!event) return empty
  return { title: event.title, eventDate: event.startsAt.slice(0, 10) }
}

/** 記事が使っている画像が、すべてアップロードされているか確かめる */
async function assertImagesUploaded(db: Db, postId: string, content: BlogPostContent) {
  const fileNames = listReferencedImages(content)
  if (fileNames.length === 0) return

  const images = await db
    .select({ fileName: blogImages.fileName })
    .from(blogImages)
    .where(and(eq(blogImages.postId, postId), inArray(blogImages.fileName, fileNames)))
  const uploadedNames = images.map((image) => image.fileName)
  const missingNames = fileNames.filter((fileName) => !uploadedNames.includes(fileName))
  if (missingNames.length > 0) {
    throw badRequest(
      `画像が見つかりません。アップロードし直してください: ${missingNames.join(', ')}`,
    )
  }
}

/** 記事を GitHub に送って PR を作り（前の PR が開いていれば更新し）、記事をレビュー中にする */
async function submitPost(env: Bindings, db: Db, post: PostRow, content: BlogPostContent) {
  const publisher = await BlogPublisher.create(env, db)
  const articleId = await resolveArticleId(db, publisher, post, content)
  const authorLabel = await buildAuthorLabel(db, post.authorId)
  const pullRequest = await publisher.sync({
    id: post.id,
    prNumber: post.prNumber,
    articleId,
    submittedContent: content,
    authorLabel,
  })

  await db
    .update(blogPosts)
    .set({
      status: 'in_review',
      submittedContent: content,
      submittedAt: new Date().toISOString(),
      articleId,
      branch: pullRequest.branch,
      prNumber: pullRequest.prNumber,
      prUrl: pullRequest.prUrl,
    })
    .where(eq(blogPosts.id, post.id))

  return { pullRequest, authorLabel }
}

export const blogRoute = new Hono<AppEnv>()
  .use(requireAuth)

  .get(
    '/posts',
    validate('query', z.object({ scope: z.enum(['mine', 'all']).default('all') })),
    async (c) => {
      const { scope } = c.req.valid('query')
      const { userId } = c.get('session')
      // mine は自分の記事だけ。all はそれに加えて、ほかの人の下書き以外の記事も返す
      const condition =
        scope === 'mine'
          ? eq(blogPosts.authorId, userId)
          : or(ne(blogPosts.status, 'draft'), eq(blogPosts.authorId, userId))
      // 記事の一覧を、更新が新しい順に取得する。本文は一覧では使わないので取らない
      const posts = await createDb(c.env).query.blogPosts.findMany({
        columns: { body: false, submittedContent: false, description: false },
        with: { author: { columns: memberSummaryColumns } },
        where: condition,
        orderBy: desc(blogPosts.updatedAt),
      })
      return c.json({ posts })
    },
  )

  // 下書きを作る。イベントから作る場合はタイトルと日付を引き継ぐ
  .post('/posts', validate('json', z.object({ eventId: z.string().optional() })), async (c) => {
    const { eventId } = c.req.valid('json')
    const { userId } = c.get('session')
    const db = createDb(c.env)
    const authorName = await buildDefaultAuthorName(db, userId)
    const { title, eventDate } = await loadEventDefaults(db, eventId)

    const id = crypto.randomUUID()
    await db.insert(blogPosts).values({
      id,
      authorId: userId,
      authorName,
      title,
      eventDate,
    })
    return c.json({ id }, 201)
  })

  .get('/posts/:id', async (c) => {
    const db = createDb(c.env)
    const session = c.get('session')
    // 記事を、執筆者の情報と一緒に取得する
    const post = await db.query.blogPosts.findFirst({
      where: eq(blogPosts.id, c.req.param('id')),
      with: { author: { columns: memberSummaryColumns } },
    })
    if (!post) throw notFound('記事が見つかりません')
    assertCanView(session, post)
    const { submittedContent: _snapshot, ...rest } = post
    return c.json({
      post: rest,
      canEdit: canManage(session, post.authorId),
      hasUnsubmittedChanges: hasUnsubmittedChanges(post),
      githubConfigured: isGitHubConfigured(c.env),
    })
  })

  .put('/posts/:id', validate('json', blogPostInputSchema), async (c) => {
    const input = c.req.valid('json')
    const db = createDb(c.env)
    const post = await findPost(db, c.req.param('id'))
    assertCanManage(c.get('session'), post.authorId)
    // 公開済みの記事IDは変わらないので、カテゴリは付け直してよい（サイトでの分類だけが変わる）
    if (post.publishedAt && input.eventDate !== post.eventDate)
      throw badRequest('公開済みの記事は日付を変更できません')

    // 今の本文か、提出済みの内容で使っている画像。同じ名前が重なるので Set で 1 つにまとめる
    const usedImages = [...new Set([...listImages(input), ...listImages(post.submittedContent)])]
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString()
    // 記事を保存し、使われなくなった画像を消す。
    // 保存と入れ違いでアップロードされたばかりの画像（1時間以内）は、まだ使われていなくても残す
    await db.batch([
      db.update(blogPosts).set(input).where(eq(blogPosts.id, post.id)),
      db.delete(blogImages).where(
        and(
          eq(blogImages.postId, post.id),
          lt(blogImages.createdAt, oneHourAgo),
          // 条件に undefined を渡すと、その条件は無いものとして扱われる
          usedImages.length > 0 ? notInArray(blogImages.fileName, usedImages) : undefined,
        ),
      ),
    ])
    return c.json({ ok: true })
  })

  .delete('/posts/:id', async (c) => {
    const db = createDb(c.env)
    const post = await findPost(db, c.req.param('id'))
    assertCanManage(c.get('session'), post.authorId)
    if (post.publishedAt) throw badRequest('公開済みの記事は削除できません')
    if (post.status === 'in_review')
      throw badRequest(
        'レビュー中の記事は削除できません。先にレビュー依頼を取り下げてください（管理者に連絡してください）',
      )
    await db.delete(blogPosts).where(eq(blogPosts.id, post.id))
    return c.json({ ok: true })
  })

  // --- 画像 ----------------------------------------------------------------

  .post('/posts/:id/images', async (c) => {
    const db = createDb(c.env)
    const post = await findPost(db, c.req.param('id'))
    assertCanManage(c.get('session'), post.authorId)

    const bytes = new Uint8Array(await c.req.arrayBuffer())
    if (bytes.length === 0 || !isWebp(bytes)) throw badRequest('WebP画像を送信してください')
    if (bytes.length > MAX_IMAGE_BYTES) throw badRequest('画像サイズが大きすぎます')

    const fileName = createImageFileName()
    await db
      .insert(blogImages)
      .values({ postId: post.id, fileName, data: convertBytesToBase64(bytes), size: bytes.length })
    return c.json({ fileName }, 201)
  })

  .get('/posts/:id/images/:fileName', async (c) => {
    const { id, fileName } = c.req.param()
    if (!IMAGE_FILE_PATTERN.test(fileName)) throw notFound('画像が見つかりません')
    const image = await createDb(c.env)
      .select({ data: blogImages.data })
      .from(blogImages)
      .where(and(eq(blogImages.postId, id), eq(blogImages.fileName, fileName)))
      .get()
    if (!image) throw notFound('画像が見つかりません')
    return c.body(convertBase64ToBytes(image.data), 200, {
      'Content-Type': 'image/webp',
      // ファイル名ごとに中身は不変
      'Cache-Control': 'private, max-age=31536000, immutable',
    })
  })

  // --- 提出（PR作成・更新） ---------------------------------------------------

  .post('/posts/:id/submit', async (c) => {
    if (!isGitHubConfigured(c.env))
      throw new HTTPException(503, { message: 'GitHub連携が設定されていません' })

    const db = createDb(c.env)
    const post = await findPost(db, c.req.param('id'))
    assertCanManage(c.get('session'), post.authorId)

    const content = pickContent(post)
    const errors = validateForSubmit(content)
    if (errors.length > 0) throw badRequest(errors.join('\n'))
    if (
      post.publishedAt &&
      post.submittedContent &&
      content.eventDate !== post.submittedContent.eventDate
    ) {
      throw badRequest('公開済みの記事は日付を変更できません')
    }

    await assertImagesUploaded(db, post.id, content)

    try {
      const { pullRequest, authorLabel } = await submitPost(c.env, db, post, content)
      const summary = {
        id: post.id,
        title: content.title,
        authorId: post.authorId,
        authorLabel,
        prUrl: pullRequest.prUrl,
      }
      const isResubmission = !pullRequest.created
      const reviewerIds = await listReviewerIds(db)
      runInBackground(c, notifySubmitted(c.env, db, summary, isResubmission, reviewerIds))
      return c.json({ prUrl: pullRequest.prUrl, created: pullRequest.created })
    } catch (error) {
      if (error instanceof HTTPException) throw error
      console.error('ブログのPR作成に失敗しました', error)
      throw new HTTPException(502, {
        message: 'GitHubへの反映に失敗しました。時間をおいて再度お試しください',
      })
    }
  })
