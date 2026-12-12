#!/bin/sh
set -eu

for dependency in curl jq awk mktemp tr; do
  command -v "$dependency" >/dev/null 2>&1 || {
    printf '缺少命令 %s\n' "$dependency" >&2
    exit 1
  }
done

base=${API_BASE_URL:-http://127.0.0.1:3000}
base=${base%/}
case "$base" in
  http://?*|https://?*) ;;
  *) printf 'API_BASE_URL 必须为 HTTP(S) URL\n' >&2; exit 1 ;;
esac
case "${base#*://}" in
  */*|*@*|*\?*|*\#*) printf 'API_BASE_URL 只填写协议、主机和可选端口\n' >&2; exit 1 ;;
esac

scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
trap 'exit 1' HUP INT TERM

header() {
  # 代理可能先返回 CONNECT 或 1xx 响应，只检查最终响应的头。
  awk -v name="$1" '
    /^HTTP\// { value = ""; count = 0 }
    index(tolower($0), name ":") == 1 {
      value = substr($0, length(name) + 2)
      sub(/^[[:space:]]+/, "", value)
      sub(/[[:space:]]+$/, "", value)
      count++
    }
    END { if (count == 1) print value }
  ' "$scratch/headers"
}

check() {
  endpoint=$1
  expected=$2
  assertion=$3
  if ! status=$(curl -q --silent --show-error --globoff --connect-timeout 3 --max-time 8 \
    --dump-header "$scratch/headers" --output "$scratch/body" \
    --write-out '%{http_code}' --header 'Accept: application/json' \
    --url "$base/api/v1/$endpoint"); then
    printf '%s 请求失败或超时\n' "$endpoint" >&2
    return 1
  fi
  if [ "$status" != "$expected" ]; then
    printf '%s 预期 HTTP %s，实际 HTTP %s\n' "$endpoint" "$expected" "$status" >&2
    return 1
  fi
  content_type=$(header content-type | tr '[:upper:]' '[:lower:]')
  case "$content_type" in
    application/json|application/json\;*) ;;
    *) printf '%s 缺少 application/json 响应头\n' "$endpoint" >&2; return 1 ;;
  esac
  request_id=$(header x-request-id)
  if [ -z "$request_id" ] || ! jq -es --arg request_id "$request_id" \
    "length == 1 and (.[0] | type == \"object\" and .requestId == \$request_id and ($assertion))" \
    "$scratch/body" >/dev/null; then
    printf '%s JSON 内容或 X-Request-Id 与契约不符\n' "$endpoint" >&2
    return 1
  fi
  printf '%s HTTP %s 正常\n' "$endpoint" "$status"
}

check health 200 '.code == "OK" and .data.status == "UP" and .data.database == "UP"'
check families/current 401 '.code == "UNAUTHORIZED" and .data == null'
