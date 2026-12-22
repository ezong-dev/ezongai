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
  srv = spawn(process.execPath, ['--no-warnings', 'server.mjs'], { cwd: root, stdio: 'inherit', env: { ...process.env, HOME: tmp, PORT: 4777, DATA_DIR: path.join(tmp, 'data'), APP_PASSWORD: 'test-password', AGY_PATH: path.join(root, 'fixtures/fake-agy.mjs'), CLAUDE_PATH: '/none', CODEX_PATH: path.join(root, 'fixtures/fake-codex.mjs'), GOOGLE_AUTH_URL: google.url, GOOGLE_API_URL: google.url, GOOGLE_SHEETS_URL: google.url, GOOGLE_SLIDES_URL: google.url, GOOGLE_DOCS_URL: google.url, BACKUP_POLL_MS: 40, PUSH_TEST_URL: 'http://127.0.0.1:4791/', PUSH_WAIT_MS: 150, REPORT_WAIT_MS: '300,300', REPORT_TICK_MS: 100, FAKE_LOG: log, FAKE_MODE: mode } });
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
  const m = await until(async () => (await box('GET', '', token)).body.messages.find((x) => x.text.startsWith('내일 일정 알려줘\n\n최근 대화 (참고):\n') && x.reportNote && x.text.includes('같은 id로 /api/box/reply에 결과를')));
  assert.ok((await msgs()).find((x) => x.id === m.id).meta.taken);
  assert.equal((await box('GET', '', 'wrong')).code, 401);
  assert.equal((await box('GET', '', '')).code, 401);
  assert.ok(!(await box('GET', '', other)).body.messages.some((x) => x.id === m.id));
  assert.equal((await box('POST', '/reply', other, { id: m.id, text: 'x' })).code, 404);
  assert.equal((await box('POST', '/reply', token, { id: m.id, text: '내일은 10시 회의가 있어요' })).code, 200);
  assert.equal((await msgs()).find((x) => x.id === m.id).text, '내일은 10시 회의가 있어요');
  // 나중에 같은 id로 다시 보내면 결과 보고로 새로 올라간다. 한 번만.
  const rep = await box('POST', '/reply', token, { id: m.id, text: '전화해 보니 회의가 11시로 바뀌었대요' });
  assert.equal(rep.code, 200);
  const rm = (await msgs()).find((x) => x.id === rep.body.report);
  assert.deepEqual([rm.author, rm.text, rm.meta.via, rm.meta.report], ['muse', '전화해 보니 회의가 11시로 바뀌었대요', '나중에 결과 보고', m.id]);
  assert.equal((await box('POST', '/reply', token, { id: rm.id, text: '또' })).code, 409);
  // "전화해 볼게요"만 답하고 소식이 없으면 결과를 물어보고, 결과가 오면 그만 묻는다
  await call('POST', '/rooms/main/messages', { text: '@뮤즈 식당에 전화해서 예약해 줘' });
  const q1 = await until(async () => (await box('GET', '', token)).body.messages.find((x) => x.text.startsWith('식당에 전화해서')));
  await box('POST', '/reply', token, { id: q1.id, text: '네, 전화해 볼게요.' });
  const c1 = await until(async () => (await box('GET', '', token)).body.messages.find((x) => x.text.startsWith('[결과 확인]')));
  assert.match(c1.text, /네가 한 답: 네, 전화해 볼게요\./);
  await box('POST', '/reply', token, { id: c1.id, text: '아직 진행 중' });
  const c2 = await until(async () => (await box('GET', '', token)).body.messages.find((x) => x.text.startsWith('[결과 확인]') && x.id !== c1.id));
  await box('POST', '/reply', token, { id: c2.id, text: '7시로 예약했어요' });
  await new Promise((r) => setTimeout(r, 800));
  assert.equal((await box('GET', '', token)).body.messages.length, 0);
  assert.ok(!(await msgs()).find((x) => x.id === q1.id).meta.awaitReport);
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
test('"@모두 … #피클 전화해 줘": AI들이 먼저 답하고, 그 답을 들고 피클이 이어서 한다', async () => {
  const plain = (await call('POST', '/rooms/main/messages', { text: '@모두 그냥 피클 얘기' })).body; // #이 없으면 피클을 부르지 않는다
  await until(async () => (await msgs()).filter((m) => m.id > plain.id && m.kind === 'bot' && m.status === 'done').length === 2);
  assert.ok(!(await msgs()).some((m) => m.id > plain.id && m.author === 'pickle'));
  const last = (await msgs()).at(-1).id;
  await call('POST', '/rooms/main/messages', { text: '@모두 내일 안반데기 입산통제 확인해 봐 그리고 담당자 전화는 #피클 해 줘' });
  const got = () => msgs().then((l) => l.filter((m) => m.id > last && m.kind === 'bot'));
  const p = await until(async () => (await got()).find((m) => m.author === 'pickle'));
  const l = await got();
  assert.deepEqual(l.filter((m) => m.author !== 'pickle').map((m) => m.author).sort(), ['gemini', 'gpt']);
  assert.ok(l.filter((m) => m.author !== 'pickle').every((m) => m.status === 'done' && m.id < p.id)); // 다른 AI가 다 답한 뒤
  assert.match(p.meta.request, /참고:\n\[제미나이\]/);
  assert.ok(!(await got()).some((m) => m.author === 'muse'));
  assert.equal((await got()).filter((m) => m.author === 'pickle').length, 1);
  // 답장으로 "다시 피클한테 부탁해봐"라고 해도 통한다
  const g = (await got()).find((m) => m.author === 'gemini');
  const r = (await call('POST', '/rooms/main/messages', { text: '다시 피클한테 부탁해봐', reply: g.id })).body;
  const p2 = await until(async () => (await msgs()).find((m) => m.id > r.id && m.author === 'pickle'));
  assert.ok((await msgs()).some((m) => m.id > r.id && m.id < p2.id && m.author === 'gemini' && m.status === 'done'));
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
  const cat = async () => (await call('GET', '/state')).body.catalog.find((c) => c.id === 'gemini');
  assert.equal((await cat()).docs, false); // 다른 파일이 읽히면 문서도 파일로 주지 않는다
  fs.rmSync(mode);
  await recheck(true);
  assert.equal((await cat()).docs, true);
  // 사용 한도에 걸리면 연결은 그대로 두고, 언제 풀리는지 알려 준다
  fs.writeFileSync(mode, 'quota');
  fs.writeFileSync(path.join(tmp, 'data/connect-gemini'), '');
  await until(async () => (await cat()).quota);
  assert.equal((await cat()).ready, true);
  assert.match((await cat()).quota, /제미나이 사용 한도를 다 썼어요\. 연결은 그대로예요\. \d+\/\d+\(.\) \d\d:\d\d쯤 다시 쓸 수 있어요\./);
  const before = calls().length;
  const q1 = (await call('POST', '/rooms/main/messages', { text: '@제미나이 안녕' })).body;
  const err = await until(async () => (await msgs()).find((m) => m.id > q1.id && m.status === 'error'));
  assert.match(err.meta.error, /한도를 다 썼어요/);
  assert.equal(calls().length, before); // 한도가 풀릴 때까지 다시 부르지 않는다
  fs.rmSync(mode);
  const c2 = await call('POST', '/providers/gemini/check', {});
  assert.equal(c2.body.ok, true);
  assert.equal((await cat()).quota, undefined);
  // 제미나이도 클로드처럼 모델과 생각 깊이를 고른다
  const ask = async (text) => { const x = (await call('POST', '/rooms/main/messages', { text })).body; await until(async () => (await msgs()).some((m) => m.id > x.id && m.status === 'done')); return calls().at(-1).model; };
  assert.equal(await ask('@제미나이 기본은?'), 'gemini-4-neon-medium');
  assert.equal((await call('PATCH', '/friends/gemini', { model: 'gemini-9' })).code, 400);
  assert.equal((await call('PATCH', '/friends/gemini', { model: 'gemini-4-hydrogen-low' })).code, 200);
  assert.equal(await ask('@제미나이 가볍게'), 'gemini-4-hydrogen-low');
  await call('PATCH', '/friends/gemini', { model: 'gemini-4-neon-medium' });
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
test('이름 뒤에 "한테"가 붙으면 부탁할 상대일 뿐, 받는 사람이 아니다', async () => {
  const send = (text, reply) => call('POST', '/rooms/main/messages', { text, reply });
  const after = async (id) => (await msgs()).filter((m) => m.id > id && m.kind === 'bot');
  const muse = (await msgs()).findLast((m) => m.author === 'muse' && m.status === 'done');
  const a = (await send('@제미나이 한테 물어봐서 알려줘', muse.id)).body;
  const w = await until(async () => (await after(a.id)).find((m) => m.author === 'muse'));
  assert.equal((await after(a.id)).length, 1);
  assert.match(w.meta.request, /\(단톡방 안내\)[\s\S]*\[부탁 @이름\][\s\S]*부를 수 있는 AI: 제미나이, 피클, 챗GPT\./);
  // 뮤즈가 부탁하면 제미나이가 답하고, 그 답이 다시 뮤즈에게 간다
  await call('POST', `/messages/${w.id}/answer`, { text: '알아볼게요.\n[부탁 @제미나이] 23일에 뭐 있는지 알려줘' });
  const g = await until(async () => (await after(w.id)).find((m) => m.author === 'gemini' && m.status === 'done'));
  assert.equal(g.meta.via, '뮤즈의 부탁');
  assert.match(calls().at(-1).m, /뮤즈이\(가\) "\[부탁 @제미나이\]" 줄로 너에게 부탁한 내용/);
  const back = await until(async () => (await after(g.id)).find((m) => m.author === 'muse'));
  assert.equal(back.status, 'waiting');
  assert.equal(back.meta.via, '제미나이의 답을 받아서');
  assert.match(back.meta.request, /^제미나이에게 부탁한 것의 답이 왔어요[\s\S]*\[제미나이의 답\] 제미나이의 답이에요[\s\S]*\[처음 요청\] @제미나이 한테/);
  await call('POST', `/messages/${back.id}/answer`, { text: '23일은 비어 있어요.' });
  // 답장에서 이름이 말 중간에 나오면 답장 상대가 받는다
  const d = (await send('비행 일정 궁금하면 @클로드 얘나 @제미나이 얘한테 물어봐', back.id)).body;
  const w2 = await until(async () => (await after(d.id)).find((m) => m.author === 'muse'));
  assert.equal((await after(d.id)).length, 1);
  assert.match(w2.meta.request, /부를 수 있는 AI: 제미나이, 피클, 챗GPT\./);
  await call('POST', `/messages/${w2.id}/answer`, { text: '알겠어요.' });
  // 조사 없이 부르면 그 AI가 직접 답한다
  const b = (await send('@제미나이를 불러서 확인해 줘')).body;
  await until(async () => (await after(b.id)).some((m) => m.status === 'done'));
  assert.ok(!(await after(b.id)).some((m) => m.author === 'muse'));
});
test('AI끼리 부탁: 챗GPT가 제미나이에게 물어 받은 답으로 마무리하고, 너무 길어지면 멈춘다', async () => {
  const says = path.join(tmp, 'gpt-says');
  fs.writeFileSync(says, '확인해 볼게요.\n[부탁 @제미나이] 23일 일정 알려줘');
  const after = async (id) => (await msgs()).filter((m) => m.id > id && m.kind === 'bot' && m.meta.via !== '결과 확인'); // 앞 시험의 결과 확인 요청은 빼고
  const a = (await call('POST', '/rooms/main/messages', { text: '@챗GPT 다음 주 일정 정리해줘' })).body;
  await until(async () => (await after(a.id)).filter((m) => m.status === 'done').length === 3);
  const l = await after(a.id);
  assert.deepEqual(l.map((m) => [m.author, m.meta.via || '']), [['gpt', ''], ['gemini', '챗GPT의 부탁'], ['gpt', '제미나이의 답을 받아서']]);
  assert.equal(l[2].text, '마무리했어요');
  const log = fs.readFileSync(path.join(tmp, 'gpt-log'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.match(log.at(-2).system, /부를 수 있는 AI: 제미나이, 피클, 뮤즈\./); // 비서에게도 언제든 부탁할 수 있다
  assert.match(log.at(-2).system, /주인에게 떠넘기지 말고[\s\S]*비서를 부를 수 없다고 말하지 마라/);
  assert.match(log.at(-1).prompt, /제미나이에게 부탁했고, 위 대화의 마지막에 그 답이 왔다/);
  fs.writeFileSync(path.join(tmp, 'gpt-always'), '');
  const b = (await call('POST', '/rooms/main/messages', { text: '@챗GPT 계속 물어봐' })).body;
  await until(async () => (await msgs()).some((m) => m.id > b.id && m.text.startsWith('AI끼리 주고받기가 길어져서')), 15000);
  assert.equal((await after(b.id)).filter((m) => m.author === 'gemini').length, 6);
  fs.writeFileSync(says, '[부탁 @피클] 전화해 줘');
  fs.rmSync(path.join(tmp, 'gpt-always'));
  const c = (await call('POST', '/rooms/main/messages', { text: '@챗GPT 예약해 줘' })).body;
  // 이름을 안 불러도 AI가 비서에게 넘길 수 있다
  const cp = await until(async () => (await after(c.id)).find((m) => m.author === 'pickle'));
  assert.match(cp.meta.request, /^\[챗GPT의 부탁\] 전화해 줘/);
  // "#피클": AI가 피클에게 부탁할 수 있고, 정리한 내용이 같이 간다. 피클에게는 한 번만 간다.
  fs.writeFileSync(says, '정리했어요: 산림과 033-000-0000\n[부탁 @피클] 담당자에게 전화해 줘');
  const d = (await call('POST', '/rooms/main/messages', { text: '@챗GPT 네가 종합해서 #피클 시켜' })).body;
  const p = await until(async () => (await after(d.id)).find((m) => m.author === 'pickle'));
  assert.match(p.meta.request, /참고:\n\[챗GPT\] 정리했어요: 산림과 033-000-0000/);
  assert.match(fs.readFileSync(path.join(tmp, 'gpt-log'), 'utf8').trim().split('\n').map(JSON.parse).at(-1).system, /#피클\(으\)로 다음 차례를 정해 두었다/);
  await new Promise((r) => setTimeout(r, 500));
  assert.equal((await after(d.id)).filter((m) => m.author === 'pickle').length, 1);
  fs.rmSync(says);
});
test('구글 캘린더: 승인하고 돌아오면 연결되고, AI가 제안한 일정은 확인을 눌러야 들어간다', async () => {
  google.revoked = false;
  const st = async () => (await call('GET', '/state')).body.calendar;
  assert.equal((await call('POST', '/calendar/connect', { id: 'x', secret: 'GOCSPX-cal12345' })).code, 400);
  const start = async (secret = 'GOCSPX-cal12345') => new URL((await call('POST', '/calendar/connect', { id: 'web-1.apps.googleusercontent.com', secret })).body.url);
  const back = (u, extra = '') => fetch(`${U}/api/calendar/callback?state=${u.searchParams.get('state')}${extra}`, { redirect: 'manual' }).then((r) => decodeURIComponent(r.headers.get('location')));
  let u = await start();
  assert.equal(u.searchParams.get('redirect_uri'), 'http://127.0.0.1:4777/api/calendar/callback');
  assert.equal(u.searchParams.get('scope'), 'https://www.googleapis.com/auth/calendar.events');
  assert.equal(u.searchParams.get('access_type'), 'offline');
  assert.match(await fetch(`${U}/api/calendar/callback?state=bad&code=c`, { redirect: 'manual' }).then((r) => decodeURIComponent(r.headers.get('location'))), /오래됐어요/);
  assert.match(await back(u, '&error=access_denied'), /허용하지 않았어요/);
  assert.match(await back(u, '&code=c'), /오래됐어요/); // 한 번 쓴 연결 요청은 다시 못 쓴다
  assert.match(await back(await start('wrong-secret-1'), '&code=c'), /보안 비밀번호가 맞지 않아요/);
  assert.equal((await st()).connected, false);
  u = await start();
  assert.equal(await back(u, '&code=good-code'), '/?calendar=ok');
  assert.equal(google.code, 'good-code');
  assert.equal(google.redirect, 'http://127.0.0.1:4777/api/calendar/callback');
  assert.equal((await st()).connected, true);
  assert.equal(fs.statSync(path.join(tmp, 'data/calendar.json')).mode & 0o777, 0o600);
  assert.ok(!JSON.stringify((await call('GET', '/state')).body).includes('cal12345'));
  google.events = [{ id: 'ev1', summary: '라오스 출국 VJ123', location: '인천공항 T1', start: { dateTime: '2026-12-23T13:30:00+09:00' }, end: { dateTime: '2026-12-23T18:00:00+09:00' } },
    { id: 'ev2', summary: '휴가', start: { date: '2026-12-24' }, end: { date: '2026-12-27' } }];
  // 일정 이야기가 나오면 누구든 캘린더를 받아 본다
  const after = async (id) => (await msgs()).filter((m) => m.id > id && m.kind === 'bot');
  const a = (await call('POST', '/rooms/main/messages', { text: '@제미나이 다음 주 비행 일정 알려줘' })).body;
  await until(async () => (await after(a.id)).some((m) => m.status === 'done'));
  assert.match(calls().at(-1).m, /주인의 구글 캘린더[\s\S]*- 12\/23\(수\) 13:30~18:00 라오스 출국 VJ123 · 인천공항 T1 #ev1\n- 12\/24\(목\)~12\/26\(토\) 종일 휴가 #ev2/);
  assert.match(calls().at(-1).m, /\[일정 추가\] 제목 \|/);
  const other = (await call('POST', '/rooms', {})).body.id;
  const b = (await call('POST', `/rooms/${other}/messages`, { text: '@제미나이 고마워' })).body;
  await until(async () => (await call('GET', `/rooms/${other}/messages`)).body.list.some((m) => m.id > b.id && m.status === 'done'));
  assert.doesNotMatch(calls().at(-1).m, /라오스 출국/); // 일정 이야기가 아니면 넣지 않는다
  await call('DELETE', `/rooms/${other}`);
  // 챗GPT가 일정을 제안하면 확인 버튼이 생긴다
  fs.writeFileSync(path.join(tmp, 'gpt-says'), '넣어 둘게요.\n[일정 추가] 라오스 귀국 | 2026-12-28 09:00 | 2026-12-28 13:00 | 비엔티안\n[일정 수정 #ev1] | 2026-12-23 14:00 | 2026-12-23 18:30 |\n[일정 추가] 이상한 일정 | 2026-13-40');
  const c = (await call('POST', '/rooms/main/messages', { text: '@챗GPT 귀국 일정 넣어줘' })).body;
  const g = await until(async () => (await after(c.id)).find((m) => m.status === 'done'));
  fs.rmSync(path.join(tmp, 'gpt-says'));
  assert.equal(g.text, '넣어 둘게요.\n[일정 추가] 이상한 일정 | 2026-13-40');
  assert.deepEqual(g.meta.plans.map((p) => [p.op, p.state]), [['add', 'wait'], ['edit', 'wait']]);
  assert.equal(google.events.length, 2);
  assert.equal((await call('POST', `/messages/${g.id}/plans/0`, { ok: true })).code, 200);
  assert.deepEqual(google.events[2].start, { dateTime: '2026-12-28T09:00:00', timeZone: 'Asia/Seoul' });
  assert.equal(google.events[2].summary, '라오스 귀국');
  assert.equal((await call('POST', `/messages/${g.id}/plans/0`, { ok: true })).code, 409);
  assert.equal((await call('POST', `/messages/${g.id}/plans/1`, { ok: false })).code, 200);
  assert.equal(google.events[0].start.dateTime, '2026-12-23T13:30:00+09:00'); // 취소하면 그대로
  const got = (await msgs()).find((m) => m.id === g.id).meta.plans;
  assert.deepEqual(got.map((p) => p.state), ['done', 'no']);
  assert.equal(got[0].id, 'new2');
  assert.equal((await call('POST', `/messages/${g.id}/plans/9`, { ok: true })).code, 404);
  // 구글 링크를 붙였는데 드라이브 권한이 없으면 허용 버튼을 띄운다
  const l0 = (await call('POST', '/rooms/main/messages', { text: '이거 봐줘 https://docs.google.com/spreadsheets/d/sheet1abcdefghij/edit' })).body;
  await until(async () => (await msgs()).some((m) => m.id > l0.id && m.kind === 'system' && m.meta.action === 'drive'));
  // 드라이브 허용: 저장된 열쇠로 다시 승인만 받는다
  const du = new URL((await call('POST', '/calendar/connect', { drive: true })).body.url);
  assert.equal(du.searchParams.get('client_id'), 'web-1.apps.googleusercontent.com');
  assert.match(du.searchParams.get('scope'), /calendar\.events https:\/\/www\.googleapis\.com\/auth\/drive https:\/\/www\.googleapis\.com\/auth\/spreadsheets$/);
  assert.match(await back(du, '&code=c2'), /드라이브·시트 권한에 체크하지 않았어요/); // 일부만 허용
  assert.equal((await st()).drive, false);
  // 예전 연결(읽기 전용)은 읽기·시트만 되고, 넓히기를 권한다
  google.grant = 'https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/spreadsheets';
  assert.equal(await back(await start(), '&code=c4'), '/?calendar=ok');
  assert.deepEqual([(await st()).drive, (await st()).full], [true, false]);
  google.grant = du.searchParams.get('scope');
  assert.equal(await back(await (async () => new URL((await call('POST', '/calendar/connect', { drive: true })).body.url))(), '&code=c3'), '/?calendar=ok');
  assert.deepEqual([(await st()).drive, (await st()).full], [true, true]);
  google.dfiles = { sheet1abcdefghij: { name: '가계부', mimeType: 'application/vnd.google-apps.spreadsheet', sheets: { 매출: [['월', '금액'], ['1월', '1,200']] } } };
  // AI가 드라이브에서 찾고, 열어 보고, 시트 수정을 제안한다
  fs.writeFileSync(path.join(tmp, 'gpt-says'), '찾아볼게요.\n[드라이브 검색] 가계부');
  fs.writeFileSync(path.join(tmp, 'gpt-next'), '열어볼게요.\n[드라이브 읽기 #sheet1abcdefghij]\n===\n3월을 넣을게요.\n[시트 행추가 #sheet1abcdefghij 매출]\n3월,"1,500"\n[끝]');
  const dr = (await call('POST', '/rooms', {})).body.id;
  const drMsgs = async () => (await call('GET', `/rooms/${dr}/messages`)).body.list;
  const d0 = (await call('POST', `/rooms/${dr}/messages`, { text: '@챗GPT 가계부에 3월 1500 넣어줘' })).body;
  const ed = await until(async () => (await drMsgs()).find((m) => m.id > d0.id && m.meta.edits));
  fs.rmSync(path.join(tmp, 'gpt-says'));
  assert.match(google.searched, /name contains '가계부'/);
  const after2 = (await drMsgs()).filter((m) => m.id > d0.id);
  assert.ok(after2.some((m) => m.kind === 'system' && /구글 드라이브에서 '가계부'을\(를\) 찾았어요\. \(1개\)/.test(m.text)));
  const opened = after2.find((m) => m.meta.docs);
  assert.deepEqual(opened.meta.docs.map((x) => [x.name, x.link]), [['가계부.csv', 'https://docs.google.com/x/sheet1abcdefghij']]);
  const glog = fs.readFileSync(path.join(tmp, 'gpt-log'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.match(glog.at(-2).prompt, /가계부 \(구글 시트, 2026-12-01 수정\) #sheet1abcdefghij/);
  assert.match(glog.at(-1).prompt, /\[시트: 매출\]\n월,금액\n1월,"1,200"/);
  assert.equal(ed.text, '3월을 넣을게요.');
  assert.deepEqual(ed.meta.edits.map((x) => [x.op, x.range, x.rows, x.state]), [['append', '매출', [['3월', '1,500']], 'wait']]);
  assert.equal(google.sheetWrites, undefined); // 확인 전에는 고치지 않는다
  assert.equal((await call('POST', `/messages/${ed.id}/edits/0`, { ok: true })).code, 200);
  assert.deepEqual(google.sheetWrites, [{ range: '매출', append: true, how: 'USER_ENTERED', values: [['3월', '1,500']] }]);
  assert.equal((await call('POST', `/messages/${ed.id}/edits/0`, { ok: true })).code, 409);
  // 새 구글 시트 만들기: 확인을 눌러야 만들어진다
  fs.writeFileSync(path.join(tmp, 'gpt-says'), '새로 만들게요.\n[시트 만들기] 2027 가계부 | 초록\n월,금액\n1월,"1,000"\n[끝]');
  const c0 = (await call('POST', `/rooms/${dr}/messages`, { text: '@챗GPT 내년 가계부 시트 새로 만들어줘' })).body;
  const mk = await until(async () => (await drMsgs()).find((m) => m.id > c0.id && m.meta.edits));
  fs.rmSync(path.join(tmp, 'gpt-says'));
  assert.equal(mk.text, '새로 만들게요.');
  assert.deepEqual(mk.meta.edits.map((x) => [x.op, x.title, x.color, x.rows]), [['create', '2027 가계부', '초록', [['월', '금액'], ['1월', '1,000']]]]);
  assert.equal(google.created, undefined);
  assert.equal((await call('POST', `/messages/${mk.id}/edits/0`, { ok: true })).code, 200);
  assert.deepEqual(google.created.map((x) => x.title), ['2027 가계부']);
  const made = (await drMsgs()).find((m) => m.id === mk.id).meta.edits[0];
  assert.equal(made.link, `https://docs.google.com/spreadsheets/d/${google.created[0].id}/edit`);
  assert.deepEqual(google.sheetWrites.at(-1), { range: "'시트1'!A1", append: false, how: 'USER_ENTERED', values: [['월', '금액'], ['1월', '1,000']] });
  // 만들 때 알아서 꾸민다: 머리 행 색·고정, 줄 색, 필터, 열 너비
  const kinds = (r) => r.map((x) => Object.keys(x)[0]);
  const sty = google.styled.at(-1);
  assert.equal(sty.id, google.created[0].id);
  for (const k of ['repeatCell', 'updateSheetProperties', 'addBanding', 'setBasicFilter', 'updateBorders', 'updateDimensionProperties']) assert.ok(kinds(sty.requests).includes(k), k);
  assert.ok(sty.requests.every((r) => JSON.stringify(r).includes('"sheetId":7')));
  assert.equal(sty.requests[1].repeatCell.cell.userEnteredFormat.backgroundColor.green.toFixed(2), (0x6b / 255).toFixed(2)); // 초록 머리
  // 있는 시트 꾸미기: 확인을 눌러야, 원래 줄 색은 지우고 새로
  fs.writeFileSync(path.join(tmp, 'gpt-says'), '꾸며 볼게요.\n[시트 꾸미기 #sheet1abcdefghij 매출 | 주황]');
  const s0 = (await call('POST', `/rooms/${dr}/messages`, { text: '@챗GPT 가계부 좀 이쁘게 해줘' })).body;
  const sm = await until(async () => (await drMsgs()).find((m) => m.id > s0.id && m.meta.edits));
  fs.rmSync(path.join(tmp, 'gpt-says'));
  assert.deepEqual(sm.meta.edits.map((x) => [x.op, x.id, x.range, x.color]), [['style', 'sheet1abcdefghij', '매출', '주황']]);
  const before = google.styled.length;
  assert.equal((await call('POST', `/messages/${sm.id}/edits/0`, { ok: true })).code, 200);
  const st2 = google.styled.at(-1);
  assert.equal(google.styled.length, before + 1);
  assert.deepEqual(st2.requests[0], { deleteBanding: { bandedRangeId: 55 } });
  assert.ok(st2.requests.slice(1).every((r) => JSON.stringify(r).includes('"sheetId":100')));
  assert.match((await drMsgs()).find((m) => m.id === sm.id).meta.edits[0].link, /#gid=100$/);
  // 슬라이드·문서 만들기, 파일 정리 (모두 확인을 눌러야)
  fs.writeFileSync(path.join(tmp, 'gpt-says'), '만들게요.\n[슬라이드 만들기] 백패킹 비교 | 초록 | 폴더 #fold1abcdefghij\n# 백패킹 비교\n6박7일 후보\n# 키르기스스탄\n- 7~8월\n- 직항 있음\n[끝]\n[문서 만들기] 준비물\n# 준비물\n- **텐트**\n| 물건 | 개수 |\n|---|---|\n| 버너 | 1 |\n[끝]');
  const p0 = (await call('POST', `/rooms/${dr}/messages`, { text: '@챗GPT 슬라이드랑 문서로 만들어줘' })).body;
  const pm = await until(async () => (await drMsgs()).find((m) => m.id > p0.id && m.meta.edits));
  fs.rmSync(path.join(tmp, 'gpt-says'));
  assert.equal(pm.text, '만들게요.');
  const [sl, dc] = pm.meta.edits;
  assert.deepEqual([sl.op, sl.title, sl.color, sl.folder, sl.slides], ['slides', '백패킹 비교', '초록', 'fold1abcdefghij', [{ title: '백패킹 비교', blocks: [{ kind: 'bullets', lines: ['6박7일 후보'] }] }, { title: '키르기스스탄', blocks: [{ kind: 'bullets', lines: ['7~8월', '직항 있음'] }] }]]);
  assert.equal(dc.op, 'doc');
  assert.equal(google.pres, undefined);
  google.dfiles.pres1abcdefghij = { name: '백패킹 비교', mimeType: 'application/vnd.google-apps.presentation', text: '' };
  assert.equal((await call('POST', `/messages/${pm.id}/edits/0`, { ok: true })).code, 200);
  assert.equal(google.pres.title, '백패킹 비교');
  const kinds2 = google.pres.requests.map((r) => Object.keys(r)[0]);
  assert.deepEqual(kinds2.slice(0, 2), ['deleteObject', 'createSlide']);
  assert.ok(kinds2.includes('createParagraphBullets') && kinds2.includes('updatePageProperties'));
  assert.deepEqual(google.pres.requests.filter((r) => r.insertText).map((r) => r.insertText.text), ['백패킹 비교', '6박7일 후보', '키르기스스탄', '7~8월\n직항 있음']);
  assert.deepEqual(google.patched.at(-1), { id: 'pres1abcdefghij', add: 'fold1abcdefghij', remove: 'root1', body: {} });
  assert.equal((await call('POST', `/messages/${pm.id}/edits/1`, { ok: true })).code, 200);
  assert.match(google.upload.type, /^multipart\/related; boundary=/);
  assert.match(google.upload.body, /"mimeType":"application\/vnd\.google-apps\.document"/);
  assert.match(google.upload.body, /<h1>준비물<\/h1>[\s\S]*<li><b>텐트<\/b><\/li>[\s\S]*<th[^>]*>물건<\/th>[\s\S]*<td[^>]*>버너<\/td>/);
  const links = (await drMsgs()).find((m) => m.id === pm.id).meta.edits.map((x) => x.link);
  assert.deepEqual(links, ['https://docs.google.com/presentation/d/pres1abcdefghij/edit', 'https://docs.google.com/document/d/doc1abcdefghij/edit']);
  fs.writeFileSync(path.join(tmp, 'gpt-says'), '정리할게요.\n[이름 바꾸기 #sheet1abcdefghij] 가계부 2026\n[파일 이동 #sheet1abcdefghij → #fold1abcdefghij]\n[휴지통 #sheet1abcdefghij]');
  const o0 = (await call('POST', `/rooms/${dr}/messages`, { text: '@챗GPT 정리해줘' })).body;
  const om = await until(async () => (await drMsgs()).find((m) => m.id > o0.id && m.meta.edits));
  fs.rmSync(path.join(tmp, 'gpt-says'));
  assert.deepEqual(om.meta.edits.map((x) => x.op), ['rename', 'move', 'trash']);
  const n0 = google.patched.length;
  for (const i of [0, 1, 2]) assert.equal((await call('POST', `/messages/${om.id}/edits/${i}`, { ok: true })).code, 200);
  assert.deepEqual(google.patched.slice(n0).map((x) => [x.body, x.add]), [[{ name: '가계부 2026' }, null], [{}, 'fold1abcdefghij'], [{ trashed: true }, null]]);
  assert.equal((await drMsgs()).find((m) => m.id === om.id).meta.edits[2].name, '가계부');
  // 다음 차례 AI는 만든 파일의 아이디를 안다 (지우고 새로 만들지 않고 고치도록)
  const t0m = (await call('POST', `/rooms/${dr}/messages`, { text: '@챗GPT 아까 슬라이드 제목만 바꿔줘' })).body;
  await until(async () => (await drMsgs()).some((m) => m.id > t0m.id && m.author === 'gpt' && m.status === 'done'));
  assert.match(fs.readFileSync(path.join(tmp, 'gpt-log'), 'utf8').trim().split('\n').map(JSON.parse).at(-1).prompt, /구글 슬라이드 '백패킹 비교' #pres1abcdefghij/);
  assert.match(fs.readFileSync(path.join(tmp, 'gpt-log'), 'utf8').trim().split('\n').map(JSON.parse).at(-1).system, /지우고 새로 만들지 마라/);
  // '바로 반영'을 켜면 확인 없이 순서대로 반영된다
  assert.ok(google.pres.requests.filter((r) => r.createSlide || r.insertText || r.updateTextStyle).every((r) => (Object.values(r)[0].objectId || '').length >= 5)); // 구글은 아이디 5자 이상
  await call('POST', '/drive/auto', { on: true });
  assert.equal((await call('GET', '/state')).body.autoDrive, true);
  fs.writeFileSync(path.join(tmp, 'gpt-says'), '바꿀게요.\n[휴지통 #sheet1abcdefghij]\n[이름 바꾸기 #sheet1abcdefghij] 새 가계부');
  const a0 = (await call('POST', `/rooms/${dr}/messages`, { text: '@챗GPT 바로 해' })).body;
  const am = await until(async () => (await drMsgs()).find((m) => m.id > a0.id && m.meta.edits?.every((x) => x.state === 'done')));
  fs.rmSync(path.join(tmp, 'gpt-says'));
  assert.deepEqual(am.meta.edits.map((x) => [x.op, x.auto]), [['trash', true], ['rename', true]]);
  assert.deepEqual(google.patched.slice(-2).map((x) => x.body), [{ trashed: true }, { name: '새 가계부' }]);
  assert.match(fs.readFileSync(path.join(tmp, 'gpt-log'), 'utf8').trim().split('\n').map(JSON.parse).at(-1).system, /바로 반영/);
  // 무엇이든 고치기(바로 반영), 공유·영구 삭제는 바로 반영이어도 확인을 기다린다
  google.dfiles.doc1abcdefghij = { name: '준비물', mimeType: 'application/vnd.google-apps.document', text: '준비물' };
  fs.writeFileSync(path.join(tmp, 'gpt-says'), '고칠게요.\n[구글 고치기 #doc1abcdefghij]\n[{"replaceAllText":{"containsText":{"text":"텐트","matchCase":true},"replaceText":"2인용 텐트"}}]\n[끝]\n[공유 #doc1abcdefghij friend@example.com 편집]\n[영구 삭제 #doc1abcdefghij]');
  const r0 = (await call('POST', `/rooms/${dr}/messages`, { text: '@챗GPT 고치고 공유해' })).body;
  const rm2 = await until(async () => (await drMsgs()).find((m) => m.id > r0.id && m.meta.edits?.[0]?.state === 'done'));
  fs.rmSync(path.join(tmp, 'gpt-says'));
  assert.deepEqual(rm2.meta.edits.map((x) => [x.op, x.state]), [['raw', 'done'], ['share', 'wait'], ['purge', 'wait']]);
  assert.deepEqual(google.docEdits.at(-1), { id: 'doc1abcdefghij', requests: [{ replaceAllText: { containsText: { text: '텐트', matchCase: true }, replaceText: '2인용 텐트' } }] });
  assert.equal(google.shared, undefined);
  assert.equal((await call('POST', `/messages/${rm2.id}/edits/1`, { ok: true })).code, 200);
  assert.deepEqual(google.shared, [{ id: 'doc1abcdefghij', notify: 'true', type: 'user', role: 'writer', emailAddress: 'friend@example.com' }]);
  assert.equal((await call('POST', `/messages/${rm2.id}/edits/2`, { ok: true })).code, 200);
  assert.deepEqual(google.purged, ['doc1abcdefghij']);
  await call('POST', '/drive/auto', { on: false });
  await call('DELETE', `/rooms/${dr}`);
  await call('DELETE', '/calendar');
  assert.equal((await st()).connected, false);
  assert.ok(!fs.existsSync(path.join(tmp, 'data/calendar.json')));
});
test('문서: 글자를 뽑아 AI에게 건네고, 원본은 내려받기만 된다', async () => {
  const up = async (name, body) => { const r = await fetch(U + '/api/docs', { method: 'POST', headers: { cookie, 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(name) }, body }); return { code: r.status, body: await r.json() }; };
  const fx = (f) => fs.readFileSync(new URL('../fixtures/' + f, import.meta.url));
  assert.equal((await fetch(U + '/api/docs', { method: 'POST', headers: { 'X-File-Name': 'a.txt' }, body: 'x' })).status, 401);
  const word = await up('보고서.docx', fx('sample.docx'));
  assert.equal(word.code, 200);
  const sheet = (await up('매출.xlsx', fx('sample.xlsx'))).body;
  const pdf = (await up('안내.pdf', fx('sample.pdf'))).body;
  const csv = (await up('명단.csv', Buffer.from([0xc0, 0xcc, 0xb8, 0xa7, 0x2c, 0xb3, 0xaa, 0xc0, 0xcc, 0x0a]))).body; // 윈도우 한글(CP949) "이름,나이"
  assert.match((await up('옛날.hwp', Buffer.from('abc'))).body.error, /hwpx 형식으로 다시 저장/);
  assert.equal((await up('그림.bin', Buffer.from([0, 1, 2, 3]))).code, 415);
  assert.equal((await up('a.html', Buffer.from('<script>alert(1)</script>'))).code, 200);
  assert.equal((await call('POST', '/rooms/main/messages', { text: '봐 줘', docs: [word.body.id, sheet.id, pdf.id, csv.id] })).code, 400);
  const a = (await call('POST', '/rooms/main/messages', { text: '@제미나이 요약해 줘', docs: [word.body.id, sheet.id] })).body;
  assert.deepEqual(a.meta.docs.map((d) => d.name), ['보고서.docx', '매출.xlsx']);
  await until(async () => (await msgs()).some((m) => m.id > a.id && m.status === 'done'));
  // 제미나이는 파일을 직접 읽을 수 있어서 전체를 파일로 받고, 그 파일만 읽도록 허락된다
  const c = calls().at(-1);
  const at = /전체 내용은 (\S+)\/file1\.txt 파일에 있다/.exec(c.m)?.[1];
  assert.ok(at, c.m);
  assert.match(c.m, /\[나, 파일 첨부\] @제미나이 요약해 줘\n\n\[첨부 파일 1: 보고서\.docx — 전체 17자\. 전체 내용은 \S+ 파일에 있다\]\n앞부분:\n<<<\n안녕하세요 워드 문서\n가 \| 나\n>>>/);
  assert.match(c.m, /\[첨부 파일 2: 매출\.xlsx — 전체 \d+자\. 전체 내용은 \S+\/file2\.txt 파일에 있다\]/);
  assert.match(c.m, /끝까지 나눠서 다 읽고 답해라/);
  assert.deepEqual(c.allow, [`read_file(${at}/file1.txt)`, `read_file(${at}/file2.txt)`]);
  assert.deepEqual(c.photos, [Buffer.byteLength('안녕하세요 워드 문서\n가 | 나'), Buffer.byteLength('[시트: 매출]\n월,금액\n1월,1200\n2월,"쉼표, 있음"')]);
  assert.ok(!c.deny.includes('read_file(*)') && c.deny.includes('command(*)'));
  // 같은 대화에서 나중에 다시 물어도 (메시지가 많이 쌓여도) 파일을 계속 준다
  const room2 = (await call('POST', '/rooms', {})).body.id;
  await call('PATCH', `/rooms/${room2}`, { lead: '' }); // 메모 모드: 이름을 안 부르면 아무도 답하지 않는다
  const big = (await up('대화.txt', Buffer.from('가'.repeat(50000) + '\n마지막 줄'))).body;
  await call('POST', `/rooms/${room2}/messages`, { text: '', docs: [big.id] });
  for (let i = 0; i < 14; i++) await call('POST', `/rooms/${room2}/messages`, { text: '메모 ' + i });
  const n0 = calls().length;
  const again = (await call('POST', `/rooms/${room2}/messages`, { text: '@제미나이 다시 분석해봐' })).body;
  await until(async () => (await call('GET', `/rooms/${room2}/messages`)).body.list.some((m) => m.id > again.id && m.status === 'done'));
  const c3 = calls().at(-1);
  assert.equal(calls().length, n0 + 1);
  assert.match(c3.m, /이 대화에 올라온 파일 전체가 파일로 주어졌다: 대화\.txt\(전체 50,006자\) → \/\S+\/docs\/file1\.txt/);
  assert.doesNotMatch(c3.m, /@@DOCS@@/);
  assert.deepEqual(c3.photos, [Buffer.byteLength('가'.repeat(50000) + '\n마지막 줄')]);
  await call('DELETE', `/rooms/${room2}`);
  // 파일 읽기 기능이 없는 챗GPT는 앞부분을 글로 받는다
  const g = (await call('POST', '/rooms/main/messages', { text: '@챗GPT 이것도', docs: [(await up('메모.txt', Buffer.from('챗GPT용 메모'))).body.id] })).body;
  await until(async () => (await msgs()).some((m) => m.id > g.id && m.status === 'done'));
  assert.match(fs.readFileSync(path.join(tmp, 'gpt-log'), 'utf8').trim().split('\n').map(JSON.parse).at(-1).prompt, /\[첨부 파일: 메모\.txt\]\n<<<\n챗GPT용 메모\n>>>/);
  const b = (await call('POST', '/rooms/main/messages', { text: '', docs: [pdf.id, csv.id] })).body;
  assert.equal(b.text, '(파일)');
  await until(async () => (await msgs()).some((m) => m.id > b.id && m.kind === 'bot' && m.status === 'done'));
  assert.match(calls().at(-1).m, /Hello PDF 123[\s\S]*이름,나이/);
  assert.equal((await call('POST', '/rooms/main/messages', { text: '또', docs: [pdf.id] })).code, 400); // 이미 보낸 파일
  const r = await fetch(`${U}/api/files/${word.body.id}`, { headers: { cookie } });
  assert.equal(r.headers.get('content-type'), 'application/octet-stream');
  assert.match(r.headers.get('content-disposition'), /^attachment; filename\*=UTF-8''%EB%B3%B4/);
  assert.ok(Buffer.from(await r.arrayBuffer()).equals(fx('sample.docx')));
});
test('AI 친구 아이콘을 내가 고른 그림으로 바꾸고, 기본으로 되돌린다', async () => {
  const png = testImage().data;
  const set = (body, type = 'image/png') => fetch(U + '/api/friends/gemini/avatar', { method: 'POST', headers: { cookie, 'Content-Type': type }, body });
  assert.equal((await fetch(U + '/api/friends/gemini/avatar', { method: 'POST', body: png })).status, 401);
  assert.equal((await set(Buffer.from('not an image'))).status, 415);
  assert.equal((await set(png)).status, 200);
  const v = (await call('GET', '/state')).body.bots.find((b) => b.id === 'gemini').avatar;
  assert.ok(v);
  const r = await fetch(`${U}/api/avatars/gemini?v=${v}`, { headers: { cookie } });
  assert.equal(r.headers.get('content-type'), 'image/png');
  assert.ok(Buffer.from(await r.arrayBuffer()).equals(png));
  await call('DELETE', '/friends/gemini/avatar');
  assert.equal((await call('GET', '/state')).body.bots.find((b) => b.id === 'gemini').avatar, '');
  assert.equal((await call('POST', '/friends/nobody/avatar', {})).code, 404);
});
test('화면 버전을 알려 줘서, 새로 배포되면 열린 앱이 새로고침한다', async () => {
  const v = (await call('GET', '/state')).body.version;
  assert.equal(v, /ezongai-v\d+/.exec(fs.readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'))[0]);
});
test('작업 기록: 무엇이 성공·실패했는지 남고, 대화 내용은 남지 않는다', async () => {
  assert.equal((await fetch(U + '/api/logs')).status, 401);
  const all = (await call('GET', '/logs')).body;
  const areas = new Set(all.list.map((x) => x.area));
  for (const a of ['server', 'ai', 'check', 'file', 'drive', 'google', 'chain', 'assistant', 'backup']) assert.ok(areas.has(a), a);
  const ai = all.list.find((x) => x.area === 'ai' && x.ok);
  assert.match(ai.detail, /^\d+자 답, 모델 /);
  assert.ok(ai.ms >= 0 && ai.who && ai.room);
  assert.ok(all.list.some((x) => x.area === 'file' && !x.ok && /옛날\.hwp/.test(x.detail)));
  assert.ok(all.list.some((x) => x.area === 'backup' && !x.ok && /원본과 달라요/.test(x.detail)));
  assert.ok(all.list.some((x) => x.area === 'check' && /한도 초과/.test(x.what)));
  const errs = (await call('GET', '/logs?err=1')).body;
  assert.ok(errs.list.length && errs.list.every((x) => !x.ok));
  assert.ok(errs.errorsToday >= errs.list.length || errs.list.length === 200);
  assert.ok((await call('GET', '/logs?area=drive')).body.list.every((x) => x.area === 'drive'));
  assert.ok(!JSON.stringify(all.list).includes('가계부에 3월 1500 넣어줘')); // 대화 내용은 남기지 않는다
  assert.equal(typeof (await call('GET', '/state')).body.errorsToday, 'number');
});
test('폰 알림: 앱을 안 보고 있을 때만, 폰만 풀 수 있게 암호화해서 보낸다', async () => {
  const crypto = await import('node:crypto');
  const http = await import('node:http');
  const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
  const auth = crypto.randomBytes(16);
  const got = [];
  const { key } = (await call('GET', '/push')).body;
  const hm = (k, d) => crypto.createHmac('sha256', k).update(d).digest();
  const srv = http.createServer(async (req, res) => {
    const parts = []; for await (const c of req) parts.push(c);
    const b = Buffer.concat(parts);
    // 서명 확인
    const [, t, k] = /^vapid t=([^,]+), k=(.+)$/.exec(req.headers.authorization);
    assert.equal(k, key);
    const [h, c, sig] = t.split('.');
    const pub = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: Buffer.from(key, 'base64url').subarray(1, 33).toString('base64url'), y: Buffer.from(key, 'base64url').subarray(33).toString('base64url') }, format: 'jwk' });
    assert.ok(crypto.verify('sha256', Buffer.from(h + '.' + c), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));
    assert.equal(JSON.parse(Buffer.from(c, 'base64url')).aud, 'http://127.0.0.1:4791');
    // 내용 풀기 (RFC 8291)
    const salt = b.subarray(0, 16), asPub = b.subarray(21, 21 + b[20]), ct = b.subarray(21 + b[20]);
    const ikm = hm(hm(auth, ua.computeSecret(asPub)), Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), asPub, Buffer.from([1])]));
    const prk = hm(salt, ikm);
    const d = crypto.createDecipheriv('aes-128-gcm', hm(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16), hm(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12));
    d.setAuthTag(ct.subarray(-16));
    const plain = Buffer.concat([d.update(ct.subarray(0, -16)), d.final()]);
    assert.equal(plain.at(-1), 2);
    got.push(JSON.parse(plain.subarray(0, -1)));
    res.writeHead(req.url === '/gone' ? 410 : 201); res.end();
  }).listen(4791);
  try {
    const endpoint = 'http://127.0.0.1:4791/sub1';
    assert.equal((await call('POST', '/push', { endpoint: 'https://evil.example/x', keys: { p256dh: ua.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } })).code, 400);
    await call('POST', '/push', { endpoint, keys: { p256dh: ua.getPublicKey().toString('base64url'), auth: auth.toString('base64url') }, test: true });
    await until(() => got.length === 1);
    assert.match(got[0].body, /알림이 켜졌어요/);
    assert.equal((await call('GET', '/state')).body.pushOn.length, 1);
    // 앱을 보고 있으면 보내지 않는다
    await call('POST', '/presence', { id: 'phone', on: true });
    const a = (await call('POST', '/rooms/main/messages', { text: '@제미나이 안녕' })).body;
    await until(async () => (await msgs()).some((m) => m.id > a.id && m.author === 'gemini' && m.status === 'done'));
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(got.length, 1);
    // 안 보고 있으면 보낸다
    await call('POST', '/presence', { id: 'phone', on: false });
    const b = (await call('POST', '/rooms/main/messages', { text: '@제미나이 다시 안녕' })).body;
    await until(() => got.length === 2);
    assert.match(got[1].body, /^제미나이: /);
    assert.equal(got[1].room, 'main');
    assert.ok(b.id);
    // 끝난 구독은 지운다
    await call('DELETE', '/push', { endpoint });
    await call('POST', '/push', { endpoint: 'http://127.0.0.1:4791/gone', keys: { p256dh: ua.getPublicKey().toString('base64url'), auth: auth.toString('base64url') }, test: true });
    await until(async () => (await call('GET', '/state')).body.pushOn.length === 0);
  } finally { srv.close(); }
});
test('서버 파일은 밖에서 열 수 없다', async () => {
  for (const p of ['/server.mjs', '/%2e%2e/server.mjs', '/..%2fpackage.json']) assert.equal((await fetch(U + p)).status, 404);
});
