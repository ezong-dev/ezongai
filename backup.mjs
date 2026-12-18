// 매일 한 번 대화와 사진을 암호로 잠가 내 구글 드라이브에 올린다.
// 권한은 drive.file 하나라서, 드라이브에 있는 다른 파일은 보거나 바꿀 수 없다.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { DatabaseSync } from 'node:sqlite';

const AUTH = process.env.GOOGLE_AUTH_URL || 'https://oauth2.googleapis.com';
const API = process.env.GOOGLE_API_URL || 'https://www.googleapis.com';
const FOLDER = '이종AI 백업';
const NAME = /^ijong-ai-[\d-]+\.db\.gz\.enc$/;
const KEEP = 14;
const CHUNK = 8 * 1024 * 1024; // 256KB의 배수
const HOUR = 3600e3;
const korea = (t) => new Date(t + 9 * HOUR).toISOString(); // 한국 시간으로 읽기 위한 값
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export class BackupError extends Error {}

// openssl로도 풀 수 있는 형식. 이 프로그램이 없어져도 암호만 알면 열린다.
// openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -md sha256 -in 파일 | gunzip > ezongai.db
async function lock(src, dst, pass) {
  const salt = crypto.randomBytes(8);
  const k = await new Promise((ok, no) => crypto.pbkdf2(pass, salt, 600000, 48, 'sha256', (e, r) => (e ? no(e) : ok(r))));
  const out = fs.createWriteStream(dst, { mode: 0o600 });
  out.write(Buffer.concat([Buffer.from('Salted__'), salt]));
  await pipeline(fs.createReadStream(src), zlib.createGzip(), crypto.createCipheriv('aes-256-cbc', k.subarray(0, 32), k.subarray(32)), out);
}

