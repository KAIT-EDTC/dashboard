import { sign } from 'hono/jwt'
import type { Bindings } from '../env'

/**
 * GitHub App として GitHub API を呼び出すための最小限のクライアント。
 * 個人のアクセストークンと違い、特定の人のアカウントに依存せず、
 * 権限もインストール先リポジトリの contents / pull_requests に限定できる。
 */

const API_URL = 'https://api.github.com'

export class GitHubError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

// ---------------------------------------------------------------------------
// 認証（App JWT → Installation Access Token）
// ---------------------------------------------------------------------------

/** 鍵は PKCS#8 DER の base64で受け取る。*/
async function importPrivateKey(base64Der: string): Promise<CryptoKey> {
  if (base64Der.includes('BEGIN')) {
    throw new Error(
      'GITHUB_APP_PRIVATE_KEY は PEM ではなく PKCS#8 DER の base64 で設定してください',
    )
  }
  const der = Uint8Array.from(atob(base64Der.trim()), (character) => character.charCodeAt(0))
  return crypto.subtle.importKey(
    'pkcs8',
    der,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  )
}

/** GitHub App 自身であることを示すトークン（JWT）を作る。リポジトリの操作には使えず、下の getInstallationToken で使う */
async function createAppJwt(appId: string, privateKey: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000)
  const key = await importPrivateKey(privateKey)
  // 時計のずれを考慮して iat を過去にずらす（最大有効期間は10分）
  return sign({ iat: now - 60, exp: now + 9 * 60, iss: appId }, key, 'RS256')
}

/** GitHub API に 1 回リクエストを送り、返ってきた JSON を返す。失敗したら GitHubError を投げる */
async function sendRequest<T>(
  token: string,
  scheme: 'Bearer' | 'token',
  method: string,
  path: string,
  body?: unknown,
) {
  const response = await fetch(`${API_URL}${path}`, {
    method,
    headers: {
      Authorization: `${scheme} ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'edtc-dashboard',
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!response.ok) {
    const message = await readErrorMessage(response)
    throw new GitHubError(
      response.status,
      `GitHub API ${method} ${path} failed (${response.status}): ${message}`,
    )
  }
  // 204 は「成功したが返す中身は無い」（ブランチの削除など）
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

/** GitHub が返したエラーの説明を取り出す */
async function readErrorMessage(response: Response): Promise<string> {
  const text = await response.text()
  try {
    const { message } = JSON.parse(text) as { message?: string }
    return message ?? text
  } catch {
    // JSONでなければ本文をそのまま使う
    return text
  }
}

// isolate が生きている間はトークンを使い回す（有効期限1時間）
let cachedToken: { repo: string; token: string; expiresAt: number } | undefined

/**
 * ブログのリポジトリを操作するためのトークンを取得する。
 *
 * 1. 前に取得したトークンの期限がまだ 5 分より長く残っていれば、それを使う
 * 2. GitHub App 自身のトークン（JWT）を作る
 * 3. App がリポジトリに入れられた記録（installation）の番号を調べる
 * 4. その番号のトークンを発行してもらい、次のために覚えておく
 */
async function getInstallationToken(env: Bindings): Promise<string> {
  if (cachedToken && cachedToken.repo === env.BLOG_REPO) {
    const remainingMs = cachedToken.expiresAt - Date.now()
    if (remainingMs > 5 * 60_000) return cachedToken.token
  }
  if (!env.GITHUB_APP_ID || !env.GITHUB_APP_PRIVATE_KEY) {
    throw new Error('GitHub App が設定されていません (GITHUB_APP_ID / GITHUB_APP_PRIVATE_KEY)')
  }
  const jwt = await createAppJwt(env.GITHUB_APP_ID, env.GITHUB_APP_PRIVATE_KEY)
  const installation = await sendRequest<{ id: number }>(
    jwt,
    'Bearer',
    'GET',
    `/repos/${env.BLOG_REPO}/installation`,
  )
  const { token, expires_at } = await sendRequest<{ token: string; expires_at: string }>(
    jwt,
    'Bearer',
    'POST',
    `/app/installations/${installation.id}/access_tokens`,
  )
  cachedToken = { repo: env.BLOG_REPO, token, expiresAt: Date.parse(expires_at) }
  return token
}

export type GitHubRepoClient = {
  repo: string
  request<T>(method: string, path: string, body?: unknown): Promise<T>
}

/** path は `/repos/{owner}/{repo}` からの相対パス（例: `/pulls`） */
export async function createRepoClient(env: Bindings): Promise<GitHubRepoClient> {
  const token = await getInstallationToken(env)
  return {
    repo: env.BLOG_REPO,
    request: (method, path, body) =>
      sendRequest(token, 'token', method, `/repos/${env.BLOG_REPO}${path}`, body),
  }
}

export function isGitHubConfigured(env: Bindings): boolean {
  return !!env.GITHUB_APP_ID && !!env.GITHUB_APP_PRIVATE_KEY
}

// ---------------------------------------------------------------------------
// Webhook
// ---------------------------------------------------------------------------

/**
 * 2 つの文字列が同じか。=== は違う文字が見つかった時点で終わるので、かかった時間から
 * 正しい署名を推測されるおそれがある。最後まで必ず比べて、時間の差が出ないようにする
 */
function isEqualInConstantTime(expected: string, actual: string): boolean {
  if (expected.length !== actual.length) return false

  // 文字が同じなら ^ の結果は 0。1 か所でも違えば difference は 0 でなくなる
  let difference = 0
  for (let i = 0; i < expected.length; i++) {
    difference |= expected.charCodeAt(i) ^ actual.charCodeAt(i)
  }
  return difference === 0
}

/**
 * Webhook が本当に GitHub から届いたものか確かめる。
 * GitHub は、GitHub App に設定した秘密の文字列（secret）と本文から作った署名を付けて送ってくる。
 * こちらでも同じ方法で署名を作り、届いた署名と同じなら本物とみなす
 */
export async function verifyWebhookSignature(
  secret: string,
  body: string,
  signature: string | undefined,
) {
  if (!signature?.startsWith('sha256=')) return false
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signatureBytes = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body))

  // 1 バイトずつ 2 桁の 16 進数にしてつなげる（GitHub の署名と同じ書き方）
  const hexBytes = [...new Uint8Array(signatureBytes)].map((byte) =>
    byte.toString(16).padStart(2, '0'),
  )
  const expectedSignature = `sha256=${hexBytes.join('')}`
  return isEqualInConstantTime(expectedSignature, signature)
}
