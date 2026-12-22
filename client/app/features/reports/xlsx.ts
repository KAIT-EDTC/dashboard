import { strFromU8, strToU8 } from 'fflate'

/** Excel様式（.xlsx を展開した XML）に値を入れる道具。様式の書式・図形はそのまま使う */

/** 展開した .xlsx。ファイルのパス → 中身 */
export type XlsxFiles = Record<string, Uint8Array>

/** セルの番地（B8 など）と、入れる値。null と空文字は、様式のまま変えない */
export type CellValue = [ref: string, value: string | number | null]

/** 追記する行。cells は列の名前（B など）と値の組 */
export type ExtraRow = { row: number; cells: [column: string, value: string | number][] }

export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

const escapeXml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** セル 1 つ分の XML。style は書式の番号（ s="12" の形） */
function buildCellXml(ref: string, style: string, value: string | number): string {
  if (typeof value === 'number') return `<c r="${ref}"${style}><v>${value}</v></c>`
  return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`
}

/** セルの開始タグの属性から、書式の番号（ s="12" ）だけを取り出す。無ければ空文字 */
export const findCellStyle = (attrs: string) => attrs.match(/ s="\d+"/)?.[0] ?? ''

/** 様式の中の、番地が ref のセルを探す正規表現。1 つ目の ( ) が開始タグの属性になる */
export const buildCellPattern = (ref: string) =>
  new RegExp(`<c r="${ref}"([^>]*?)(?:/>|>[\\s\\S]*?</c>)`)

/** 様式のたくさんのセルに、まとめて値を入れる（セルの書式はそのまま使う） */
export function setCells(sheet: string, cells: CellValue[]): string {
  let filled = sheet
  for (const [ref, value] of cells) {
    if (value === null || value === '') continue
    filled = filled.replace(buildCellPattern(ref), (_match, attrs: string) =>
      buildCellXml(ref, findCellStyle(attrs), value),
    )
  }
  return filled
}

/** 式のセルに計算済みの値も入れておく（Excel以外のビューアは開いたときに計算し直さないことがあるため） */
export function setFormulaResult(sheet: string, ref: string, value: string | number): string {
  return sheet.replace(
    new RegExp(`<c r="${ref}"([^>]*?)>(<f>[\\s\\S]*?</f>)<v>[\\s\\S]*?</v></c>`),
    (_match, attrs: string, formula: string) => {
      const style = findCellStyle(attrs)
      if (typeof value === 'number') return `<c r="${ref}"${style}>${formula}<v>${value}</v></c>`
      return `<c r="${ref}"${style} t="str">${formula}<v>${escapeXml(value)}</v></c>`
    },
  )
}

/** 様式の最後の行より下に、行を書き足す（書式なし） */
export function appendRows(sheet: string, rows: ExtraRow[]): string {
  if (rows.length === 0) return sheet
  const rowsXml = rows.map(({ row, cells }) => {
    const cellsXml = cells.map(([column, value]) => buildCellXml(`${column}${row}`, '', value))
    return `<row r="${row}">${cellsXml.join('')}</row>`
  })
  const lastRow = rows[rows.length - 1].row
  const extended = sheet.replace('</sheetData>', `${rowsXml.join('')}</sheetData>`)
  // <dimension> は使っている範囲（A1:H31 など）。最後の行の番号を、書き足した行に合わせる
  return extended.replace(
    /<dimension ref="([A-Z]+\d+):([A-Z]+)\d+"\/>/,
    (_match, from: string, toColumn: string) => `<dimension ref="${from}:${toColumn}${lastRow}"/>`,
  )
}

export const readXml = (files: XlsxFiles, path: string) => strFromU8(files[path])
export const writeXml = (files: XlsxFiles, path: string, xml: string) => {
  files[path] = strToU8(xml)
}

/** 評価のラジオボタン（左から 1:悪 〜 5:良）。活動報告書とまとめ報告書の様式で同じ */
const RATING_CONTROLS = [
  { ctrlProp: 'xl/ctrlProps/ctrlProp1.xml', vmlShape: '_x0000_s1099' },
  { ctrlProp: 'xl/ctrlProps/ctrlProp2.xml', vmlShape: '_x0000_s1101' },
  { ctrlProp: 'xl/ctrlProps/ctrlProp3.xml', vmlShape: '_x0000_s1102' },
  { ctrlProp: 'xl/ctrlProps/ctrlProp4.xml', vmlShape: '_x0000_s1103' },
  { ctrlProp: 'xl/ctrlProps/ctrlProp5.xml', vmlShape: '_x0000_s1104' },
]
const VML = 'xl/drawings/vmlDrawing1.vml'

/**
 * 評価（1〜5）のラジオボタン（様式のフォームコントロール）を選ぶ。
 * 新しいExcelは ctrlProp、古いExcelは VML の図形を見るので両方に入れる
 */
export function checkRating(files: XlsxFiles, rating: number | null) {
  // 様式で選ばれているものを外してから、選ぶボタンだけに印を付ける
  let vml = readXml(files, VML).replace(/<x:Checked>1<\/x:Checked>/g, '')
  RATING_CONTROLS.forEach(({ ctrlProp, vmlShape }, index) => {
    const checked = rating === index + 1
    const prop = readXml(files, ctrlProp).replace(/ checked="Checked"/g, '')
    writeXml(
      files,
      ctrlProp,
      checked ? prop.replace('objectType="Radio"', 'objectType="Radio" checked="Checked"') : prop,
    )
    if (checked)
      vml = vml.replace(
        new RegExp(`(<v:shape id="${vmlShape}"[\\s\\S]*?)(</x:ClientData>)`),
        '$1<x:Checked>1</x:Checked>$2',
      )
  })
  writeXml(files, VML, vml)
}

/** 開いたときに式を計算し直させる */
export function forceRecalcOnLoad(files: XlsxFiles) {
  const path = 'xl/workbook.xml'
  writeXml(
    files,
    path,
    readXml(files, path).replace(/<calcPr([^>]*?)\/>/, '<calcPr$1 fullCalcOnLoad="1"/>'),
  )
}

/** 2026-09-12 → 2026/09/12 */
export const formatSlashDate = (date: string) => date.slice(0, 10).replace(/-/g, '/')

/** ISO8601（UTC）を日本時間の日付に */
export const convertToJstDate = (iso: string) =>
  new Date(new Date(iso).getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10)
