# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

EDTC メンバー専用ダッシュボード。イベント・出欠、活動報告書／まとめ報告書／年間報告書の提出と承認、HP（KAIT-EDTC/EDTCHP_v2）へのブログ投稿、メンバー紹介を扱う。UI 文言・コメント・エラーメッセージは日本語で書く。

## コマンド

リポジトリ直下で実行する（Node 22 以上、`.nvmrc`）。

```sh
npm install                 # 依存関係 + pre-commit フック（secretlint）+ client の Panda codegen
npm run dev                 # client (http://localhost:5173) と server (wrangler dev, http://localhost:8787) を同時に起動
npm run typecheck           # 全ワークスペース。client は react-router typegen のあと tsc
npm run lint                # ESLint と Prettier の確認
npm run format              # Prettier で整形する（1 行 100 文字まで）
npm run build               # client のビルド（server は wrangler がバンドルする）
npm run typecheck -w server # ワークスペース単位で実行する場合
```

テストフレームワークは無い。CI（`.github/workflows/ci.yml`）は typecheck → lint → build なので、変更後はこの 3 つを通す。

DB（D1 / Drizzle）:

```sh
npm run db:generate   # server/src/db/schema.ts からマイグレーション SQL を server/drizzle/ に生成
npm run db:migrate    # ローカル D1 に適用
npm run db:seed       # ダミーデータを入れ直す（clear → seed、冪等）
```

スキーマを変えたら `schema.ts` を編集して `db:generate` で SQL を作る。テーブルや列の変更は手書きしない。データを移す SQL だけは、生成されたファイルに書き足してよい。本番への適用は main への push で deploy ワークフローが行う。

ローカル開発は `server/.dev.vars` に `DEV_LOGIN=true` を入れると、Discord を通さずシードのダミーユーザー（ID が `seed-` で始まる）でログインできる。

## 構成

npm workspaces のモノレポ。

- `shared/` — client と server で共有する定数・ラベル・zod スキーマ・業務ロジック（承認の流れ `decideApprovalSteps` / `canApproveStep`、学籍番号の解析、ブログ Markdown の生成など）。ビルドせず `src/index.ts` を直接 import する。入力の検証は client と server の両方で同じ shared のスキーマを使う。
- `server/` — Cloudflare Workers + Hono + Drizzle（D1）+ R2（`FILES`: イベント添付・まとめ報告書の写真）。
- `client/` — React Router v8 の SPA モード（`ssr: false`）+ Panda CSS。`styled-system/` は生成物。

### server

- `src/app.ts` が全ルートを `/api/*` に組み立て、`AppType` を export する。client は `@edtc/server` を devDependency に持ち、`hono/client` の `hc<AppType>` で型付きの RPC 呼び出しをする。ルートはメソッドチェーンでつなげないと型が client に届かない。
- `src/features/<機能>/routes.ts` に機能ごとの Hono ルート。認証は `middleware/auth.ts` の `requireAuth`（ロールは毎回 DB から読む）、権限チェックは `assertCanManage` / `assertAdmin`。
- エラーは `lib/errors.ts` のヘルパー（`badRequest` / `forbidden` など）を throw し、`app.onError` が `{ error }` の JSON にする。バリデーションは `lib/validator.ts` の `validate`（`{ error, fieldErrors }` で 400 を返す）。
- Discord 通知などレスポンス後に回す処理は `lib/background.ts` の `runInBackground`。
- `src/index.ts` の `scheduled`（cron）がアップロードから 2 年経った R2 のファイルを消す。
- ブログは `features/blog/publisher.ts` が GitHub App 経由で EDTCHP_v2 に PR を作る。提出のたびにブランチを「最新のデフォルトブランチ + 記事 1 コミット」で作り直すので、記事の正はダッシュボード側。PR の状態は `features/blog/webhook.ts` が GitHub Webhook で受け取る。
- まとめ報告書の担当者（書き始めた人 → 指名された人）の判定と引き継ぎは `features/reports/summary-writer.ts` にまとめてある。イベント側から報告書を扱うときは `features/reports/for-events.ts` や `summary-writer.ts` の関数を呼び、`events/routes.ts` に報告書の判定を書かない。
- 報告書の閲覧・承認の権限は `features/reports/access.ts`。承認者は役職（部署長・本部長・代表。管理者が「ユーザー管理」で決める `headOf` / `officer`）で決まり、管理者ロールは承認に関わらない。
- `features/mcp/` が MCP サーバー（`/mcp`）。`src/index.ts` が Worker 全体を `@cloudflare/workers-oauth-provider` の `OAuthProvider` で包み、接続の許可画面は `authorize.ts`、ツールは `server.ts`。ツールは今の API を Worker の中からそのユーザーとして呼ぶだけにし、業務ロジックや権限の判定を書かない。

### client

