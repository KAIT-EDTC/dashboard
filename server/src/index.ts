import { OAuthProvider } from '@cloudflare/workers-oauth-provider'
import app from './app'
import type { Bindings } from './env'
import { mcpHandler } from './features/mcp/server'
import { deleteExpiredFiles } from './lib/storage'

/**
 * /mcp はトークンを確かめてから mcpHandler へ、OAuth の決まった URL（/oauth/token・/.well-known/* など）は
 * OAuthProvider 自身が答え、それ以外は今までどおり app へ渡す。
 * MCP のリソースの URL はオリジンごとに決まる（本番・PR プレビュー・ローカルで違う）ので、オリジンごとに作る
 */
const providers = new Map<string, OAuthProvider<Bindings>>()
function getOAuthProvider(origin: string) {
  let provider = providers.get(origin)
  if (!provider) {
    provider = new OAuthProvider<Bindings>({
      apiRoute: '/mcp',
      apiHandler: mcpHandler,
      defaultHandler: app,
      authorizeEndpoint: '/oauth/authorize',
      tokenEndpoint: '/oauth/token',
      // DCR は仕様では非推奨だが、まだ対応していない MCP クライアントが多いので CIMD と両方受け付ける
      clientRegistrationEndpoint: '/oauth/register',
      clientIdMetadataDocumentEnabled: true,
      resourceMetadata: { resource: `${origin}/mcp`, resource_name: 'EDTC ダッシュボード' },
    })
    providers.set(origin, provider)
  }
  return provider
}

export default {
  fetch: (request: Request, env: Bindings, ctx: ExecutionContext) =>
    getOAuthProvider(new URL(request.url).origin).fetch(request, env, ctx),
  scheduled: async (_controller: unknown, env: Bindings) => {
    await deleteExpiredFiles(env)
  },
}
