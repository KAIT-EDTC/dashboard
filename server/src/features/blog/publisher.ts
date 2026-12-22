import { and, eq, inArray } from 'drizzle-orm'
import {
  buildMarkdown,
  listReferencedImages,
  getCategoryLabel,
  type BlogPostContent,
} from '@edtc/shared'
import type { Db } from '../../db'
import { blogImages } from '../../db/schema'
import type { Bindings } from '../../env'
import { createRepoClient, GitHubError, type GitHubRepoClient } from '../../lib/github'

/** 記事のコミットを作る土台にする、いちばん新しいデフォルトブランチ（main）の状態 */
type Base = {
  defaultBranch: string
  commitSha: string
  treeSha: string
}

type BlogImage = typeof blogImages.$inferSelect

/** GitHub に置くファイル 1 つ分。中身（content）を直接渡すか、先に送ったファイルの番号（sha）を渡す */
type TreeEntry = { path: string; mode: '100644'; type: 'blob' } & (
  { content: string } | { sha: string }
)

export type PublishTarget = {
  id: string
  prNumber: number | null
  articleId: string
  submittedContent: BlogPostContent
  /** PR本文・コミットに載せる執筆者表記 */
  authorLabel: string
}

export type SyncResult = {
  branch: string
  prNumber: number
  prUrl: string
  created: boolean
}

function isGitHubError(error: unknown, ...statuses: number[]) {
  return error instanceof GitHubError && statuses.includes(error.status)
}

/**
 * ダッシュボードの記事を EDTCHP へのPRとして反映する。
 *
 * 記事は <BLOG_CONTENT_DIR>/<記事ID>/ に index.md と画像をまとめて置く。
 * ブランチは提出のたびに「最新のデフォルトブランチ + 記事の1コミット」として作り直すので、
 * 記事の正はダッシュボード側になる（PR上で直接編集した内容は次の再提出で上書きされる）。
 *
 * git コマンドは使えないので、GitHub API で同じことをする。GitHub API では、ファイルを次の順に組み立てる。
 * - blob: ファイル 1 つの中身
 * - tree: どのパスにどの blob を置くかの一覧（フォルダの状態）
 * - commit: tree と、1 つ前のコミットの組
 */
export class BlogPublisher {
  private base?: Promise<Base>

  private constructor(
    private readonly github: GitHubRepoClient,
    private readonly db: Db,
    private readonly env: Bindings,
  ) {}

  static async create(env: Bindings, db: Db) {
    return new BlogPublisher(await createRepoClient(env), db, env)
  }

  getArticleDir(articleId: string) {
    return `${this.env.BLOG_CONTENT_DIR.replace(/\/+$/, '')}/${articleId}`
  }

  /** 土台にするブランチの状態。1 回の提出の間は同じ状態を使うように、最初に調べた結果を覚えておく */
  private loadBase(): Promise<Base> {
    this.base ??= this.fetchBase()
    return this.base
  }

  /** デフォルトブランチの名前 → そのブランチの最新のコミット → そのコミットの tree の順に調べる */
  private async fetchBase(): Promise<Base> {
    const repo = await this.github.request<{ default_branch: string }>('GET', '')
    const ref = await this.github.request<{ object: { sha: string } }>(
      'GET',
      `/git/ref/heads/${repo.default_branch}`,
    )
    const commit = await this.github.request<{ tree: { sha: string } }>(
      'GET',
      `/git/commits/${ref.object.sha}`,
    )
    return {
      defaultBranch: repo.default_branch,
      commitSha: ref.object.sha,
      treeSha: commit.tree.sha,
    }
  }

  /** EDTCHP に、その記事IDの記事がすでにあるか */
  async hasArticle(articleId: string): Promise<boolean> {
    const { commitSha } = await this.loadBase()
    try {
      await this.github.request(
        'GET',
        `/contents/${this.getArticleDir(articleId)}/index.md?ref=${commitSha}`,
      )
      return true
    } catch (error) {
      if (isGitHubError(error, 404)) return false
      throw error
    }
  }

  /**
   * 記事を GitHub に送り、PR を作る（前に作った PR が開いていれば、その PR を更新する）。
   *
   * 1. 記事が使っている画像を DB から読む
   * 2. 記事と画像を置いた状態の tree を作る
   * 3. その tree を、デフォルトブランチの最新のコミットの次のコミットにする
   * 4. 記事用のブランチを、そのコミットに付け替える
   * 5. PR を作るか、更新する
   */
  async sync(target: PublishTarget): Promise<SyncResult> {
    const base = await this.loadBase()
    const branch = `blog/${target.id}`

    const images = await this.findImages(target)
    const treeSha = await this.createTree(target, images, base)
    const commitSha = await this.createCommit(target, treeSha, base)
    await this.moveBranch(branch, commitSha)
    return this.openPullRequest(target, branch, base)
  }

  /** 記事が使っている画像を DB から読む。1 枚でも無ければエラーにする */
  private async findImages(target: PublishTarget): Promise<BlogImage[]> {
    const fileNames = listReferencedImages(target.submittedContent)
    if (fileNames.length === 0) return []

    const images = await this.db
      .select()
      .from(blogImages)
      .where(and(eq(blogImages.postId, target.id), inArray(blogImages.fileName, fileNames)))
    const foundNames = images.map((image) => image.fileName)
    const missingNames = fileNames.filter((fileName) => !foundNames.includes(fileName))
    if (missingNames.length > 0) {
      throw new Error(`画像が見つかりません: ${missingNames.join(', ')}`)
    }
    return images
  }

