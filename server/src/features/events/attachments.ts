import { and, count, eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { ATTACHMENT_MAX_COUNT, attachmentUploadSchema } from '@edtc/shared'
import { createDb, type Db } from '../../db'
import { eventAttachments } from '../../db/schema'
import type { AppEnv } from '../../env'
import { badRequest, notFound } from '../../lib/errors'
import { assertStorageAvailable } from '../../lib/storage'
import { validate } from '../../lib/validator'
import { assertCanManage } from '../../middleware/auth'
import { findEvent } from './queries'

/** 添付ファイルの情報を取得する。そのイベントの添付ファイルでなければ 404 */
async function findAttachment(db: Db, eventId: string, attachmentId: string) {
  const attachment = await db
    .select()
    .from(eventAttachments)
    .where(and(eq(eventAttachments.id, attachmentId), eq(eventAttachments.eventId, eventId)))
    .get()
  if (!attachment) throw notFound('ファイルが見つかりません')
  return attachment
}

/** /api/events/:id/attachments — 追加はメンバーなら誰でもできる。削除は追加した本人か、イベントの作成者・管理者 */
export const eventAttachmentsRoute = new Hono<AppEnv>()
  .post('/', validate('form', attachmentUploadSchema), async (c) => {
    const db = createDb(c.env)
    const event = await findEvent(db, c.req.param('id')!)
    const session = c.get('session')
    // zod の File 型は Workers の型と合わないため、実行時の実体（Workers の File）として扱う
    const file = c.req.valid('form').file as unknown as File

    // このイベントに今ある添付ファイルの数
    const existing = await db
      .select({ fileCount: count() })
      .from(eventAttachments)
      .where(eq(eventAttachments.eventId, event.id))
      .get()
    const fileCount = existing?.fileCount ?? 0
    if (fileCount >= ATTACHMENT_MAX_COUNT)
      throw badRequest(`添付ファイルは1イベントにつき${ATTACHMENT_MAX_COUNT}個までです`)

    await assertStorageAvailable(db, file.size)

    const id = crypto.randomUUID()
    const r2Key = `events/${event.id}/${id}`
    const contentType = file.type || 'application/octet-stream'
    await c.env.FILES.put(r2Key, await file.arrayBuffer(), { httpMetadata: { contentType } })
    // 記録できなかったら、どこからも使われないファイルが残らないように、保存したファイルを消す
    try {
      await db.insert(eventAttachments).values({
        id,
        eventId: event.id,
        name: file.name.trim().slice(0, 200) || 'ファイル',
        size: file.size,
        contentType,
        r2Key,
        uploadedBy: session.userId,
      })
    } catch (error) {
      await c.env.FILES.delete(r2Key)
      throw error
    }
    return c.json({ id }, 201)
  })

  .get('/:attachmentId', async (c) => {
    const db = createDb(c.env)
    const attachment = await findAttachment(db, c.req.param('id')!, c.req.param('attachmentId'))
    const file = await c.env.FILES.get(attachment.r2Key)
    if (!file) throw notFound('ファイルが見つかりません')

    // アプリと同じオリジンで配信するため、HTMLなどがその場で開かれないよう常にダウンロードとして返す
    return new Response(file.body as unknown as ReadableStream, {
      headers: {
        'Content-Type': attachment.contentType,
        'Content-Length': String(attachment.size),
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(attachment.name)}`,
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cache-Control': 'private, max-age=0, must-revalidate',
      },
    })
  })

  .delete('/:attachmentId', async (c) => {
    const db = createDb(c.env)
    const event = await findEvent(db, c.req.param('id')!)
    const session = c.get('session')
    const attachment = await findAttachment(db, event.id, c.req.param('attachmentId'))
    if (attachment.uploadedBy !== session.userId) assertCanManage(session, event.createdBy)
    await db.delete(eventAttachments).where(eq(eventAttachments.id, attachment.id))
    await c.env.FILES.delete(attachment.r2Key)
    return c.json({ ok: true })
  })
