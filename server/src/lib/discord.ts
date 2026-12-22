import type { NotificationKind } from '@edtc/shared'
import { createDb } from '../db'
import type { Bindings } from '../env'
import {
  getNotificationSettings,
  getNotificationTarget,
} from '../features/admin/notification-settings'

const API_URL = 'https://discord.com/api/v10'

// ---------------------------------------------------------------------------
// OAuth2
// ---------------------------------------------------------------------------

/**
 * guilds.members.read で「自分のサーバー内プロフィール（ニックネーム・ロール）」を取得できるため、
 * Botトークンなしでサーバー所属・学籍番号を確認できる
 */
const SCOPES = ['identify', 'guilds.members.read']

export type DiscordUser = {
  id: string
  username: string
  global_name: string | null
  avatar: string | null
}

export type DiscordGuildMember = {
  nick: string | null
}

/** Discord のログイン画面の URL。ログインすると code が付いて /callback に戻ってくる */
export function buildAuthorizeUrl(env: Bindings, state: string): string {
  const params = new URLSearchParams({
    client_id: env.DISCORD_CLIENT_ID,
    redirect_uri: env.DISCORD_REDIRECT_URI,
    response_type: 'code',
    scope: SCOPES.join(' '),
    state,
    prompt: 'none',
  })
  return `https://discord.com/oauth2/authorize?${params}`
}

/** /callback で受け取った code を、Discord API を呼ぶためのトークンに換える */
export async function exchangeCode(env: Bindings, code: string): Promise<string> {
  const response = await fetch(`${API_URL}/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.DISCORD_CLIENT_ID,
      client_secret: env.DISCORD_CLIENT_SECRET,
      grant_type: 'authorization_code',
      code,
      redirect_uri: env.DISCORD_REDIRECT_URI,
    }),
  })
  if (!response.ok)
    throw new Error(`Discord token exchange failed: ${response.status} ${await response.text()}`)
  const data = (await response.json()) as { access_token: string }
  return data.access_token
}

export async function fetchCurrentUser(accessToken: string): Promise<DiscordUser> {
  const response = await fetch(`${API_URL}/users/@me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (!response.ok) throw new Error(`Discord /users/@me failed: ${response.status}`)
  return response.json()
}

/** サーバーに参加していなければ null */
export async function fetchGuildMember(
  accessToken: string,
  guildId: string,
): Promise<DiscordGuildMember | null> {
  const response = await fetch(`${API_URL}/users/@me/guilds/${guildId}/member`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  })
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`Discord guild member fetch failed: ${response.status}`)
  return response.json()
}

// ---------------------------------------------------------------------------
// 通知（Bot）。常駐はせず、送るときにREST APIを呼ぶだけ
// ---------------------------------------------------------------------------

export type DiscordEmbed = {
  title: string
  url?: string
  description?: string
  color?: number
  fields?: { name: string; value: string; inline?: boolean }[]
}

export const EMBED_COLORS = {
  info: 0x3b82f6,
  success: 0x22c55e,
  warning: 0xf59e0b,
  danger: 0xef4444,
} as const

/** Discordのユーザーメンション */
export const formatMention = (userId: string) => `<@${userId}>`

export type NotificationMessage = {
  content?: string
  embeds?: DiscordEmbed[]
  mentionUserIds?: string[]
}

const buildBotHeaders = (token: string) => ({
  Authorization: `Bot ${token}`,
  'Content-Type': 'application/json',
})

async function describeFailure(response: Response): Promise<string> {
  return `Discordが ${response.status} を返しました: ${await response.text()}`
}

/** Botでチャンネルに1件送る。失敗したら理由を返す（例外は投げない） */
export async function sendChannelMessage(
  env: Bindings,
  channelId: string,
  message: NotificationMessage,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!env.DISCORD_BOT_TOKEN) return { ok: false, error: 'Botのトークンが設定されていません' }
  try {
    const response = await fetch(`${API_URL}/channels/${channelId}/messages`, {
      method: 'POST',
      headers: buildBotHeaders(env.DISCORD_BOT_TOKEN),
      body: JSON.stringify({
        content: message.content,
        embeds: message.embeds,
        allowed_mentions: { users: message.mentionUserIds ?? [] },
      }),
    })
    if (!response.ok) return { ok: false, error: await describeFailure(response) }

    return { ok: true }
  } catch (error) {
    return { ok: false, error: String(error) }
  }
}

