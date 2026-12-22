import { and, eq, inArray } from 'drizzle-orm'
import type { Context } from 'hono'
import type { z } from 'zod'
import {
  approvalStepsFor,
  COMMENTABLE_FIELDS_OF,
  EDITABLE_REPORT_STATUSES,
  isEditableStatus,
  isOfficer,
  type reportReviewSchema,
  type CommentableField,
  type Division,
  type ReportKind,
  type ReportStatus,
} from '@edtc/shared'
import type { Db } from '../../db'
import {
  activityReportComments,
  activityReportReviews,
  activityReports,
  annualReportComments,
  annualReportReviews,
  annualReports,
  events,
  userDivisions,
  users,
} from '../../db/schema'
import type { AppEnv, Session } from '../../env'
import { runInBackground } from '../../lib/background'
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors'
import { canReviewNow } from './access'
import {
  notifyApproved,
  notifyAwaitingReview,
  notifyRejected,
  type ReportSummary,
} from './notifications'

/** 活動報告書・まとめ報告書・年間報告書で共通の、保存・提出・承認まわりの処理 */

export type ReportRow = typeof activityReports.$inferSelect

/** 承認の流れを持つ報告書の表 */
type ReportTable = typeof activityReports | typeof annualReports

/** 承認の流れの列だけを変える値（どの報告書の表にもある列） */
type ApprovalValues = Partial<
  Pick<
    ReportRow,
    'status' | 'submittedAt' | 'approvalSteps' | 'approverId' | 'currentStep' | 'approvedAt'
  >
>

/**
 * 報告書の種類ごとの表と、通知に載せる要約の作り方。
 * 提出・取り消し・承認の処理は、これを受け取って活動報告書・まとめ報告書と年間報告書で同じものを使う
 */
export type ReportStore<T extends ReportTable> = {
  reports: T
  reviews: typeof activityReportReviews | typeof annualReportReviews
  comments: typeof activityReportComments | typeof annualReportComments
  summaryOf: (db: Db, report: T['$inferSelect']) => Promise<ReportSummary>
  /** その報告書で範囲コメントできる項目 */
  commentableFields: (report: T['$inferSelect']) => readonly CommentableField[]
}

/** kind を指定すると、その種類でなければ見つからない扱いにする */
export async function findReport(db: Db, id: string, kind?: ReportKind): Promise<ReportRow> {
  const report = await db.select().from(activityReports).where(eq(activityReports.id, id)).get()
  if (!report || (kind && report.kind !== kind)) throw notFound('報告書が見つかりません')
  return report
}

export function assertEditable(
  session: Session,
  report: { authorId: string; status: ReportStatus },
) {
  if (report.authorId !== session.userId) throw forbidden()
  if (!isEditableStatus(report.status)) throw conflict('提出済みの報告書は編集できません')
}

export async function nameOf(db: Db, userId: string): Promise<string> {
  const user = await db
    .select({ lastName: users.lastName, firstName: users.firstName })
    .from(users)
    .where(eq(users.id, userId))
    .get()
  return user ? `${user.lastName} ${user.firstName}` : ''
}

/** 所属部署は本人が所属している部署から選ぶ */
export async function assertOwnDivision(db: Db, userId: string, division: Division | null) {
  if (!division) return
  const row = await db
    .select({ division: userDivisions.division })
    .from(userDivisions)
    .where(and(eq(userDivisions.userId, userId), eq(userDivisions.division, division)))
    .get()
  if (!row)
    throw badRequest('所属していない部署は選べません。プロフィールの所属部署を確認してください。')
}

/** 部署長が選ぶ承認者は、自分以外の本部長・代表 */
export async function assertApprover(db: Db, userId: string, approverId: string | null) {
  if (!approverId) return
  const approver = await db
    .select({ headOf: users.headOf, officer: users.officer })
    .from(users)
    .where(eq(users.id, approverId))
    .get()
  if (approverId === userId || !approver || !isOfficer(approver)) {
    throw badRequest('承認者は自分以外の本部長・代表から選んでください')
  }
}

/** 状態が変わっていないことを条件に更新する（同時に承認・再提出された場合に上書きしない） */
export async function updateIfUnchanged<T extends ReportTable>(
  db: Db,
  table: T,
  report: { id: string; currentStep: number },
  from: readonly ReportStatus[],
  values: Partial<T['$inferInsert']> | ApprovalValues,
) {
  // 条件と承認の流れの列はどの表にも同じ名前・型であるので、活動報告書の表として組み立てる
  const updated = await db
    .update(table as typeof activityReports)
    .set(values as Partial<ReportRow>)
    .where(
      and(
        eq(table.id, report.id),
        inArray(table.status, from),
        eq(table.currentStep, report.currentStep),
      ),
    )
    .returning({ id: table.id })
  if (updated.length === 0)
    throw conflict('報告書の状態が変わりました。ページを再読み込みしてください。')
}

/** 通知に載せる報告書の要約 */
export async function summaryOf(db: Db, report: ReportRow): Promise<ReportSummary> {
  const [event, authorName] = await Promise.all([
    db.select({ title: events.title }).from(events).where(eq(events.id, report.eventId)).get(),
    nameOf(db, report.authorId),
  ])
  return {
    id: report.id,
    kind: report.kind,
    authorId: report.authorId,
    eventTitle: event?.title ?? '',
    authorName,
    division: report.division,
    approverId: report.approverId,
  }
}

