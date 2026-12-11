import { and, asc, eq, inArray } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import {
  ANNUAL_REPORT_FIELDS,
  ANNUAL_REPORT_FIRST_YEAR,
  ANNUAL_REPORT_LABEL,
  annualReportCreateSchema,
  annualReportDeadline,
  annualReportDraftSchema,
  annualReportOpensOn,
  annualReportSubmitSchema,
  annualReportYearsFor,
  approvalStepsFor,
  latestOpenAnnualReportYear,
  EDITABLE_REPORT_STATUSES,
  isEditableStatus,
  isLeader,
  reportReviewSchema,
  todayInJst,
  type AnnualReportField,
  type ReportStatus,
} from '@edtc/shared'
import { createDb, memberSummaryColumns, type Db } from '../../db'
import { annualReportComments, annualReportReviews, annualReports, userDivisions, users } from '../../db/schema'
import type { AppEnv, Session } from '../../env'
import { runInBackground } from '../../lib/background'
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors'
import { validate } from '../../lib/validator'
import { requireAuth } from '../../middleware/auth'
import { canReviewNow, canView, isApprover } from '../reports/access'
import { assertApprover, assertOwnDivision, nameOf } from '../reports/common'
import { notifyApproved, notifyAwaitingReview, notifyRejected, type ReportSummary } from '../reports/notifications'

/**
 * 年間報告書（年度ごとに1人1枚）。承認の流れ・範囲コメント・通知は活動報告書と同じ仕組みを使う。
 * イベントには紐づかないので、イベントページには出さない
 */

type AnnualReportRow = typeof annualReports.$inferSelect

const isAnnualField = (field: string): field is AnnualReportField => (ANNUAL_REPORT_FIELDS as readonly string[]).includes(field)

const titleOf = (fiscalYear: number) => `${fiscalYear}年度 ${ANNUAL_REPORT_LABEL}`

async function findAnnualReport(db: Db, id: string): Promise<AnnualReportRow> {
  const report = await db.select().from(annualReports).where(eq(annualReports.id, id)).get()
  if (!report) throw notFound('報告書が見つかりません')
  return report
}

function assertEditable(session: Session, report: AnnualReportRow) {
  if (report.authorId !== session.userId) throw forbidden()
  if (!isEditableStatus(report.status)) throw conflict('提出済みの報告書は編集できません')
}

/** 状態が変わっていないことを条件に更新する（同時に承認・再提出された場合に上書きしない） */
async function updateIfUnchanged(db: Db, report: AnnualReportRow, from: readonly ReportStatus[], values: Partial<AnnualReportRow>) {
  const updated = await db
    .update(annualReports)
    .set(values)
    .where(and(eq(annualReports.id, report.id), inArray(annualReports.status, from), eq(annualReports.currentStep, report.currentStep)))
    .returning({ id: annualReports.id })
  if (updated.length === 0) throw conflict('報告書の状態が変わりました。ページを再読み込みしてください。')
}

/** 通知に載せる要約 */
async function summaryOf(db: Db, report: AnnualReportRow): Promise<ReportSummary> {
  return {
    id: report.id,
    kind: 'annual',
    authorId: report.authorId,
    eventTitle: titleOf(report.fiscalYear),
    authorName: await nameOf(db, report.authorId),
    division: report.division,
    approverId: report.approverId,
  }
}

/** 自分のその年度の報告書 */
function myReportOf(db: Db, userId: string, fiscalYear: number) {
  return db
    .select({ id: annualReports.id })
    .from(annualReports)
    .where(and(eq(annualReports.authorId, userId), eq(annualReports.fiscalYear, fiscalYear)))
    .get()
}

/** 年度と、その提出期限・出し始める日 */
const yearInfo = (fiscalYear: number) => ({
  fiscalYear,
  deadline: annualReportDeadline(fiscalYear),
  opensOn: annualReportOpensOn(fiscalYear),
})

/** 入部（ダッシュボードに登録）した日（日本時間） */
const joinedOnOf = (createdAt: string) => todayInJst(new Date(createdAt))

/** その年度の年間報告書を新しく書けるか（出し始めた年度で、その期限までに入部していた） */
async function assertCanWrite(db: Db, userId: string, fiscalYear: number) {
  const user = await db.select({ createdAt: users.createdAt }).from(users).where(eq(users.id, userId)).get()
  if (!user || !annualReportYearsFor(joinedOnOf(user.createdAt)).includes(fiscalYear)) {
    throw badRequest(`${fiscalYear}年度の年間報告書は書けません`)
  }
}

const fiscalYearQuery = z.object({ fiscalYear: z.coerce.number().int().min(2000).max(2100).optional() })

