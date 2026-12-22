import { and, asc, desc, eq, lte, or } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import {
  isEditableStatus,
  isLeader,
  getNowInJst,
  reportCreateSchema,
  reportDraftSchema,
  reportReviewSchema,
  reportSubmitSchema,
} from '@edtc/shared'
import { createDb, memberSummaryColumns, type Db } from '../../db'
import {
  activityReportComments,
  activityReportReviews,
  activityReports,
  eventParticipants,
  events,
  users,
} from '../../db/schema'
import type { AppEnv } from '../../env'
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors'
import { buildPhotoKey } from '../../lib/storage'
import { validate } from '../../lib/validator'
import { requireAuth } from '../../middleware/auth'
import { canReviewNow, canSeeAllStudentIds, canView, isApprover } from './access'
import {
  activityReportDefinition,
  assertApprover,
  assertEditable,
  assertOwnDivision,
  findReport,
  reviewReport,
  submitReport,
  updateIfUnchanged,
  withdrawReport,
} from './common'
import {
  listApproverCandidates,
  isTargetParticipant,
  findMyReport,
  countSubmissions,
  findDefaultDivision,
  findEventInfo,
  listSummaryMembers,
} from './queries'
import { listPhotoNames, summariesRoute, buildVisibleMembers } from './summaries'
import { getSubmissionStatus } from './submission-status'
import { isDefaultSummaryWriter } from './summary-writer'

/** 報告書の一覧に出すイベントの情報 */
const eventColumns = {
  eventId: events.id,
  eventTitle: events.title,
  startsAt: events.startsAt,
  endsAt: events.endsAt,
}

/** 報告書（活動報告書・まとめ報告書）を書くイベント、という DB の条件 */
const eventHasReport = eq(events.reportMode, 'full')

/** 報告書を書けるのは、参加したイベントが始まってから */
async function assertCanWrite(db: Db, eventId: string, userId: string) {
  // 参加したイベント。参加していなければ見つからない
  const participation = await db
    .select({
      startsAt: events.startsAt,
      reportMode: events.reportMode,
    })
    .from(eventParticipants)
    .innerJoin(events, eq(events.id, eventParticipants.eventId))
    .where(
      and(
        eq(eventParticipants.eventId, eventId),
        eq(eventParticipants.userId, userId),
        isTargetParticipant,
      ),
    )
    .get()
  if (!participation) throw forbidden('このイベントに参加した人だけが報告書を書けます')
  if (participation.reportMode !== 'full') throw badRequest('このイベントは報告書を書きません')
  if (participation.startsAt > getNowInJst())
    throw badRequest('報告書はイベントが始まってから書けます')
}

/** 活動報告書（まとめ報告書ではないほう）、という DB の条件 */
const isActivity = eq(activityReports.kind, 'activity')

/** 自分が担当するまとめ報告書（始まったイベントで、指名された・すでに書いている） */
async function listSummaryTargets(db: Db, userId: string) {
  const rows = await db
    .select({
      ...eventColumns,
      reportId: activityReports.id,
      reportStatus: activityReports.status,
      reportAuthorId: activityReports.authorId,
    })
    .from(events)
    .leftJoin(
      activityReports,
      and(eq(activityReports.eventId, events.id), eq(activityReports.kind, 'summary')),
    )
    .where(
      and(
        lte(events.startsAt, getNowInJst()),
        eventHasReport,
        or(isDefaultSummaryWriter(userId), eq(activityReports.authorId, userId)),
      ),
    )
    .orderBy(desc(events.startsAt))
    .limit(50)
  // 担当が別の人に移った（その人がすでに書き始めた）ものは除く
  const myRows = rows.filter((row) => !row.reportAuthorId || row.reportAuthorId === userId)
  return Promise.all(
    myRows.map(async ({ reportAuthorId: _, ...row }) => {
      const members = await listSummaryMembers(db, row.eventId)
      return { ...row, ...countSubmissions(members, userId) }
    }),
  )
}

/** 自分が参加した、始まったイベントと、それぞれの自分の活動報告書の状態を、新しい順に取得する */
function listParticipatedEvents(db: Db, userId: string) {
  return db
    .select({
      ...eventColumns,
      location: events.location,
      reportId: activityReports.id,
      reportStatus: activityReports.status,
    })
    .from(eventParticipants)
    .innerJoin(events, eq(events.id, eventParticipants.eventId))
    .leftJoin(
      activityReports,
      and(eq(activityReports.eventId, events.id), eq(activityReports.authorId, userId), isActivity),
    )
    .where(
      and(
        eq(eventParticipants.userId, userId),
        isTargetParticipant,
        lte(events.startsAt, getNowInJst()),
        eventHasReport,
      ),
    )
    .orderBy(desc(events.startsAt))
    .limit(50)
}

