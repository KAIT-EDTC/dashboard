import { eq } from 'drizzle-orm'
import { Hono, type Context } from 'hono'
import { createDb, type Db } from '../../db'
import { blogPosts } from '../../db/schema'
import type { AppEnv, Bindings } from '../../env'
import { runInBackground } from '../../lib/background'
import { verifyWebhookSignature } from '../../lib/github'
import {
  notifyClosed,
  notifyFeedback,
  notifyPublished,
  type Feedback,
  type PostSummary,
} from './notifications'
import { BlogPublisher } from './publisher'
import { buildAuthorLabel } from './queries'

/**
 * GitHub App の Webhook。記事PRの状態をダッシュボードに反映し、執筆者にDiscordで知らせる。
 * 購読するイベント: Pull request / Pull request review / Issue comment
 */

type PostRow = typeof blogPosts.$inferSelect

// GitHub から届く JSON のうち、ここで使う項目だけを書いた型
type GitHubUser = { login: string; type: string }
type PullRequestPayload = {
  action: string
  repository: { full_name: string }
  pull_request: { number: number; merged: boolean; html_url: string }
}
type ReviewPayload = {
  action: string
  repository: { full_name: string }
  pull_request: { number: number }
  review: { state: string; body: string | null; html_url: string; user: GitHubUser }
}
type IssueCommentPayload = {
  action: string
  repository: { full_name: string }
  issue: { number: number; pull_request?: unknown }
  comment: { body: string; html_url: string; user: GitHubUser }
}

/**
 * GitHub で PR に動きがあると、GitHub がここに知らせてくる。
 *
 * 1. 本当に GitHub からの知らせかを、署名で確かめる
 * 2. 記事のリポジトリの知らせかを確かめる
 * 3. 知らせの種類（X-GitHub-Event）ごとの処理をする。関係のない知らせは、何もせずに 200 を返す
 */
export const githubWebhookRoute = new Hono<AppEnv>().post('/', async (c) => {
  const secret = c.env.GITHUB_WEBHOOK_SECRET
  if (!secret) return c.json({ error: 'Webhook is not configured' }, 503)

  const body = await c.req.text()
  const signature = c.req.header('X-Hub-Signature-256')
  const isFromGitHub = await verifyWebhookSignature(secret, body, signature)
  if (!isFromGitHub) return c.json({ error: 'Invalid signature' }, 401)

  const payload = JSON.parse(body) as { repository?: { full_name: string } }
  const isBlogRepository =
    payload.repository?.full_name.toLowerCase() === c.env.BLOG_REPO.toLowerCase()
  if (!isBlogRepository) return c.json({ ok: true })

  switch (c.req.header('X-GitHub-Event')) {
    case 'pull_request':
      await handlePullRequest(c, payload as PullRequestPayload)
      break
    case 'pull_request_review':
      await handleReview(c, payload as ReviewPayload)
      break
    case 'issue_comment':
      await handleComment(c, payload as IssueCommentPayload)
      break
  }
  return c.json({ ok: true })
})

/** PR が閉じられたとき。マージされていれば公開済みに、されていなければ下書きに戻す */
async function handlePullRequest(c: Context<AppEnv>, payload: PullRequestPayload) {
  if (payload.action !== 'closed') return

  const db = createDb(c.env)
  const post = await findPostByPullRequest(db, payload.pull_request.number)
  if (!post) return

  if (payload.pull_request.merged) {
    await publishPost(c, db, post)
  } else {
    await returnPostToAuthor(c, db, post)
  }
}

/** 記事を公開済みにして執筆者に知らせ、使い終わったブランチを消す */
async function publishPost(c: Context<AppEnv>, db: Db, post: PostRow) {
  const summary = await buildPostSummary(db, post)
  await db
    .update(blogPosts)
    .set({ status: 'published', publishedAt: new Date().toISOString() })
    .where(eq(blogPosts.id, post.id))
  runInBackground(c, notifyPublished(c.env, db, summary, post.articleId))
  if (post.branch) runInBackground(c, deleteBranch(c.env, db, post.branch))
}

async function deleteBranch(env: Bindings, db: Db, branch: string) {
  const publisher = await BlogPublisher.create(env, db)
  await publisher.deleteBranch(branch)
}

/** PR がマージされずに閉じられた記事を、もう一度提出できる状態に戻して執筆者に知らせる */
async function returnPostToAuthor(c: Context<AppEnv>, db: Db, post: PostRow) {
  const summary = await buildPostSummary(db, post)
  // 公開済み記事の修正PRが閉じられた場合は公開済みに戻す
  await db
    .update(blogPosts)
    .set({ status: post.publishedAt ? 'published' : 'draft' })
    .where(eq(blogPosts.id, post.id))
  runInBackground(c, notifyClosed(c.env, db, summary))
}

/** PR がレビューされたとき（承認・修正依頼・コメント）。執筆者に知らせる */
async function handleReview(c: Context<AppEnv>, payload: ReviewPayload) {
  const { action, pull_request: pullRequest, review } = payload
  if (action !== 'submitted' || review.user.type === 'Bot') return

  const result = review.state.toLowerCase()
  if (result !== 'approved' && result !== 'changes_requested' && result !== 'commented') return
  // 本文のないコメントレビューは行コメントのみなので、個別の通知は送らない
  if (result === 'commented' && !review.body?.trim()) return

  await sendFeedback(c, pullRequest.number, {
    kind: result,
    reviewer: review.user.login,
    body: review.body ?? '',
    url: review.html_url,
  })
}

/** PR にコメントが付いたとき（GitHub では、PR へのコメントも Issue のコメントとして届く）。執筆者に知らせる */
async function handleComment(c: Context<AppEnv>, payload: IssueCommentPayload) {
  const { action, issue, comment } = payload
  const isPullRequest = !!issue.pull_request
  if (action !== 'created' || !isPullRequest || comment.user.type === 'Bot') return

  await sendFeedback(c, issue.number, {
    kind: 'commented',
    reviewer: comment.user.login,
    body: comment.body,
    url: comment.html_url,
  })
}

async function sendFeedback(c: Context<AppEnv>, prNumber: number, feedback: Feedback) {
  const db = createDb(c.env)
  const post = await findPostByPullRequest(db, prNumber)
  if (!post) return

  const summary = await buildPostSummary(db, post)
  runInBackground(c, notifyFeedback(c.env, db, summary, feedback))
}

/** その番号の PR で提出された記事を取得する */
async function findPostByPullRequest(db: Db, prNumber: number) {
  return db.select().from(blogPosts).where(eq(blogPosts.prNumber, prNumber)).get()
}

/** 通知に載せる情報を作る。タイトルは、書きかけのものではなく提出したときのものを使う */
async function buildPostSummary(db: Db, post: PostRow): Promise<PostSummary> {
  return {
    id: post.id,
    title: post.submittedContent?.title ?? post.title,
    authorId: post.authorId,
    authorLabel: await buildAuthorLabel(db, post.authorId),
    prUrl: post.prUrl ?? '',
  }
}
