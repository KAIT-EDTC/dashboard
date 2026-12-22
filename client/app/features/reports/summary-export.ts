import { HOSTING_LABELS, toRomanizedName, SUMMARY_LIMITS } from '@edtc/shared'
import { zipSync } from 'fflate'
import type { SummaryExport } from './types'
import {
  appendRows,
  buildCellPattern,
  checkRadio,
  convertToJstDate,
  findCellStyle,
  readXml,
  forceRecalcOnLoad,
  setCells,
  formatSlashDate,
  writeXml,
  type CellValue,
  type ExtraRow,
  type XlsxFiles,
} from './xlsx'

/** まとめ報告書の様式（シン・まとめ報告書 ver1.3.9）のセル */
const SHEET = 'xl/worksheets/sheet1.xml'
/** 追加記入欄（署名欄・自己評価のグラフの元データ）。様式に収まらない参加者もここに書き足す */
const EXTRA_SHEET = 'xl/worksheets/sheet2.xml'
const CHART = 'xl/charts/chart1.xml'
const VML = 'xl/drawings/vmlDrawing1.vml'
const DRAWING = 'xl/drawings/drawing1.xml'
const DRAWING_RELS = 'xl/drawings/_rels/drawing1.xml.rels'
const CONTENT_TYPES = '[Content_Types].xml'

/** 参加者欄（学籍番号 C・氏名 E）の行 */
const PARTICIPANT_ROWS = [14, 15, 16, 17, 18, 19, 20, 21]
/** 自己分析欄の「氏名：」の行（氏名 D・評価 G、その次の行 C に本文） */
const ANALYSIS_ROWS = [45, 52, 59, 66, 73, 80, 87]
/** 活動内容の「・」の行 */
const CONTENT_ROWS = [23, 24, 25]
/** 自己評価のグラフの元データ（評価 1〜5 の人数） */
const RATING_COUNT_ROWS = [11, 12, 13, 14, 15]
/** 追加記入欄で書き足し始める行（様式は31行目まで） */
const EXTRA_START_ROW = 34

/** 総合評価のラジオボタン（左から 1:悪 〜 5:良） */
const RATING_CONTROLS = [
  { ctrlProp: 'xl/ctrlProps/ctrlProp1.xml', vmlShape: '_x0000_s1099' },
  { ctrlProp: 'xl/ctrlProps/ctrlProp2.xml', vmlShape: '_x0000_s1101' },
  { ctrlProp: 'xl/ctrlProps/ctrlProp3.xml', vmlShape: '_x0000_s1102' },
  { ctrlProp: 'xl/ctrlProps/ctrlProp4.xml', vmlShape: '_x0000_s1103' },
  { ctrlProp: 'xl/ctrlProps/ctrlProp5.xml', vmlShape: '_x0000_s1104' },
]

/**
 * 「図1. 活動写真」の枠（罫線は B33〜G42）。列幅（文字数）と行の高さ（pt）は様式の値。
 * 写真は枠の中に横一列で、縦横比を保ったまま上下左右の間隔をそろえて置く
 */
const PHOTO_AREA = {
  /** B〜G列の幅（左から。0始まりの列番号は 1〜6） */
  columns: [14.8984375, 8.69921875, 15.796875, 8.796875, 8.796875, 16.69921875],
  firstColumn: 1,
  /** 33〜42行目の高さ（0始まりの行番号は 32〜41） */
  rows: [13.2, 18.6, 13.2, 13.2, 13.2, 13.2, 13.2, 13.2, 13.2, 13.2],
  firstRow: 32,
  /** 写真を置くと消す、枠の中の注意書き */
  guideCells: ['C36', 'C38'],
}
/** EMU は、図の位置と大きさに使う Excel の長さの単位 */
const EMU_PER_PX = 9525
const EMU_PER_PT = 12700
/** 列幅（文字数）→ px（標準フォントの数字の幅を7pxとして Excel と同じ式で換算） */
const convertColumnWidthToPx = (width: number) =>
  Math.trunc(((256 * width + Math.trunc(128 / 7)) / 256) * 7)

