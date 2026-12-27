import { asc, eq, like } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import { createDb } from '../../db'
import { users } from '../../db/schema'
import type { AppEnv, Bindings } from '../../env'
import { notFound } from '../../lib/errors'
import { validate } from '../../lib/validator'
import { startSession } from './session'

/** シードのダミーユーザー（seed/seed.sql）のIDの頭 */
const SEED_PREFIX = 'seed-'
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]']

/**
 * 開発用ログインを使えるか。次のどちらかのときだけ。
 * - ローカル: .dev.vars に DEV_LOGIN=true があり、画面もAPIもローカルで動いている
 * - PRプレビュー: DEV_LOGIN=preview で、workers.dev で配信している
 * 本番は DEV_LOGIN を設定しないうえ FRONTEND_URL が https で独自ドメインなので、どちらの条件でも弾かれる
 */
function canUseDevLogin(env: Bindings, requestUrl: string): boolean {
  // PRプレビュー: wrangler.jsonc の env.preview.previews だけが "preview" を設定する。
  // 本番は独自ドメインで配信しているので、workers.dev の条件で必ず弾かれる
  if (env.DEV_LOGIN === 'preview') return new URL(requestUrl).hostname.endsWith('.workers.dev')
  if (env.DEV_LOGIN !== 'true') return false
  const frontend = new URL(env.FRONTEND_URL)
  return (
    frontend.protocol === 'http:' &&
    LOCAL_HOSTS.includes(frontend.hostname) &&
    LOCAL_HOSTS.includes(new URL(requestUrl).hostname)
  )
}

/** Discordを通さず、シードのダミーユーザーとしてログインする（ローカル開発とPRプレビュー専用） */
export const devLoginRoute = new Hono<AppEnv>()
  .use((c, next) => {
    // 無効なときはエンドポイントがないのと同じに見せる
    if (!canUseDevLogin(c.env, c.req.url)) throw notFound()
    return next()
  })

  .get('/users', async (c) => {
    // シードのダミーユーザーの一覧
    const rows = await createDb(c.env).query.users.findMany({
      where: like(users.id, `${SEED_PREFIX}%`),
      columns: {
        id: true,
        discordUsername: true,
        discordAvatar: true,
        lastName: true,
        firstName: true,
        role: true,
        headOf: true,
        officer: true,
      },
      with: { divisions: { columns: { division: true } } },
      orderBy: asc(users.id),
    })
    return c.json({
      users: rows.map(({ divisions, ...user }) => ({
        ...user,
        divisions: divisions.map((divisionRow) => divisionRow.division),
      })),
    })
  })

  .post(
    '/login',
    validate('json', z.object({ userId: z.string().startsWith(SEED_PREFIX) })),
    async (c) => {
      const { userId } = c.req.valid('json')
      // 選ばれたダミーユーザーが DB にいるか
      const user = await createDb(c.env).query.users.findFirst({
        where: eq(users.id, userId),
        columns: { id: true },
      })
      if (!user) throw notFound('ユーザーが見つかりません。npm run db:seed を実行してください')
      await startSession(c, user.id)
      return c.json({ ok: true })
    },
  )
