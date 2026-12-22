import { eq } from 'drizzle-orm'
import { getNowInJst } from '@edtc/shared'
import type { Db } from '../../db'
import { activityReports, reportPhotos } from '../../db/schema'
import { buildPhotoKey } from '../../lib/storage'
import {
  approvedReportsOf,
  isReportTarget,
  myReportOf,
  submissionProgress,
  summaryMembersOf,
} from './queries'
import { summaryWriterOf } from './summary-writer'

/** イベント側（イベント詳細・削除）から使う報告書の処理 */

type Participant<User> = {
  userId: string
  status: 'going' | 'maybe' | 'declined'
  attended: boolean
  user: User
}

/** イベント詳細に載せる報告書の情報（活動報告書とまとめ報告書） */
export async function reportSectionOf<User>(
  db: Db,
  event: {
    id: string
    category: string
    startsAt: string
    summaryWriterId: string | null
    participants: Participant<User>[]
  },
  hasReport: boolean,
  userId: string,
) {
  const [reports, myReport, { summary, writerId }, members] = await Promise.all([
    approvedReportsOf(db, event.id),
    myReportOf(db, event.id, userId),
    summaryWriterOf(db, event),
    summaryMembersOf(db, event.id),
  ])
  const writer = writerId
    ? (event.participants.find((p) => p.userId === writerId)?.user ?? null)
    : null
  const mine = event.participants.find((p) => p.userId === userId)
  return {
    /** 承認済みの活動報告書と、自分の報告書の状態 */
    reports,
    myReport: myReport ?? null,
    /** 参加した人は、イベントが始まったら報告書を書ける（報告書を書かない種類は除く。まとめ報告書の担当者は書かなくてよい） */
    canWriteReport:
      hasReport &&
      !!mine &&
      isReportTarget(mine) &&
      event.startsAt <= getNowInJst() &&
      writerId !== userId,
    /** まとめ報告書。下書きは担当者にだけ見せる */
    summary: {
      writer,
      /** 指名された担当者 */
      assignedId: event.summaryWriterId,
      report:
        summary && (summary.status !== 'draft' || summary.authorId === userId)
          ? { id: summary.id, status: summary.status }
          : null,
      /** 書き始めたか（提出前に担当を替えられるかの目安） */
      started: !!summary,
      ...submissionProgress(members, writerId),
    },
  }
}

/** イベントのまとめ報告書の写真（R2 のキー）。イベントを消す前に集めておく */
export async function summaryPhotoKeysOf(db: Db, eventId: string): Promise<string[]> {
  const photos = await db
    .select({ reportId: reportPhotos.reportId, fileName: reportPhotos.fileName })
    .from(reportPhotos)
    .innerJoin(activityReports, eq(activityReports.id, reportPhotos.reportId))
    .where(eq(activityReports.eventId, eventId))
  return photos.map((p) => buildPhotoKey(p.reportId, p.fileName))
}
