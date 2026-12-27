import { eq, inArray, isNotNull, ne, or } from 'drizzle-orm'
import { Hono } from 'hono'
import {
  blogReviewersSchema,
  notificationSettingsSchema,
  notificationTestSchema,
  positionsSchema,
  userRoleSchema,
  type Division,
  type Officer,
  type PositionsInput,
} from '@edtc/shared'
import { createDb, type Db } from '../../db'
import { blogReviewers, users } from '../../db/schema'
import type { AppEnv } from '../../env'
import { badRequest, notFound } from '../../lib/errors'
import { fetchGuildTextChannels, sendChannelMessage } from '../../lib/discord'
import { validate } from '../../lib/validator'
import { assertAdmin, requireAuth } from '../../middleware/auth'
import { getNotificationSettings, saveNotificationSettings } from './notification-settings'

type Position = { officer: Officer | null; headOf: Division[] }

/** 指定されたユーザーが全員いるか確かめる */
async function assertUsersExist(db: Db, userIds: string[]) {
  if (userIds.length === 0) return
  const foundUsers = await db.select({ id: users.id }).from(users).where(inArray(users.id, userIds))
  if (foundUsers.length !== userIds.length) {
    throw badRequest('メンバーが見つかりません。画面を読み込み直してください')
  }
}

/** 役職ごとの一覧（代表は誰と誰、営業部長は誰…）を、人ごとの役職（ユーザーID → 役職）にまとめ直す */
function groupPositionsByUser(input: PositionsInput): Map<string, Position> {
  const positions = new Map<string, Position>()
  // 1 人が複数の役職を持てるので、すでにあればそこに書き足す
  const getPosition = (userId: string): Position => {
    const existing = positions.get(userId)
    if (existing) return existing
    const position: Position = { officer: null, headOf: [] }
    positions.set(userId, position)
    return position
  }

  for (const userId of input.representatives) getPosition(userId).officer = 'representative'
  for (const userId of input.generalManagers) getPosition(userId).officer = 'general_manager'
  const divisionHeads = Object.entries(input.divisionHeads) as [Division, string[]][]
  for (const [division, userIds] of divisionHeads) {
    for (const userId of userIds) getPosition(userId).headOf.push(division)
  }
  return positions
}

/** 管理者専用の設定（ユーザーの権限・通知のメンション先） */
export const adminRoute = new Hono<AppEnv>()
  .use(requireAuth)
  .use((c, next) => {
    assertAdmin(c.get('session'))
    return next()
  })

  .put('/users/:id/role', validate('json', userRoleSchema), async (c) => {
    const userId = c.req.param('id')
    // 自分の権限は変えられない（管理者が0人になってログイン後に誰も操作できなくなるのを防ぐ）
    if (userId === c.get('session').userId) throw badRequest('自分自身の権限は変更できません')

    const updated = await createDb(c.env)
      .update(users)
      .set({ role: c.req.valid('json').role })
      .where(eq(users.id, userId))
      .returning({ id: users.id })
    if (updated.length === 0) throw notFound('メンバーが見つかりません')
    return c.json({ ok: true })
  })

  // 役職（部署長・本部長・代表）。活動報告書の承認者になる。送られた内容で全員分を置き換える
  .put('/positions', validate('json', positionsSchema), async (c) => {
    const db = createDb(c.env)
    const positions = groupPositionsByUser(c.req.valid('json'))
    await assertUsersExist(db, [...positions.keys()])

    const setPositions = [...positions].map(([userId, position]) =>
      db.update(users).set(position).where(eq(users.id, userId)),
    )
    await db.batch([
      // いったん全員の役職を外してから、指定された人に付け直す
      db
        .update(users)
        .set({ officer: null, headOf: [] })
        .where(or(isNotNull(users.officer), ne(users.headOf, []))),
      ...setPositions,
    ])
    return c.json({ ok: true })
  })

  .get('/blog-reviewers', async (c) => {
    const rows = await createDb(c.env).select({ userId: blogReviewers.userId }).from(blogReviewers)
    return c.json({ userIds: rows.map((row) => row.userId) })
  })

  /** 送られた一覧に置き換える */
  .put('/blog-reviewers', validate('json', blogReviewersSchema), async (c) => {
    const userIds = [...new Set(c.req.valid('json').userIds)]
    const db = createDb(c.env)
    await assertUsersExist(db, userIds)

    // 今の一覧を消してから、送られた人を入れる
    const deleteAll = db.delete(blogReviewers)
    if (userIds.length > 0) {
      const newReviewers = userIds.map((userId) => ({ userId }))
      await db.batch([deleteAll, db.insert(blogReviewers).values(newReviewers)])
    } else {
      await deleteAll
    }
    return c.json({ ok: true })
  })

  // --- 通知設定 ---------------------------------------------------------------

  .get('/notifications', async (c) => {
    const settings = await getNotificationSettings(createDb(c.env))
    return c.json({
      botConfigured: Boolean(c.env.DISCORD_BOT_TOKEN),
      channels: settings.channels,
      enabled: settings.enabled,
    })
  })

  /** 通知先に選べるチャンネル。Botが未設定なら空 */
  .get('/notifications/channels', async (c) => {
    if (!c.env.DISCORD_BOT_TOKEN) return c.json({ channels: [] })
    const result = await fetchGuildTextChannels(c.env)
    if (!result.ok) {
      console.error('チャンネル一覧を取得できませんでした', result.error)
      throw badRequest(
        'チャンネルの一覧を取得できませんでした。BotがEDTCのサーバーに参加しているか確認してください',
      )
    }
    return c.json({ channels: result.channels })
  })

  .put('/notifications', validate('json', notificationSettingsSchema), async (c) => {
    const input = c.req.valid('json')
    // 他のサーバーのチャンネルに送らせないよう、このサーバーのチャンネルかを確認する
    const chosenIds = [input.eventChannelId, input.blogChannelId].filter(
      (id) => id !== null && id !== undefined,
    )
    if (chosenIds.length > 0) {
      const result = await fetchGuildTextChannels(c.env)
      if (!result.ok) {
        throw badRequest('チャンネルを確認できませんでした。Botが設定されているか確認してください')
      }
      const channelIds = result.channels.map((channel) => channel.id)
      const isAllFound = chosenIds.every((id) => channelIds.includes(id))
      if (!isAllFound) {
        throw badRequest('選んだチャンネルが見つかりません。画面を読み込み直してください')
      }
    }
    await saveNotificationSettings(createDb(c.env), input)
    return c.json({ ok: true })
  })

  /** 指定した送り先にテストメッセージを送る（通知の種類のオン/オフは見ない） */
  .post('/notifications/test', validate('json', notificationTestSchema), async (c) => {
    const { target } = c.req.valid('json')
    const settings = await getNotificationSettings(createDb(c.env))
    const channelId = settings.channels[target]
    if (!channelId) {
      throw badRequest('通知先のチャンネルが選ばれていません。先にチャンネルを選んでください')
    }

    const result = await sendChannelMessage(c.env, channelId, {
      content:
        '✅ EDTCダッシュボードからのテスト通知です。この通知が見えていれば設定は正しく動いています。',
    })
    if (!result.ok) {
      console.error('テスト通知に失敗しました', result.error)
      throw badRequest(
        '通知を送れませんでした。Botがそのチャンネルを見られるか、メッセージを送信できる権限があるか確認してください',
      )
    }
    return c.json({ ok: true })
  })
