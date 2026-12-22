import { and, eq } from 'drizzle-orm'
import type { Context } from 'hono'
import type { z } from 'zod'
import {
  decideApprovalSteps,
  COMMENTABLE_FIELDS_BY_KIND,
  isEditableStatus,
  isOfficer,
  type reportReviewSchema,
  type ApprovalStep,
  type CommentableField,
  type Division,
  type ReportKind,
  type ReportStatus,
} from '@edtc/shared'
import { createDb, type Db } from '../../db'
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

/** 報告書を保存する DB のテーブル */
type ReportTable = typeof activityReports | typeof annualReports

/** 承認が進んだときに変える値。変える項目だけを渡すので、Partial ですべて省略できるようにする */
type ApprovalValues = Partial<
  Pick<
    ReportRow,
    'status' | 'submittedAt' | 'approvalSteps' | 'approverId' | 'currentStep' | 'approvedAt'
  >
>

/**
 * 報告書の種類ごとに違うところ（保存するテーブルや、通知に載せる要約の作り方）をまとめたもの。
 * 提出・取り消し・承認の処理はどの報告書も同じなので、これを受け取って、違うところだけを切り替える。
 *
 * Table には、活動報告書か年間報告書のテーブルの型が入る
 */
export type ReportDefinition<Table extends ReportTable> = {
  /** 報告書 */
  reports: Table
  /** 承認・修正依頼の記録 */
  reviews: typeof activityReportReviews | typeof annualReportReviews
  /** 本文の一部を選んで付けたコメント */
  comments: typeof activityReportComments | typeof annualReportComments
  /** 通知に載せる要約を作る */
  buildSummary: (db: Db, report: Table['$inferSelect']) => Promise<ReportSummary>
  /** 本文の一部を選んでコメントできる項目 */
  commentableFields: (report: Table['$inferSelect']) => readonly CommentableField[]
}

/** 報告書を取得する。無ければ 404。kind（活動報告書かまとめ報告書か）を渡すと、その種類でないときも 404 */
export async function findReport(db: Db, id: string, kind?: ReportKind): Promise<ReportRow> {
  const report = await db.select().from(activityReports).where(eq(activityReports.id, id)).get()
  const isOtherKind = kind !== undefined && report?.kind !== kind
  if (!report || isOtherKind) throw notFound('報告書が見つかりません')
  return report
}

/** 自分の報告書で、まだ編集できる状態（下書き・修正依頼）か確かめる */
export function assertEditable(
  session: Session,
  report: { authorId: string; status: ReportStatus },
) {
  if (report.authorId !== session.userId) throw forbidden()
  if (!isEditableStatus(report.status)) throw conflict('提出済みの報告書は編集できません')
}

/** 通知に載せる名前（姓と名） */
export async function findUserName(db: Db, userId: string): Promise<string> {
  const user = await db
    .select({
      lastName: users.lastName,
      firstName: users.firstName,
    })
    .from(users)
    .where(eq(users.id, userId))
    .get()
  return user ? `${user.lastName} ${user.firstName}` : ''
}

/** 所属部署は本人が所属している部署から選ぶ */
export async function assertOwnDivision(db: Db, userId: string, division: Division | null) {
  if (!division) return
  const ownDivision = await db
    .select({ division: userDivisions.division })
    .from(userDivisions)
    .where(and(eq(userDivisions.userId, userId), eq(userDivisions.division, division)))
    .get()
  if (!ownDivision)
    throw badRequest('所属していない部署は選べません。プロフィールの所属部署を確認してください。')
}

/** 部署長が選ぶ承認者は、自分以外の本部長・代表 */
export async function assertApprover(db: Db, userId: string, approverId: string | null) {
  if (!approverId) return
  const approver = await db
    .select({
      headOf: users.headOf,
      officer: users.officer,
    })
    .from(users)
    .where(eq(users.id, approverId))
    .get()
  const canApprove = approver !== undefined && isOfficer(approver) && approverId !== userId
  if (!canApprove) {
    throw badRequest('承認者は自分以外の本部長・代表から選んでください')
  }
}

/**
 * 報告書を、読み込んだときから状態が変わっていないときだけ書き換える。
 * 読み込んだ後にほかの人が承認・再提出していたら、その結果を上書きしないようにエラーにする
 */
export async function updateIfUnchanged<Table extends ReportTable>(
  db: Db,
  table: Table,
  report: { id: string; status: ReportStatus; currentStep: number },
  values: Partial<Table['$inferInsert']> | ApprovalValues,
) {
  // ここで使う列はどのテーブルにも同じ名前であるので、活動報告書のテーブルとして扱う
  const reports = table as typeof activityReports
  const updated = await db
    .update(reports)
    .set(values as Partial<ReportRow>)
    .where(
      and(
        eq(reports.id, report.id),
        eq(reports.status, report.status),
        eq(reports.currentStep, report.currentStep),
      ),
    )
    .returning({ id: reports.id })
  if (updated.length === 0)
    throw conflict('報告書の状態が変わりました。ページを再読み込みしてください。')
}