/** Excel に書き出す、承認済みの活動報告書を取得する。イベントや報告書の ID を渡すと、それだけに絞る */
function findApprovedReports(db: Db, eventId: string | undefined, reportId: string | undefined) {
  return db.query.activityReports.findMany({
    columns: {
      id: true,
      eventId: true,
      authorId: true,
      division: true,
      role: true,
      content: true,
      reflection: true,
      rating: true,
      notes: true,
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
        },
      },
      event: {
        columns: {
          title: true,
          startsAt: true,
          endsAt: true,
          location: true,
          category: true,
        },
      },
    },
    where: and(
      isActivity,
      eq(activityReports.status, 'approved'),
      eventId ? eq(activityReports.eventId, eventId) : undefined,
      reportId ? eq(activityReports.id, reportId) : undefined,
    ),
  })
}

/** 報告書を、書いた人・承認者・イベント・確認の記録とコメントと一緒に取得する */
function findReportWithRelations(db: Db, id: string) {
  return db.query.activityReports.findFirst({
    where: eq(activityReports.id, id),
    with: {
      author: {
        columns: {
          ...memberSummaryColumns,
          studentId: true,
        },
      },
      approver: { columns: memberSummaryColumns },
      event: {
        columns: {
          id: true,
          title: true,
          startsAt: true,
          endsAt: true,
          location: true,
          category: true,
        },
      },
      reviews: {
        with: {
          reviewer: { columns: memberSummaryColumns },
          comments: {
            orderBy: [asc(activityReportComments.field), asc(activityReportComments.start)],
          },
        },
        orderBy: asc(activityReportReviews.createdAt),
      },
    },
  })
}