export type PhotoForExcel = { bytes: Uint8Array; width: number; height: number }

/** 図を置く場所。左上の角があるセル（0始まりの列・行の番号）とセルの中でのずれ、図の大きさ。長さは EMU */
type PhotoPosition = {
  column: number
  columnOffset: number
  row: number
  rowOffset: number
  width: number
  height: number
}

/**
 * 枠の左端（上端）から distance だけ進んだ位置が、どの列（行）の中かを探す。
 * sizes は枠の中の列幅（行の高さ）、first は枠の最初の列（行）の番号
 */
function findAnchor(
  sizes: number[],
  first: number,
  distance: number,
): [index: number, offset: number] {
  let rest = distance
  for (let i = 0; i < sizes.length; i++) {
    const isLast = i === sizes.length - 1
    if (rest < sizes[i] || isLast) return [first + i, Math.max(0, Math.round(rest))]
    rest -= sizes[i]
  }
  return [first, 0]
}

/** 数字を全部足す */
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)

/** 写真を枠の中に横一列で並べたときの、それぞれの場所と大きさ */
function layOutPhotos(photos: PhotoForExcel[]): PhotoPosition[] {
  const columns = PHOTO_AREA.columns.map((width) => convertColumnWidthToPx(width) * EMU_PER_PX)
  const rows = PHOTO_AREA.rows.map((height) => height * EMU_PER_PT)
  const areaWidth = sum(columns)
  const areaHeight = sum(rows)
  // 写真の間と枠との間は同じ広さで空け、残りを写真の数で等分する
  const gap = areaHeight * 0.08
  const slotWidth = (areaWidth - gap * (photos.length + 1)) / photos.length
  const slotHeight = areaHeight - gap * 2

  return photos.map((photo, index) => {
    // 縦横比を保ったまま、等分した場所に収まる大きさにして、その真ん中に置く
    const scale = Math.min(slotWidth / photo.width, slotHeight / photo.height)
    const width = Math.round(photo.width * scale)
    const height = Math.round(photo.height * scale)
    const left = gap + index * (slotWidth + gap) + (slotWidth - width) / 2
    const top = gap + (slotHeight - height) / 2
    const [column, columnOffset] = findAnchor(columns, PHOTO_AREA.firstColumn, left)
    const [row, rowOffset] = findAnchor(rows, PHOTO_AREA.firstRow, top)
    return { column, columnOffset, row, rowOffset, width, height }
  })
}

/** 写真 1 枚分の図の XML（左上の位置と大きさを決めて置く oneCellAnchor） */
function buildPhotoXml(position: PhotoPosition, number: number): string {
  const { column, columnOffset, row, rowOffset, width, height } = position
  return (
    `<xdr:oneCellAnchor><xdr:from><xdr:col>${column}</xdr:col><xdr:colOff>${columnOffset}</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>${rowOffset}</xdr:rowOff></xdr:from>` +
    `<xdr:ext cx="${width}" cy="${height}"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${999 + number}" name="活動写真 ${number}"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>` +
    `<xdr:blipFill><a:blip r:embed="rIdPhoto${number}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>` +
    `<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${width}" cy="${height}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor>`
  )
}

/** 「rIdPhoto1 という名前は media/photo1.jpeg のこと」という対応の XML */
const buildPhotoRelationshipXml = (number: number) =>
  `<Relationship Id="rIdPhoto${number}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/photo${number}.jpeg"/>`

/**
 * 活動写真を図として貼る。Excel に図を足すには、次の 4 つがそろっている必要がある。
 * 1. 画像そのもの（xl/media）
 * 2. 図の場所と大きさ（drawing1.xml）。画像は rIdPhoto1 のような名前で指す
 * 3. その名前と画像ファイルの対応（drawing1.xml.rels）
 * 4. .jpeg を使うという宣言（[Content_Types].xml）
 */
