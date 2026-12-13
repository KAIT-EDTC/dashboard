---
name: pr
description: "PR本文を書くときに使う。"
metadata:
  credits:
    skill: show-me
    author: Dex Horthy
    organisation: Humanlayer
    url: "https://github.com/humanlayer/skills/blob/main/plugins/show-me/skills/show-me/SKILL.md"
---

PR本文は次のテンプレートで書く。

```markdown
## 概要

<図、diff、またはツリー>

## 動作確認

- **変更前：** <スクリーンショット・出力・失敗するテストの実行結果>
  **変更後：** <スクリーンショット・出力・通るテストの実行結果>

## マージのリスク

**戻しやすさ：** <戻しやすい／戻しにくい>

<任意：説明>

**影響範囲：** <短い言葉で>

<任意：マージ後に壊れるおそれのあるもの>
```

## 各セクション

前置きは書かず、文章は短くする。用語はこのプロジェクトで使っているものに合わせる（`GLOSSARY.md` があればそれに従う）。

### 概要

要点が伝わる、いちばん小さな見せ方を選ぶ。

- ロジックやアルゴリズムは擬似コードで示す。

```text
on(save)
  if content is unchanged
    return cached result
  write new content
  return fresh result
```

- 実行時の制御の流れはコールツリーで示す。

```text
submitForm
  createSession
    persistPrompt
    launchAgent
  navigateToSession
```

- UI の構造はコンポーネントツリーで示す。意味のある状態やモジュールの境界も入れる。

```text
<SessionPage> (apps/example/src/routes/session.tsx)
  useSessionEvents()
  <SessionToolbar>
    <RunSkillButton> (packages/ui)
```

- ファイルの役割や広い範囲のリファクタは、浅いファイルツリーで示す。

```text
src/
├── commands/       # parses user actions
├── sessions/       # owns session state
└── transport/      # sends API requests
```

- コンポーネント間のやりとり、制御の流れ、データの流れは Mermaid で示す。

```mermaid
sequenceDiagram
    participant User
    participant UI
    participant Daemon
    User->>UI: choose command
    UI->>Daemon: send expanded prompt
    Daemon-->>UI: stream result
```

- 何が変わるかが要点で、周りの形がすでにある時は `diff` を使う。diff の形は話題に合わせる。

コンポーネントの変更：

```diff
 <SessionPage>
   useSessionEvents()
   <SessionToolbar>
+    <RunSkillButton />
   <SessionTimeline>
+    <SkillResultCard />
```

ファイル構成の変更：

```diff
 src/
 ├── commands/
+│   └── show-me.ts       # expands the slash command
 ├── sessions/
-└── transport.ts
+└── transport/
+    ├── client.ts
+    └── stream.ts
```

コールツリーやコールスタックの変更：

```diff
 submitForm
   createSession
     persistPrompt
+    expandSkillMention
     launchAgent
-  navigateToSession
+  navigateToSession
+    subscribeToEvents
```

状態や制御の流れの変更：

```diff
 on(save)
-  write content
+  if content is unchanged
+    return cached result
+  write new content
+  invalidate cache
```

- 大部分が新しい時、省くと持ち主や順序が分からなくなる時、レビュアーが完成したコードをコピーしたい時は、ブロック全体を示す。

```ts
function expandSkill(command: string): string {
  const skillName = command.slice(1);
  return `use the ${skillName} skill`;
}
```

#### 指針

図やコードは、それが補う短い文のすぐ隣に置く。残すのは、この変更を理解するのに必要な呼び出し、ファイル、props、状態、境界だけにする。

使うのは 1 つでも、いくつかでもよい。全部を使うことはまず無い。どれを使うかは自分で判断し、レビュアーに情報を詰め込みすぎない。

### 動作確認

変更が動くことの具体的な証拠を、変更前と変更後で示す。

見た目の変更でスクリーンショットを撮れる時は、スクリーンショットがいちばん強い証拠になる。

その次に強いのは、実際に動かした結果（テストの結果やコンソールの出力）。変更前に失敗し、変更後に通るテストを擬似コードで示す。

### マージのリスク

**戻しやすさ：** マージ後に変更を簡単に戻せるか、戻しにくいかを書く。revert するだけで戻せる PR はリスクが低い。データを壊す変更や、戻しにくい決定を確定させる変更は、戻しにくい。

**影響範囲：** 問題が起きた時に、この PR が影響しうる範囲を書く。あらゆる可能性を考える。たとえば、レイアウトのずれ、この変更に依存するコードや利用者が動かなくなること、モバイルでの表示など。