export const reportsRoute = new Hono<AppEnv>()
  .use(requireAuth)

  // まとめ報告書の作成・保存・提出・書き出し（確認・取り消し・削除は活動報告書と共通の /:id を使う）
  .route('/summaries', summariesRoute)

  // 報告書を書ける（開始済みで自分が参加した）イベントと、自分の報告書の状態
  .get('/targets', async (c) => {
    const { userId } = c.get('session')
    const db = createDb(c.env)
    const participatedEvents = await listParticipatedEvents(db, userId)
    const summaries = await listSummaryTargets(db, userId)

    // まとめ報告書の担当者は、そのイベントの活動報告書を書かなくてよい（書き始めていれば出す）
    const summaryEventIds = summaries.map((summary) => summary.eventId)
    const targets = participatedEvents.filter(
      (event) => event.reportId || !summaryEventIds.includes(event.eventId),
    )
    return c.json({ targets, summaries })
  })

  // 自分が書いた報告書
  .get('/mine', async (c) => {
    const reports = await createDb(c.env)
      .select({
        id: activityReports.id,
        kind: activityReports.kind,
        status: activityReports.status,
        division: activityReports.division,
        approvalSteps: activityReports.approvalSteps,
        currentStep: activityReports.currentStep,
        updatedAt: activityReports.updatedAt,
        ...eventColumns,
      })
      .from(activityReports)
      .innerJoin(events, eq(events.id, activityReports.eventId))
      .where(eq(activityReports.authorId, c.get('session').userId))
      .orderBy(desc(activityReports.updatedAt))
    return c.json({ reports })
  })

  // 承認待ちのうち、いまの段階を自分が担当しているもの
  .get('/review', async (c) => {
    const session = c.get('session')
    if (!isLeader(session)) return c.json({ reports: [] })

    const submitted = await createDb(c.env).query.activityReports.findMany({
      columns: {
        id: true,
        kind: true,
        authorId: true,
        status: true,
        division: true,
        approverId: true,
        submittedAt: true,
        approvalSteps: true,
        currentStep: true,
      },
      with: {
        author: { columns: memberSummaryColumns },
        event: {
          columns: {
            id: true,
            title: true,
            startsAt: true,
            endsAt: true,
          },
        },
      },
      where: eq(activityReports.status, 'submitted'),
      orderBy: asc(activityReports.submittedAt),
    })
    const reports = submitted.filter((report) => canReviewNow(session, report))
    return c.json({ reports })
  })

  // 部署長が選べる承認者（自分以外の本部長・代表）
  .get('/approvers', async (c) => {
    const { userId } = c.get('session')
    const approvers = await listApproverCandidates(createDb(c.env), userId)
    return c.json({ approvers })
  })

  // 提出状況（メンバー全員が見られる）
  .get('/status', async (c) => {
    const db = createDb(c.env)
    const { userId } = c.get('session')
    const events = await getSubmissionStatus(db, userId)
    return c.json({ events })
  })

  // Excel（活動報告書の様式）に書き出す承認済みの報告書。eventId・reportId で絞れる。学籍番号は管理者・役職者と本人にだけ渡す
  .get(
    '/export',
    validate(
      'query',
      z.object({ eventId: z.string().min(1).optional(), reportId: z.string().min(1).optional() }),
    ),
    async (c) => {
      const { eventId, reportId } = c.req.valid('query')
      const session = c.get('session')
      const db = createDb(c.env)
      const approvedReports = await findApprovedReports(db, eventId, reportId)

      const reports = approvedReports.map(({ author: { studentId, ...author }, ...report }) => {
        const canSeeStudentId = canSeeAllStudentIds(session) || report.authorId === session.userId
        return {
          ...report,
          author: { ...author, studentId: canSeeStudentId ? studentId : null },
        }
      })
      // イベントの新しい順。同じイベントの中では、書いた人の五十音順
      reports.sort(
        (a, b) =>
          b.event.startsAt.localeCompare(a.event.startsAt) ||
          a.author.lastNameKana.localeCompare(b.author.lastNameKana, 'ja'),
      )
      return c.json({ reports })
    },
  )

  // 作成ページの初期表示（イベント・役割・本人の情報）。すでに書いていればその報告書のIDを返す
  .get('/new', validate('query', z.object({ eventId: z.string().min(1) })), async (c) => {
    const { eventId } = c.req.valid('query')
    const { userId } = c.get('session')
    const db = createDb(c.env)

    const existing = await findMyReport(db, eventId, userId)
    if (existing) return c.json({ existingId: existing.id, draft: null })

    await assertCanWrite(db, eventId, userId)
    const [event, author, division] = await Promise.all([
      findEventInfo(db, eventId),
      db.query.users.findFirst({
        columns: {
          ...memberSummaryColumns,
          studentId: true,
        },
        where: eq(users.id, userId),
      }),
      findDefaultDivision(db, userId),
    ])
    if (!event || !author) throw notFound('イベントが見つかりません')
    return c.json({ existingId: null, draft: { event, author, division } })
  })

  // 作成ページで初めて保存・提出したときに作る
  .post('/', validate('json', reportCreateSchema), async (c) => {
    const { eventId, ...content } = c.req.valid('json')
    const { userId } = c.get('session')
    const db = createDb(c.env)

    const existing = await findMyReport(db, eventId, userId)
    if (existing)
      throw conflict('このイベントの報告書はすでにあります。ページを再読み込みしてください。')
    await assertCanWrite(db, eventId, userId)
    await assertOwnDivision(db, userId, content.division)
    await assertApprover(db, userId, content.approverId)

    const id = crypto.randomUUID()
    await db.insert(activityReports).values({ id, eventId, authorId: userId, ...content })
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

    // まとめ報告書には、参加者それぞれの活動報告書の提出状況・評価と、写真も付ける
    const isSummary = report.kind === 'summary'
    const members = isSummary ? await listSummaryMembers(db, report.eventId) : []
    const photos = isSummary ? await listPhotoNames(db, report.id) : []

    return c.json({
      report: {
        ...report,
        author: { ...author, studentId: canSeeStudentId ? studentId : null },
      },
      members: buildVisibleMembers(session, report, members),
      photos,
      canEdit: isAuthor && isEditableStatus(report.status),
      canDelete: isAuthor && report.status === 'draft',
      canWithdraw: isAuthor && report.status === 'submitted',
      canReview: canReviewNow(session, report),
    })
  })

  // 下書き保存（差し戻し中の修正もここ）
  .put('/:id', validate('json', reportDraftSchema), async (c) => {
    const session = c.get('session')
    const input = c.req.valid('json')
    const db = createDb(c.env)
    const report = await findReport(db, c.req.param('id'), 'activity')
    assertEditable(session, report)
    await assertOwnDivision(db, session.userId, input.division)
    await assertApprover(db, session.userId, input.approverId)
    await updateIfUnchanged(db, activityReports, report, input)
    return c.json({ ok: true })
  })

  // 提出
  .post('/:id/submit', validate('json', reportSubmitSchema), async (c) => {
    const session = c.get('session')
    const input = c.req.valid('json')
    const db = createDb(c.env)
    const report = await findReport(db, c.req.param('id'), 'activity')
    assertEditable(session, report)
    await assertOwnDivision(db, session.userId, input.division)
    await submitReport(c, activityReportDefinition, report, input)
    return c.json({ ok: true })
  })

  // 提出の取り消し（承認待ちの間だけ）。下書きに戻して編集できるようにし、進んだ段階は保つ
  .post('/:id/withdraw', async (c) => {
    const db = createDb(c.env)
    const report = await findReport(db, c.req.param('id'))
    await withdrawReport(c, activityReportDefinition, report)
    return c.json({ ok: true })
  })

  // 承認するか、修正を依頼する
  .post('/:id/review', validate('json', reportReviewSchema), async (c) => {
    const input = c.req.valid('json')
    const db = createDb(c.env)
    const report = await findReport(db, c.req.param('id'))
    await reviewReport(c, activityReportDefinition, report, input)
    return c.json({ ok: true })
  })

  .delete('/:id', async (c) => {
    const session = c.get('session')
    const db = createDb(c.env)
    const report = await findReport(db, c.req.param('id'))
    if (report.authorId !== session.userId) throw forbidden()
    if (report.status !== 'draft') throw conflict('削除できるのは下書きだけです')
    // まとめ報告書の写真は、DBの記録が報告書と一緒に消えるので、先にファイル名を調べておいてR2から消す
    const photos = report.kind === 'summary' ? await listPhotoNames(db, report.id) : []
    await db
      .delete(activityReports)
      .where(and(eq(activityReports.id, report.id), eq(activityReports.status, 'draft')))
    const photoKeys = photos.map((fileName) => buildPhotoKey(report.id, fileName))
    if (photoKeys.length > 0) await c.env.FILES.delete(photoKeys)
    return c.json({ ok: true })
  })