function placePhotos(files: XlsxFiles, photos: PhotoForExcel[]) {
  if (photos.length === 0) return
  photos.forEach((photo, index) => {
    files[`xl/media/photo${index + 1}.jpeg`] = photo.bytes
  })
  const photosXml = layOutPhotos(photos).map((position, index) =>
    buildPhotoXml(position, index + 1),
  )
  addToDrawing(files, photosXml.join(''))
  const relationshipsXml = photos.map((_photo, index) => buildPhotoRelationshipXml(index + 1))
  addRelationships(files, relationshipsXml.join(''))
  declareJpeg(files)
  clearPhotoGuide(files)
}

function addToDrawing(files: XlsxFiles, photosXml: string) {
  let drawing = readXml(files, DRAWING)
  // r:embed を使うので、ルート要素に r の名前空間を宣言する（様式では中の図形ごとにしか宣言されていない）
  const root = drawing.match(/<xdr:wsDr[^>]*>/)?.[0] ?? ''
  if (!root.includes('xmlns:r=')) {
    drawing = drawing.replace(
      '<xdr:wsDr ',
      '<xdr:wsDr xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ',
    )
  }
  writeXml(files, DRAWING, drawing.replace('</xdr:wsDr>', `${photosXml}</xdr:wsDr>`))
}

function addRelationships(files: XlsxFiles, relationshipsXml: string) {
  const relationships = readXml(files, DRAWING_RELS)
  writeXml(
    files,
    DRAWING_RELS,
    relationships.replace('</Relationships>', `${relationshipsXml}</Relationships>`),
  )
}

function declareJpeg(files: XlsxFiles) {
  const types = readXml(files, CONTENT_TYPES)
  if (types.includes('Extension="jpeg"')) return
  writeXml(
    files,
    CONTENT_TYPES,
    types.replace('<Default ', '<Default Extension="jpeg" ContentType="image/jpeg"/><Default '),
  )
}

/** 写真を置いたら、枠の中の注意書きは消す（書式は残す） */
function clearPhotoGuide(files: XlsxFiles) {
  let sheet = readXml(files, SHEET)
  for (const ref of PHOTO_AREA.guideCells) {
    sheet = sheet.replace(
      buildCellPattern(ref),
      (_match, attrs: string) => `<c r="${ref}"${findCellStyle(attrs)}/>`,
    )
  }
  writeXml(files, SHEET, sheet)
}

const formatName = (person: { lastName: string; firstName: string }) =>
  `${person.lastName} ${person.firstName}`

/** ファイル名: イベントの実施日 + 担当者のローマ字名 + _まとめ（20260912TanakaTaro_まとめ） */
export function buildSummaryFileName({ event, author }: SummaryExport): string {
  const eventDate = event.startsAt.slice(0, 10).replace(/-/g, '')
  return `${eventDate}${toRomanizedName(author.lastNameKana, author.firstNameKana)}_まとめ`
}

/** 自己評価のグラフ（評価ごとの人数）。グラフの表示用の値も更新しておく */
function fillRatingChart(files: XlsxFiles, members: SummaryExport['members']) {
  // 評価 1 の人数から評価 5 の人数まで
  const counts = [1, 2, 3, 4, 5].map(
    (rating) => members.filter((member) => member.rating === rating).length,
  )

  const cells = RATING_COUNT_ROWS.map((row, index): CellValue => [`C${row}`, counts[index]])
  writeXml(files, EXTRA_SHEET, setCells(readXml(files, EXTRA_SHEET), cells))

  // グラフは元データの写しを自分の中にも持っている（<c:numCache>）ので、そちらも書き換える
  const points = counts.map((count, index) => `<c:pt idx="${index}"><c:v>${count}</c:v></c:pt>`)
  const chart = readXml(files, CHART).replace(
    /(\$C\$11:\$C\$15<\/c:f><c:numCache>[\s\S]*?<c:ptCount val="5"\/>)(?:<c:pt [\s\S]*?)?(<\/c:numCache>)/,
    `$1${points.join('')}$2`,
  )
  writeXml(files, CHART, chart)
}

