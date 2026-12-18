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
  # 작업 기록에서 실패만 최근 순으로. 서버 화면에서 한글이 깨지면 'en'을 붙이면 영어 기호로 보여 준다.
  errors) node --no-warnings -e '
const{DatabaseSync}=require("node:sqlite");const d=new DatabaseSync("/var/lib/ezongai/ezongai.db",{readOnly:true});
const plain=process.argv[2]==="en";const t=(x)=>plain?encodeURIComponent(x).replace(/%20/g," "):x;
for(const r of d.prepare("SELECT * FROM logs WHERE ok=0 ORDER BY id DESC LIMIT 30").all().reverse())
console.log(new Date(r.ts+9*3600e3).toISOString().slice(5,19).replace("T"," "),r.area,r.who,r.ms==null?"":r.ms+"ms",t(r.what),"|",t(r.detail))' "${2:-}" ;;
  restart) systemctl restart ezongai; echo "다시 켰어요." ;;
  status) systemctl --no-pager --lines=0 status ezongai || true; echo "주소: https://$(cat $CONF/domain)" ;;
  update) SRC=$(cat $CONF/source); git -c safe.directory="$SRC" -C "$SRC" pull --ff-only; exec bash "$SRC/install.sh" ;;
  password) rm -f $CONF/env; exec bash "$(cat $CONF/source)/install.sh" ;;
  photo) as node --no-warnings /opt/ezongai/photo-check.mjs ;;
  restore)
    [ -f "${2:-}" ] || { echo "사용법: sudo ezongai restore 받은파일.db.gz.enc"; exit 1; }
    D=/var/lib/ezongai; T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
    echo "Backup password (백업 암호):"
    openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -md sha256 -in "$2" 2>/dev/null | gunzip > "$T/a.db" 2>/dev/null || { echo "암호가 맞지 않거나 파일이 상했어요. (wrong password or broken file)"; exit 1; }
    node --no-warnings -e 'const{DatabaseSync}=require("node:sqlite");const d=new DatabaseSync(process.argv[1],{readOnly:true});if(d.prepare("PRAGMA integrity_check").get().integrity_check!=="ok")process.exit(1);console.log("messages:",d.prepare("SELECT count(*) n FROM messages").get().n)' "$T/a.db" || { echo "백업 파일이 상했어요. (broken file)"; exit 1; }
    systemctl stop ezongai
    O="$D/before-restore-$(date +%Y%m%d-%H%M%S)"; install -d -o ezongai -g ezongai -m 700 "$O"
    for f in "$D"/ezongai.db*; do [ -e "$f" ] && mv "$f" "$O/"; done
    install -o ezongai -g ezongai -m 600 "$T/a.db" "$D/ezongai.db"
    systemctl start ezongai
    echo "되살렸어요. 전 대화는 $O 에 남겨 두었어요. 단톡방에 다시 로그인하고 피클과 뮤즈는 다시 연결하세요." ;;
  backup) F="/root/ezongai-$(date +%Y%m%d-%H%M%S).db"; (umask 077; node --no-warnings -e 'const{DatabaseSync}=require("node:sqlite");new DatabaseSync("/var/lib/ezongai/ezongai.db",{readOnly:true}).prepare("VACUUM INTO ?").run(process.argv[1])' "$F"); echo "저장했어요: $F" ;;
  *) cat <<'H'
sudo ezongai login claude|gemini|gpt   AI 계정 로그인
sudo ezongai update                깃의 새 코드로 업데이트
sudo ezongai status|logs|restart   상태, 서버 기록, 다시 켜기
sudo ezongai errors [en]           최근 실패 30개 (en: 한글이 깨질 때)
sudo ezongai password              단톡방 비밀번호 바꾸기
sudo ezongai photo                 AI들이 사진을 보는지 확인 (사용량을 조금 씀)
sudo ezongai backup                대화와 사진 백업 (서버 안에)
sudo ezongai restore 파일          드라이브에서 받은 백업으로 되살리기
H
  ;;
esac