export const annualReportsRoute = new Hono<AppEnv>()
  .use(requireAuth)

  // 自分が書く年度（イベントの「対象イベント」と同じ扱い）と、それぞれの報告書の状態（新しい順）。
  // 出し始めた年度（11月の第2金曜日から）のうち、その期限までに入部していたもの。未提出なら年度が変わっても残る
  .get('/targets', async (c) => {
    const { userId } = c.get('session')
    const db = createDb(c.env)
    const [user, reports] = await Promise.all([
      db.select({ createdAt: users.createdAt }).from(users).where(eq(users.id, userId)).get(),
      db
        .select({
          id: annualReports.id,
          fiscalYear: annualReports.fiscalYear,
          status: annualReports.status,
          division: annualReports.division,
          approvalSteps: annualReports.approvalSteps,
          currentStep: annualReports.currentStep,
          updatedAt: annualReports.updatedAt,
        })
        .from(annualReports)
        .where(eq(annualReports.authorId, userId)),
    ])
    // 書く年度でなくても、書いた報告書があれば入れる
    const years = new Set([...(user ? annualReportYearsFor(joinedOnOf(user.createdAt)) : []), ...reports.map((r) => r.fiscalYear)])
    const targets = [...years]
      .sort((a, b) => b - a)
      .map((fiscalYear) => {
        const report = reports.find((r) => r.fiscalYear === fiscalYear)
        return {
          ...yearInfo(fiscalYear),
          reportId: report?.id ?? null,
          reportStatus: report?.status ?? null,
          division: report?.division ?? null,
          approvalSteps: report?.approvalSteps ?? [],
          currentStep: report?.currentStep ?? 0,
          updatedAt: report?.updatedAt ?? null,
        }
      })
    return c.json({ targets })
  })

  // 承認待ちのうち、いまの段階を自分が担当しているもの
  .get('/review', async (c) => {
    const session = c.get('session')
    if (!isLeader(session)) return c.json({ reports: [] })
    const submitted = await createDb(c.env).query.annualReports.findMany({
      columns: { id: true, fiscalYear: true, authorId: true, status: true, division: true, approverId: true, submittedAt: true, approvalSteps: true, currentStep: true },
      with: { author: { columns: memberSummaryColumns } },
      where: eq(annualReports.status, 'submitted'),
      orderBy: asc(annualReports.submittedAt),
    })
    return c.json({ reports: submitted.filter((r) => canReviewNow(session, r)) })
  })

  // 提出状況: 出し始めた年度ごとに、書く人全員の状況（中身は見せない。下書きは未提出扱い）。新しい順
  // 書く人は、その年度の期限までに入部していた人と、その年度の報告書がある人
  .get('/status', async (c) => {
    const { userId } = c.get('session')
    const db = createDb(c.env)
    const [members, reports] = await Promise.all([
      db.query.users.findMany({
        columns: { ...memberSummaryColumns, createdAt: true },
        orderBy: [asc(users.lastNameKana), asc(users.firstNameKana)],
      }),
      db
        .select({
          id: annualReports.id,
          fiscalYear: annualReports.fiscalYear,
          authorId: annualReports.authorId,
          status: annualReports.status,
          submittedAt: annualReports.submittedAt,
        })
        .from(annualReports),
    ])
    // 書く年度に加えて、誰かが書いた報告書がある年度も出す（まだ出し始めていない年度は除く）
    const latest = latestOpenAnnualReportYear()
    const yearSet = new Set(reports.map((r) => r.fiscalYear).filter((year) => year <= latest))
    for (let year = latest; year >= ANNUAL_REPORT_FIRST_YEAR; year--) yearSet.add(year)
    const years = [...yearSet].sort((a, b) => b - a)

    return c.json({
      years: years.map((fiscalYear) => {
        const reportOf = new Map(reports.filter((r) => r.fiscalYear === fiscalYear).map((r) => [r.authorId, r]))
        const deadline = annualReportDeadline(fiscalYear)
        return {
          ...yearInfo(fiscalYear),
          members: members
            .filter((m) => (fiscalYear >= ANNUAL_REPORT_FIRST_YEAR && joinedOnOf(m.createdAt) <= deadline) || reportOf.has(m.id))
            .map(({ createdAt: _, ...user }) => {
              const report = reportOf.get(user.id)
              const shown = report && report.status !== 'draft' ? report : undefined
              return {
                user,
                status: shown?.status ?? null,
                submittedAt: shown?.submittedAt ?? null,
                // 開けるのは承認済みと自分の報告書だけ
                reportId: report && (report.status === 'approved' || report.authorId === userId) ? report.id : null,
              }
            }),
        }
      }),
    })
  })

  // Word（年間振り返りの様式）に書き出す承認済みの報告書。学籍番号は管理者・役職者と本人にだけ渡す
  .get(
    '/export',
    validate('query', fiscalYearQuery.extend({ reportId: z.string().min(1).optional() })),
    async (c) => {
      const { fiscalYear, reportId } = c.req.valid('query')
      const session = c.get('session')
      const rows = await createDb(c.env).query.annualReports.findMany({
        columns: { id: true, fiscalYear: true, authorId: true, division: true, activities: true, learnings: true, outlook: true, submittedAt: true },
        with: {
          author: { columns: { lastName: true, firstName: true, lastNameKana: true, firstNameKana: true, studentId: true, faculty: true, department: true } },
        },
        where: and(
          eq(annualReports.status, 'approved'),
          fiscalYear ? eq(annualReports.fiscalYear, fiscalYear) : undefined,
          reportId ? eq(annualReports.id, reportId) : undefined,
        ),
      })
      const privileged = session.role === 'admin' || isLeader(session)
      const reports = rows
        .map(({ author: { studentId, ...author }, ...report }) => ({
          ...report,
          author: { ...author, studentId: privileged || report.authorId === session.userId ? studentId : null },
        }))
        .sort((a, b) => b.fiscalYear - a.fiscalYear || a.author.lastNameKana.localeCompare(b.author.lastNameKana, 'ja'))
      return c.json({ reports })
    },
  )

  // 作成ページの初期表示（年度・本人の情報）。年度を省くといちばん新しい年度。すでに書いていればその報告書のIDを返す
  .get('/new', validate('query', fiscalYearQuery), async (c) => {
    const { userId } = c.get('session')
    const db = createDb(c.env)
    const fiscalYear = c.req.valid('query').fiscalYear ?? latestOpenAnnualReportYear()
    const existing = await myReportOf(db, userId, fiscalYear)
    if (existing) return c.json({ existingId: existing.id, draft: null })
    await assertCanWrite(db, userId, fiscalYear)

    const [author, divisions] = await Promise.all([
      db.query.users.findFirst({ columns: { ...memberSummaryColumns, studentId: true, faculty: true, department: true }, where: eq(users.id, userId) }),
      db.select({ division: userDivisions.division }).from(userDivisions).where(eq(userDivisions.userId, userId)),
    ])
    if (!author) throw notFound('ユーザーが見つかりません')
    return c.json({
      existingId: null,
      draft: {
        ...yearInfo(fiscalYear),
        author,
        // 所属部署が1つなら最初から選んでおく
        division: divisions.length === 1 ? divisions[0].division : null,
      },
    })
  })

  // 作成ページで初めて保存・提出したときに作る。期限を過ぎた年度の分も、未作成なら作れる
  .post('/', validate('json', annualReportCreateSchema), async (c) => {
    const { fiscalYear, ...content } = c.req.valid('json')
    const { userId } = c.get('session')
    const db = createDb(c.env)
    if (await myReportOf(db, userId, fiscalYear)) throw conflict(`${fiscalYear}年度の年間報告書はすでにあります。ページを再読み込みしてください。`)
    await assertCanWrite(db, userId, fiscalYear)
    await assertOwnDivision(db, userId, content.division)
    await assertApprover(db, userId, content.approverId)

    const id = crypto.randomUUID()
    await db.insert(annualReports).values({ id, fiscalYear, authorId: userId, ...content })
    return c.json({ id }, 201)
  })

  .get('/:id', async (c) => {
    const session = c.get('session')
    const db = createDb(c.env)
    const row = await db.query.annualReports.findFirst({
      where: eq(annualReports.id, c.req.param('id')),
      with: {
        author: { columns: { ...memberSummaryColumns, studentId: true, faculty: true, department: true } },
        approver: { columns: memberSummaryColumns },
        reviews: {
          with: {
            reviewer: { columns: memberSummaryColumns },
            comments: { orderBy: [asc(annualReportComments.field), asc(annualReportComments.start)] },
          },
          orderBy: asc(annualReportReviews.createdAt),
        },
      },
    })
    if (!row || !canView(session, row)) throw notFound('報告書が見つかりません')

    // 学籍番号は本人と承認の流れにいる人にだけ見せる
    const isAuthor = row.authorId === session.userId
    const { studentId, ...author } = row.author
    return c.json({
      report: {
        ...row,
        author: { ...author, studentId: isAuthor || isApprover(session, row) ? studentId : null },
        deadline: annualReportDeadline(row.fiscalYear),
      },
      canEdit: isAuthor && isEditableStatus(row.status),
      canDelete: isAuthor && row.status === 'draft',
      canWithdraw: isAuthor && row.status === 'submitted',
      canReview: canReviewNow(session, row),
    })
  })

  // 下書き保存（差し戻し中の修正もここ）
  .put('/:id', validate('json', annualReportDraftSchema), async (c) => {
    const session = c.get('session')
    const input = c.req.valid('json')
    const db = createDb(c.env)
    const report = await findAnnualReport(db, c.req.param('id'))
    assertEditable(session, report)
    await assertOwnDivision(db, session.userId, input.division)
    await assertApprover(db, session.userId, input.approverId)
    await updateIfUnchanged(db, report, EDITABLE_REPORT_STATUSES, input)
    return c.json({ ok: true })
  })

  // 提出。期限（1月15日）を過ぎても提出できる
  .post('/:id/submit', validate('json', annualReportSubmitSchema), async (c) => {
    const session = c.get('session')
    const input = c.req.valid('json')
    const db = createDb(c.env)
    const report = await findAnnualReport(db, c.req.param('id'))
    assertEditable(session, report)
    await assertOwnDivision(db, session.userId, input.division)

    // 部員は所属部署の部署長、役職者は自分で選んだ承認者が承認する
    const approvalSteps = approvalStepsFor(session)
    const designated = approvalSteps[0] === 'designated'
    if (designated && !input.approverId) throw badRequest('承認者を選んでください')
    const approverId = designated ? input.approverId : null
    await assertApprover(db, session.userId, approverId)
    await updateIfUnchanged(db, report, EDITABLE_REPORT_STATUSES, {
      ...input,
      approverId,
      status: 'submitted',
      submittedAt: new Date().toISOString(),
      approvalSteps,
      currentStep: 0,
    })

    const summary = await summaryOf(db, { ...report, division: input.division, approverId })
    runInBackground(c, notifyAwaitingReview(c.env, db, summary, approvalSteps[0], report.status === 'rejected' ? 'resubmitted' : 'submitted'))
    return c.json({ ok: true })
  })

  // 提出の取り消し（承認待ちの間だけ）。下書きに戻して編集できるようにし、進んだ段階は保つ
  .post('/:id/withdraw', async (c) => {
    const session = c.get('session')
    const db = createDb(c.env)
    const report = await findAnnualReport(db, c.req.param('id'))
    if (report.authorId !== session.userId) throw forbidden()
    if (report.status !== 'submitted') throw conflict('承認待ちの報告書ではありません。ページを再読み込みしてください。')
    await updateIfUnchanged(db, report, ['submitted'], { status: 'draft' })
    return c.json({ ok: true })
  })

  .post('/:id/review', validate('json', reportReviewSchema), async (c) => {
    const session = c.get('session')
    const input = c.req.valid('json')
    const db = createDb(c.env)
    const report = await findAnnualReport(db, c.req.param('id'))
    if (report.status !== 'submitted') throw conflict('承認待ちの報告書ではありません')
    if (!canReviewNow(session, report)) throw forbidden()
    const step = report.approvalSteps[report.currentStep]

    // 範囲コメントは、確認している本文のその位置を指していること
    const comments = (input.decision === 'reject' ? input.comments : []).map(({ field, ...comment }) => {
      if (!isAnnualField(field)) throw badRequest('コメントできない項目です')
      if (report[field].slice(comment.start, comment.end) !== comment.quote) {
        throw badRequest('コメントした範囲の本文が変わっています。ページを再読み込みしてください。')
      }
      return { ...comment, field }
    })

    const nextStep = report.currentStep + 1
    const finished = input.decision === 'approve' && nextStep >= report.approvalSteps.length
    await updateIfUnchanged(
      db,
      report,
      ['submitted'],
      input.decision === 'reject'
        ? { status: 'rejected' }
        : finished
          ? { status: 'approved', approvedAt: new Date().toISOString() }
          : { currentStep: nextStep },
    )

    const reviewId = crypto.randomUUID()
    await db.batch([
      db.insert(annualReportReviews).values({
        id: reviewId,
        reportId: report.id,
        reviewerId: session.userId,
        step,
        decision: input.decision,
        comment: input.comment,
      }),
      ...comments.map((comment) => db.insert(annualReportComments).values({ id: crypto.randomUUID(), reviewId, ...comment })),
    ])

    const summary = await summaryOf(db, report)
    if (input.decision === 'reject') {
      runInBackground(
        c,
        notifyRejected(c.env, db, summary, { reviewerName: await nameOf(db, session.userId), step, comment: input.comment, inlineCount: comments.length }),
      )
    } else if (finished) {
      runInBackground(c, notifyApproved(c.env, db, summary))
    } else {
      runInBackground(c, notifyAwaitingReview(c.env, db, summary, report.approvalSteps[nextStep], 'advanced'))
    }
    return c.json({ ok: true })
  })

  .delete('/:id', async (c) => {
    const session = c.get('session')
    const db = createDb(c.env)
    const report = await findAnnualReport(db, c.req.param('id'))
    if (report.authorId !== session.userId) throw forbidden()
    if (report.status !== 'draft') throw conflict('削除できるのは下書きだけです')
    await db.delete(annualReports).where(and(eq(annualReports.id, report.id), eq(annualReports.status, 'draft')))
    return c.json({ ok: true })
  })
