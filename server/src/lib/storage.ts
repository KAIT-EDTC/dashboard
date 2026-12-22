import { and, eq, inArray, lt, sum } from 'drizzle-orm'
import { createDb, type Db } from '../db'
import { eventAttachments, reportPhotos } from '../db/schema'
import type { Bindings } from '../env'
import { badRequest } from './errors'

/** まとめ報告書の写真の R2 での置き場所 */
export const buildPhotoKey = (reportId: string, fileName: string) =>
  `reports/${reportId}/${fileName}`

/** ほかと重ならないファイル名を作る（photo-xxxxxxxx.jpg など） */
export function createFileName(prefix: string, extension: string): string {
  const randomBytes = [...crypto.getRandomValues(new Uint8Array(8))]
  // 0〜35 の数を 36 進数にすると、0〜9 と a〜z の 1 文字になる
  const randomName = randomBytes.map((byte) => (byte % 36).toString(36)).join('')
  return `${prefix}-${randomName}.${extension}`
}

// R2の無料枠(10GB)を超えないよう、R2（FILES）に置くファイルの合計がこれを超えたらアップロードを止める
const STORAGE_MAX_BYTES = 8 * 1024 * 1024 * 1024

/** R2 に bytes を足しても上限に収まるか確かめる。大きさは D1 に記録したもの（イベントの添付ファイルとまとめ報告書の写真）から数える */
export async function assertStorageAvailable(db: Db, bytes: number) {
  const [attachments, photos] = await Promise.all([
    // イベントの添付ファイルの大きさの合計
    db
      .select({ totalBytes: sum(eventAttachments.size) })
      .from(eventAttachments)
      .get(),
    // まとめ報告書の写真の大きさの合計
    db
      .select({ totalBytes: sum(reportPhotos.size) })
      .from(reportPhotos)
      .get(),
  ])

  const usedBytes = Number(attachments?.totalBytes ?? 0) + Number(photos?.totalBytes ?? 0)
  if (usedBytes + bytes > STORAGE_MAX_BYTES) {
    throw badRequest('ストレージの上限に達しているため、これ以上ファイルを追加できません')
  }
}

/** アップロードから2年経ったファイルは消す */
const RETENTION_DAYS = 730

/** 1回の実行で消す件数（D1 のバインド変数は1クエリ100個まで）。毎日動くので、溜まっていても数日で消える */
const EXPIRE_BATCH = 50

/** 期限切れのファイル（イベントの添付ファイルとまとめ報告書の写真）を R2 と D1 から消す（毎日の Cron で呼ぶ） */
export async function deleteExpiredFiles(env: Pick<Bindings, 'DB' | 'FILES'>) {
  const db = createDb(env)
  const cutoff = new Date(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString()

  const [attachments, photos] = await Promise.all([
    // 期限切れのイベントの添付ファイル
    db
      .select({
        id: eventAttachments.id,
        r2Key: eventAttachments.r2Key,
      })
      .from(eventAttachments)
      .where(lt(eventAttachments.createdAt, cutoff))
      .limit(EXPIRE_BATCH),
    // 期限切れのまとめ報告書の写真
    db
      .select({
        reportId: reportPhotos.reportId,
        fileName: reportPhotos.fileName,
      })
      .from(reportPhotos)
      .where(lt(reportPhotos.createdAt, cutoff))
      .limit(EXPIRE_BATCH),
  ])

  const keys = [
    ...attachments.map((attachment) => attachment.r2Key),
    ...photos.map((photo) => buildPhotoKey(photo.reportId, photo.fileName)),
  ]
  if (keys.length === 0) return
  // 先に R2 から消す。行の削除に失敗しても翌日やり直せる
  await env.FILES.delete(keys)

  // R2 から消した添付ファイルの記録を消す
  if (attachments.length > 0) {
    const attachmentIds = attachments.map((attachment) => attachment.id)
    await db.delete(eventAttachments).where(inArray(eventAttachments.id, attachmentIds))
  }

  // R2 から消した写真の記録を消す。報告書とファイル名の組で決まるので、1 件ずつ消す
  for (const photo of photos) {
    await db
      .delete(reportPhotos)
      .where(
        and(eq(reportPhotos.reportId, photo.reportId), eq(reportPhotos.fileName, photo.fileName)),
      )
  }
}
