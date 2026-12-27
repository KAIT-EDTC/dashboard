import { parseUploadedImageName } from '@edtc/shared'
import DOMPurify from 'dompurify'
import { Marked } from 'marked'
import { buildBlogImageUrl } from './image'

/**
 * 記事本文をHTMLにする。サイト側と同じく標準的なMarkdown（GFM）として解釈する。
 * 本文中の ./img-xxxxxxxx.webp はダッシュボードAPIの画像URLに置き換える。
 * 他のメンバーが書いた記事も表示するので、必ずサニタイズする。
 */
export function renderMarkdown(body: string, postId: string): string {
  const marked = new Marked({
    gfm: true,
    // 解釈した部品（見出し・画像など）ごとに呼ばれる。画像の URL だけを書き換える
    walkTokens(token) {
      if (token.type !== 'image') return
      const fileName = parseUploadedImageName(token.href)
      if (fileName) token.href = buildBlogImageUrl(postId, fileName)
    },
  })
  return DOMPurify.sanitize(marked.parse(body, { async: false }))
}
