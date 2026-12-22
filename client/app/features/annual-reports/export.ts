import { toRomanizedName } from '@edtc/shared'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { api, unwrap } from '~/lib/api'
import { download } from '~/features/reports/xlsx'
import templateUrl from './template/annual-report.docx?url'
import type { AnnualReportExport } from './types'

/** Word様式（KAIT EDTC 年間振り返り）に値を入れて書き出す。様式の書式はそのまま使う */

const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const DOCUMENT = 'word/document.xml'

/** 様式の空欄の段落（w14:paraId） */
const PARAGRAPHS = {
  faculty: '0671FB48',
  studentId: '51BC831A',
  division: '47FE6B30',
  name: '0662FC1D',
  activities: '06041EA5',
  learnings: '2CB6C31D',
  outlook: '683EBD17',
  /** 「年間振り返り(2026年度)」の見出し */
  title: '1EBD6304',
} as const

/**
 * XML に書けない制御文字（タブ・改行以外）。入っていると Word が「ファイルが壊れている」として開けなくなるので取り除く。
 * PowerPoint などからコピーした改行（U+000B）・改ページ（U+000C）は、取り除く前に runsOf で改行にする
 */
// eslint-disable-next-line no-control-regex
const INVALID_XML_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g

const escapeXml = (value: string) =>
  value
    .replace(INVALID_XML_CHARS, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

/** 文字列を段落の中身（改行は <w:br/>）にする。文字の大きさは様式の欄に合わせて 11pt */
function buildRuns(value: string): string {
  const rPr = '<w:rPr><w:rFonts w:hint="eastAsia"/><w:sz w:val="22"/></w:rPr>'
  return value
    .replace(/\r\n?|\v|\f/g, '\n')
    .split('\n')
    .map(
      (line, lineIndex) =>
        `<w:r>${rPr}${lineIndex > 0 ? '<w:br/>' : ''}<w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r>`,
    )
    .join('')
}

/** 空欄の段落に文字を入れる。center なら中央に寄せる（上の表の欄） */
function fillParagraph(
  xml: string,
  paraId: string,
  value: string | null,
  { center = false } = {},
): string {
  if (!value) return xml
  const pattern = new RegExp(
    `(<w:p w14:paraId="${paraId}"[^>]*>)(<w:pPr>[\\s\\S]*?</w:pPr>)?(</w:p>)`,
  )
  return xml.replace(pattern, (_match, open: string, pPr: string | undefined, close: string) => {
    const props = center
      ? (pPr ?? '<w:pPr></w:pPr>').replace('<w:pPr>', '<w:pPr><w:jc w:val="center"/>')
      : (pPr ?? '')
    return `${open}${props}${buildRuns(value)}${close}`
  })
}

/** 見出しの年度（様式では「(2」「02」「6」「年度)」に分かれている）を書き換える */
function setTitleYear(xml: string, fiscalYear: number): string {
  return xml.replace(
    new RegExp(`<w:p w14:paraId="${PARAGRAPHS.title}"[\\s\\S]*?</w:p>`),
    (paragraph) => {
      let first = true
      return paragraph.replace(/<w:t>(\(2|02|6)<\/w:t>/g, () => {
        const text = first ? `(${fiscalYear}` : ''
        first = false
        return `<w:t>${text}</w:t>`
      })
    },
  )
}

function fillTemplate(
  template: Record<string, Uint8Array>,
  report: AnnualReportExport,
): Uint8Array {
  const files = { ...template }
  const { author } = report
  let xml = strFromU8(files[DOCUMENT])
  xml = setTitleYear(xml, report.fiscalYear)
  xml = fillParagraph(xml, PARAGRAPHS.faculty, `${author.faculty} ${author.department}`.trim(), {
    center: true,
  })
  xml = fillParagraph(xml, PARAGRAPHS.studentId, author.studentId, { center: true })
  xml = fillParagraph(xml, PARAGRAPHS.division, report.division, { center: true })
  xml = fillParagraph(xml, PARAGRAPHS.name, `${author.lastName} ${author.firstName}`, {
    center: true,
  })
  xml = fillParagraph(xml, PARAGRAPHS.activities, report.activities)
  xml = fillParagraph(xml, PARAGRAPHS.learnings, report.learnings)
  xml = fillParagraph(xml, PARAGRAPHS.outlook, report.outlook)
  files[DOCUMENT] = strToU8(xml)
  return zipSync(files)
}

/** ファイル名: 年度 + 書いた人のローマ字名（2026年度_年間報告書_TanakaTaro） */
const buildFileName = (report: AnnualReportExport) =>
  `${report.fiscalYear}年度_年間報告書_${toRomanizedName(report.author.lastNameKana, report.author.firstNameKana)}`

/**
 * 承認済みの年間報告書を Word 様式で書き出す。1件なら .docx、複数なら1人1ファイルにまとめた .zip。
 * 書き出した件数を返す
 */
export async function exportAnnualReports(
  target: { fiscalYear?: number; reportId?: string },
  zipName: string,
): Promise<number> {
  const query = {
    ...(target.fiscalYear !== undefined && { fiscalYear: String(target.fiscalYear) }),
    ...(target.reportId && { reportId: target.reportId }),
  }
  const { reports } = await unwrap(api['annual-reports'].export.$get({ query }))
  if (reports.length === 0) return 0
  const template = unzipSync(new Uint8Array(await (await fetch(templateUrl)).arrayBuffer()))

  if (reports.length === 1) {
    download(fillTemplate(template, reports[0]), `${buildFileName(reports[0])}.docx`, DOCX_TYPE)
    return 1
  }
  // 同じ名前の人がいれば _2, _3 … を付ける
  const used = new Map<string, number>()
  const entries: Record<string, Uint8Array> = {}
  for (const report of reports) {
    const name = buildFileName(report)
    const count = (used.get(name) ?? 0) + 1
    used.set(name, count)
    entries[`${count > 1 ? `${name}_${count}` : name}.docx`] = fillTemplate(template, report)
  }
  download(zipSync(entries), zipName, 'application/zip')
  return reports.length
}