  /** デフォルトブランチの最新の状態に、記事（index.md）と画像を置いた tree を作り、その番号を返す */
  private async createTree(
    target: PublishTarget,
    images: BlogImage[],
    base: Base,
  ): Promise<string> {
    try {
      return await this.requestTree(target, images, base, { reuseUploaded: true })
    } catch (error) {
      // 以前送った画像がGitHub側で消えていると 422 になるので、すべて送り直す
      if (!isGitHubError(error, 422)) throw error
      return this.requestTree(target, images, base, { reuseUploaded: false })
    }
  }

  private async requestTree(
    target: PublishTarget,
    images: BlogImage[],
    base: Base,
    { reuseUploaded }: { reuseUploaded: boolean },
  ): Promise<string> {
    const articleDir = this.getArticleDir(target.articleId)
    const entries: TreeEntry[] = [
      {
        path: `${articleDir}/index.md`,
        mode: '100644',
        type: 'blob',
        content: buildMarkdown(target.submittedContent),
      },
    ]
    for (const image of images) {
      // 前の提出で送った画像は、そのときの番号を使い回して送り直さない
      const uploadedSha = reuseUploaded ? image.gitBlobSha : null
      const sha = uploadedSha || (await this.uploadImage(image))
      entries.push({ path: `${articleDir}/${image.fileName}`, mode: '100644', type: 'blob', sha })
    }

    const tree = await this.github.request<{ sha: string }>('POST', '/git/trees', {
      base_tree: base.treeSha,
      tree: entries,
    })
    return tree.sha
  }

  /** 画像を GitHub に送り、番号（sha）を返す。次の提出で使い回せるように、番号を DB に残す */
  private async uploadImage(image: BlogImage): Promise<string> {
    const blob = await this.github.request<{ sha: string }>('POST', '/git/blobs', {
      content: image.data,
      encoding: 'base64',
    })
    await this.db
      .update(blogImages)
      .set({ gitBlobSha: blob.sha })
      .where(and(eq(blogImages.postId, image.postId), eq(blogImages.fileName, image.fileName)))
    return blob.sha
  }

  /** デフォルトブランチの最新のコミットに続く、記事のコミットを作る */
  private async createCommit(target: PublishTarget, treeSha: string, base: Base): Promise<string> {
    const commit = await this.github.request<{ sha: string }>('POST', '/git/commits', {
      message: `blog: ${target.submittedContent.title}\n\n記事ID: ${target.articleId}\n執筆: ${target.authorLabel}\n\nEDTCダッシュボードから作成`,
      tree: treeSha,
      parents: [base.commitSha],
    })
    return commit.sha
  }

  /** 記事用のブランチが指すコミットを変える。ブランチがまだ無ければ（422 になる）作る */
  private async moveBranch(branch: string, commitSha: string) {
    try {
      await this.github.request('PATCH', `/git/refs/heads/${branch}`, {
        sha: commitSha,
        force: true,
      })
    } catch (error) {
      if (!isGitHubError(error, 422)) throw error
      await this.github.request('POST', '/git/refs', {
        ref: `refs/heads/${branch}`,
        sha: commitSha,
      })
    }
  }

  /** 前に作った PR が開いていれば題名と本文を更新し、無いか閉じていれば新しく作る */
  private async openPullRequest(
    target: PublishTarget,
    branch: string,
    base: Base,
  ): Promise<SyncResult> {
    const title = `[Blog] ${target.submittedContent.title}`
    const body = this.buildPullRequestBody(target)

    if (target.prNumber) {
      const existing = await this.github.request<{
        number: number
        html_url: string
        state: string
      }>('GET', `/pulls/${target.prNumber}`)
      if (existing.state === 'open') {
        await this.github.request('PATCH', `/pulls/${existing.number}`, { title, body })
        return { branch, prNumber: existing.number, prUrl: existing.html_url, created: false }
      }
    }

    const created = await this.github.request<{ number: number; html_url: string }>(
      'POST',
      '/pulls',
      { title, body, head: branch, base: base.defaultBranch },
    )
    return { branch, prNumber: created.number, prUrl: created.html_url, created: true }
  }

  /** 記事が公開された後に、使い終わったブランチを消す。すでに無ければ（404 か 422 になる）何もしない */
  async deleteBranch(branch: string) {
    try {
      await this.github.request('DELETE', `/git/refs/heads/${branch}`)
    } catch (error) {
      if (!isGitHubError(error, 404, 422)) throw error
    }
  }

  private buildPullRequestBody(target: PublishTarget): string {
    const { articleId, submittedContent: content } = target
    const pickupNote = content.pickup ? '（ピックアップ）' : ''
    return [
      '## ブログ記事',
      '',
      '| 項目 | 内容 |',
      '| --- | --- |',
      `| タイトル | ${content.title} |`,
      `| 記事ID | \`${articleId}\` |`,
      `| イベント実施日 | ${content.eventDate} |`,
      `| 執筆者 | ${target.authorLabel} |`,
      `| カテゴリ | ${getCategoryLabel(content.category)}${pickupNote} |`,
      '',
      `本文は \`${this.getArticleDir(articleId)}/index.md\` の「Files changed」で画像つきで確認できます。`,
      '',
      `> このPRは [EDTCダッシュボード](${this.env.FRONTEND_URL}/blog/${target.id}) から自動作成されました。`,
      '> 修正が必要な場合はレビューコメントで伝えてください（執筆者にDiscordで通知されます）。',
      '> ブランチは再提出のたびに作り直されるため、このPRへの直接のコミットは上書きされます。',
      '',
      '## チェックリスト',
      '',
      '- [ ] 写真や本文に個人情報（顔・名札・校名など）が含まれていないか',
      '- [ ] 誤字脱字がないか',
      '- [ ] タグが適切か',
    ].join('\n')
  }
}
