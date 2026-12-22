import type { Db } from '../../db'
import type { Bindings } from '../../env'
import { EMBED_COLORS, formatMention, notify } from '../../lib/discord'

type PostSummary = {
  id: string
  title: string
  authorId: string
  authorLabel: string
  prUrl: string
}

const buildDashboardUrl = (env: Bindings, postId: string) => `${env.FRONTEND_URL}/blog/${postId}`

export function notifySubmitted(
  env: Bindings,
  db: Db,
  post: PostSummary,
  isResubmission: boolean,
  reviewerIds: string[],
) {
  return notify(env, db, 'blogSubmitted', {
    content: [
      reviewerIds.map(formatMention).join(' '),
      isResubmission
        ? '🔄 ブログ記事の修正版が提出されました。'
        : '📝 ブログ記事が提出されました。レビューをお願いします！',
    ]
      .filter(Boolean)
      .join(' '),
    mentionUserIds: reviewerIds,
    embeds: [
      {
        title: post.title,
        url: post.prUrl,
        color: EMBED_COLORS.info,
        fields: [
          { name: '執筆者', value: post.authorLabel, inline: true },
          { name: 'ダッシュボード', value: buildDashboardUrl(env, post.id), inline: false },
        ],
      },
    ],
  })
}

export function notifyPublished(
  env: Bindings,
  db: Db,
  post: PostSummary,
  articleId: string | null,
) {
  const siteUrl =
    env.BLOG_SITE_URL && articleId
      ? `${env.BLOG_SITE_URL.replace(/\/+$/, '')}/blog/${articleId}`
      : undefined
  return notify(env, db, 'blogPublished', {
    content: `🎉 ${formatMention(post.authorId)} さんのブログ記事のレビューが完了しました！まもなくホームページ（kaitedtc.com）に公開されます。`,
    mentionUserIds: [post.authorId],
    embeds: [{ title: post.title, url: siteUrl ?? post.prUrl, color: EMBED_COLORS.success }],
  })
}

export function notifyClosed(env: Bindings, db: Db, post: PostSummary) {
  return notify(env, db, 'blogClosed', {
    content: `↩️ ${formatMention(post.authorId)} さんのブログ記事のレビュー依頼が取り下げられました（ホームページには載っていません）。内容を確認して再提出してください。`,
    mentionUserIds: [post.authorId],
    embeds: [
      { title: post.title, url: buildDashboardUrl(env, post.id), color: EMBED_COLORS.warning },
    ],
  })
}

export function notifyFeedback(
  env: Bindings,
  db: Db,
  post: PostSummary,
  feedback: {
    kind: 'approved' | 'changes_requested' | 'commented'
    reviewer: string
    body: string
    url: string
  },
) {
  const heading = {
    approved: '✅ ブログ記事が承認されました',
    changes_requested: '✏️ ブログ記事に修正依頼が届きました',
    commented: '💬 ブログ記事にコメントが届きました',
  }[feedback.kind]
  const body = feedback.body.length > 500 ? `${feedback.body.slice(0, 500)}…` : feedback.body
  return notify(env, db, 'blogFeedback', {
    content: `${heading} ${formatMention(post.authorId)}`,
    mentionUserIds: [post.authorId],
    embeds: [
      {
        title: post.title,
        url: feedback.url,
        description: body || undefined,
        color: feedback.kind === 'changes_requested' ? EMBED_COLORS.warning : EMBED_COLORS.info,
        fields: [
          { name: 'レビュアー', value: feedback.reviewer, inline: true },
          { name: '修正はこちら', value: buildDashboardUrl(env, post.id), inline: false },
        ],
      },
    ],
  })
}
