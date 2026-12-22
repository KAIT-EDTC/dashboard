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

async function createAppJwt(appId: string, privateKey: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000)
  const key = await importPrivateKey(privateKey)
  // 時計のずれを考慮して iat を過去にずらす（最大有効期間は10分）
  return sign({ iat: now - 60, exp: now + 9 * 60, iss: appId }, key, 'RS256')
}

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
    const text = await response.text()
    let message = text
    try {
      message = (JSON.parse(text) as { message?: string }).message ?? text
    } catch {
      // JSONでなければ本文をそのまま使う
    }
    throw new GitHubError(
      response.status,
      `GitHub API ${method} ${path} failed (${response.status}): ${message}`,
    )
  }
  return (response.status === 204 ? undefined : await response.json()) as T
}

// isolate が生きている間はトークンを使い回す（有効期限1時間）
let cachedToken: { repo: string; token: string; expiresAt: number } | undefined

async function getInstallationToken(env: Bindings): Promise<string> {
  if (
    cachedToken &&
    cachedToken.repo === env.BLOG_REPO &&
    cachedToken.expiresAt - Date.now() > 5 * 60_000
  ) {
    return cachedToken.token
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

function isEqualInConstantTime(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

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
  const expectedSignature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body))
  const hex = [...new Uint8Array(expectedSignature)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('')
  return isEqualInConstantTime(`sha256=${hex}`, signature)
}