export function createBackup({ dir, onChange, onLog = () => {}, pollMs = 0 }) {
  const file = path.join(dir, 'backup.json');
  let s = {};
  try { s = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* 아직 연결 전 */ }
  let running = null;
  let waiting = 0; // 코드 로그인 순번. 새로 시작하면 앞의 기다림은 멈춘다
  const save = () => { fs.writeFileSync(file + '.tmp', JSON.stringify(s), { mode: 0o600 }); fs.renameSync(file + '.tmp', file); onChange(); };
  const form = async (p, body) => {
    const r = await fetch(AUTH + p, { method: 'POST', body: new URLSearchParams(body), signal: AbortSignal.timeout(30e3) });
    return { ok: r.ok, ...(await r.json().catch(() => ({}))) };
  };

  async function token() {
    const r = await form('/token', { client_id: s.id, client_secret: s.secret, refresh_token: s.refresh, grant_type: 'refresh_token' });
    if (r.ok && r.access_token) return r.access_token;
    if (r.error === 'invalid_grant') { delete s.refresh; throw new BackupError('구글 연결이 풀렸어요. 다시 연결해 주세요.'); }
    throw new BackupError('구글에 로그인하지 못했어요. 잠시 뒤 다시 해 볼게요.');
  }
  async function drive(t, url, opt = {}) {
    const r = await fetch(url.startsWith('http') ? url : API + url, { ...opt, headers: { Authorization: 'Bearer ' + t, ...opt.headers }, signal: AbortSignal.timeout(300e3) });
    if (r.ok || r.status === 308) return r;
    const e = await r.json().catch(() => ({}));
    const why = e.error?.errors?.[0]?.reason || '';
    if (/accessNotConfigured|SERVICE_DISABLED/.test(why + JSON.stringify(e.error?.details || ''))) throw new BackupError('구글 클라우드에서 Google Drive API를 켜 주세요.');
    if (why === 'storageQuotaExceeded') throw new BackupError('구글 드라이브 저장 공간이 꽉 찼어요.');
    throw new BackupError(`구글 드라이브에 올리지 못했어요. (${r.status}${why ? ' ' + why : ''})`);
  }
  const list = async (t, query, order) => (await (await drive(t, `/drive/v3/files?${new URLSearchParams({ q: query, fields: 'files(id,name,createdTime)', pageSize: '100', ...(order && { orderBy: order }) })}`)).json()).files;

  async function work() {
    const tmp = fs.mkdtempSync(path.join(dir, 'backup-'));
    try {
      const plain = path.join(tmp, 'a.db');
      const src = new DatabaseSync(path.join(dir, 'ezongai.db'), { readOnly: true });
      try { src.prepare('VACUUM INTO ?').run(plain); } finally { src.close(); }
      const copy = new DatabaseSync(plain);
      // 로그인 서명 키와 비서 앱의 열쇠는 백업에 넣지 않는다. 되살린 뒤에는 다시 로그인하고 연결한다.
      try { copy.exec("DELETE FROM kv WHERE k='secret' OR k LIKE 'box%'; VACUUM;"); } finally { copy.close(); }
      const enc = path.join(tmp, 'a.enc');
      await lock(plain, enc, s.pass);
      const size = fs.statSync(enc).size;
      const name = `ijong-ai-${korea(Date.now()).slice(0, 16).replace('T', '-').replace(':', '')}.db.gz.enc`;

      const t = await token();
      let folder = (await list(t, `name='${FOLDER}' and mimeType='application/vnd.google-apps.folder' and trashed=false`))[0]?.id;
      const json = { 'Content-Type': 'application/json; charset=UTF-8' };
      if (!folder) folder = (await (await drive(t, '/drive/v3/files', { method: 'POST', headers: json, body: JSON.stringify({ name: FOLDER, mimeType: 'application/vnd.google-apps.folder' }) })).json()).id;
      const start = await drive(t, '/upload/drive/v3/files?uploadType=resumable&fields=id,md5Checksum', { method: 'POST', headers: { ...json, 'X-Upload-Content-Length': String(size), 'X-Upload-Content-Type': 'application/octet-stream' }, body: JSON.stringify({ name, parents: [folder] }) });
      const to = start.headers.get('location');
      const md5 = crypto.createHash('md5');
      const fd = fs.openSync(enc, 'r');
      let done;
      try {
        for (let at = 0; at < size;) {
          const b = Buffer.alloc(Math.min(CHUNK, size - at));
          fs.readSync(fd, b, 0, b.length, at);
          const r = await drive(t, to, { method: 'PUT', headers: { 'Content-Range': `bytes ${at}-${at + b.length - 1}/${size}` }, body: b });
          const next = r.status === 308 ? Number(/-(\d+)$/.exec(r.headers.get('range') || '')?.[1] ?? -1) + 1 : at + b.length;
          if (next <= at) throw new BackupError('올리다가 끊겼어요. 잠시 뒤 다시 해 볼게요.');
          md5.update(b.subarray(0, next - at));
          at = next;
          if (r.status !== 308) done = await r.json();
        }
      } finally { fs.closeSync(fd); }
      if (!done?.id || done.md5Checksum !== md5.digest('hex')) throw new BackupError('올린 파일이 원본과 달라요. 잠시 뒤 다시 해 볼게요.');
      s.last = { ts: Date.now(), size, name };
      delete s.error;
      // 새 백업이 확인된 뒤에만, 이 앱이 만든 오래된 백업을 지운다.
      const old = (await list(t, `'${folder}' in parents and trashed=false`, 'createdTime desc')).filter((f) => NAME.test(f.name)).slice(KEEP);
      for (const f of old) await drive(t, `/drive/v3/files/${encodeURIComponent(f.id)}`, { method: 'DELETE' }).catch(() => {});
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }

  const b = {
    status: () => ({ connected: !!s.refresh, running: !!running, last: s.last, error: s.error, saved: !!s.id }),
    run() {
      if (!s.refresh) return Promise.reject(new BackupError('먼저 구글 드라이브를 연결해 주세요.'));
      running ||= (async () => {
        s.tried = Date.now();
        try { await work(); onLog({ ms: Date.now() - s.tried, what: '백업', detail: '구글 드라이브에 올림' }); } catch (e) {
          if (!(e instanceof BackupError)) console.error('백업 실패:', e.message);
          s.error = e instanceof BackupError ? e.message : '백업하지 못했어요. 잠시 뒤 다시 해 볼게요.';
          onLog({ ok: false, ms: Date.now() - s.tried, what: '백업', detail: e instanceof BackupError ? e.message : e.message || String(e) });
          throw new BackupError(s.error);
        } finally { running = null; save(); }
      })();
      onChange();
      return running;
    },
    // 로그인은 구글 페이지에서 끝난다. 이 앱은 일회용 코드만 보여 준다.
    async connect({ id, secret, pass }) {
      const r = await form('/device/code', { client_id: id, scope: 'https://www.googleapis.com/auth/drive.file' });
      if (!r.ok || !r.user_code) throw new BackupError(r.error === 'invalid_client' ? '클라이언트 ID가 맞지 않아요. 종류가 ‘TV 및 입력 제한 기기’인지도 확인해 주세요.' : '구글에서 코드를 받지 못했어요. 클라이언트 ID를 확인해 주세요.');
      const url = new URL(r.verification_url);
      if (url.protocol !== 'https:' || !/(^|\.)google\.com$/.test(url.hostname)) throw new BackupError('구글 주소가 이상해서 멈췄어요.');
      const turn = ++waiting;
      (async () => {
        const end = Date.now() + r.expires_in * 1000;
        let gap = pollMs || (r.interval || 5) * 1000;
        while (turn === waiting && Date.now() < end) {
          await sleep(gap);
          const x = await form('/token', { client_id: id, client_secret: secret, device_code: r.device_code, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' }).catch(() => ({ error: 'authorization_pending' }));
          if (turn !== waiting) return;
          if (x.ok && x.refresh_token) {
            s = { id, secret, pass, refresh: x.refresh_token, last: s.last };
            save();
            return b.run().catch(() => {});
          }
          if (x.error === 'slow_down') gap += 5000;
          else if (x.error !== 'authorization_pending') {
            s.error = x.error === 'access_denied' ? '구글에서 승인하지 않았어요.' : x.error === 'invalid_client' ? '클라이언트 보안 비밀번호가 맞지 않아요.' : '구글 연결에 실패했어요. 다시 해 주세요.';
            return save();
          }
        }
        if (turn === waiting) { s.error = '코드 시간이 지났어요. 다시 연결해 주세요.'; save(); }
      })().catch((e) => console.error('백업 연결 실패:', e.message));
      delete s.error;
      onChange();
      return { url: url.href, code: r.user_code };
    },
    async disconnect() {
      waiting++;
      await running?.catch(() => {});
      if (s.refresh) await form('/revoke', { token: s.refresh }).catch(() => {});
      s = {};
      fs.rmSync(file, { force: true });
      onChange();
    },
    // 한국 시간 새벽 4시가 지나면 하루 한 번. 실패하면 한 시간 뒤 다시 한다.
    tick(now = Date.now()) {
      const day = (t) => korea(t - 4 * HOUR).slice(0, 10);
      if (!s.refresh || running || (s.last && day(s.last.ts) === day(now)) || (s.error && now - (s.tried || 0) < HOUR)) return false;
      b.run().catch(() => {});
      return true;
    },
  };
  return b;
}
