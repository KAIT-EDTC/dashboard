import { toRomanizedName } from '@edtc/shared'
import { unzipSync, zipSync } from 'fflate'
import type { InferResponseType } from 'hono/client'
import { api, unwrap } from '~/lib/api'
import { downloadFiles, type ExportFile } from './download'
import { loadSummaryPhoto } from './photo'
import { fillSummaryTemplate, buildSummaryFileName } from './summary-export'
import type { SummaryExport } from './types'
import activityTemplateUrl from './template/activity-report.xlsx?url'
import summaryTemplateUrl from './template/summary-report.xlsx?url'
import {
  checkRadio,
  convertToJstDate,
  readXml,
  forceRecalcOnLoad,
  setCells,
  setFormulaResult,
  formatSlashDate,
  writeXml,
  XLSX_TYPE,
  type XlsxFiles,
} from './xlsx'

type ExportedReport = InferResponseType<typeof api.reports.export.$get, 200>['reports'][number]

/** 活動評価のラジオボタン（左から 1:悪 〜 5:良）。様式の ctrlProp と、古いExcel向けの VML の図形 */
const RATING_CONTROLS = [
  { ctrlProp: 'xl/ctrlProps/ctrlProp1.xml', vmlShape: '_x0000_s1099' },
  { ctrlProp: 'xl/ctrlProps/ctrlProp2.xml', vmlShape: '_x0000_s1101' },
  { ctrlProp: 'xl/ctrlProps/ctrlProp3.xml', vmlShape: '_x0000_s1102' },
  { ctrlProp: 'xl/ctrlProps/ctrlProp4.xml', vmlShape: '_x0000_s1103' },
  { ctrlProp: 'xl/ctrlProps/ctrlProp5.xml', vmlShape: '_x0000_s1104' },
]

const SHEET = 'xl/worksheets/sheet1.xml'
/** 署名欄のシート（本人の欄に、本書の氏名から姓を切り出す式がある） */
const SIGNATURE_SHEET = 'xl/worksheets/sheet2.xml'
const VML = 'xl/drawings/vmlDrawing1.vml'

// '2026-09-12T13:30' のような日時から、時と分の数字を取り出す
const readHour = (dateTime: string | null) => (dateTime ? Number(dateTime.slice(11, 13)) : null)
const readMinute = (dateTime: string | null) => (dateTime ? Number(dateTime.slice(14, 16)) : null)

/** ファイル名: イベントの実施日 + 書いた人のローマ字名（20260912TanakaTaro） */
function buildReportFileName({ event, author }: ExportedReport): string {
  const eventDate = event.startsAt.slice(0, 10).replace(/-/g, '')
  return `${eventDate}${toRomanizedName(author.lastNameKana, author.firstNameKana)}`
}

/** 活動報告書の様式（シン・活動報告書）に1枚分を入れた .xlsx を作る */
function fillTemplate(template: XlsxFiles, report: ExportedReport): Uint8Array {
  const files = { ...template }
  const { event, author } = report

  let sheet = setCells(readXml(files, SHEET), [
    ['K4', report.submittedAt ? formatSlashDate(convertToJstDate(report.submittedAt)) : null],
    ['B8', author.studentId],
    ['D8', report.division],
    // 署名欄のシートが「姓 名」の空白で姓を切り出すので、半角空白でつなぐ
    ['G8', `${author.lastName} ${author.firstName}`],
    ['B12', formatSlashDate(event.startsAt)],
    ['D12', readHour(event.startsAt)],
    ['F12', readMinute(event.startsAt)],
    ['H12', readHour(event.endsAt)],
    ['J12', readMinute(event.endsAt)],
    ['C14', event.title],
    ['C17', event.location],
    ['C20', report.role || null],
    ['C23', report.content],
    ['C29', report.reflection],
    ['C39', report.notes],
  ])
  // 事後報告の文字数（LEN は UTF-16 の長さ）
  sheet = setFormulaResult(sheet, 'M34', report.reflection.length)
  writeXml(files, SHEET, sheet)

  // 署名欄の姓
  const signatureSheet = readXml(files, SIGNATURE_SHEET)
  writeXml(files, SIGNATURE_SHEET, setFormulaResult(signatureSheet, 'D6', author.lastName))

  checkRadio(files, RATING_CONTROLS, VML, report.rating)
  // 文字数（LEN）と署名欄の式を、開いたときに計算し直させる
  forceRecalcOnLoad(files)
  return zipSync(files)
}

/** 様式（.xlsx）を読み込んで展開する。.xlsx の中身は、XML などをまとめた zip になっている */
async function loadTemplate(url: string): Promise<XlsxFiles> {
  const response = await fetch(url)
  return unzipSync(new Uint8Array(await response.arrayBuffer()))
}

async function prepareReportFiles(reports: ExportedReport[]): Promise<ExportFile[]> {
  if (reports.length === 0) return []
  const template = await loadTemplate(activityTemplateUrl)
  return reports.map((report) => ({
    name: buildReportFileName(report),
    build: () => fillTemplate(template, report),
  }))
}

async function prepareSummaryFiles(summaries: SummaryExport[]): Promise<ExportFile[]> {
  if (summaries.length === 0) return []
  const template = await loadTemplate(summaryTemplateUrl)
  // 活動写真は様式に貼るので、中身も読み込んでおく
  const photosBySummary = await Promise.all(
    summaries.map((summary) =>
      Promise.all(summary.photos.map((fileName) => loadSummaryPhoto(summary.id, fileName))),
    ),
  )
  return summaries.map((summary, index) => ({
    name: buildSummaryFileName(summary),
    build: () => fillSummaryTemplate(template, summary, photosBySummary[index]),
  }))
}

/**
 * 承認済みの活動報告書・まとめ報告書を、それぞれの様式で書き出す。1件なら .xlsx、複数なら1件1ファイルにまとめた .zip。
 * 書き出した件数を返す
 */
export async function exportReports(
  target: { eventId?: string; reportId?: string },
  zipName: string,
): Promise<number> {
  const [{ reports }, { summaries }] = await Promise.all([
    unwrap(api.reports.export.$get({ query: target })),
    unwrap(api.reports.summaries.export.$get({ query: target })),
  ])
  const [reportFiles, summaryFiles] = await Promise.all([
    prepareReportFiles(reports),
    prepareSummaryFiles(summaries),
  ])
  const files = [...summaryFiles, ...reportFiles]
  if (files.length === 0) return 0

  downloadFiles(files, { extension: 'xlsx', type: XLSX_TYPE, zipName })
  return files.length
}
