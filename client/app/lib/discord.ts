type DiscordIdentity = { id: string; discordAvatar: string | null }

/** Discord のプロフィール画像の URL。画像を設定していない人は null */
export function buildAvatarUrl(user: DiscordIdentity, size = 128): string | null {
  if (!user.discordAvatar) return null
  return `https://cdn.discordapp.com/avatars/${user.id}/${user.discordAvatar}.png?size=${size}`
}
