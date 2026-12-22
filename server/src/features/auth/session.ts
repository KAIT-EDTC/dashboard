import type { Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import type { CookieOptions } from 'hono/utils/cookie'
import { sign, verify } from 'hono/jwt'
import type { AppEnv } from '../../env'

const SESSION_COOKIE = 'session'
const REGISTRATION_COOKIE = 'registration'
const OAUTH_STATE_COOKIE = 'oauth_state'
const LOGIN_NEXT_COOKIE = 'login_next'

// Cookie の有効期間（秒）
const SESSION_TTL = 60 * 60 * 24 * 7 // 7 日
const REGISTRATION_TTL = 60 * 15 // 15 分
const OAUTH_STATE_TTL = 60 * 10 // 10 分

function buildCookieOptions(c: Context<AppEnv>, maxAge?: number): CookieOptions {
  return {
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
    secure: c.env.FRONTEND_URL.startsWith('https://'),
    ...(maxAge !== undefined && { maxAge }),
  }
}

/** 書き換えられたことがわかるように、署名を付けて Cookie に保存する。ttl は有効期間（秒） */
async function signCookie(
  c: Context<AppEnv>,
  name: string,
  payload: Record<string, unknown>,
  ttl: number,
) {
  const token = await sign(
    { ...payload, exp: Math.floor(Date.now() / 1000) + ttl },
    c.env.JWT_SECRET,
    'HS256',
  )
  setCookie(c, name, token, buildCookieOptions(c, ttl))
}

/** signCookie で保存した中身を取り出す。無い・期限切れ・書き換えられているときは null */
async function verifyCookie<T>(c: Context<AppEnv>, name: string): Promise<T | null> {
  const token = getCookie(c, name)
  if (!token) return null
  try {
    return (await verify(token, c.env.JWT_SECRET, 'HS256')) as T
  } catch {
    return null
  }
}

// --- ログインセッション ---------------------------------------------------

export async function startSession(c: Context<AppEnv>, userId: string) {
  deleteCookie(c, REGISTRATION_COOKIE, buildCookieOptions(c))
  await signCookie(c, SESSION_COOKIE, { sub: userId, typ: 'session' }, SESSION_TTL)
}

export async function readSessionUserId(c: Context<AppEnv>): Promise<string | null> {
  const payload = await verifyCookie<{ sub: string; typ: string }>(c, SESSION_COOKIE)
  return payload?.typ === 'session' ? payload.sub : null
}

/** MCP のツールが Worker の中から API を呼ぶときの Cookie ヘッダー（features/mcp/server.ts）。Worker の外には出さないので 60 秒で切る */
export async function createInternalSessionCookie(secret: string, userId: string): Promise<string> {
  const token = await sign(
    { sub: userId, typ: 'session', exp: Math.floor(Date.now() / 1000) + 60 },
    secret,
    'HS256',
  )
  return `${SESSION_COOKIE}=${token}`
}

export function endSession(c: Context<AppEnv>) {
  deleteCookie(c, SESSION_COOKIE, buildCookieOptions(c))
  deleteCookie(c, REGISTRATION_COOKIE, buildCookieOptions(c))
}

// --- 新規登録（Discord認証済み・未登録の状態） -----------------------------

export type RegistrationClaims = {
  sub: string
  username: string
  avatar: string | null
  nick: string | null
}

export async function startRegistration(c: Context<AppEnv>, claims: RegistrationClaims) {
  await signCookie(c, REGISTRATION_COOKIE, { ...claims, typ: 'registration' }, REGISTRATION_TTL)
}

export async function readRegistration(c: Context<AppEnv>): Promise<RegistrationClaims | null> {
  const payload = await verifyCookie<RegistrationClaims & { typ: string }>(c, REGISTRATION_COOKIE)
  return payload?.typ === 'registration' ? payload : null
}

// --- OAuth state（ログインCSRF対策） ---------------------------------------

/** ログインを始めた本人か確かめるための合言葉（state）を作り、Cookie に覚えておく */
export function issueOAuthState(c: Context<AppEnv>): string {
  const state = crypto.randomUUID()
  setCookie(c, OAUTH_STATE_COOKIE, state, buildCookieOptions(c, OAUTH_STATE_TTL))
  return state
}

/** Discord から戻ってきた state が、Cookie に覚えたものと同じか確かめる。1 回使ったら消す */
export function consumeOAuthState(c: Context<AppEnv>, state: string | undefined): boolean {
  const expected = getCookie(c, OAUTH_STATE_COOKIE)
  deleteCookie(c, OAUTH_STATE_COOKIE, buildCookieOptions(c))
  return !!state && !!expected && state === expected
}

// --- ログイン後に戻る先 -----------------------------------------------------

/** 戻れるのは MCP の接続を許可する画面だけ（任意の URL を受け付けるとオープンリダイレクトになる） */
const isLoginNext = (next: string | undefined): next is string =>
  !!next?.startsWith('/oauth/authorize?')

/** 戻る先を Cookie に覚えておく。戻る先が無ければ、前に覚えたものを消す */
export function rememberLoginNext(c: Context<AppEnv>, next: string | undefined) {
  if (isLoginNext(next))
    setCookie(c, LOGIN_NEXT_COOKIE, next, buildCookieOptions(c, OAUTH_STATE_TTL))
  else deleteCookie(c, LOGIN_NEXT_COOKIE, buildCookieOptions(c))
}

/** 戻る先のパス。無ければ null */
export function consumeLoginNext(c: Context<AppEnv>): string | null {
  const next = getCookie(c, LOGIN_NEXT_COOKIE)
  deleteCookie(c, LOGIN_NEXT_COOKIE, buildCookieOptions(c))
  return isLoginNext(next) ? next : null
}
