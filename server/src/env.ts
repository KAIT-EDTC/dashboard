import type { D1Database, KVNamespace, R2Bucket } from '@cloudflare/workers-types'
import type { OAuthHelpers } from '@cloudflare/workers-oauth-provider'
import type { Division, Officer } from '@edtc/shared'

// クライアントが AppType を型importする際にも解決できるよう、グローバル型に頼らず明示的にimportする
export type Bindings = {
  DB: D1Database
  /** アップロードされたファイルの置き場所（events/<イベントID>/ にイベントの添付ファイル、reports/<報告書ID>/ にまとめ報告書の写真） */
  FILES: R2Bucket
  /** MCP の OAuth のトークン・クライアント（@cloudflare/workers-oauth-provider が読み書きする） */
  OAUTH_KV: KVNamespace
  /** OAuthProvider が渡す、MCP の接続を許可する画面用のヘルパー（features/mcp/authorize.ts） */
  OAUTH_PROVIDER: OAuthHelpers

  FRONTEND_URL: string
  JWT_SECRET: string

  DISCORD_CLIENT_ID: string
  DISCORD_CLIENT_SECRET: string
  DISCORD_REDIRECT_URI: string
  DISCORD_GUILD_ID: string
  /** 通知（チャンネル・DM）を送るBotのトークン。未設定なら通知を送らない */
  DISCORD_BOT_TOKEN?: string

  /** ブログ記事のPR先 (owner/repo) */
  BLOG_REPO: string
  /** PR先リポジトリで記事フォルダを置くディレクトリ（例: content/blog） */
  BLOG_CONTENT_DIR: string
  /** 公開サイトのURL（例: https://kaitedtc.com）。ブログのカテゴリの一覧を読み、公開通知で <URL>/blog/<記事ID> へリンクする */
  BLOG_SITE_URL: string
  GITHUB_APP_ID?: string
  GITHUB_APP_PRIVATE_KEY?: string
  GITHUB_WEBHOOK_SECRET?: string

  /** ログイン画面からシードのダミーユーザーを選んでログインできる。"true" はローカル開発、"preview" はPRプレビュー（workers.dev）専用 */
  DEV_LOGIN?: string
}

export type Role = 'member' | 'admin'

export type Session = {
  userId: string
  role: Role
  /** 部署長を務める部署 */
  headOf: Division[]
  /** 代表・本部長 */
  officer: Officer | null
}

export type AppEnv = {
  Bindings: Bindings
  Variables: {
    session: Session
  }
}
