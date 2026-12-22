import type { Db } from '../../db'
import type { Bindings } from '../../env'
import { EMBED_COLORS, formatMention, notify } from '../../lib/discord'

type EventSummary = {
  id: string
  title: string
  /** 種類の表示名 */
  categoryLabel: string
  startsAt: string
  location: string
  rsvpDeadline: string | null
}

const formatDateTime = (value: string) => value.replace('T', ' ')

/** イベントが登録されたことを知らせる。target.label が null なら全員向け（メンションしない） */
export function notifyEventCreated(
  env: Bindings,
  db: Db,
  event: EventSummary,
  organizerName: string,
  target: { label: string | null; mentionIds: string[] },
) {
  const mentions = target.mentionIds.map(formatMention)
  const eventName = target.label ? `${target.label}向けのイベント` : '新しいイベント'
  const text = `📅 ${eventName}が登録されました。出欠の回答をお願いします！`

  return notify(env, db, 'eventCreated', {
    content: [...mentions, text].join(' '),
    mentionUserIds: target.mentionIds,
    embeds: [
      {
        title: event.title,
        url: `${env.FRONTEND_URL}/events/${event.id}`,
        color: EMBED_COLORS.info,
        fields: buildFields(event, organizerName, target.label),
      },
    ],
  })
}

/** 通知に並べる項目。場所・締切・対象は、決まっているときだけ載せる */
function buildFields(event: EventSummary, organizerName: string, targetLabel: string | null) {
  const fields = [
    { name: '日時', value: formatDateTime(event.startsAt), inline: true },
    { name: '種類', value: event.categoryLabel, inline: true },
  ]
  if (event.location) fields.push({ name: '場所', value: event.location, inline: true })
  if (event.rsvpDeadline) {
    fields.push({ name: '出欠締切', value: formatDateTime(event.rsvpDeadline), inline: true })
  }
  fields.push({ name: '主催', value: organizerName, inline: true })
  if (targetLabel) fields.push({ name: '対象', value: targetLabel, inline: true })
  return fields
}
