import { and, eq, inArray } from 'drizzle-orm'
import type { Context } from 'hono'
import type { z } from 'zod'
import {
  decideApprovalSteps,
  COMMENTABLE_FIELDS_BY_KIND,
  EDITABLE_REPORT_STATUSES,
  isEditableStatus,
  isOfficer,
  type reportReviewSchema,
  type ApprovalStep,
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
export type ReportDefinition<Table extends ReportTable> = {
  reports: Table
  reviews: typeof activityReportReviews | typeof annualReportReviews
  comments: typeof activityReportComments | typeof annualReportComments
  buildSummary: (db: Db, report: Table['$inferSelect']) => Promise<ReportSummary>
  /** その報告書で範囲コメントできる項目 */
  commentableFields: (report: Table['$inferSelect']) => readonly CommentableField[]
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

export async function findUserName(db: Db, userId: string): Promise<string> {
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
export async function updateIfUnchanged<Table extends ReportTable>(
  db: Db,
  table: Table,
  report: { id: string; currentStep: number },
  from: readonly ReportStatus[],
  values: Partial<Table['$inferInsert']> | ApprovalValues,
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
export async function buildReportSummary(db: Db, report: ReportRow): Promise<ReportSummary> {
  const [event, authorName] = await Promise.all([
    db.select({ title: events.title }).from(events).where(eq(events.id, report.eventId)).get(),
    findUserName(db, report.authorId),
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
export const activityReportDefinition: ReportDefinition<typeof activityReports> = {
  reports: activityReports,
  reviews: activityReportReviews,
  comments: activityReportComments,
  buildSummary: buildReportSummary,
  commentableFields: (report) => COMMENTABLE_FIELDS_BY_KIND[report.kind],
}

/**
 * 提出する。部署長以外（副部長・本部長・代表を含む）は所属部署の部署長、部署長は自分以外の本部長か代表から選んだ承認者が承認する。
 * input は提出時の内容（下書きの保存も兼ねる）
 */
export async function submitReport<Table extends ReportTable>(
  c: Context<AppEnv>,
  db: Db,
  definition: ReportDefinition<Table>,
  report: Table['$inferSelect'],
  input: Partial<Table['$inferInsert']> & { division: Division; approverId: string | null },
) {
  const session = c.get('session')
  const approvalSteps = decideApprovalSteps(session)
  const designated = approvalSteps[0] === 'designated'
  if (designated && !input.approverId) throw badRequest('承認者を選んでください')
  const approverId = designated ? input.approverId : null
  await assertApprover(db, session.userId, approverId)
  await updateIfUnchanged(db, definition.reports, report, EDITABLE_REPORT_STATUSES, {
    ...input,
    approverId,
    status: 'submitted',
    submittedAt: new Date().toISOString(),
    approvalSteps,
    currentStep: 0,
  })

  const summary = await definition.buildSummary(db, {
    ...report,
    division: input.division,
    approverId,
  })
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
export async function withdrawReport<Table extends ReportTable>(
  c: Context<AppEnv>,
  db: Db,
  definition: ReportDefinition<Table>,
  report: Table['$inferSelect'],
) {
  if (report.authorId !== c.get('session').userId) throw forbidden()
  if (report.status !== 'submitted')
    throw conflict('承認待ちの報告書ではありません。ページを再読み込みしてください。')
  await updateIfUnchanged(db, definition.reports, report, ['submitted'], { status: 'draft' })
}

/**
 * 確認した結果。
 * rejected: 修正を依頼した / advanced: 承認して、次の承認者に回した / approved: 最後の承認者まで承認した
 */
type ReviewResult = 'rejected' | 'advanced' | 'approved'

type ReviewInput = z.output<typeof reportReviewSchema>
type InlineComment = Extract<ReviewInput, { decision: 'reject' }>['comments'][number]

/**
 * 提出された報告書を、承認するか修正を依頼する。
 *
 * 1. 確認してよい報告書か、コメントの位置が正しいかを確かめる
 * 2. 報告書の状態を変える
 * 3. 確認の記録（誰が・どう判断したか・コメント）を残す
 * 4. 次の承認者か本人に Discord で知らせる
 */
export async function reviewReport<Table extends ReportTable>(
  c: Context<AppEnv>,
  db: Db,
  definition: ReportDefinition<Table>,
  report: Table['$inferSelect'],
  input: ReviewInput,
) {
  const session = c.get('session')
  if (report.status !== 'submitted') throw conflict('承認待ちの報告書ではありません')
  if (!canReviewNow(session, report)) throw forbidden()

  // 本文の一部を選んで付けたコメント。付けられるのは修正を依頼するときだけ
  const inlineComments = input.decision === 'reject' ? input.comments : []
  assertCommentsMatchText(definition, report, inlineComments)

  const result = decideReviewResult(report, input.decision)
  await updateIfUnchanged(
    db,
    definition.reports,
    report,
    ['submitted'],
    buildReviewedValues(report, result),
  )
  await saveReview(db, definition, report, session.userId, input, inlineComments)
  await notifyReviewResult(c, db, definition, report, result, input.comment, inlineComments.length)
}

/** コメントが指す範囲の文章が、いまの報告書の本文と同じか確かめる */
function assertCommentsMatchText<Table extends ReportTable>(
  definition: ReportDefinition<Table>,
  report: Table['$inferSelect'],
  inlineComments: InlineComment[],
) {
  const commentableFields = definition.commentableFields(report)
  // 項目の名前（content など）から本文を取り出せるようにする。報告書の種類によって無い項目もある
  const texts = report as Partial<Record<CommentableField, string>>

  for (const comment of inlineComments) {
    if (!commentableFields.includes(comment.field)) throw badRequest('コメントできない項目です')

    const text = texts[comment.field] ?? ''
    const quotedText = text.slice(comment.start, comment.end)
    if (quotedText !== comment.quote) {
      throw badRequest('コメントした範囲の本文が変わっています。ページを再読み込みしてください。')
    }
  }
}

/** 承認か修正依頼かと、承認者がまだ残っているかから、確認の結果を決める */
function decideReviewResult(
  report: { currentStep: number; approvalSteps: ApprovalStep[] },
  decision: ReviewInput['decision'],
): ReviewResult {
  if (decision === 'reject') return 'rejected'

  const isLastStep = report.currentStep + 1 >= report.approvalSteps.length
  return isLastStep ? 'approved' : 'advanced'
}

/** 確認の結果に合わせて、報告書のどの値を変えるかを決める */
function buildReviewedValues(
  report: { currentStep: number },
  result: ReviewResult,
): ApprovalValues {
  if (result === 'rejected') return { status: 'rejected' }
  if (result === 'approved') return { status: 'approved', approvedAt: new Date().toISOString() }
  return { currentStep: report.currentStep + 1 }
}

/** 確認の記録と、本文に付けたコメントを保存する */
async function saveReview<Table extends ReportTable>(
  db: Db,
  definition: ReportDefinition<Table>,
  report: Table['$inferSelect'],
  reviewerId: string,
  input: ReviewInput,
  inlineComments: InlineComment[],
) {
  // 年間報告書の表も同じ列を持つので、活動報告書の表として扱う
  const reviewTable = definition.reviews as typeof activityReportReviews
  const commentTable = definition.comments as typeof activityReportComments

  const reviewId = crypto.randomUUID()
  const insertReview = db.insert(reviewTable).values({
    id: reviewId,
    reportId: report.id,
    reviewerId,
    step: report.approvalSteps[report.currentStep],
    decision: input.decision,
    comment: input.comment,
  })
  const insertComments = inlineComments.map((comment) =>
    db.insert(commentTable).values({ id: crypto.randomUUID(), reviewId, ...comment }),
  )
  // 記録だけ、コメントだけが残らないように、まとめて保存する
  await db.batch([insertReview, ...insertComments])
}

/** 確認の結果を Discord で知らせる。修正依頼と承認の完了は本人に、途中の承認は次の承認者に送る */
async function notifyReviewResult<Table extends ReportTable>(
  c: Context<AppEnv>,
  db: Db,
  definition: ReportDefinition<Table>,
  report: Table['$inferSelect'],
  result: ReviewResult,
  comment: string,
  inlineCount: number,
) {
  const summary = await definition.buildSummary(db, report)

  if (result === 'rejected') {
    const reviewerName = await findUserName(db, c.get('session').userId)
    const step = report.approvalSteps[report.currentStep]
    const review = { reviewerName, step, comment, inlineCount }
    runInBackground(c, notifyRejected(c.env, db, summary, review))
    return
  }

  if (result === 'approved') {
    runInBackground(c, notifyApproved(c.env, db, summary))
    return
  }

  const nextStep = report.approvalSteps[report.currentStep + 1]
  runInBackground(c, notifyAwaitingReview(c.env, db, summary, nextStep, 'advanced'))
}
