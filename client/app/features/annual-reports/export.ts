import { toRomanizedName } from '@edtc/shared'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { api, unwrap } from '~/lib/api'
import { downloadFiles } from '~/features/reports/download'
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
  const style = '<w:rPr><w:rFonts w:hint="eastAsia"/><w:sz w:val="22"/></w:rPr>'
  const lines = value.replace(/\r\n?|\v|\f/g, '\n').split('\n')
  const runs = lines.map((line, lineIndex) => {
    const lineBreak = lineIndex > 0 ? '<w:br/>' : ''
    return `<w:r>${style}${lineBreak}<w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r>`
  })
  return runs.join('')
}

/** 空欄の段落に文字を入れる。center なら中央に寄せる（上の表の欄） */
function fillParagraph(
  xml: string,
  paraId: string,
  value: string | null,
  { center = false } = {},
): string {
  if (!value) return xml
  // 段落は「開始タグ・段落の書式（<w:pPr>。無いこともある）・終了タグ」の並び
  const pattern = new RegExp(
    `(<w:p w14:paraId="${paraId}"[^>]*>)(<w:pPr>[\\s\\S]*?</w:pPr>)?(</w:p>)`,
  )
  return xml.replace(
    pattern,
    (_match, startTag: string, style: string | undefined, endTag: string) => {
      if (!center) return `${startTag}${style ?? ''}${buildRuns(value)}${endTag}`

      // 段落の書式に、中央寄せの指定を足す
      const centeredStyle = (style ?? '<w:pPr></w:pPr>').replace(
        '<w:pPr>',
        '<w:pPr><w:jc w:val="center"/>',
      )
      return `${startTag}${centeredStyle}${buildRuns(value)}${endTag}`
    },
  )
}

/** 見出しの年度（様式では「(2」「02」「6」「年度)」に分かれている）を書き換える */
function setTitleYear(xml: string, fiscalYear: number): string {
  return xml.replace(
    new RegExp(`<w:p w14:paraId="${PARAGRAPHS.title}"[\\s\\S]*?</w:p>`),
    (paragraph) => {
      // 1 つ目の「(2」に年度をまとめて入れ、残りの「02」「6」は空にする
      let isFirst = true
      return paragraph.replace(/<w:t>(\(2|02|6)<\/w:t>/g, () => {
        const text = isFirst ? `(${fiscalYear}` : ''
        isFirst = false
        return `<w:t>${text}</w:t>`
      })
    },
  )
}

/** 様式に 1 人分を入れた .docx を作る */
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
function buildFileName({ fiscalYear, author }: AnnualReportExport): string {
  const romanizedName = toRomanizedName(author.lastNameKana, author.firstNameKana)
  return `${fiscalYear}年度_年間報告書_${romanizedName}`
}

/** Word 様式（.docx）を読み込んで展開する。.docx の中身は、XML などをまとめた zip になっている */
async function loadTemplate(): Promise<Record<string, Uint8Array>> {
  const response = await fetch(templateUrl)
  return unzipSync(new Uint8Array(await response.arrayBuffer()))
}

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

  const template = await loadTemplate()
  const files = reports.map((report) => ({
    name: buildFileName(report),
    build: () => fillTemplate(template, report),
  }))
  downloadFiles(files, { extension: 'docx', type: DOCX_TYPE, zipName })
  return files.length
}
