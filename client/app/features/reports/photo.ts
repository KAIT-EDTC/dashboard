import { SUMMARY_LIMITS } from '@edtc/shared'
import { API_URL } from '~/lib/api'

/** まとめ報告書の活動写真。ExcelはWebPを貼れないのでJPEGで保存する */

export const buildSummaryPhotoUrl = (reportId: string, fileName: string) =>
  `${API_URL}/api/reports/summaries/${reportId}/photos/${fileName}`

/** Excelの枠は小さいので、長い辺1600pxまでに縮小する */
const ATTEMPTS: [maxSide: number, quality: number][] = [
  [1600, 0.85],
  [1280, 0.8],
  [1024, 0.75],
]

/** 画像を JPEG にする。上限のサイズに収まるまで、大きさと画質を順に下げて試す */
async function convertToJpeg(file: File): Promise<Blob> {
  if (!file.type.startsWith('image/')) throw new Error('画像ファイルを選択してください')
  const bitmap = await createImageBitmap(file)
  try {
    for (const [maxSide, quality] of ATTEMPTS) {
      const blob = await encodeJpeg(bitmap, maxSide, quality)
      if (blob.size <= SUMMARY_LIMITS.photos.maxBytes) return blob
    }
    throw new Error('画像のサイズが大きすぎます')
  } finally {
    // 大きな画像はメモリを使うので、使い終わったらすぐに手放す
    bitmap.close()
  }
}

/** 長い辺が maxSide 以下になるように縮めて canvas に描き、JPEG で書き出す */
async function encodeJpeg(bitmap: ImageBitmap, maxSide: number, quality: number): Promise<Blob> {
  const longerSide = Math.max(bitmap.width, bitmap.height)
  const scale = Math.min(1, maxSide / longerSide) // 小さい画像は拡大しない
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  const context = canvas.getContext('2d')
  if (!context) throw new Error('画像を変換できませんでした')
  // 透過部分が黒くならないよう白で塗ってから描く
  context.fillStyle = '#fff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', quality),
  )
  if (!blob) throw new Error('画像を変換できませんでした')
  return blob
}

/** 写真の API を呼ぶ。失敗したら、画面に出すメッセージのエラーを投げる */
async function sendRequest(path: string, init: RequestInit): Promise<void> {
  const response = await fetch(`${API_URL}/api/reports/summaries/${path}`, {
    credentials: 'include',
    ...init,
  })
  if (response.status === 401)
    throw new Error('ログインの有効期限が切れました。再読み込みしてください')
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string }
    throw new Error(body.error ?? '写真を保存できませんでした')
  }
}

/** 写真はバイナリをそのまま送るため、RPCクライアントではなく fetch を使う */
export async function uploadSummaryPhoto(reportId: string, file: File): Promise<void> {
  const body = await convertToJpeg(file)
  await sendRequest(`${reportId}/photos`, {
    method: 'POST',
    headers: { 'Content-Type': 'image/jpeg' },
    body,
  })
}

export async function deleteSummaryPhoto(reportId: string, fileName: string): Promise<void> {
  await sendRequest(`${reportId}/photos/${fileName}`, { method: 'DELETE' })
}

/** Excelに貼るための写真の中身と大きさ */
export async function loadSummaryPhoto(
  reportId: string,
  fileName: string,
): Promise<{ bytes: Uint8Array; width: number; height: number }> {
  const response = await fetch(buildSummaryPhotoUrl(reportId, fileName), { credentials: 'include' })
  if (!response.ok) throw new Error('写真を読み込めませんでした')
  const blob = await response.blob()
  const bitmap = await createImageBitmap(blob)
  try {
    return {
      bytes: new Uint8Array(await blob.arrayBuffer()),
      width: bitmap.width,
      height: bitmap.height,
    }
  } finally {
    bitmap.close()
  }
}
