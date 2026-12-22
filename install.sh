#!/usr/bin/env bash
# ezongAI 설치 (Ubuntu 24.04 이상). 다시 실행하면 업데이트된다.
#   sudo bash install.sh              주소를 자동으로 만든다
#   sudo bash install.sh chat.내주소.com   내 도메인을 쓴다
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "sudo bash install.sh 로 실행해 주세요."; exit 1; }
. /etc/os-release
[ "${ID:-}" = ubuntu ] || { echo "우분투 서버에서만 쓸 수 있어요."; exit 1; }
SRC=$(cd "$(dirname "$0")" && pwd)
APP=/opt/ezongai DATA=/var/lib/ezongai CONF=/etc/ezongai U=ezongai
export DEBIAN_FRONTEND=noninteractive
say() { printf '\n== %s\n' "$*"; }

if [ "$(free -m | awk '/^Mem:/{print $2}')" -lt 1700 ]; then
  echo "주의: 메모리가 2GB보다 작아서 답하다가 멈출 수 있어요."
fi

mkdir -p "$CONF"; chmod 700 "$CONF"
if [ ! -f "$CONF/env" ]; then
  # 한 글자마다 *를 찍어서 입력이 들어가는지 보이게 한다. 브라우저 터미널은 한글이 깨져서 영어도 같이 쓴다.
  ask() {
    local c; REPLY=""; printf '%s' "$1"
    while IFS= read -rsn1 c; do
      case "$c" in
        "") break ;;
        $'\x7f'|$'\b') if [ -n "$REPLY" ]; then REPLY=${REPLY%?}; printf '\b \b'; fi ;;
        *) REPLY+=$c; printf '*' ;;
      esac
    done
    echo
  }
  TTY=$(stty -g </dev/tty); trap 'stty "$TTY" </dev/tty' EXIT; stty -echo </dev/tty
  echo "단톡방 비밀번호를 정하세요 / Choose a chat password (10+ characters, English keyboard)"
  while :; do
    ask "Password (1/2): " </dev/tty; P=$REPLY
    if [[ ! "$P" =~ ^[A-Za-z0-9!@#%^*_+=.,:?~-]*$ ]]; then echo "-> NOT ALLOWED: use A-Z a-z 0-9 ! @ # % ^ * _ + = . , : ? ~ - (영문, 숫자, 이 기호만)"; continue; fi
    if [ "${#P}" -lt 10 ]; then echo "-> TOO SHORT: ${#P} characters, need 10 (10자 이상)"; continue; fi
    ask "Again    (2/2): " </dev/tty
    if [ "$P" = "$REPLY" ]; then echo "-> OK"; break; fi
    echo "-> DIFFERENT: try again (서로 달라요)"
  done
  stty "$TTY" </dev/tty; trap - EXIT
  (umask 077; printf "APP_PASSWORD='%s'\n" "$P" > "$CONF/env")
  unset P REPLY
fi

say "필요한 프로그램 설치"
apt-get update -qq
apt-get install -y -qq curl ca-certificates git caddy poppler-utils >/dev/null
if ! node -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)' 2>/dev/null; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash - >/dev/null
  apt-get install -y -qq nodejs >/dev/null
fi
if [ -z "$(swapon --show)" ] && [ ! -f /swapfile ]; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab || echo "보조 메모리는 만들지 못했어요. 그대로 진행해요."
fi

id "$U" >/dev/null 2>&1 || useradd --create-home --shell /bin/bash "$U"
install -d -o "$U" -g "$U" -m 700 "$DATA"

say "AI 공식 프로그램 설치"
as() { runuser -u "$U" -- env -i HOME="/home/$U" USER="$U" TERM="${TERM:-xterm}" LANG=C.UTF-8 PATH="/home/$U/.local/bin:/usr/local/bin:/usr/bin:/bin" "$@"; }
as bash -c 'cd; command -v claude >/dev/null || curl -fsSL https://claude.ai/install.sh | bash' || echo "클로드 프로그램을 설치하지 못했어요. 나중에 install.sh를 다시 실행해 주세요."
as bash -c 'cd; command -v agy >/dev/null || curl -fsSL https://antigravity.google/cli/install.sh | bash' || echo "제미나이 프로그램을 설치하지 못했어요. 나중에 install.sh를 다시 실행해 주세요."
as bash -c 'cd; npm install -g --silent --no-fund --no-audit --prefix "$HOME/.local" @openai/codex@latest' || echo "챗GPT 프로그램을 설치하지 못했어요. 나중에 install.sh를 다시 실행해 주세요."

say "단톡방 설치"
install -d -m 755 "$APP"
rm -rf "$APP/public" "$APP/providers"
cp -R "$SRC"/{server.mjs,runner.mjs,router.mjs,privacy.mjs,photo-check.mjs,backup.mjs,calendar.mjs,docs.mjs,drive.mjs,push.mjs,slides.mjs,package.json,public,providers} "$APP/"
chown -R root:root "$APP"; chmod -R a+rX,go-w "$APP"
printf '%s\n' "$SRC" > "$CONF/source"
install -m 755 "$SRC/ezongai.sh" /usr/local/bin/ezongai

cat > /etc/systemd/system/ezongai.service <<UNIT
[Unit]
Description=ezongAI chat room
After=network-online.target
Wants=network-online.target
[Service]
User=$U
WorkingDirectory=$APP
EnvironmentFile=$CONF/env
Environment=HOME=/home/$U DATA_DIR=$DATA HOST=127.0.0.1 PORT=3000 NODE_NO_WARNINGS=1
Environment=PATH=/home/$U/.local/bin:/usr/local/bin:/usr/bin:/bin
ExecStart=$(command -v node) server.mjs
Restart=always
RestartSec=3
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=$DATA /home/$U
PrivateTmp=true
[Install]
WantedBy=multi-user.target
UNIT

DOMAIN=${1:-}
[ -n "$DOMAIN" ] || DOMAIN=$(cat "$CONF/domain" 2>/dev/null || true)
if [ -z "$DOMAIN" ]; then
  IP=$(curl -4fsS --max-time 10 https://api.ipify.org)
  DOMAIN="${IP//./-}.sslip.io"   # 서버 IP로 만들어지는 무료 주소
fi
[[ "$DOMAIN" =~ ^[A-Za-z0-9.-]+$ ]] || { echo "주소 형식이 올바르지 않아요: $DOMAIN"; exit 1; }
printf '%s\n' "$DOMAIN" > "$CONF/domain"
if [ -f /etc/caddy/Caddyfile ] && ! grep -q '# ezongai' /etc/caddy/Caddyfile; then cp /etc/caddy/Caddyfile "/etc/caddy/Caddyfile.before-ezongai"; fi
cat > /etc/caddy/Caddyfile <<CADDY
# ezongai
$DOMAIN {
	# 화면 파일과 데이터만 압축한다. 실시간 답변(event-stream)은 압축하면 몰려서 오므로 뺀다.
	encode {
		zstd
		gzip
		match {
			header Content-Type text/html*
			header Content-Type text/css*
			header Content-Type text/javascript*
			header Content-Type application/json*
			header Content-Type application/manifest+json*
		}
	}
	reverse_proxy 127.0.0.1:3000 {
		flush_interval -1
	}
}
CADDY
systemctl daemon-reload
systemctl enable -q ezongai caddy
systemctl restart ezongai caddy
for _ in $(seq 20); do curl -fsS http://127.0.0.1:3000/healthz >/dev/null 2>&1 && break; sleep 1; done
curl -fsS http://127.0.0.1:3000/healthz >/dev/null || { echo "단톡방이 켜지지 않았어요. sudo ezongai logs 로 확인해 주세요."; exit 1; }

say "끝났어요"
cat <<DONE
단톡방 주소: https://$DOMAIN   (처음에는 1~2분 걸릴 수 있어요)

이제 AI 구독 계정으로 로그인하세요:
  sudo ezongai login claude
  sudo ezongai login gemini
챗GPT, 뮤즈, 피클은 단톡방의 AI 친구 화면에서 '연결'을 누르면 돼요.
DONE
