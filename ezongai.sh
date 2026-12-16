#!/usr/bin/env bash
# 서버에서 쓰는 관리 명령어
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "sudo ezongai ... 으로 실행해 주세요."; exit 1; }
CONF=/etc/ezongai U=ezongai
as() { cd "/home/$U"; runuser -u "$U" -- env -i HOME="/home/$U" USER="$U" TERM="${TERM:-xterm}" LANG=C.UTF-8 SSH_CONNECTION="${SSH_CONNECTION:-remote}" SSH_TTY="${SSH_TTY:-/dev/tty}" PATH="/home/$U/.local/bin:/usr/local/bin:/usr/bin:/bin" "$@"; }
case "${1:-}" in
  login)
    case "${2:-}" in
      claude) as claude auth login ;;
      gemini) echo "구글 계정으로 로그인한 뒤, 입력창이 나오면 /exit 를 입력해 나오세요."; as agy ;;
      *) echo "사용법: sudo ezongai login claude | gemini"; exit 1 ;;
    esac
    echo; echo "이제 단톡방의 친구 추가에서 ‘연결 확인’을 누르세요." ;;
  logs) journalctl -u ezongai -n "${2:-100}" --no-pager ;;
  restart) systemctl restart ezongai; echo "다시 켰어요." ;;
  status) systemctl --no-pager --lines=0 status ezongai || true; echo "주소: https://$(cat $CONF/domain)" ;;
  update) SRC=$(cat $CONF/source); git -c safe.directory="$SRC" -C "$SRC" pull --ff-only; exec bash "$SRC/install.sh" ;;
  password) rm -f $CONF/env; exec bash "$(cat $CONF/source)/install.sh" ;;
  backup) F="/root/ezongai-$(date +%Y%m%d-%H%M%S).db"; (umask 077; node --no-warnings -e 'const{DatabaseSync}=require("node:sqlite");new DatabaseSync("/var/lib/ezongai/ezongai.db",{readOnly:true}).prepare("VACUUM INTO ?").run(process.argv[1])' "$F"); echo "저장했어요: $F" ;;
  *) cat <<'H'
sudo ezongai login claude|gemini   AI 계정 로그인
sudo ezongai update                깃의 새 코드로 업데이트
sudo ezongai status|logs|restart   상태, 기록, 다시 켜기
sudo ezongai password              단톡방 비밀번호 바꾸기
sudo ezongai backup                대화 백업
H
  ;;
esac
