import { eq } from 'drizzle-orm'
import { getNowInJst, type EventReportMode } from '@edtc/shared'
import type { Db } from '../../db'
import { activityReports, reportPhotos } from '../../db/schema'
import { buildPhotoKey } from '../../lib/storage'
import {
  listApprovedReports,
  isReportTarget,
  findMyReport,
  countSubmissions,
  listSummaryMembers,
} from './queries'
import { loadSummaryAndWriter } from './summary-writer'

/** イベント側（イベント詳細・削除）から使う報告書の処理 */

type Participant<User> = {
  userId: string
  status: 'going' | 'maybe' | 'declined'
  attended: boolean
  user: User
}

/** イベント詳細に載せる報告書の情報（活動報告書とまとめ報告書）を、見ている人（userId）に合わせて作る */
export async function buildReportSection<User>(
  db: Db,
  event: {
    id: string
    startsAt: string
    reportMode: EventReportMode
    summaryWriterId: string | null
    participants: Participant<User>[]
  },
  userId: string,
) {
  const [reports, myReport, { summary, writerId }, members] = await Promise.all([
    listApprovedReports(db, event.id),
    findMyReport(db, event.id, userId),
    loadSummaryAndWriter(db, event),
    listSummaryMembers(db, event.id),
  ])
  const writer = event.participants.find((participant) => participant.userId === writerId)
  const myAnswer = event.participants.find((participant) => participant.userId === userId)

  // 参加した人は、イベントが始まったら活動報告書を書ける。まとめ報告書の担当者は書かなくてよい
  const hasParticipated = myAnswer !== undefined && isReportTarget(myAnswer)
  const hasStarted = event.startsAt <= getNowInJst()
  const hasReport = event.reportMode === 'full'
  const canWriteReport = hasReport && hasParticipated && hasStarted && writerId !== userId

  // まとめ報告書の下書きは、担当者にだけ見せる
  const canSeeSummary = summary?.status !== 'draft' || summary.authorId === userId

  return {
    /** 承認済みの活動報告書と、自分の報告書の状態 */
    reports,
    myReport: myReport ?? null,
    canWriteReport,
    summary: {
      writer: writer?.user ?? null,
      /** 指名された担当者 */
      assignedId: event.summaryWriterId,
      report: summary && canSeeSummary ? { id: summary.id, status: summary.status } : null,
      /** 書き始めたか（提出前に担当を替えられるかの目安） */
      started: summary !== undefined,
      ...countSubmissions(members, writerId),
    },
  }
}

/** イベントのまとめ報告書の写真（R2 のキー）。イベントを消す前に集めておく */
export async function listSummaryPhotoKeys(db: Db, eventId: string): Promise<string[]> {
  const photos = await db
    .select({
      reportId: reportPhotos.reportId,
      fileName: reportPhotos.fileName,
    })
    .from(reportPhotos)
    .innerJoin(activityReports, eq(activityReports.id, reportPhotos.reportId))
    .where(eq(activityReports.eventId, eventId))
  return photos.map((participant) => buildPhotoKey(participant.reportId, participant.fileName))
}
