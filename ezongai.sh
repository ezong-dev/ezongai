#!/usr/bin/env bash
# 서버에서 쓰는 관리 명령어
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "sudo ezongai ... 으로 실행해 주세요."; exit 1; }
CONF=/etc/ezongai U=ezongai
as() { cd "/home/$U"; runuser -u "$U" -- env -i HOME="/home/$U" USER="$U" TERM="${TERM:-xterm}" LANG=C.UTF-8 SSH_CONNECTION="${SSH_CONNECTION:-remote}" SSH_TTY="${SSH_TTY:-/dev/tty}" PATH="/home/$U/.local/bin:/usr/local/bin:/usr/bin:/bin" "$@"; }
case "${1:-}" in
  login)
    case "${2:-}" in
      claude) as claude auth login || { echo "로그인이 끝나지 않았어요. 다시 해 주세요. (login not finished)"; exit 1; } ;;
      gemini) as agy login || { echo "로그인이 끝나지 않았어요. 다시 해 주세요. (login not finished)"; exit 1; } ;;
      gpt) as codex login --device-auth || { echo "로그인이 끝나지 않았어요. 다시 해 주세요. (login not finished)"; exit 1; } ;;
      *) echo "사용법: sudo ezongai login claude | gemini | gpt"; exit 1 ;;
    esac
    as touch "/var/lib/ezongai/connect-$2"
    echo; echo "단톡방에 자동으로 연결하고 있어요. 1분쯤 뒤에 단톡방을 보세요." ;;
  logs) journalctl -u ezongai -n "${2:-100}" --no-pager ;;
  restart) systemctl restart ezongai; echo "다시 켰어요." ;;
  status) systemctl --no-pager --lines=0 status ezongai || true; echo "주소: https://$(cat $CONF/domain)" ;;
  update) SRC=$(cat $CONF/source); git -c safe.directory="$SRC" -C "$SRC" pull --ff-only; exec bash "$SRC/install.sh" ;;
  password) rm -f $CONF/env; exec bash "$(cat $CONF/source)/install.sh" ;;
  photo) as node --no-warnings /opt/ezongai/photo-check.mjs ;;
  backup) F="/root/ezongai-$(date +%Y%m%d-%H%M%S).db"; (umask 077; node --no-warnings -e 'const{DatabaseSync}=require("node:sqlite");new DatabaseSync("/var/lib/ezongai/ezongai.db",{readOnly:true}).prepare("VACUUM INTO ?").run(process.argv[1])' "$F"); echo "저장했어요: $F" ;;
  *) cat <<'H'
sudo ezongai login claude|gemini|gpt   AI 계정 로그인
sudo ezongai update                깃의 새 코드로 업데이트
sudo ezongai status|logs|restart   상태, 기록, 다시 켜기
sudo ezongai password              단톡방 비밀번호 바꾸기
sudo ezongai photo                 AI들이 사진을 보는지 확인 (사용량을 조금 씀)
sudo ezongai backup                대화와 사진 백업
H
  ;;
esac
