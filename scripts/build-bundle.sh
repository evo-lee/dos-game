#!/usr/bin/env bash
# 将一个 DOS 游戏目录打包为 js-dos bundle：web/game/<id>.jsdos
#
# 用法: build-bundle.sh [<id> [<游戏文件目录>]]
#   - 不带参数时打包 games-src/ 下的全部游戏
#   - <id>  游戏标识（小写字母/数字/连字符），对应 scripts/conf/<id>.conf
#     目录缺省为 games-src/<id>/
#   - 打包前需先写好 scripts/conf/<id>.conf（含 [autoexec] 启动命令）
#
# 例: ./scripts/build-bundle.sh doom games-src/doom
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"

if [[ $# -eq 0 ]]; then
    for dir in "$ROOT"/games-src/*/; do
        "$0" "$(basename "$dir")"
    done
    exit 0
fi

ID="$1"
SRC="${2:-$ROOT/games-src/$ID}"
CONF="$ROOT/scripts/conf/$ID.conf"

if [[ ! "$ID" =~ ^[a-z0-9][a-z0-9_-]*$ ]]; then
    echo "错误: 游戏 id 只能用小写字母/数字/下划线/连字符: $ID" >&2; exit 1
fi
[[ -d "$SRC" ]] || { echo "错误: 游戏目录不存在: $SRC" >&2; exit 1; }
[[ -f "$CONF" ]] || { echo "错误: 缺少配置 $CONF（可参考 scripts/conf/sword.conf）" >&2; exit 1; }

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

cp -R "$SRC"/. "$STAGE"/
mkdir -p "$STAGE/.jsdos"
cp "$CONF" "$STAGE/.jsdos/dosbox.conf"

mkdir -p "$ROOT/web/game"
OUT="$ROOT/web/game/$ID.jsdos"
rm -f "$OUT"
(cd "$STAGE" && zip -q -r "$OUT" .)

echo "OK: $OUT ($(du -h "$OUT" | cut -f1))"
echo "提示: 若是新游戏，记得在 web/game/games.json 里加上它的显示名称"
