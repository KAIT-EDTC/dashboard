import { and, asc, eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import {
  ANNUAL_REPORT_FIELDS,
  ANNUAL_REPORT_LABEL,
  annualReportCreateSchema,
  getAnnualReportDeadline,
  annualReportDraftSchema,
  annualReportSubmitSchema,
  listAnnualReportYears,
  getLatestOpenAnnualReportYear,
  isEditableStatus,
  isLeader,
  reportReviewSchema,
} from '@edtc/shared'
import { createDb, memberSummaryColumns, type Db } from '../../db'
import { annualReportComments, annualReportReviews, annualReports, users } from '../../db/schema'
import type { AppEnv } from '../../env'
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors'
import { validate } from '../../lib/validator'
import { requireAuth } from '../../middleware/auth'
import { canReviewNow, canSeeAllStudentIds, canView, isApprover } from '../reports/access'
import { findUserName } from '../members/queries'
import {
  assertApprover,
  assertEditable,
  assertOwnDivision,
  reviewReport,
  submitReport,
  updateIfUnchanged,
  withdrawReport,
  type ReportDefinition,
} from '../reports/common'
import { findDefaultDivision } from '../reports/queries'
import { getAnnualSubmissionStatus } from './submission-status'
import { buildYearInfo, getJoinedDate } from './year'

/**
 * 年間報告書（年度ごとに1人1枚）。承認の流れ・範囲コメント・通知は活動報告書と同じ仕組みを使う。
 * イベントには紐づかないので、イベントページには出さない
 */

type AnnualReportRow = typeof annualReports.$inferSelect

/** 年間報告書を取得する。無ければ 404 */
async function findAnnualReport(db: Db, id: string): Promise<AnnualReportRow> {
  const report = await db.select().from(annualReports).where(eq(annualReports.id, id)).get()
  if (!report) throw notFound('報告書が見つかりません')
  return report
}

/** 承認の流れ・範囲コメント・通知は、活動報告書と同じ処理にこれを渡して使う（reports/common.ts の ReportDefinition） */
const annualReportDefinition: ReportDefinition<typeof annualReports> = {
  reports: annualReports,
  reviews: annualReportReviews,
  comments: annualReportComments,
  buildSummary: async (db, report) => ({
    id: report.id,
    kind: 'annual',
    authorId: report.authorId,
    eventTitle: `${report.fiscalYear}年度 ${ANNUAL_REPORT_LABEL}`,
    authorName: await findUserName(db, report.authorId),
    division: report.division,
    approverId: report.approverId,
  }),
  commentableFields: () => ANNUAL_REPORT_FIELDS,
}

/** 自分のその年度の報告書 */
function findMyReport(db: Db, userId: string, fiscalYear: number) {
  return db
    .select({ id: annualReports.id })
    .from(annualReports)
    .where(and(eq(annualReports.authorId, userId), eq(annualReports.fiscalYear, fiscalYear)))
    .get()
}

/** そのメンバーが書く年度。出し始めた年度のうち、その期限までに入部していたもの */
async function listYearsToWrite(db: Db, userId: string): Promise<number[]> {
  const user = await db
    .select({ createdAt: users.createdAt })
    .from(users)
    .where(eq(users.id, userId))
    .get()
  return user ? listAnnualReportYears(getJoinedDate(user.createdAt)) : []
}

/** その年度の年間報告書を新しく書けるか（出し始めた年度で、その期限までに入部していた） */
async function assertCanWrite(db: Db, userId: string, fiscalYear: number) {
  const years = await listYearsToWrite(db, userId)
  if (!years.includes(fiscalYear)) {
    throw badRequest(`${fiscalYear}年度の年間報告書は書けません`)
  }
}

/** Word に書き出す、承認済みの年間報告書を取得する。年度や報告書の ID を渡すと、それだけに絞る */
function findApprovedReports(db: Db, fiscalYear: number | undefined, reportId: string | undefined) {
  return db.query.annualReports.findMany({
    columns: {
      id: true,
      fiscalYear: true,
      authorId: true,
      division: true,
      activities: true,
      learnings: true,
      outlook: true,
      submittedAt: true,
    },
    with: {
      author: {
        columns: {
          lastName: true,
          firstName: true,
          lastNameKana: true,
          firstNameKana: true,
          studentId: true,
          faculty: true,
          department: true,
        },
      },
    },
    where: and(
      eq(annualReports.status, 'approved'),
      fiscalYear ? eq(annualReports.fiscalYear, fiscalYear) : undefined,
      reportId ? eq(annualReports.id, reportId) : undefined,
    ),
  })
}

/** 年間報告書を、書いた人・承認者・確認の記録とコメントと一緒に取得する */
function findReportWithRelations(db: Db, id: string) {
  return db.query.annualReports.findFirst({
    where: eq(annualReports.id, id),
    with: {
      author: {
        columns: {
          ...memberSummaryColumns,
          studentId: true,
          faculty: true,
          department: true,
        },
      },
      approver: { columns: memberSummaryColumns },
      reviews: {
        with: {
          reviewer: { columns: memberSummaryColumns },
          comments: {
            orderBy: [asc(annualReportComments.field), asc(annualReportComments.start)],
          },
        },
        orderBy: asc(annualReportReviews.createdAt),
      },
    },
  })
}

const fiscalYearQuery = z.object({
  fiscalYear: z.coerce.number().int().min(2000).max(2100).optional(),
})

export const annualReportsRoute = new Hono<AppEnv>()
  .use(requireAuth)

  // 自分が書く年度（イベントの「対象イベント」と同じ扱い）と、それぞれの報告書の状態（新しい順）。
  // 出し始めた年度（11月の第2金曜日から）のうち、その期限までに入部していたもの。未提出なら年度が変わっても残る
  .get('/targets', async (c) => {
    const { userId } = c.get('session')
    const db = createDb(c.env)
    const [yearsToWrite, reports] = await Promise.all([
      listYearsToWrite(db, userId),
      // 自分が書いた年間報告書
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

    // 書く年度でなくても、書いた報告書があれば入れる。同じ年度が重なるので Set で 1 つにまとめる
    const writtenYears = reports.map((report) => report.fiscalYear)
    const years = [...new Set([...yearsToWrite, ...writtenYears])].sort((a, b) => b - a)

    const targets = years.map((fiscalYear) => {
      const report = reports.find((candidate) => candidate.fiscalYear === fiscalYear)
      return {
        ...buildYearInfo(fiscalYear),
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
      columns: {
        id: true,
        fiscalYear: true,
        authorId: true,
        status: true,
        division: true,
        approverId: true,
        submittedAt: true,
        approvalSteps: true,
        currentStep: true,
      },
      with: { author: { columns: memberSummaryColumns } },
      where: eq(annualReports.status, 'submitted'),
      orderBy: asc(annualReports.submittedAt),
    })
    const reports = submitted.filter((report) => canReviewNow(session, report))
    return c.json({ reports })
  })

  // 提出状況: 出し始めた年度ごとに、書く人全員の状況（中身は見せない。下書きは未提出扱い）。新しい順
  .get('/status', async (c) => {
    const { userId } = c.get('session')
    const db = createDb(c.env)
    const years = await getAnnualSubmissionStatus(db, userId)
    return c.json({ years })
  })

  // Word（年間振り返りの様式）に書き出す承認済みの報告書。学籍番号は管理者・役職者と本人にだけ渡す
  .get(
    '/export',
    validate('query', fiscalYearQuery.extend({ reportId: z.string().min(1).optional() })),
    async (c) => {
      const { fiscalYear, reportId } = c.req.valid('query')
      const session = c.get('session')
      const approvedReports = await findApprovedReports(createDb(c.env), fiscalYear, reportId)

      const reports = approvedReports.map(({ author: { studentId, ...author }, ...report }) => {
        const canSeeStudentId = canSeeAllStudentIds(session) || report.authorId === session.userId
        return {
          ...report,
          author: { ...author, studentId: canSeeStudentId ? studentId : null },
        }
      })
      // 年度の新しい順。同じ年度の中では、書いた人の五十音順
      reports.sort(
        (a, b) =>
          b.fiscalYear - a.fiscalYear ||
          a.author.lastNameKana.localeCompare(b.author.lastNameKana, 'ja'),
      )
      return c.json({ reports })
    },
  )

  // 作成ページの初期表示（年度・本人の情報）。年度を省くといちばん新しい年度。すでに書いていればその報告書のIDを返す
  .get('/new', validate('query', fiscalYearQuery), async (c) => {
    const { userId } = c.get('session')
    const db = createDb(c.env)
    const fiscalYear = c.req.valid('query').fiscalYear ?? getLatestOpenAnnualReportYear()
    const existing = await findMyReport(db, userId, fiscalYear)
    if (existing) return c.json({ existingId: existing.id, draft: null })
    await assertCanWrite(db, userId, fiscalYear)

    const [author, division] = await Promise.all([
      db.query.users.findFirst({
        columns: {
          ...memberSummaryColumns,
          studentId: true,
          faculty: true,
          department: true,
        },
        where: eq(users.id, userId),
      }),
      findDefaultDivision(db, userId),
    ])
    if (!author) throw notFound('ユーザーが見つかりません')
    return c.json({
      existingId: null,
      draft: { ...buildYearInfo(fiscalYear), author, division },
    })
  })

  // 作成ページで初めて保存・提出したときに作る。期限を過ぎた年度の分も、未作成なら作れる
  .post('/', validate('json', annualReportCreateSchema), async (c) => {
    const { fiscalYear, ...content } = c.req.valid('json')
    const { userId } = c.get('session')
    const db = createDb(c.env)
    const existing = await findMyReport(db, userId, fiscalYear)
    if (existing)
      throw conflict(
        `${fiscalYear}年度の年間報告書はすでにあります。ページを再読み込みしてください。`,
      )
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
    const report = await findReportWithRelations(db, c.req.param('id'))
    if (!report || !canView(session, report)) throw notFound('報告書が見つかりません')

    const isAuthor = report.authorId === session.userId
    const { studentId, ...author } = report.author
    // 学籍番号は本人と承認の流れにいる人にだけ見せる
    const canSeeStudentId = isAuthor || isApprover(session, report)
    return c.json({
      report: {
        ...report,
        author: { ...author, studentId: canSeeStudentId ? studentId : null },
        deadline: getAnnualReportDeadline(report.fiscalYear),
      },
      canEdit: isAuthor && isEditableStatus(report.status),
      canDelete: isAuthor && report.status === 'draft',
      canWithdraw: isAuthor && report.status === 'submitted',
      canReview: canReviewNow(session, report),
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
    await updateIfUnchanged(db, annualReports, report, input)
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
    await submitReport(c, annualReportDefinition, report, input)
    return c.json({ ok: true })
  })

  // 提出の取り消し（承認待ちの間だけ）。下書きに戻して編集できるようにし、進んだ段階は保つ
  .post('/:id/withdraw', async (c) => {
    const db = createDb(c.env)
    const report = await findAnnualReport(db, c.req.param('id'))
    await withdrawReport(c, annualReportDefinition, report)
    return c.json({ ok: true })
  })

  // 承認するか、修正を依頼する
  .post('/:id/review', validate('json', reportReviewSchema), async (c) => {
    const input = c.req.valid('json')
    const db = createDb(c.env)
    const report = await findAnnualReport(db, c.req.param('id'))
    await reviewReport(c, annualReportDefinition, report, input)
    return c.json({ ok: true })
  })

  .delete('/:id', async (c) => {
    const session = c.get('session')
    const db = createDb(c.env)
    const report = await findAnnualReport(db, c.req.param('id'))
    if (report.authorId !== session.userId) throw forbidden()
    if (report.status !== 'draft') throw conflict('削除できるのは下書きだけです')
    await db
      .delete(annualReports)
      .where(and(eq(annualReports.id, report.id), eq(annualReports.status, 'draft')))
    return c.json({ ok: true })
  })
