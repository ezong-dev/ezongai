// 내 구글 캘린더(기본 캘린더)를 단톡방 AI들이 함께 쓴다.
// 보기는 AI가 필요할 때 서버가 일정을 찾아 건네고, 추가·수정은 AI가 제안한 것을 내가 '확인'을 눌러야 반영된다. 삭제는 하지 않는다.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const PAGE = process.env.GOOGLE_AUTH_PAGE || 'https://accounts.google.com/o/oauth2/v2/auth';
const AUTH = process.env.GOOGLE_AUTH_URL || 'https://oauth2.googleapis.com';
const API = process.env.GOOGLE_API_URL || 'https://www.googleapis.com';
const SCOPE = 'https://www.googleapis.com/auth/calendar.events';
// 드라이브: 모든 파일 보기 + 구글 시트 고치기. 지우기·옮기기 권한은 받지 않는다.
// 드라이브 전체(만들기·이동·이름 바꾸기·휴지통)와 시트. 예전 연결(읽기 전용)도 읽기·시트는 그대로 된다.
export const DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive', 'https://www.googleapis.com/auth/spreadsheets'];
const OLD_DRIVE = ['https://www.googleapis.com/auth/drive.readonly', 'https://www.googleapis.com/auth/spreadsheets'];
const has = (got, list) => { const g = String(got || '').split(/\s+/); return list.every((x) => g.includes(x)); };
const SHEETS = process.env.GOOGLE_SHEETS_URL || 'https://sheets.googleapis.com';
const SLIDES = process.env.GOOGLE_SLIDES_URL || 'https://slides.googleapis.com';
const DOCS = process.env.GOOGLE_DOCS_URL || 'https://docs.googleapis.com';
const TZ = 'Asia/Seoul';
const DAY = 864e5;
export class CalendarError extends Error {}

// 한국 시간 글자 ↔ 시각
const kst = (t) => new Date(t + 9 * 3600e3).toISOString();
const WEEK = '일월화수목금토';
function label(e) {
  const d = (s) => { const x = new Date(s.length === 10 ? s + 'T00:00:00+09:00' : s); const k = kst(+x); return `${Number(k.slice(5, 7))}/${Number(k.slice(8, 10))}(${WEEK[new Date(k.slice(0, 10)).getUTCDay()]})`; };
  const t = (s) => kst(+new Date(s)).slice(11, 16);
  if (e.allDay) {
    const last = new Date(+new Date(e.end + 'T00:00:00Z') - DAY).toISOString().slice(0, 10);
    return last > e.start ? `${d(e.start)}~${d(last)} 종일` : `${d(e.start)} 종일`;
  }
  return d(e.start) === d(e.end) ? `${d(e.start)} ${t(e.start)}~${t(e.end)}` : `${d(e.start)} ${t(e.start)} ~ ${d(e.end)} ${t(e.end)}`;
}

