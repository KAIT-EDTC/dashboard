import { eq, sql } from 'drizzle-orm'
import { Hono, type Context } from 'hono'
import {
  calculateGrade,
  parseNickname,
  parseStudentId,
  registrationSchema,
  splitName,
} from '@edtc/shared'
import { createDb, type Db } from '../../db'
import { userDivisions, users } from '../../db/schema'
import type { AppEnv } from '../../env'
import {
  buildAuthorizeUrl,
  exchangeCode,
  fetchCurrentUser,
  fetchGuildMember,
} from '../../lib/discord'
import { badRequest, conflict, unauthorized } from '../../lib/errors'
import { validate } from '../../lib/validator'
import {
  consumeLoginNext,
  consumeOAuthState,
  endSession,
  issueOAuthState,
  readRegistration,
  rememberLoginNext,
  startRegistration,
  startSession,
} from './session'

/** ログイン画面に表示するエラーの種類（クライアントの文言と対応） */
export type LoginError = 'invalid_state' | 'not_a_member' | 'auth_failed'

/** そのユーザーがダッシュボードに登録済みか */
async function isRegistered(db: Db, userId: string): Promise<boolean> {
  const user = await db.select({ id: users.id }).from(users).where(eq(users.id, userId)).get()
  return user !== undefined
}

/**
 * 登録の途中の人の情報（Discord で確認済み）と、ニックネームから読み取った学籍番号・氏名を返す。
 * 登録の期限が切れていたらエラーにする。ニックネームが決まった形でなければ student は null
 */
async function readRegistrant(c: Context<AppEnv>) {
  const claims = await readRegistration(c)
  if (!claims) throw unauthorized('登録の有効期限が切れました。もう一度ログインしてください。')

  const parsedNickname = claims.nick ? parseNickname(claims.nick) : null
  const student = parsedNickname ? parseStudentId(parsedNickname.studentId) : null
  return { claims, parsedNickname, student }
}

export const authRoute = new Hono<AppEnv>()
  // ?next= はログイン後に戻る先（MCP の接続を許可する画面から来たとき）
  .get('/login', (c) => {
    rememberLoginNext(c, c.req.query('next'))
    const state = issueOAuthState(c)
    return c.redirect(buildAuthorizeUrl(c.env, state))
  })

  // Discord のログイン画面から戻ってくる先。
  // 1. ログインを始めた本人か確かめる  2. Discord のユーザー情報と、EDTC のサーバーでの情報を取得する
  // 3. 登録済みならログインし、まだなら登録画面へ進む
  .get('/callback', async (c) => {
    const redirectToLogin = (error: LoginError) =>
      c.redirect(`${c.env.FRONTEND_URL}/login?error=${error}`)

    const { code, state } = c.req.query()
    if (!consumeOAuthState(c, state) || !code) return redirectToLogin('invalid_state')

    try {
      const accessToken = await exchangeCode(c.env, code)
      const [discordUser, member] = await Promise.all([
        fetchCurrentUser(accessToken),
        fetchGuildMember(accessToken, c.env.DISCORD_GUILD_ID),
      ])
      if (!member) return redirectToLogin('not_a_member')

      const db = createDb(c.env)
      if (await isRegistered(db, discordUser.id)) {
        // アイコン・ユーザー名はDiscord側を正とする（ロールはダッシュボードで管理する）
        await db
          .update(users)
          .set({ discordUsername: discordUser.username, discordAvatar: discordUser.avatar })
          .where(eq(users.id, discordUser.id))
        await startSession(c, discordUser.id)
        // 戻る先は API と同じオリジンにある（ローカル開発では画面と API のポートが違う）
        const next = consumeLoginNext(c)
        return c.redirect(next ? new URL(next, c.req.url).href : c.env.FRONTEND_URL)
      }

      await startRegistration(c, {
        sub: discordUser.id,
        username: discordUser.username,
        avatar: discordUser.avatar,
        nick: member.nick,
      })
      return c.redirect(`${c.env.FRONTEND_URL}/register`)
    } catch (error) {
      console.error('Discord認証エラー:', error)
      return redirectToLogin('auth_failed')
    }
  })

  .post('/logout', (c) => {
    endSession(c)
    return c.json({ ok: true })
  })

  // 登録フォームの初期表示用
  .get('/registration', async (c) => {
    const { claims, parsedNickname, student } = await readRegistrant(c)
    return c.json({
      id: claims.sub,
      discordUsername: claims.username,
      discordAvatar: claims.avatar,
      nickname: claims.nick,
      student: student && { ...student, grade: calculateGrade(student.enrollmentYear) },
      suggestedName: parsedNickname ? splitName(parsedNickname.name) : null,
    })
  })

  .post('/registration', validate('json', registrationSchema), async (c) => {
    const { claims, student } = await readRegistrant(c)
    if (!student) {
      throw badRequest(
        'Discordのニックネームから学籍番号を読み取れませんでした。「学籍番号: 氏名」の形式に変更してから再度ログインしてください。',
      )
    }

    const input = c.req.valid('json')
    const db = createDb(c.env)
    if (await isRegistered(db, claims.sub)) throw conflict('すでに登録済みです')

    // ユーザーと所属部署を、まとめて登録する
    await db.batch([
      db.insert(users).values({
        id: claims.sub,
        discordUsername: claims.username,
        discordAvatar: claims.avatar,
        // 管理者が1人もいないとき（最初の登録者）だけ管理者にする
        role: sql`CASE WHEN EXISTS (SELECT 1 FROM users WHERE role = 'admin') THEN 'member' ELSE 'admin' END`,
        lastName: input.lastName,
        firstName: input.firstName,
        lastNameKana: input.lastNameKana,
        firstNameKana: input.firstNameKana,
        studentId: student.studentId,
        enrollmentYear: student.enrollmentYear,
        faculty: student.faculty,
        department: student.department,
      }),
      db
        .insert(userDivisions)
        .values(input.divisions.map((division) => ({ userId: claims.sub, division }))),
    ])

    await startSession(c, claims.sub)
    return c.json({ ok: true }, 201)
  })
