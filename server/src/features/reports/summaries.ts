import { and, asc, eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { z } from 'zod'
import {
  countChars,
  EDITABLE_REPORT_STATUSES,
  SUMMARY_LIMITS,
  getNowInJst,
  summaryCreateSchema,
  summaryDraftSchema,
  summarySubmitSchema,
  type SummaryDraftInput,
} from '@edtc/shared'
import { createDb, memberSummaryColumns, type Db } from '../../db'
import { activityReports, events, reportPhotos, users } from '../../db/schema'
import type { AppEnv, Session } from '../../env'
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors'
import { assertStorageAvailable, buildPhotoKey } from '../../lib/storage'
import { validate } from '../../lib/validator'
import { canSeeAllStudentIds, canView, isApprover } from './access'
import {
  activityReportDefinition,
  assertApprover,
  assertEditable,
  assertOwnDivision,
  findReport,
  submitReport,
  updateIfUnchanged,
  type ReportRow,
} from './common'
import {
  countSubmissions,
  findDefaultDivision,
  findEventInfo,
  listSummaryMembers,
  findSummaryReport,
  type SummaryMember,
} from './queries'
import { loadSummaryAndWriter } from './summary-writer'

/**
 * まとめ報告書を見る人に合わせて参加者の情報を絞る。
 * 学籍番号は担当者・管理者・役職者、事後報告（自己分析を書くときの元）は担当者と承認の流れにいる人だけ。
 * 活動報告書へのリンクは、承認済みか自分のものだけ
 */
export function buildVisibleMembers(
  session: Session,
  summary: Pick<
    ReportRow,
    'authorId' | 'status' | 'division' | 'approverId' | 'approvalSteps' | 'currentStep'
  >,
  members: SummaryMember[],
) {
  const isAuthor = summary.authorId === session.userId
  const canSeeStudentIds = isAuthor || canSeeAllStudentIds(session)
  const canReadReflection = isAuthor || (summary.status !== 'draft' && isApprover(session, summary))

  return members.map(({ user: { studentId, ...user }, report }) => {
    const canOpen = report?.status === 'approved' || report?.authorId === session.userId
    return {
      user: { ...user, studentId: canSeeStudentIds ? studentId : null },
      /** まとめ報告書の担当者（活動報告書は書かなくてよい） */
      isWriter: user.id === summary.authorId,
      report: report && {
        id: canOpen ? report.id : null,
        status: report.status,
        role: report.role,
        rating: report.rating,
        reflection: canReadReflection ? report.reflection : null,
      },
    }
  })
}

/** 書けるのは担当者だけで、イベントが始まってから */
async function assertSummaryWriter(db: Db, eventId: string, userId: string) {
  const event = await db
    .select({
      id: events.id,
      startsAt: events.startsAt,
      reportMode: events.reportMode,
      summaryWriterId: events.summaryWriterId,
    })
    .from(events)
    .where(eq(events.id, eventId))
    .get()
  if (!event) throw notFound('イベントが見つかりません')
  if (event.reportMode !== 'full') throw badRequest('このイベントは報告書を書きません')
  const { writerId } = await loadSummaryAndWriter(db, event)
  if (writerId !== userId) throw forbidden('まとめ報告書は担当者だけが書けます')
  if (event.startsAt > getNowInJst())
    throw badRequest('まとめ報告書はイベントが始まってから書けます')
  return event
}

/** 送られてきたファイルが JPEG 画像か。JPEG は、先頭の 3 バイトが FF D8 FF と決まっている */
function isJpeg(bytes: Uint8Array): boolean {
  return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
}

const PHOTO_FILE_PATTERN = /^photo-[a-z0-9]{8}\.jpg$/

/** photo-xxxxxxxx.jpg */
function createPhotoFileName(): string {
  const randomBytes = [...crypto.getRandomValues(new Uint8Array(8))]
  // 0〜35 の数を 36 進数にすると、0〜9 と a〜z の 1 文字になる
  const randomName = randomBytes.map((byte) => (byte % 36).toString(36)).join('')
  return `photo-${randomName}.jpg`
}

/** まとめ報告書の写真のファイル名（追加した順） */
export async function listPhotoNames(db: Db, reportId: string): Promise<string[]> {
  const rows = await db
    .select({ fileName: reportPhotos.fileName })
    .from(reportPhotos)
    .where(eq(reportPhotos.reportId, reportId))
    .orderBy(asc(reportPhotos.createdAt))
  return rows.map((row) => row.fileName)
}

/** 送られた自己分析のうち、参加者の分だけを、参加者の並び順にそろえて返す。書いていない人は空にする */
function pickAnalyses(members: SummaryMember[], sentAnalyses: SummaryDraftInput['analyses']) {
  return members.map((member) => {
    const analysis = sentAnalyses.find(({ userId }) => userId === member.user.id)
    return { userId: member.user.id, text: analysis?.text.trim() ?? '' }
  })
}

/** 書き出す、承認済みのまとめ報告書を取得する。イベントや報告書の ID を渡すと、それだけに絞る */
function findApprovedSummaries(db: Db, eventId: string | undefined, reportId: string | undefined) {
  return db.query.activityReports.findMany({
    columns: {
      id: true,
      eventId: true,
      authorId: true,
      division: true,
      content: true,
      hosting: true,
      analyses: true,
      overview: true,
      impressions: true,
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
      event: { columns: { title: true, startsAt: true, endsAt: true, location: true } },
    },
    where: and(
      eq(activityReports.kind, 'summary'),
      eq(activityReports.status, 'approved'),
      eventId ? eq(activityReports.eventId, eventId) : undefined,
      reportId ? eq(activityReports.id, reportId) : undefined,
    ),
  })
}
type ApprovedSummary = Awaited<ReturnType<typeof findApprovedSummaries>>[number]

/** まとめ報告書 1 件を、様式に書き出す形にする */
async function buildExportSummary(db: Db, session: Session, approvedSummary: ApprovedSummary) {
  const { author, analyses, ...summary } = approvedSummary
  const { studentId, ...authorName } = author
  const canSeeStudentIds = canSeeAllStudentIds(session) || summary.authorId === session.userId

  const members = await listSummaryMembers(db, summary.eventId)
  // 様式の参加者欄・自己分析欄は、担当者を先頭にする。ほかの人の並び順は変えない
  const writer = members.filter((member) => member.user.id === summary.authorId)
  const others = members.filter((member) => member.user.id !== summary.authorId)

  const exportMembers = [...writer, ...others].map(({ user, report }) => {
    const analysis = analyses.find(({ userId }) => userId === user.id)
    // 評価は各自の活動報告書から。担当者が活動報告書を書いていなければ、まとめ報告書の総合評価を使う
    const defaultRating = user.id === summary.authorId ? summary.rating : null
    return {
      lastName: user.lastName,
      firstName: user.firstName,
      studentId: canSeeStudentIds ? user.studentId : null,
      rating: report?.rating ?? defaultRating,
      analysis: analysis?.text ?? '',
    }
  })

  return {
    ...summary,
    author: { ...authorName, studentId: canSeeStudentIds ? studentId : null },
    photos: await listPhotoNames(db, summary.id),
    members: exportMembers,
  }
}

/** 提出してよいか確かめる。参加者全員（担当者を除く）の活動報告書が提出され、全員の自己分析を書いていればよい */
function assertReadyToSubmit(
  members: SummaryMember[],
  writerId: string,
  analyses: SummaryDraftInput['analyses'],
) {
  const { submitted, total } = countSubmissions(members, writerId)
  if (submitted < total)
    throw badRequest(
      `参加者全員の活動報告書が提出されてから提出できます（提出済み ${submitted} / ${total}人）`,
    )

  const hasEmpty = analyses.some((analysis) => analysis.text.length === 0)
  if (hasEmpty) throw badRequest('参加者全員の自己分析を入力してください')

  const { min } = SUMMARY_LIMITS.analysis
  const hasTooShort = analyses.some((analysis) => countChars(analysis.text) < min)
  if (hasTooShort) throw badRequest(`自己分析は${min}文字以上にしてください`)
}

export const summariesRoute = new Hono<AppEnv>()
  // 作成ページの初期表示。すでにあればそのIDを返す。自己分析は各自の事後報告を最初から入れておく
  .get('/new', validate('query', z.object({ eventId: z.string().min(1) })), async (c) => {
    const { eventId } = c.req.valid('query')
    const session = c.get('session')
    const db = createDb(c.env)

    const existing = await findSummaryReport(db, eventId)
    if (existing) return c.json({ existingId: existing.id, draft: null })

    await assertSummaryWriter(db, eventId, session.userId)
    const [event, author, division, members] = await Promise.all([
      findEventInfo(db, eventId),
      db.query.users.findFirst({
        columns: { ...memberSummaryColumns, studentId: true },
        where: eq(users.id, session.userId),
      }),
      findDefaultDivision(db, session.userId),
      listSummaryMembers(db, eventId),
    ])
    if (!event || !author) throw notFound('イベントが見つかりません')

    // まだ作っていないので、自分が書いた下書きとして、見せてよい情報を決める
    const newSummary = {
      authorId: session.userId,
      status: 'draft' as const,
      division: null,
      approverId: null,
      approvalSteps: [],
      currentStep: 0,
    }
    const analyses = members.map(({ user, report }) => ({
      userId: user.id,
      text: report?.reflection ?? '',
    }))
    return c.json({
      existingId: null,
      draft: {
        event,
        author,
        division,
        members: buildVisibleMembers(session, newSummary, members),
        analyses,
      },
    })
  })

  // 作成ページで初めて保存・提出したときに作る。以後は書いている人が担当者になる
  .post('/', validate('json', summaryCreateSchema), async (c) => {
    const { eventId, analyses, ...content } = c.req.valid('json')
    const { userId } = c.get('session')
    const db = createDb(c.env)

    const existing = await findSummaryReport(db, eventId)
    if (existing)
      throw conflict('このイベントのまとめ報告書はすでにあります。ページを再読み込みしてください。')
    await assertSummaryWriter(db, eventId, userId)
    await assertOwnDivision(db, userId, content.division)
    await assertApprover(db, userId, content.approverId)

    const id = crypto.randomUUID()
    const members = await listSummaryMembers(db, eventId)
    await db.insert(activityReports).values({
      id,
      eventId,
      authorId: userId,
      kind: 'summary',
      analyses: pickAnalyses(members, analyses),
      ...content,
    })
    return c.json({ id }, 201)
  })

  // 書き出し用の承認済みのまとめ報告書。eventId・reportId で絞れる。学籍番号は管理者・役職者と担当者にだけ渡す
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
      const approvedSummaries = await findApprovedSummaries(db, eventId, reportId)
      const summaries = await Promise.all(
        approvedSummaries.map((summary) => buildExportSummary(db, session, summary)),
      )
      // イベントの新しい順
      summaries.sort((a, b) => b.event.startsAt.localeCompare(a.event.startsAt))
      return c.json({ summaries })
    },
  )

  // 下書き保存（差し戻し中の修正もここ）
  .put('/:id', validate('json', summaryDraftSchema), async (c) => {
    const session = c.get('session')
    const { analyses, ...input } = c.req.valid('json')
    const db = createDb(c.env)
    const report = await findReport(db, c.req.param('id'), 'summary')
    assertEditable(session, report)
    await assertOwnDivision(db, session.userId, input.division)
    await assertApprover(db, session.userId, input.approverId)
    const members = await listSummaryMembers(db, report.eventId)
    await updateIfUnchanged(db, activityReports, report, EDITABLE_REPORT_STATUSES, {
      ...input,
      analyses: pickAnalyses(members, analyses),
    })
    return c.json({ ok: true })
  })

  // 提出
  .post('/:id/submit', validate('json', summarySubmitSchema), async (c) => {
    const session = c.get('session')
    const { analyses, ...input } = c.req.valid('json')
    const db = createDb(c.env)
    const report = await findReport(db, c.req.param('id'), 'summary')
    assertEditable(session, report)
    await assertOwnDivision(db, session.userId, input.division)

    const members = await listSummaryMembers(db, report.eventId)
    const memberAnalyses = pickAnalyses(members, analyses)
    assertReadyToSubmit(members, report.authorId, memberAnalyses)

    await submitReport(c, db, activityReportDefinition, report, {
      ...input,
      analyses: memberAnalyses,
    })
    return c.json({ ok: true })
  })

  // --- 活動写真 -------------------------------------------------------------
  // 写真はバイナリをそのまま送る（JPEG）。書いている間（下書き・修正依頼）だけ追加・削除できる

  .post('/:id/photos', async (c) => {
    const db = createDb(c.env)
    const report = await findReport(db, c.req.param('id'), 'summary')
    assertEditable(c.get('session'), report)
    const bytes = new Uint8Array(await c.req.arrayBuffer())
    if (bytes.length === 0 || !isJpeg(bytes)) throw badRequest('JPEG画像を送信してください')
    if (bytes.length > SUMMARY_LIMITS.photos.maxBytes) throw badRequest('画像サイズが大きすぎます')
    const photos = await listPhotoNames(db, report.id)
    if (photos.length >= SUMMARY_LIMITS.photos.max) {
      throw badRequest(`写真は${SUMMARY_LIMITS.photos.max}枚までです`)
    }
    await assertStorageAvailable(db, bytes.length)
    const fileName = createPhotoFileName()
    await c.env.FILES.put(buildPhotoKey(report.id, fileName), bytes, {
      httpMetadata: { contentType: 'image/jpeg' },
    })
    await db.insert(reportPhotos).values({ reportId: report.id, fileName, size: bytes.length })
    return c.json({ fileName }, 201)
  })

  .delete('/:id/photos/:fileName', async (c) => {
    const db = createDb(c.env)
    const report = await findReport(db, c.req.param('id'), 'summary')
    assertEditable(c.get('session'), report)
    const fileName = c.req.param('fileName')
    await db
      .delete(reportPhotos)
      .where(and(eq(reportPhotos.reportId, report.id), eq(reportPhotos.fileName, fileName)))
    await c.env.FILES.delete(buildPhotoKey(report.id, fileName))
    return c.json({ ok: true })
  })

  // まとめ報告書を見られる人だけが写真も見られる
  .get('/:id/photos/:fileName', async (c) => {
    const { id, fileName } = c.req.param()
    if (!PHOTO_FILE_PATTERN.test(fileName)) throw notFound('写真が見つかりません')
    const db = createDb(c.env)
    const report = await findReport(db, id, 'summary')
    if (!canView(c.get('session'), report)) throw notFound('写真が見つかりません')
    const photo = await c.env.FILES.get(buildPhotoKey(id, fileName))
    if (!photo) throw notFound('写真が見つかりません')
    return c.body(await photo.arrayBuffer(), 200, {
      'Content-Type': 'image/jpeg',
      // ファイル名ごとに中身は不変
      'Cache-Control': 'private, max-age=31536000, immutable',
    })
  })
