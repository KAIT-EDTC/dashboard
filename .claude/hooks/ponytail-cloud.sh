#!/bin/bash
# クラウドセッション（claude.ai/code など）で ponytail プラグインの hook を代わりに動かす。
#
# クラウドセッションはリポジトリの extraKnownMarketplaces を登録しないため、
# .claude/settings.json の enabledPlugins だけでは ponytail が読み込まれない。
# そこで固定したコミットの ponytail を取得し、プラグインと同じ hook スクリプトを実行する。
#
# 使い方: ponytail-cloud.sh <hooks/ 配下のスクリプト名>
# ローカル、または ponytail が claude.ai アカウントから同期済みのときは何もしない（二重適用を避ける）。
set -uo pipefail

[ "${CLAUDE_CODE_REMOTE:-}" = "true" ] || exit 0

# claude.ai アカウントで ponytail を有効にしている場合はプラグイン本体の hook が動く。
if grep -qs '"name": *"ponytail"' "$HOME"/.claude/plugins/synced/*/*/.claude-plugin/plugin.json \
  || grep -qs '"ponytail@' "$HOME"/.claude/plugins/installed_plugins.json; then
  exit 0
fi

# 更新するときはこの SHA を DietrichGebert/ponytail の新しいコミットに書き換える。
rev=5cc61361772831d090f2f4c37129580d3be692ff
root="$HOME/.cache/ponytail/$rev"

if [ ! -f "$root/.claude-plugin/plugin.json" ]; then
  tmp="$(mktemp -d)"
  if ! { git -C "$tmp" init -q \
    && git -C "$tmp" fetch -q --depth 1 https://github.com/DietrichGebert/ponytail.git "$rev" \
    && git -C "$tmp" checkout -q FETCH_HEAD; } 2>/dev/null; then
    echo "ponytail の取得に失敗しました（github.com への接続を確認してください）" >&2
    rm -rf "$tmp"
    exit 0
  fi
  mkdir -p "$(dirname "$root")"
  rm -rf "$root"
  mv "$tmp" "$root"
fi

# ステータスラインはクラウドでは表示されないので、設定を促すメッセージを出させない。
mkdir -p "$HOME/.claude"
[ -e "$HOME/.claude/.ponytail-statusline-nudged" ] || : > "$HOME/.claude/.ponytail-statusline-nudged"

export CLAUDE_PLUGIN_ROOT="$root"
export PONYTAIL_DEFAULT_MODE="${PONYTAIL_DEFAULT_MODE:-full}"
exec node "$root/hooks/$1"