// AI가 답에 쓴 일정 줄을 읽는다.
//   [일정 추가] 제목 | 2026-12-23 13:30 | 2026-12-23 15:00 | 장소
//   [일정 수정 #아이디] 제목 | 시작 | 끝 | 장소   (비운 칸은 그대로 둔다)
const LINE = /^[ \t>*-]*\[일정 (추가|수정)(?:\s*#([\w-]+))?\]\s*(.*)$/;
const WHEN = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?$/;
function when(s) {
  const m = WHEN.exec(s.trim());
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map((x) => (x === undefined ? undefined : Number(x)));
  const t = Date.UTC(y, mo - 1, d, h || 0, mi || 0);
  const back = new Date(t);
  if (back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d || (h ?? 0) > 23 || (mi ?? 0) > 59) return null;
  const date = back.toISOString().slice(0, 10);
  return h === undefined ? { date } : { date, time: `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}` };
}
export function readPlans(text) {
  const plans = [];
  const keep = text.split('\n').filter((line) => {
    const m = LINE.exec(line);
    if (!m) return true;
    const [all, op, id, body] = m;
    const [title = '', a = '', b = '', where = ''] = body.split('|').map((x) => x.trim());
    const start = a ? when(a) : null;
    const end = b ? when(b) : null;
    const add = op === '추가';
    void all;
    if ((add && (!title || !start)) || (!add && !id) || (a && !start) || (b && !end) || plans.length >= 10) return true;
    if (start && end && (!!start.time !== !!end.time || `${end.date} ${end.time || ''}` < `${start.date} ${start.time || ''}`)) return true;
    plans.push({ op: add ? 'add' : 'edit', ...(id && { id }), title: title.slice(0, 200), ...(start && { start }), ...(end && { end }), where: where.slice(0, 200), state: 'wait' });
    return false;
  });
  return { text: keep.join('\n').replace(/\n{3,}/g, '\n\n').trim(), plans };
}
export function planText(p) {
  const s = (x) => (x ? `${Number(x.date.slice(5, 7))}/${Number(x.date.slice(8))}${x.time ? ' ' + x.time : ''}` : '');
  const time = p.start ? (p.end && (p.end.date !== p.start.date || p.end.time !== p.start.time) ? `${s(p.start)} ~ ${p.end.date === p.start.date ? p.end.time : s(p.end)}` : s(p.start)) + (p.start.time ? '' : ' 종일') : '';
  return [p.title, time, p.where].filter(Boolean).join(' · ');
}

// 일정 이야기가 나왔을 때만 캘린더를 찾아 건넨다. 매번 넣으면 AI 사용량만 늘어난다.
export const ABOUT = /일정|스케[줄쥴]|캘린더|달력|약속|예약|비행|항공|출국|입국|여행|출장|휴가|회의|미팅|기념일|생일|언제|며칠|날짜|몇\s?시|오늘|내일|모레|이번\s?주|다음\s?주|주말|[월화수목금토일]요일|\d{1,2}\s?월\s?\d{1,2}\s?일|\d{1,2}\/\d{1,2}|schedule|calendar/i;

export function createCalendar({ dir, onChange }) {
  const file = path.join(dir, 'calendar.json');
  let s = {};
  try { s = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* 아직 연결 전 */ }
  let access = null;
  const starts = new Map(); // 구글로 보낸 연결 요청: state -> {id, secret, back, at}
  const save = () => { fs.writeFileSync(file + '.tmp', JSON.stringify(s), { mode: 0o600 }); fs.renameSync(file + '.tmp', file); access = null; onChange(); };
  const form = async (p, body) => {
    const r = await fetch(AUTH + p, { method: 'POST', body: new URLSearchParams(body), signal: AbortSignal.timeout(30e3) });
    return { ok: r.ok, ...(await r.json().catch(() => ({}))) };
  };
  async function token() {
    if (!s.refresh) throw new CalendarError('구글이 연결돼 있지 않아요. 왼쪽 아래 구글 연동 화면에서 연결해 주세요.');
    if (access && access.until > Date.now()) return access.t;
    const r = await form('/token', { client_id: s.id, client_secret: s.secret, refresh_token: s.refresh, grant_type: 'refresh_token' });
    if (r.ok && r.access_token) { access = { t: r.access_token, until: Date.now() + Math.max(60, (r.expires_in || 3600) - 300) * 1e3 }; return access.t; }
    if (r.error === 'invalid_grant') { delete s.refresh; s.error = '구글 캘린더 연결이 풀렸어요. 다시 연결해 주세요.'; save(); throw new CalendarError(s.error); }
    throw new CalendarError('구글에 로그인하지 못했어요. 잠시 뒤 다시 해 주세요.');
  }
  // 구글 API 하나를 부른다. raw면 내용을 그대로 돌려준다.
  async function google(url, opt = {}, raw = false) {
    const r = await fetch(url, { ...opt, headers: { Authorization: 'Bearer ' + await token(), ...(opt.body && { 'Content-Type': 'application/json' }), ...opt.headers }, signal: AbortSignal.timeout(60e3) });
    if (r.ok) return raw ? Buffer.from(await r.arrayBuffer()) : r.json();
    const e = await r.json().catch(() => ({}));
    const why = `${e.error?.errors?.[0]?.reason || e.error?.status || ''} ${JSON.stringify(e.error?.details || '')}`;
    if (/accessNotConfigured|SERVICE_DISABLED/.test(why)) throw new CalendarError(`구글 클라우드에서 ${/slides/.test(url) ? 'Google Slides API' : /docs\.googleapis|documents/.test(url) ? 'Google Docs API' : /sheets/.test(url) ? 'Google Sheets API' : 'Google Drive API'}가 아직 꺼져 있어요.`);
    if (r.status === 403 && /insufficient|PERMISSION_DENIED|ACCESS_TOKEN_SCOPE/i.test(why)) throw new CalendarError('구글 드라이브 권한이 없어요. 왼쪽 아래 구글 연동 화면에서 드라이브 허용을 눌러 주세요.');
    if (r.status === 404) throw new CalendarError('그 파일을 찾지 못했어요. 지워졌거나 볼 권한이 없을 수 있어요.');
    throw new CalendarError(`구글에서 처리하지 못했어요. (${r.status} ${(e.error?.message || why).trim().slice(0, 200)})`);
  }
  async function call(p, opt = {}) {
    const r = await fetch(API + '/calendar/v3/calendars/primary' + p, { ...opt, headers: { Authorization: 'Bearer ' + await token(), ...(opt.body && { 'Content-Type': 'application/json' }) }, signal: AbortSignal.timeout(30e3) });
    if (r.ok) return r.json();
    const e = await r.json().catch(() => ({}));
    const why = e.error?.errors?.[0]?.reason || e.error?.status || '';
    if (/accessNotConfigured|SERVICE_DISABLED/.test(why + JSON.stringify(e.error?.details || ''))) throw new CalendarError('구글 클라우드에서 Google Calendar API를 켜 주세요.');
    if (r.status === 404) throw new CalendarError('그 일정을 캘린더에서 찾지 못했어요.');
    throw new CalendarError(`구글 캘린더에 반영하지 못했어요. (${r.status}${why ? ' ' + why : ''})`);
  }
  const toGoogle = (x) => (x.time ? { dateTime: `${x.date}T${x.time}:00`, timeZone: TZ } : { date: x.date });
  const nextDay = (d) => new Date(+new Date(d + 'T00:00:00Z') + DAY).toISOString().slice(0, 10);

  return {
    status: () => ({ connected: !!s.refresh, drive: !!s.refresh && (has(s.scopes, DRIVE_SCOPES) || has(s.scopes, OLD_DRIVE)), full: !!s.refresh && has(s.scopes, DRIVE_SCOPES), ...(s.error && { error: s.error }) }),
    google, api: API, sheets: SHEETS, slides: SLIDES, docs: DOCS,
    // 1단계: 구글 승인 화면 주소를 만든다. back은 승인 뒤 돌아올 이 앱의 주소.
    begin({ id, secret, back, drive }) {
      // 드라이브 권한만 더할 때는 저장해 둔 열쇠를 그대로 쓴다.
      if (drive && s.refresh && !id) ({ id, secret } = s);
      id = String(id || '').trim(); secret = String(secret || '').trim();
      if (!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(id)) throw new CalendarError('클라이언트 ID를 확인해 주세요. ….apps.googleusercontent.com 으로 끝나요.');
      if (secret.length < 10 || /\s/.test(secret)) throw new CalendarError('클라이언트 보안 비밀번호를 확인해 주세요.');
      for (const [k, v] of starts) if (Date.now() - v.at > 15 * 60e3) starts.delete(k);
      const state = crypto.randomBytes(24).toString('base64url');
      const scope = [SCOPE, ...(drive || this.status().drive ? DRIVE_SCOPES : [])].join(' ');
      starts.set(state, { id, secret, back, scope, at: Date.now() });
      return { url: `${PAGE}?${new URLSearchParams({ client_id: id, redirect_uri: back, response_type: 'code', scope, access_type: 'offline', prompt: 'consent', include_granted_scopes: 'false', state })}` };
    },
    // 2단계: 구글이 돌려보낸 코드를 연결 정보로 바꾼다.
    async finish({ state, code, error }) {
      const st = starts.get(String(state || ''));
      starts.delete(String(state || ''));
      if (!st) throw new CalendarError('연결 요청이 오래됐어요. 왼쪽 아래 구글 연동 화면에서 다시 연결해 주세요.');
      if (error) throw new CalendarError(error === 'access_denied' ? '구글 승인 화면에서 허용하지 않았어요.' : `구글이 연결을 거절했어요. (${error})`);
      const r = await form('/token', { code: String(code || ''), client_id: st.id, client_secret: st.secret, redirect_uri: st.back, grant_type: 'authorization_code' });
      if (!r.ok || !r.refresh_token) throw new CalendarError(r.error === 'invalid_client' ? '클라이언트 ID나 보안 비밀번호가 맞지 않아요.' : r.error === 'redirect_uri_mismatch' ? '구글 클라우드의 승인된 리디렉션 URI를 확인해 주세요.' : '구글 연결을 마치지 못했어요. 다시 해 주세요.');
      const got = String(r.scope || st.scope);
      if (!got.includes(SCOPE)) throw new CalendarError('캘린더 권한에 체크하지 않았어요. 다시 연결하고 체크해 주세요.');
      if (has(st.scope, DRIVE_SCOPES) && !has(got, DRIVE_SCOPES)) throw new CalendarError('드라이브·시트 권한에 체크하지 않았어요. 다시 허용하고 모든 칸에 체크해 주세요.');
      s = { id: st.id, secret: st.secret, refresh: r.refresh_token, scopes: got };
      save();
    },
    async disconnect() {
      if (s.refresh) await form('/revoke', { token: s.refresh }).catch(() => {});
      s = {};
      fs.rmSync(file, { force: true });
      access = null;
      onChange();
    },
    // AI에게 건넬 일정 목록. 지난 7일부터 앞으로 90일까지.
    async note() {
      const now = Date.now();
      const r = await call(`/events?${new URLSearchParams({ timeMin: new Date(now - 7 * DAY).toISOString(), timeMax: new Date(now + 90 * DAY).toISOString(), singleEvents: 'true', orderBy: 'startTime', maxResults: '150', timeZone: TZ })}`);
      const list = (r.items || []).filter((e) => e.status !== 'cancelled').map((e) => ({ id: e.id, title: e.summary || '(제목 없음)', where: e.location || '', allDay: !!e.start?.date, start: e.start?.date || e.start?.dateTime, end: e.end?.date || e.end?.dateTime }))
        .filter((e) => e.start && e.end);
      return list.length ? list.map((e) => `- ${label(e)} ${e.title}${e.where ? ' · ' + e.where : ''} #${e.id}`).join('\n') : '(이 기간에 일정이 없다)';
    },
    async apply(p) {
      const body = { ...(p.title && { summary: p.title }), ...(p.where && { location: p.where }) };
      if (p.start) {
        const end = p.end || (p.start.time ? (() => { const t = new Date(`${p.start.date}T${p.start.time}:00Z`); t.setUTCHours(t.getUTCHours() + 1); const k = t.toISOString(); return { date: k.slice(0, 10), time: k.slice(11, 16) }; })() : p.start);
        body.start = toGoogle(p.start);
        body.end = p.start.time ? toGoogle(end) : { date: nextDay(end.date) };
      }
      const e = p.op === 'add' ? await call('/events', { method: 'POST', body: JSON.stringify(body) }) : await call(`/events/${encodeURIComponent(p.id)}`, { method: 'PATCH', body: JSON.stringify(body) });
      return { id: e.id, link: e.htmlLink };
    },
  };
}