/** 活動報告書・まとめ報告書 */
export const activityReportStore: ReportStore<typeof activityReports> = {
  reports: activityReports,
  reviews: activityReportReviews,
  comments: activityReportComments,
  summaryOf,
  commentableFields: (report) => COMMENTABLE_FIELDS_OF[report.kind],
}

/**
 * 提出する。部署長以外（副部長・本部長・代表を含む）は所属部署の部署長、部署長は自分以外の本部長か代表から選んだ承認者が承認する。
 * input は提出時の内容（下書きの保存も兼ねる）
 */
export async function submitReport<T extends ReportTable>(
  c: Context<AppEnv>,
  db: Db,
  store: ReportStore<T>,
  report: T['$inferSelect'],
  input: Partial<T['$inferInsert']> & { division: Division; approverId: string | null },
) {
  const session = c.get('session')
  const approvalSteps = approvalStepsFor(session)
  const designated = approvalSteps[0] === 'designated'
  if (designated && !input.approverId) throw badRequest('承認者を選んでください')
  const approverId = designated ? input.approverId : null
  await assertApprover(db, session.userId, approverId)
  await updateIfUnchanged(db, store.reports, report, EDITABLE_REPORT_STATUSES, {
    ...input,
    approverId,
    status: 'submitted',
    submittedAt: new Date().toISOString(),
    approvalSteps,
    currentStep: 0,
  })

  const summary = await store.summaryOf(db, { ...report, division: input.division, approverId })
  runInBackground(
    c,
    notifyAwaitingReview(
      c.env,
      db,
      summary,
      approvalSteps[0],
      report.status === 'rejected' ? 'resubmitted' : 'submitted',
    ),
  )
}

/** 提出の取り消し（承認待ちの間だけ）。下書きに戻して編集できるようにし、進んだ段階は保つ */
export async function withdrawReport<T extends ReportTable>(
  c: Context<AppEnv>,
  db: Db,
  store: ReportStore<T>,
  report: T['$inferSelect'],
) {
  if (report.authorId !== c.get('session').userId) throw forbidden()
  if (report.status !== 'submitted')
    throw conflict('承認待ちの報告書ではありません。ページを再読み込みしてください。')
  await updateIfUnchanged(db, store.reports, report, ['submitted'], { status: 'draft' })
}

/** いまの段階を承認する、または修正を依頼する（範囲コメント付き）。次の段階の人・本人に知らせる */
export async function reviewReport<T extends ReportTable>(
  c: Context<AppEnv>,
  db: Db,
  store: ReportStore<T>,
  report: T['$inferSelect'],
  input: z.output<typeof reportReviewSchema>,
) {
  const session = c.get('session')
  if (report.status !== 'submitted') throw conflict('承認待ちの報告書ではありません')
  if (!canReviewNow(session, report)) throw forbidden()
  const step = report.approvalSteps[report.currentStep]

  // 範囲コメントは、確認している本文のその位置を指していること
  const comments = input.decision === 'reject' ? input.comments : []
  const commentable = store.commentableFields(report)
  for (const comment of comments) {
    if (!commentable.includes(comment.field)) throw badRequest('コメントできない項目です')
    const text = (report as Partial<Record<CommentableField, string>>)[comment.field] ?? ''
    if (text.slice(comment.start, comment.end) !== comment.quote) {
      throw badRequest('コメントした範囲の本文が変わっています。ページを再読み込みしてください。')
    }
  }

  const nextStep = report.currentStep + 1
  const finished = input.decision === 'approve' && nextStep >= report.approvalSteps.length
  await updateIfUnchanged(
    db,
    store.reports,
    report,
    ['submitted'],
    input.decision === 'reject'
      ? { status: 'rejected' }
      : finished
        ? { status: 'approved', approvedAt: new Date().toISOString() }
        : { currentStep: nextStep },
  )

  const reviewId = crypto.randomUUID()
  // 項目は上で、その報告書で範囲コメントできるものだけに絞っている
  const reviews = store.reviews as typeof activityReportReviews
  const commentTable = store.comments as typeof activityReportComments
  await db.batch([
    db.insert(reviews).values({
      id: reviewId,
      reportId: report.id,
      reviewerId: session.userId,
      step,
      decision: input.decision,
      comment: input.comment,
    }),
    ...comments.map((comment) =>
      db.insert(commentTable).values({ id: crypto.randomUUID(), reviewId, ...comment }),
    ),
  ])

  const summary = await store.summaryOf(db, report)
  if (input.decision === 'reject') {
    runInBackground(
      c,
      notifyRejected(c.env, db, summary, {
        reviewerName: await nameOf(db, session.userId),
        step,
        comment: input.comment,
        inlineCount: comments.length,
      }),
    )
  } else if (finished) {
    runInBackground(c, notifyApproved(c.env, db, summary))
  } else {
    runInBackground(
      c,
      notifyAwaitingReview(c.env, db, summary, report.approvalSteps[nextStep], 'advanced'),
    )
  }
}