/** 通知に載せる報告書の要約 */
export async function buildReportSummary(db: Db, report: ReportRow): Promise<ReportSummary> {
  // イベント名と、書いた人の名前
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
  definition: ReportDefinition<Table>,
  report: Table['$inferSelect'],
  input: Partial<Table['$inferInsert']> & { division: Division; approverId: string | null },
) {
  const session = c.get('session')
  const db = createDb(c.env)
  const approvalSteps = decideApprovalSteps(session)
  // 部署長が提出するときは、最初に承認する人を自分で選ぶ（designated）
  const needsApprover = approvalSteps[0] === 'designated'
  if (needsApprover && !input.approverId) throw badRequest('承認者を選んでください')
  const approverId = needsApprover ? input.approverId : null
  await assertApprover(db, session.userId, approverId)
  await updateIfUnchanged(db, definition.reports, report, {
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
  const reason = report.status === 'rejected' ? 'resubmitted' : 'submitted'
  runInBackground(c, notifyAwaitingReview(c.env, summary, approvalSteps[0], reason))
}

/** 提出の取り消し（承認待ちの間だけ）。下書きに戻して編集できるようにし、進んだ段階は保つ */
export async function withdrawReport<Table extends ReportTable>(
  c: Context<AppEnv>,
  definition: ReportDefinition<Table>,
  report: Table['$inferSelect'],
) {
  if (report.authorId !== c.get('session').userId) throw forbidden()
  if (report.status !== 'submitted')
    throw conflict('承認待ちの報告書ではありません。ページを再読み込みしてください。')
  await updateIfUnchanged(createDb(c.env), definition.reports, report, { status: 'draft' })
}

type ReviewInput = z.output<typeof reportReviewSchema>
type InlineComment = Extract<ReviewInput, { decision: 'reject' }>['comments'][number]

/** 提出された報告書を、承認するか修正を依頼する */
export async function reviewReport<Table extends ReportTable>(
  c: Context<AppEnv>,
  definition: ReportDefinition<Table>,
  report: Table['$inferSelect'],
  input: ReviewInput,
) {
  const session = c.get('session')
  const db = createDb(c.env)
  const step = report.approvalSteps[report.currentStep]
  // 次の承認者の役職。最後の承認者なら、次は無いので undefined になる
  const nextStep: ApprovalStep | undefined = report.approvalSteps[report.currentStep + 1]

  // 1. 確認してよい報告書か、コメントの位置が正しいかを確かめる
  if (report.status !== 'submitted') throw conflict('承認待ちの報告書ではありません')
  if (!canReviewNow(session, report)) throw forbidden()
  // 本文の一部を選んで付けたコメント。付けられるのは修正を依頼するときだけ
  const inlineComments = input.decision === 'reject' ? input.comments : []
  assertCommentsMatchText(definition, report, inlineComments)

  // 2. 報告書の状態を変える
  let changes: ApprovalValues
  if (input.decision === 'reject') changes = { status: 'rejected' }
  else if (nextStep) changes = { currentStep: report.currentStep + 1 }
  else changes = { status: 'approved', approvedAt: new Date().toISOString() }
  await updateIfUnchanged(db, definition.reports, report, changes)

  // 3. 確認の記録と本文へのコメントを残す。片方だけが残らないように、まとめて保存する。
  //    年間報告書のテーブルも同じ列を持つので、活動報告書のテーブルとして扱う
  const reviewId = crypto.randomUUID()
  await db.batch([
    db.insert(definition.reviews as typeof activityReportReviews).values({
      id: reviewId,
      reportId: report.id,
      reviewerId: session.userId,
      step,
      decision: input.decision,
      comment: input.comment,
    }),
    ...inlineComments.map((comment) =>
      db
        .insert(definition.comments as typeof activityReportComments)
        .values({ id: crypto.randomUUID(), reviewId, ...comment }),
    ),
  ])

  // 4. Discord で知らせる。修正依頼と承認の完了は本人に、途中の承認は次の承認者に送る
  const summary = await definition.buildSummary(db, report)
  if (input.decision === 'reject') {
    const reviewerName = await findUserName(db, session.userId)
    const inlineCount = inlineComments.length
    const review = { reviewerName, step, comment: input.comment, inlineCount }
    runInBackground(c, notifyRejected(c.env, summary, review))
  } else if (nextStep) {
    runInBackground(c, notifyAwaitingReview(c.env, summary, nextStep, 'advanced'))
  } else {
    runInBackground(c, notifyApproved(c.env, summary))
  }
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