/** 本書のシートに入れる値 */
function buildSummaryCells(summary: SummaryExport): CellValue[] {
  const { event, author, members } = summary
  const contentLines = summary.content.split('\n').slice(0, SUMMARY_LIMITS.content.lines)
  const hosting = summary.hosting ? HOSTING_LABELS[summary.hosting] : '主催 or 参加'
  const detail = `（${formatSlashDate(event.startsAt)}）,（場所：${event.location || '—'}）\n（${hosting}）`

  // 様式に欄がある人数までを入れる。残りの人は buildOverflowRows で書き足す
  const participantCells = members
    .slice(0, PARTICIPANT_ROWS.length)
    .flatMap((member, index): CellValue[] => [
      [`C${PARTICIPANT_ROWS[index]}`, member.studentId],
      [`E${PARTICIPANT_ROWS[index]}`, formatName(member)],
    ])
  const analysisCells = members
    .slice(0, ANALYSIS_ROWS.length)
    .flatMap((member, index): CellValue[] => [
      [`D${ANALYSIS_ROWS[index]}`, formatName(member)],
      [`G${ANALYSIS_ROWS[index]}`, member.rating],
      [`C${ANALYSIS_ROWS[index] + 1}`, member.analysis],
    ])
  const contentCells = CONTENT_ROWS.map((row, index): CellValue => {
    const line = contentLines[index]
    return [`C${row}`, line ? `・ ${line}` : null]
  })

  return [
    ['G4', summary.submittedAt ? formatSlashDate(convertToJstDate(summary.submittedAt)) : null],
    ['B8', author.studentId],
    ['D8', summary.division],
    ['E8', formatName(author)],
    ['C11', event.title],
    ...participantCells,
    ...contentCells,
    ['C27', detail],
    ...analysisCells,
    ['B111', summary.overview],
    ['C120', summary.impressions],
    ['C139', summary.notes],
  ]
}

/** 様式の欄（参加者8人・自己分析7人）に収まらない人を、追加記入欄に書き足す行 */
function buildOverflowRows(members: SummaryExport['members']): ExtraRow[] {
  const rows: ExtraRow[] = []
  let nextRow = EXTRA_START_ROW
  const addRow = (cells: ExtraRow['cells']) => {
    rows.push({ row: nextRow, cells })
    nextRow++
  }

  const participants = members.slice(PARTICIPANT_ROWS.length)
  if (participants.length > 0) {
    addRow([['B', '参加者（続き）']])
    for (const member of participants) {
      addRow([
        ['B', member.studentId ?? ''],
        ['D', formatName(member)],
      ])
    }
    // 自己分析との間を 1 行空ける
    nextRow++
  }

  const analyses = members.slice(ANALYSIS_ROWS.length)
  if (analyses.length > 0) {
    addRow([['B', '自己分析（続き）']])
    for (const member of analyses) {
      addRow([
        ['B', `氏名：${formatName(member)}`],
        ['G', `評価：${member.rating ?? ''}`],
      ])
      addRow([['B', member.analysis]])
    }
  }
  return rows
}

/** まとめ報告書1件分を様式に入れた .xlsx を作る */
export function fillSummaryTemplate(
  template: XlsxFiles,
  summary: SummaryExport,
  photos: PhotoForExcel[] = [],
): Uint8Array {
  const files = { ...template }
  const { members } = summary

  writeXml(files, SHEET, setCells(readXml(files, SHEET), buildSummaryCells(summary)))
  writeXml(files, EXTRA_SHEET, appendRows(readXml(files, EXTRA_SHEET), buildOverflowRows(members)))
  fillRatingChart(files, members)
  placePhotos(files, photos)
  checkRadio(files, RATING_CONTROLS, VML, summary.rating)
  forceRecalcOnLoad(files)
  return zipSync(files)
}