export type GuildChannel = { id: string; name: string }

/** Discord が返すチャンネルの情報のうち、使うもの。position は並び順 */
type DiscordChannel = { id: string; name: string; type: number; position: number }

/** Discord が決めているチャンネルの種類の番号（0: テキスト、5: アナウンス） */
const TEXT_CHANNEL_TYPES = [0, 5]

/** 通知先に選べるチャンネル（サーバーのテキスト・アナウンスチャンネル）を、並び順どおりに返す */
export async function fetchGuildTextChannels(
  env: Bindings,
): Promise<{ ok: true; channels: GuildChannel[] } | { ok: false; error: string }> {
  if (!env.DISCORD_BOT_TOKEN) return { ok: false, error: 'Botのトークンが設定されていません' }
  try {
    const response = await fetch(`${API_URL}/guilds/${env.DISCORD_GUILD_ID}/channels`, {
      headers: buildBotHeaders(env.DISCORD_BOT_TOKEN),
    })
    if (!response.ok) return { ok: false, error: await describeFailure(response) }

    const allChannels = (await response.json()) as DiscordChannel[]
    const channels = allChannels
      .filter((channel) => TEXT_CHANNEL_TYPES.includes(channel.type))
      .sort((a, b) => a.position - b.position)
      .map(({ id, name }) => ({ id, name }))
    return { ok: true, channels }
  } catch (error) {
    return { ok: false, error: String(error) }
  }
}

/**
 * 設定で有効な通知だけを、種類に応じた通知先（イベント用・ブログ用）のチャンネルに送る。
 * 通知の失敗で本来の処理を失敗させないよう、例外は握りつぶしてログだけ残す
 */
export async function notify(
  env: Bindings,
  kind: NotificationKind,
  message: NotificationMessage,
): Promise<void> {
  try {
    const settings = await getNotificationSettings(createDb(env))
    const channelId = settings.channels[getNotificationTarget(kind)]
    if (!env.DISCORD_BOT_TOKEN || !channelId || !settings.enabled[kind]) return
    const result = await sendChannelMessage(env, channelId, message)
    if (!result.ok) console.error('Discord通知に失敗しました', kind, result.error)
  } catch (error) {
    console.error('Discord通知に失敗しました', kind, error)
  }
}

// ---------------------------------------------------------------------------
// DM（Bot）
// ---------------------------------------------------------------------------

/** DiscordのID（数字だけの17〜20桁） */
const isDiscordId = (id: string) => /^\d{17,20}$/.test(id)

/**
 * 1人にDMを送る。先に相手とのDMチャンネルを開き、そのチャンネルにメッセージを送る。
 * Botと同じサーバーにいて、サーバーメンバーからのDMを許可している人にだけ届く。
 * notify と同じく、失敗しても本来の処理は止めずログだけ残す
 */
export async function sendDirectMessage(
  env: Bindings,
  userId: string,
  message: { content: string; embeds?: DiscordEmbed[] },
): Promise<void> {
  // DiscordのユーザーIDでない相手（開発用シードのダミーユーザーなど）には送らない
  if (!env.DISCORD_BOT_TOKEN || !isDiscordId(userId)) return
  try {
    const channelRes = await fetch(`${API_URL}/users/@me/channels`, {
      method: 'POST',
      headers: buildBotHeaders(env.DISCORD_BOT_TOKEN),
      body: JSON.stringify({ recipient_id: userId }),
    })
    if (!channelRes.ok) {
      console.error(
        'DMチャンネルを開けませんでした',
        userId,
        channelRes.status,
        await channelRes.text(),
      )
      return
    }
    const channel = (await channelRes.json()) as { id: string }
    const result = await sendChannelMessage(env, channel.id, message)
    if (!result.ok) console.error('DMを送れませんでした', userId, result.error)
  } catch (error) {
    console.error('DMを送れませんでした', userId, error)
  }
}

/** 複数人に同じDMを送る（人数は承認者数人程度なので順番に送る） */
export async function sendDirectMessages(
  env: Bindings,
  userIds: string[],
  message: { content: string; embeds?: DiscordEmbed[] },
) {
  for (const userId of new Set(userIds)) await sendDirectMessage(env, userId, message)
}