- `app/routes.ts` で URL とルートモジュールを対応させる。ログイン後の画面は `routes/app-layout.tsx` の配下。
- データ取得と送信は各ルートの `clientLoader` / `clientAction` で行い、`lib/api.ts` の `unwrap(api....$get(...))` を通す。`unwrap` は 401 で `/login` へ redirect を投げ、それ以外の失敗は `ApiError` を投げる。フォームでは `lib/form.ts` の `catchApiError` / `toFormErrors` でエラーを表示用の形にする。
- ルートの型は `./+types/<ファイル名>`（react-router typegen の生成物）から import する。
- import エイリアスは `~` → `client/app`、`styled-system` → Panda の生成物。
- 報告書のテンプレート（xlsx / docx）は `features/reports/template/` と `features/annual-reports/template/` にあり、エクスポートはブラウザ側で行う。

## 読みやすさの基準

このコードは、TypeScript や React を学び始めたメンバーも読む。短さより、上から順に 1 行ずつ読めることを優先する。既存のコードも、触るときにこの基準へ寄せる。

- 名前だけで役割がわかるようにする。関数は動詞で始める（`reportOf` ではなく `findReport`、`buildSummary`）。形を変える関数は `base64ToBytes` のように `〜To〜` と書き、`convert` は付けない。`p`・`r`・`m` のような 1 文字の引数は使わず、`participants.map((participant) => …)` と書く。Hono の `c`、イベントハンドラーの `e`、並べ替えの `sort((a, b) => …)`、数を数える `for` の `i` は慣例なので使ってよい。`res` や `prev` のように広く使われる省略も、そのまま使ってよい。
- DB の問い合わせには、何を取る（変える）のかをコメントで 1 行書く。取る列は 1 行に 1 つずつ並べる。
- 三項演算子を入れ子にしない（ESLint で止まる）。`if` で分けるか、名前を付けた変数にする。
- 1 つの関数には 1 つの仕事だけをさせる。`return` の中で計算せず、先に名前を付けた変数に入れてから返す。
- 関数の引数は 3〜4 個までにする。5 個以上になりそうなら、まず渡さなくて済む値がないかを探す（`db` は `c.env` や `env` から作れる、など）。数を減らすためだけに 1 つのオブジェクトへ詰め直さない。画面の部品（JSX）の属性は、名前が付いているので数に入れない。
- 長い・読みにくいからといって、すぐに関数やファイルへ分けない。分けると 1 つずつは簡単になるが、行き来して読む手間が増える。先に、処理そのものを簡単にできないか、要らない確認や起こらない場合への備えがないかを考える。分けるのは、何か所からも使うか、名前を付けると中を読まなくて済むときにする。1 か所からしか呼ばない処理は、手順をコメントで区切って 1 つの関数に置いてよい。
- 簡単にするために動きを変えたり確認をなくしたりするときは、決める前に、何が変わるかを示してメンバーに意見を聞く。
- コメントは、このコードを知らない人の言葉で書く。「枠」「kind」のような内輪の言葉は避けるか、最初に説明する。条件が並ぶところには、何のための条件かを書く。
- GitHub や Discord など外部とのやり取りは、どんな手順で何をするのかを関数の先頭に書く。
- 関数を返す関数や、型を何重にも組み合わせた 1 行は避ける。`flatMap`・`useRef`・`Partial` のような標準の書き方は使ってよいが、使う理由がわかりにくいところにはコメントを書く。

## デプロイ・環境

`server/wrangler.jsonc` に 3 つの環境がある。

- ローカル（トップレベル）: `wrangler dev`。
- `production`: main への push で `.github/workflows/deploy.yml` が typecheck・lint・build → リモート D1 マイグレーション → デプロイの順に実行する。1 つの Worker が `client/build/client` の静的ファイルと `/api/*` を同じオリジン（dashboard.kaitedtc.com）から配信する。
- `preview`: PR ごとに `.github/workflows/preview.yml` が専用の D1 を作り直し、マイグレーションとシードを入れてデプロイする。Discord ログイン・ブログ提出・通知は動かず、`DEV_LOGIN=preview` でダミーユーザーを使う。D1 は Free プランだとアカウントあたり 10 個までなので、開いている PR が多いとプレビューを作れないことがある。

## 注意

- `.env` / `.dev.vars` の値を追跡対象のファイルに書かない。pre-commit で secretlint がステージ済みファイルを検査する。

## コミットの分け方

PR の差分が大きくても、レビューする人がコミットを 1 つずつ読めば確認できるように分ける。

- 1 コミットに 1 つの意味。件名が「A と B」になるなら 2 つに分ける。
- 挙動を変えない変更（ファイルの移動・分割、名前の変更、整形）と、挙動を変える変更（機能の追加・修正、DB スキーマやデータの変更）は別のコミットにする。移動してから直すときは、先に移動だけのコミットを作る。移動のコミットは「中身が変わっていない」ことだけ見ればよくなる。
- 1 コミットだけ読めば何をしたかわかるようにする。件名に何をしたか、本文になぜか・挙動が変わる点・DB への影響を書く。
- 各コミットで typecheck が通る状態にする。スキーマ変更は `schema.ts`、`db:generate` で作った SQL、それを使うコードを同じコミットに入れる。
- メッセージは日本語で、Conventional Commits の type は英語のまま書く（例: `feat: 報告書の承認者を…`、`refactor: まとめ報告書の担当者の判定を summary-writer.ts に集約`、`doc: 誤植を訂正`）。
- 挙動を変えない整理と挙動の変更がどちらも大きいときは、コミットでなく PR を分ける。
