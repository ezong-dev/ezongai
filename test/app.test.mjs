import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hideForAI, hideSecrets } from '../privacy.mjs';
import { fakeGoogle } from '../fixtures/fake-google.mjs';
import { testImage } from '../runner.mjs';
import { byRule, route } from '../router.mjs';

const root = path.join(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ez-test-'));
const U = 'http://127.0.0.1:4777';
const log = path.join(tmp, 'log');
const mode = path.join(tmp, 'mode');
let srv;
let google;
let cookie = '';
const call = async (method, p, body) => {
  const r = await fetch(U + '/api' + p, { method, headers: { Cookie: cookie, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) });
  return { code: r.status, cookie: r.headers.get('set-cookie'), body: await r.json() };
};
const msgs = async () => (await call('GET', '/rooms/main/messages')).body.list;
const until = async (fn, ms = 6000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 60)); } assert.fail('시간 초과'); };
const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse) : []);

before(async () => {
  google = await fakeGoogle();
  srv = spawn(process.execPath, ['--no-warnings', 'server.mjs'], { cwd: root, stdio: 'inherit', env: { ...process.env, HOME: tmp, PORT: 4777, DATA_DIR: path.join(tmp, 'data'), APP_PASSWORD: 'test-password', AGY_PATH: path.join(root, 'fixtures/fake-agy.mjs'), CLAUDE_PATH: '/none', CODEX_PATH: path.join(root, 'fixtures/fake-codex.mjs'), GOOGLE_AUTH_URL: google.url, GOOGLE_API_URL: google.url, BACKUP_POLL_MS: 40, FAKE_LOG: log, FAKE_MODE: mode } });
  await until(() => fetch(U + '/healthz').then((r) => r.ok, () => false));
});
after(() => { srv.kill(); google.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('민감한 정보를 가린다', () => {
  for (const x of ['900101-1234567', '카드 4111-1111-1111-1111', 'sk-ant-abcdefabcdef123456', '비밀번호는 abcd1234!', '010-1234-5678']) assert.ok(hideForAI(x).found.length, x);
  for (const x of ['비밀번호는 어떻게 바꿔?', '1797406840144', '주문번호 1234567812345678', '예산 1500000원']) assert.equal(hideForAI(x).text, x);
  assert.equal(hideSecrets('010-1234-5678').found.length, 0);
});
test('로그인해야 쓸 수 있다', async () => {
  for (const p of ['/state', '/events', '/rooms/main/messages']) assert.equal((await call('GET', p)).code, 401);
  assert.equal((await call('POST', '/login', { password: 'wrong' })).code, 403);
  const r = await call('POST', '/login', { password: 'test-password' });
  assert.equal(r.code, 200);
  cookie = r.cookie.split(';')[0];
  assert.equal((await call('GET', '/state')).code, 200);
});
test('로그인 전이거나 파일이 읽히는 AI는 추가되지 않는다', async () => {
  fs.writeFileSync(mode, 'logout');
  assert.equal((await call('POST', '/providers/gemini/check', {})).body.login, true);
  fs.writeFileSync(mode, 'leak');
  assert.match((await call('POST', '/providers/gemini/check', {})).body.error, /읽을 수 있는 상태/);
  assert.equal((await call('POST', '/friends', { provider: 'gemini', room: 'main' })).code, 409);
  assert.match((await call('POST', '/providers/claude/check', {})).body.error, /공식 프로그램이 없어요/);
  // 로그인이 안 된 채 신호만 오면 친구가 되지 않는다
  fs.writeFileSync(mode, 'logout');
  fs.writeFileSync(path.join(tmp, 'data/connect-gemini'), '');
  const gem = async () => { const s = (await call('GET', '/state')).body; return { ...s.catalog.find((c) => c.id === 'gemini'), friend: s.bots.some((b) => b.id === 'gemini') }; };
  await until(async () => (await gem()).error === '아직 로그인되지 않았어요.');
  assert.equal((await gem()).friend, false);
  fs.rmSync(mode);
  // 로그인을 마치면 저절로 확인하고 방에 들어온다
  fs.writeFileSync(path.join(tmp, 'data/connect-gemini'), '');
  await until(async () => (await gem()).friend);
  assert.ok((await call('GET', '/state')).body.rooms[0].bots.includes('gemini'));
  // 연결을 해제하면 로그아웃하고 방에서 나간다
  assert.equal((await call('POST', '/providers/gemini/disconnect', {})).code, 200);
  assert.equal((await gem()).friend, false);
  assert.equal((await gem()).ready, false);
  assert.equal((await call('POST', '/providers/gemini/check', {})).body.login, true);
  fs.rmSync(mode);
});
test('확인되면 친구로 추가되고 부르면 답한다', async () => {
  assert.equal((await call('POST', '/providers/gemini/check', {})).body.ok, true);
  assert.equal((await call('POST', '/friends', { provider: 'gemini', room: 'main' })).code, 200);
  await call('POST', '/friends', { provider: 'pickle', room: 'main' });
  await call('POST', '/rooms/main/messages', { text: '@제미나이 정리해줘 @피클 예약해줘 010-1234-5678 비번: qwer1234' });
  const list = await until(async () => { const l = await msgs(); return l.some((m) => m.status === 'waiting') && l; });
  const g = list.find((m) => m.author === 'gemini');
  assert.equal(g.status, 'done');
  assert.match(g.text, /제미나이의 답/);
  const c = calls().at(-1);
  assert.ok(!/5678|qwer1234/.test(c.m));
  assert.ok(c.m.includes('전화번호 가림'));
  assert.equal(c.files, 0);
  assert.equal(c.leaked, false);
  assert.ok(c.deny.includes('read_file(*)'));
  assert.ok(!JSON.stringify(list).includes('qwer1234'));
  const w = list.find((m) => m.status === 'waiting');
  await call('POST', `/messages/${w.id}/answer`, { text: '7시에 예약했어요' });
  await call('POST', '/rooms/main/messages', { text: '@제미나이 피클이 뭐래?' });
  await until(() => calls().at(-1).m.includes('[피클] 7시에 예약했어요'));
});
test('메모 설정이면 답하지 않고, 중지할 수 있다', async () => {
  await call('PATCH', '/rooms/main', { lead: '' });
  await until(async () => (await msgs()).every((m) => m.status !== 'streaming'));
  const n = calls().length;
  await call('POST', '/rooms/main/messages', { text: '메모 me@gemini.com' });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(calls().length, n);
  await call('POST', '/rooms/main/messages', { text: '@제미나이 천천히' });
  const s = await until(async () => (await msgs()).find((m) => m.status === 'streaming' && m.text));
  await call('POST', `/messages/${s.id}/stop`, {});
  await until(async () => (await msgs()).find((m) => m.id === s.id)?.status === 'stopped', 2000);
  await until(() => !fs.readdirSync(os.tmpdir()).some((f) => /^ezongai-/.test(f)), 3000);
});
test('이름을 안 부르면 알아서 맡긴다', async () => {
  await call('PATCH', '/rooms/main', { lead: 'auto' });
  const n = calls().length;
  await call('POST', '/rooms/main/messages', { text: '오늘 뭐 먹지' });
  await until(() => calls().length === n + 1);
  const a = await until(async () => { const m = (await msgs()).at(-1); return m.status === 'done' && m; });
  assert.equal(a.meta.why, '생활');
  await call('POST', '/rooms/main/messages', { text: '토요일 7시 식당 예약해줘' });
  const w = await until(async () => { const m = (await msgs()).at(-1); return m.kind === 'bot' && m.id > a.id && m.status === 'done' && m; });
  assert.equal(w.author, 'gemini'); // 비서는 이름을 부를 때만
  assert.match(calls().at(-1).m, /@피클/);
});
test('누가 맡을지 고르는 기준', async () => {
  const all = ['gemini', 'claude', 'gpt', 'muse', 'pickle'];
  const cases = { '이 에러 왜 나?': 'claude', '파이썬 함수 짜줘': 'claude', '식당 예약 시스템 코드 짜줘': 'claude', '비 오는 날 갈 만한 데 추천해줘': 'gemini', '치과에 전화해줘': 'gemini', '식당 예약하는 법 알려줘': 'gemini', '내일 3시 회의 일정 등록해줘': 'gemini' };
  for (const [t, id] of Object.entries(cases)) assert.equal(byRule(t, all).id, id, t);
  assert.equal(byRule('이 에러 왜 나?', ['gemini']).id, 'gemini');
  let asked = 0;
  const judge = (a) => async () => { asked++; return a; };
  const say = (text) => [{ who: '사용자', text }];
  assert.deepEqual(await route(say('내일 회의 좀 챙겨줘'), all, judge('life muse')), { id: 'gemini', kind: 'life' });
  assert.equal(await route(say('안녕'), ['muse', 'pickle'], judge('life muse')), null);
  assert.equal((await route(say('에러 고쳐줘'), all, judge('life gemini'))).id, 'claude');
  assert.equal(asked, 1);
  assert.equal((await route(say('안녕'), all, judge('모르겠어요'))).id, 'gemini');
  assert.equal((await route(say('안녕'), ['gemini', 'claude'], judge('sec pickle'))).id, 'gemini');
  assert.equal((await route(say('안녕'), all, async () => { throw new Error(); })).id, 'gemini');
});
test('챗GPT는 일회용 코드로 로그인하면 저절로 들어와 답한다', async () => {
  assert.equal((await call('POST', '/providers/gpt/check', {})).body.login, true);
  const r = (await call('POST', '/providers/gpt/login', {})).body;
  assert.deepEqual(r, { url: 'https://auth.openai.com/codex/device', code: 'ABCD-EF123' });
  await until(async () => (await call('GET', '/state')).body.bots.some((b) => b.id === 'gpt'));
  await call('POST', '/rooms/main/messages', { text: '@챗GPT 안녕' });
  await until(async () => (await msgs()).some((m) => m.author === 'gpt' && m.text === '챗GPT의 답'));
});
test('우편함: 열쇠가 있는 앱만 자기 요청을 가져가고 답한다', async () => {
  const box = async (method, p, t, body) => { const x = await fetch(U + '/api/box' + p, { method, headers: { Authorization: 'Bearer ' + t, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) }); return { code: x.status, body: await x.json() }; };
  const { token } = (await call('POST', '/providers/muse/box', {})).body;
  const other = (await call('POST', '/providers/pickle/box', {})).body.token;
  await call('POST', '/rooms/main/messages', { text: '@뮤즈 내일 일정 알려줘' });
  const m = await until(async () => (await box('GET', '', token)).body.messages.find((x) => x.text === '내일 일정 알려줘'));
  assert.ok((await msgs()).find((x) => x.id === m.id).meta.taken);
  assert.equal((await box('GET', '', 'wrong')).code, 401);
  assert.equal((await box('GET', '', '')).code, 401);
  assert.ok(!(await box('GET', '', other)).body.messages.some((x) => x.id === m.id));
  assert.equal((await box('POST', '/reply', other, { id: m.id, text: 'x' })).code, 404);
  assert.equal((await box('POST', '/reply', token, { id: m.id, text: '내일은 10시 회의가 있어요' })).code, 200);
  assert.equal((await box('POST', '/reply', token, { id: m.id, text: '또' })).code, 409);
  assert.equal((await msgs()).find((x) => x.id === m.id).text, '내일은 10시 회의가 있어요');
  assert.equal((await fetch(U + '/api/state', { headers: { Authorization: 'Bearer ' + token } })).status, 401);
  await call('DELETE', '/providers/muse/box');
  assert.equal((await box('GET', '', token)).code, 401);
});
test('@모두에는 뮤즈와 피클이 답하지 않는다', async () => {
  const last = (await msgs()).at(-1).id;
  const bots = (await call('GET', '/state')).body.rooms.find((r) => r.id === 'main').bots;
  assert.ok(bots.includes('pickle') && bots.includes('muse') && bots.includes('gemini'));
  await call('POST', '/rooms/main/messages', { text: '@모두 안녕' });
  const got = () => msgs().then((l) => l.filter((m) => m.id > last && m.kind === 'bot'));
  await until(async () => { const l = await got(); return l.length >= 2 && l.every((m) => m.status === 'done'); });
  assert.deepEqual((await got()).map((m) => m.author).sort(), ['gemini', 'gpt']);
  await call('PATCH', '/rooms/main', { bots: ['muse', 'pickle'] });
  await call('POST', '/rooms/main/messages', { text: '@모두 안녕' });
  await until(async () => (await msgs()).some((m) => m.text === '뮤즈와 피클은 이름을 불러야 답해요.'));
  assert.equal((await got()).length, 2);
  await call('PATCH', '/rooms/main', { bots });
});
test('답장은 이름을 안 써도 그 말을 한 AI에게 간다', async () => {
  const send = (text, reply) => call('POST', '/rooms/main/messages', { text, reply });
  const after = async (id) => (await msgs()).filter((m) => m.id > id && m.kind === 'bot');
  const gpt = (await msgs()).findLast((m) => m.author === 'gpt' && m.status === 'done');
  const a = (await send('그건 왜 그래?', gpt.id)).body;
  assert.equal(a.meta.reply.author, 'gpt');
  await until(async () => { const l = await after(a.id); return l.length === 1 && l[0].author === 'gpt' && l[0].status === 'done'; });
  // 다른 이름을 부르면 그 AI에게, 무엇에 대한 말인지와 함께 간다
  const b = (await send('@제미나이 이거 맞아?', gpt.id)).body;
  await until(async () => { const l = await after(b.id); return l.length === 1 && l[0].author === 'gemini' && l[0].status === 'done'; });
  assert.match(calls().at(-1).m, /\[나, 챗GPT의 말 "챗GPT의 답"에 답장\] @제미나이 이거 맞아\?/);
  // 비서에게 답장하면 원문이 요청에 들어간다
  const muse = (await msgs()).find((m) => m.author === 'muse' && m.status === 'done');
  const c = (await send('그럼 11시로 바꿔줘', muse.id)).body;
  const w = await until(async () => (await after(c.id)).find((m) => m.author === 'muse'));
  assert.match(w.meta.request, /^그럼 11시로 바꿔줘[\s\S]*답장이야:[\s\S]*10시 회의/);
  assert.equal((await send('x', c.id)).code, 400);
  assert.equal((await send('x', 999999)).code, 400);
});
test('사진: 올린 사진만 부른 AI와 비서에게 전달된다', async () => {
  const png = testImage().data;
  const up = async (body, type = 'image/png') => { const r = await fetch(U + '/api/files', { method: 'POST', headers: { cookie, 'Content-Type': type }, body }); return { code: r.status, body: await r.json() }; };
  assert.equal((await up('<svg onload=alert(1)>', 'image/svg+xml')).code, 415);
  assert.equal((await up(png, 'text/plain')).code, 415);
  assert.equal((await fetch(U + '/api/files', { method: 'POST', headers: { 'Content-Type': 'image/png' }, body: png })).status, 401);
  const id = (await up(png)).body.id;
  const m = (await call('POST', '/rooms/main/messages', { text: '@제미나이 이거 뭐야?', files: [id] })).body;
  assert.deepEqual(m.meta.files, [id]);
  await until(async () => (await msgs()).some((x) => x.id > m.id && x.author === 'gemini' && x.status === 'done'));
  const c = calls().at(-1);
  assert.deepEqual(c.photos, [png.length]);
  assert.ok(!c.deny.includes('read_file(*)') && c.deny.includes('command(*)'));
  assert.match(c.m, /\[나, 사진 1 첨부\] @제미나이 이거 뭐야\?/);
  const got = await fetch(`${U}/api/files/${id}`, { headers: { cookie } });
  assert.equal(got.headers.get('content-type'), 'image/png');
  assert.equal((await fetch(`${U}/api/files/${id}`)).status, 401);
  assert.equal((await call('POST', '/rooms/main/messages', { text: 'x', files: [id] })).code, 400); // 이미 보낸 사진
  // 사진용 설정에서 다른 파일이 읽히면 (답에 안 써도) 사진을 주지 않는다
  const recheck = async (want) => { fs.writeFileSync(path.join(tmp, 'data/connect-gemini'), ''); await until(async () => { const c = (await call('GET', '/state')).body.catalog.find((x) => x.id === 'gemini'); return c.ready && c.photos === want; }); };
  fs.writeFileSync(mode, 'photoleak');
  await recheck(false);
  const id3 = (await up(png)).body.id;
  await call('POST', '/rooms/main/messages', { text: '@제미나이 이건?', files: [id3] });
  const blind = await until(async () => { const x = (await msgs()).at(-1); return x.author === 'gemini' && x.status === 'done' && x; });
  assert.match(blind.meta.note, /사진을 볼 수 없어서/);
  assert.deepEqual(calls().at(-1).photos, []);
  fs.rmSync(mode);
  await recheck(true);
  // 비서는 자기가 맡은 요청의 사진만 열쇠로 받는다
  const key = (await call('POST', '/providers/muse/box', {})).body.token;
  const other = (await call('POST', '/providers/pickle/box', {})).body.token;
  const id2 = (await up(png)).body.id;
  await call('POST', '/rooms/main/messages', { text: '@뮤즈', files: [id2] });
  const H = (t) => ({ headers: { Authorization: 'Bearer ' + t } });
  const box = await until(async () => (await (await fetch(U + '/api/box', H(key))).json()).messages.find((x) => x.images));
  assert.equal((await fetch(box.images[0], H(key))).status, 200);
  assert.equal((await fetch(box.images[0], H(other))).status, 404);
  assert.equal((await fetch(`${U}/api/box/files/${id}`, H(key))).status, 404);
});
test('새 대화: 제목은 첫 말로 정해지고, 다른 대화의 내용은 섞이지 않는다', async () => {
  const state = async () => (await call('GET', '/state')).body;
  const id = (await call('POST', '/rooms', {})).body.id;
  assert.equal((await call('POST', '/rooms', {})).body.id, id); // 빈 새 대화는 또 만들지 않는다
  let s = await state();
  assert.equal(s.rooms[0].id, id);
  assert.deepEqual(s.rooms[0].bots.toSorted(), s.bots.map((b) => b.id).toSorted());
  const m = (await call('POST', `/rooms/${id}/messages`, { text: '@제미나이 제주도 2박 3일 여행 일정을 아주 자세하게 짜줘 부탁해' })).body;
  await until(async () => (await call('GET', `/rooms/${id}/messages`)).body.list.some((x) => x.id > m.id && x.status === 'done'));
  assert.equal((await state()).rooms[0].name, '제주도 2박 3일 여행 일정을 아주 자세하게 짜줘…');
  assert.doesNotMatch(calls().at(-1).m, /이거 뭐야/);
  await call('POST', '/rooms/main/messages', { text: '@제미나이 다시' });
  assert.equal((await state()).rooms[0].id, 'main'); // 최근에 말한 대화가 위로
  await call('DELETE', `/rooms/${id}`);
  assert.ok(!(await state()).rooms.some((r) => r.id === id));
});
test('구글 드라이브 백업: 암호로 잠근 파일만 올리고, 풀면 대화가 그대로다', async () => {
  const st = async () => (await call('GET', '/state')).body.backup;
  const good = { id: 'abc-1.apps.googleusercontent.com', secret: 'GOCSPX-secret12345', pass: 'my-backup-pass' };
  assert.equal((await call('POST', '/backup/connect', { ...good, id: 'x' })).code, 400);
  assert.equal((await call('POST', '/backup/connect', { ...good, pass: 'short' })).code, 400);
  assert.equal((await call('POST', '/backup/run', {})).code, 502);
  assert.deepEqual((await call('POST', '/backup/connect', good)).body, { url: 'https://www.google.com/device', code: 'ABCD-EFGH' });
  await until(async () => (await st()).last);
  const up = google.files.find((f) => f.name.startsWith('ijong-ai-'));
  assert.equal(google.scope, 'https://www.googleapis.com/auth/drive.file');
  assert.ok(up.data.subarray(0, 8).equals(Buffer.from('Salted__')) && !up.data.includes('제미나이'));
  // 이 앱 없이 openssl만으로도 풀린다
  const f = path.join(tmp, 'x.enc');
  fs.writeFileSync(f, up.data);
  const un = (pw) => spawnSync('bash', ['-c', 'set -o pipefail; openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -md sha256 -in "$0" -pass env:PW | gunzip > "$0.db"', f], { env: { ...process.env, PW: pw } }).status;
  assert.notEqual(un('wrong-password'), 0);
  assert.equal(un(good.pass), 0);
  const d = new DatabaseSync(f + '.db');
  assert.ok(d.prepare('SELECT count(*) n FROM messages').get().n > 10);
  assert.ok(d.prepare('SELECT count(*) n FROM files').get().n > 0);
  assert.equal(d.prepare("SELECT count(*) n FROM kv WHERE k='secret' OR k LIKE 'box%'").get().n, 0);
  d.close();
  assert.equal(fs.statSync(path.join(tmp, 'data/backup.json')).mode & 0o777, 0o600);
  assert.ok(!JSON.stringify((await call('GET', '/state')).body).includes('secret12345'));
  // 오래된 것은 이 앱의 백업만 지운다. 올리기에 실패하면 아무것도 지우지 않는다
  for (let i = 0; i < 16; i++) google.files.push({ id: 'old' + i, name: `ijong-ai-2026-01-${String(i + 10)}-0400.db.gz.enc`, parents: up.parents, at: i });
  google.files.push({ id: 'mine', name: '내 문서', parents: up.parents, at: 0 });
  google.broken = true;
  assert.equal((await call('POST', '/backup/run', {})).code, 502);
  assert.match((await st()).error, /원본과 달라요/);
  assert.ok(google.files.some((x) => x.id === 'old0'));
  google.broken = false;
  assert.equal((await call('POST', '/backup/run', {})).code, 200);
  assert.equal((await st()).error, undefined);
  assert.equal(google.files.filter((x) => x.name.startsWith('ijong-ai-')).length, 14);
  assert.ok(google.files.some((x) => x.id === 'mine'));
  google.revoked = true;
  assert.match((await call('POST', '/backup/run', {})).body.error, /연결이 풀렸어요/);
  assert.equal((await st()).connected, false);
  await call('DELETE', '/backup');
  assert.ok(!fs.existsSync(path.join(tmp, 'data/backup.json')));
  assert.deepEqual(fs.readdirSync(path.join(tmp, 'data')).filter((x) => x.startsWith('backup')), []);
});
test('서버 파일은 밖에서 열 수 없다', async () => {
  for (const p of ['/server.mjs', '/%2e%2e/server.mjs', '/..%2fpackage.json']) assert.equal((await fetch(U + p)).status, 404);
});
