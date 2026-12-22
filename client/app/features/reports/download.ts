import { zipSync } from 'fflate'

/** 書き出すファイル 1 つ分。中身は時間がかかるので、必要になってから build で作る */
export type ExportFile = {
  /** 拡張子を除いた名前 */
  name: string
  build: () => Uint8Array
}

/** 1 件ならそのファイルを、複数なら 1 つの .zip にまとめてダウンロードする */
export function downloadFiles(
  files: ExportFile[],
  { extension, type, zipName }: { extension: string; type: string; zipName: string },
) {
  if (files.length === 1) {
    download(files[0].build(), `${files[0].name}.${extension}`, type)
    return
  }

  const entries: Record<string, Uint8Array> = {}
  /** 名前ごとの、これまでに入れた数 */
  const usedCounts = new Map<string, number>()
  for (const file of files) {
    const count = (usedCounts.get(file.name) ?? 0) + 1
    usedCounts.set(file.name, count)
    // 同じ日に同じ名前の人がいるなどで名前が重なったら、_2, _3 … を付ける
    const uniqueName = count > 1 ? `${file.name}_${count}` : file.name
    entries[`${uniqueName}.${extension}`] = file.build()
  }
  download(zipSync(entries), zipName, 'application/zip')
}

/** ブラウザに保存させる。中身を指す一時的な URL を作り、そのリンクを押したことにする */
function download(data: Uint8Array, fileName: string, type: string) {
  const url = URL.createObjectURL(new Blob([data as BlobPart], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.click()
  // すぐに消すと保存が始まらないブラウザがあるので、少し待ってから消す
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
