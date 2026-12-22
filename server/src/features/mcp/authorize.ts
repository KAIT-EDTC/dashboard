import {
  AuthorizationError,
  CimdFetchError,
  type ConsentDescription,
} from '@cloudflare/workers-oauth-provider'
import { eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { html } from 'hono/html'
import { createDb } from '../../db'
import { users } from '../../db/schema'
import type { AppEnv } from '../../env'
import { readSessionUserId } from '../auth/session'

/**
 * MCP クライアント（Claude など）に、ログイン中のメンバーとして操作することを許可する画面。
 * ログインは今の Discord ログイン（Cookie のセッション）をそのまま使う。
 * 許可するとトークンにユーザー ID が入り、MCP のツールはその人として API を呼ぶ（features/mcp/server.ts）
 */
export const authorizeRoute = new Hono<AppEnv>()
  // 許可するかどうかを選ぶ画面を出す
  .get('/', async (c) => {
    const userId = await readSessionUserId(c)
    const member = await findSignedInMember(c.env, userId)
    if (!member) {
      // ログインした後に、この画面へ戻ってくるようにする
      const url = new URL(c.req.url)
      const next = encodeURIComponent(url.pathname + url.search)
      return c.redirect(`/api/auth/login?next=${next}`)
    }
    try {
      const oauth = c.env.OAUTH_PROVIDER
      const request = await oauth.parseAuthRequest(c.req.raw)
      // describeConsent を先に呼ぶ（失敗したときに KV へ何も残さない）
      const details = await oauth.describeConsent(request)
      const consent = await oauth.beginConsent(request)
      consent.headers.set('Content-Type', 'text/html; charset=utf-8')
      const page = renderConsentPage(details, consent.handle, member.name)
      return new Response(String(page), { headers: consent.headers })
    } catch (error) {
      return handleAuthorizeError(error)
    }
  })

  // 「許可する」「許可しない」のどちらかが押された
  .post('/', async (c) => {
    const userId = await readSessionUserId(c)
    const member = await findSignedInMember(c.env, userId)
    if (!member)
      return renderMessagePage('ログインの有効期限が切れました。接続をやり直してください。', 401)
    try {
      const oauth = c.env.OAUTH_PROVIDER
      const form = await c.req.formData()
      const handle = String(form.get('handle'))
      if (form.get('decision') !== 'approve') {
        const denied = await oauth.denyConsent(c.req.raw, handle)
        return new Response(null, { status: 302, headers: denied.headers })
      }
      const approved = await oauth.approveConsent(c.req.raw, handle)
      const { redirectTo } = await oauth.completeAuthorization({
        request: approved.request,
        userId: member.id,
        metadata: {},
        scope: approved.request.scope,
        props: { userId: member.id } satisfies McpProps,
      })
      approved.headers.set('Location', redirectTo)
      return new Response(null, { status: 302, headers: approved.headers })
    } catch (error) {
      return handleAuthorizeError(error)
    }
  })

/** トークンに入れて MCP のツールに渡すもの */
export type McpProps = { userId: string }

/** ログイン中で、登録済みのメンバー。退会していれば null */
async function findSignedInMember(env: AppEnv['Bindings'], userId: string | null) {
  if (!userId) return null
  const user = await createDb(env)
    .select({
      id: users.id,
      lastName: users.lastName,
      firstName: users.firstName,
    })
    .from(users)
    .where(eq(users.id, userId))
    .get()
  return user ? { id: user.id, name: `${user.lastName} ${user.firstName}` } : null
}

/** クライアント名などはクライアントが自分で名乗った値なので、html`` で必ずエスケープする */
function renderConsentPage(details: ConsentDescription, handle: string, memberName: string) {
  const { clientName, clientDomain, redirectHost, redirectIsLoopback } = details
  const provider = clientDomain
    ? html`提供元: <strong>${clientDomain}</strong>`
    : 'このアプリは自分で名前を登録しているため、名前が本物かは確認できていません。'
  const loopbackWarning = redirectIsLoopback
    ? html`<p class="warn">接続先はこのパソコンの中のアプリです。自分で接続を始めたときだけ許可してください。</p>`
    : ''

  return renderPage(
    `${clientName} に接続を許可しますか`,
    html`<h1>${clientName} に接続を許可しますか</h1>
      <p>許可すると、${clientName} が <strong>${memberName}</strong> さんとしてダッシュボードを操作できるようになります（イベントの確認・出欠の回答・イベントの登録など）。</p>
      <p>
        ${provider}<br />
        接続先: <strong>${redirectHost}</strong>
      </p>
      ${loopbackWarning}
      <form method="post">
        <input type="hidden" name="handle" value="${handle}" />
        <button name="decision" value="approve">許可する</button>
        <button name="decision" value="deny" class="secondary">許可しない</button>
      </form>`,
  )
}

/** 文章だけを出すページ */
function renderMessagePage(message: string, status: number) {
  return new Response(String(renderPage('MCP の接続', html`<p>${message}</p>`)), {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  })
}

/** どのページにも共通の外側 */
function renderPage(title: string, body: unknown) {
  return html`<!doctype html>
    <html lang="ja">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>${title} | EDTC ダッシュボード</title>
        <style>
          body { font-family: system-ui, sans-serif; max-width: 32rem; margin: 3rem auto; padding: 0 1rem; line-height: 1.7; color: #1f2328; }
          h1 { font-size: 1.25rem; }
          .warn { padding: .5rem .75rem; border-radius: .375rem; background: #fff8c5; }
          button { font: inherit; padding: .5rem 1.25rem; border-radius: .375rem; border: 1px solid #1f6feb; background: #1f6feb; color: #fff; cursor: pointer; }
          button.secondary { background: #fff; color: #1f2328; border-color: #d0d7de; margin-left: .5rem; }
        </style>
      </head>
      <body>
        ${body}
      </body>
    </html>`
}

/** 接続の要求が正しくないとき。クライアントへ戻してよいと確かめられたときだけリダイレクトする */
function handleAuthorizeError(error: unknown) {
  if (error instanceof AuthorizationError && error.redirectTo)
    return Response.redirect(error.redirectTo, 302)
  if (error instanceof AuthorizationError)
    return renderMessagePage(
      `接続できませんでした（${error.description}）。接続をやり直してください。`,
      400,
    )
  if (error instanceof CimdFetchError)
    return renderMessagePage('接続しようとしているアプリの情報を確認できませんでした。', 400)
  throw error
}
