const $ = (s, el = document) => el.querySelector(s);
const h = (tag, props = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k in el && k !== 'list') el[k] = v; else el.setAttribute(k, v);
  }
  el.append(...kids.filter((k) => k != null));
  return el;
};
// 글꼴은 화면을 그린 뒤에 받는다. 그 전에는 기기 글꼴로 보인다.
document.head.append(h('link', { rel: 'stylesheet', href: 'https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css' }));
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch { /* 저장 불가 환경 */ } } };
const ALL = ['모두', '전체', '다같이', 'all'];

let S = null; // 서버 상태 {bots, rooms, catalog}
let roomId = null;
let msgs = new Map();
let nodes = new Map();
let unread = {};
let events = null;

async function api(method, path, body) {
  let r;
  try {
    r = await fetch('/api' + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  } catch { throw new Error('서버에 연결할 수 없어요. 인터넷을 확인해 주세요.'); }
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && path !== '/login') { showLogin(); }
  if (!r.ok) throw new Error(j.error || '문제가 생겼어요.');
  return j;
}
let toastT;
function toast(t) { const el = $('#toast'); el.textContent = t; if (el.matches(':popover-open')) el.hidePopover(); el.showPopover(); /* 열린 창보다 위에 보이게 */ el.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('on'), 2600); }
const guard = (fn) => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message); } };
async function copy(text, done) {
  try { await navigator.clipboard.writeText(text); toast(done); } catch { toast('복사하지 못했어요. 길게 눌러 직접 복사해 주세요.'); }
}

/* ---------- 글 표시 ---------- */
const escHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
function inline(src) {
  const keep = [];
  const hold = (x) => `\u0000${keep.push(x) - 1}\u0000`;
  let s = src.replaceAll('\u0000', '').replace(/`([^`\n]+)`/g, (_, c) => hold(`<code>${escHtml(c)}</code>`));
  const link = (u, t) => hold(`<a href="${escHtml(u)}" target="_blank" rel="noopener noreferrer">${escHtml(t)}</a>`);
  s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, t, u) => link(u, t.replace(/\*\*/g, '')));
  s = s.replace(/https?:\/\/[^\s<>()\u0000]+[^\s<>()\u0000.,!?'"]/g, (u) => link(u, u));
  s = escHtml(s).replace(/\*\*(\S(?:.*?\S)?)\*\*/g, '<strong>$1</strong>').replace(/(?<![\w*])\*(\S(?:[^*]*?\S)?)\*(?![\w*])/g, '<em>$1</em>');
  for (let i = 0; i < 3 && s.includes('\u0000'); i++) s = s.replace(/\u0000(\d+)\u0000/g, (_, n) => keep[n]);
  return s;
}
function markdown(src) {
  const L = src.replace(/\r/g, '').split('\n');
  const out = [];
  let i = 0;
  const item = /^(\s*)([-*•]|\d+[.)])\s+(.*)$/;
  const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => inline(c.trim()));
  const special = (l, n) => /^\s*```|^#{1,6}\s|^\s*>|^\s*([-*_])(\s*\1){2,}\s*$/.test(l) || item.test(l) || (l.includes('|') && /^\s*\|?\s*:?-{2,}/.test(n || ''));
  const list = (min) => {
    const first = item.exec(L[i]);
    const ord = /\d/.test(first[2]);
    let x = ord ? `<ol start="${parseInt(first[2], 10)}">` : '<ul>';
    while (i < L.length) {
      const m = item.exec(L[i]);
      if (!m) {
        if (!L[i].trim() && item.test(L[i + 1] || '') && item.exec(L[i + 1])[1].length >= min) { i++; continue; }
        break;
      }
      const ind = m[1].length;
      if (ind < min || (ind < min + 2 && /\d/.test(m[2]) !== ord)) break;
      i++;
      let body = inline(m[3]);
      while (i < L.length && L[i].trim()) {
        const n = item.exec(L[i]);
        if (n && n[1].length >= ind + 2) body += list(n[1].length);
        else if (!n && /^\s{2,}/.test(L[i]) && !/^\s*```/.test(L[i])) body += '<br>' + inline(L[i++].trim());
        else break;
      }
      x += `<li>${body}</li>`;
    }
    return x + (ord ? '</ol>' : '</ul>');
  };
  while (i < L.length) {
    const l = L[i];
    if (!l.trim()) { i++; continue; }
    let m;
    if (/^\s*```/.test(l)) {
      const c = [];
      i++;
      while (i < L.length && !/^\s*```\s*$/.test(L[i])) c.push(L[i++]);
      i++;
      out.push(`<pre><code>${escHtml(c.join('\n'))}</code></pre>`);
    } else if ((m = /^(#{1,6})\s+(.*)$/.exec(l))) { const t = m[1].length < 3 ? 'h3' : 'h4'; out.push(`<${t}>${inline(m[2])}</${t}>`); i++; }
    else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(l)) { out.push('<hr>'); i++; }
    else if (/^\s*>/.test(l)) { const c = []; while (i < L.length && /^\s*>/.test(L[i])) c.push(inline(L[i++].replace(/^\s*>\s?/, ''))); out.push(`<blockquote>${c.join('<br>')}</blockquote>`); }
    else if (l.includes('|') && /^\s*\|?\s*:?-{2,}[\s|:-]*$/.test(L[i + 1] || '')) {
      let t = `<tr>${cells(l).map((c) => `<th>${c}</th>`).join('')}</tr>`;
      i += 2;
      while (i < L.length && L[i].includes('|')) t += `<tr>${cells(L[i++]).map((c) => `<td>${c}</td>`).join('')}</tr>`;
      out.push(`<div class="tbl"><table>${t}</table></div>`);
    } else if (item.test(l)) out.push(list(item.exec(l)[1].length));
    else { const c = [inline(l)]; i++; while (i < L.length && L[i].trim() && !special(L[i], L[i + 1])) c.push(inline(L[i++])); out.push(`<p>${c.join('<br>')}</p>`); }
  }
  return out.join('');
}
function mentionHtml(text) {
  const names = S.bots.flatMap((b) => [b.name, ...b.aliases]).concat(ALL).sort((a, b) => b.length - a.length).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return inline(text).replace(new RegExp(`(?<![A-Za-z0-9._/&])[@#](${names.join('|')})`, 'gi'), '<span class="at">$&</span>');
}

/* ---------- 메시지 ---------- */
const bot = (id) => S.bots.find((b) => b.id === id) || S.catalog.find((b) => b.id === id) || { id, name: '삭제된 AI', color: 'slate' };
const room = () => S.rooms.find((r) => r.id === roomId);
const initial = (n) => [...n][0].toUpperCase();
const avatar = (b) => h('span', { className: `av c-${b.color}`, ariaHidden: 'true' }, b.avatar ? h('img', { src: `/api/avatars/${b.id}?v=${b.avatar}`, alt: '' }) : initial(b.name));
const clock = (ts) => {
  const d = new Date(ts);
  const t = d.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
  return h('time', {}, d.toDateString() === new Date().toDateString() ? t : `${d.getMonth() + 1}월 ${d.getDate()}일 ${t}`);
};
function render(m) {
  if (m.kind === 'system') return h('li', { className: 'sys' }, m.text, m.meta.action === 'drive' && !S.calendar.drive ? h('button', { type: 'button', className: 'text', onclick: guard(allowDrive) }, S.calendar.connected ? ' 구글에서 허용' : ' 구글 연동 열기') : '');
  if (m.kind === 'user') {
    const body = h('div', { className: 'body', innerHTML: (m.meta.files && m.text === '(사진)') || (m.meta.docs && m.text === '(파일)') ? '' : mentionHtml(m.text) });
    if (m.meta.docs) body.prepend(docsEl(m.meta.docs));
    if (m.meta.files) body.prepend(photos(m.meta.files));
    if (m.meta.reply) body.prepend(h('button', { type: 'button', className: 'quote', onclick: () => jumpTo(m.meta.reply.id) }, h('b', {}, `${bot(m.meta.reply.author).name}에게 답장`), h('span', {}, plain(m.meta.reply.text))));
    const notes = [];
    if (m.meta.removed) notes.push(`${m.meta.removed.join(', ')}: 지우고 보냈어요. 필요한 사이트나 앱에 직접 입력해 주세요.`);
    if (m.meta.hidden) notes.push(`${m.meta.hidden.join(', ')}: 여기에만 보이고 AI에게는 가려져요.`);
    const note = notes.length ? h('p', { className: 'safe' }, notes.join(' ')) : null;
    return h('li', { className: 'mine' }, body, clock(m.ts), note);
  }
  const b = bot(m.author);
  const body = h('div', { className: 'body' });
  const foot = h('div', { className: 'foot' });
  if (m.status === 'waiting') {
    body.classList.add('hand');
    const ta = h('textarea', { placeholder: `${b.name} 앱에서 받은 답을 붙여 넣으세요`, ariaLabel: `${b.name}의 답` });
    const acts = h('div', { className: 'acts' }, h('button', { className: 'text', onclick: () => copy(m.meta.request, `복사했어요. ${b.name} 앱에 붙여 넣으세요.`) }, '요청 복사'),
      h('button', { className: 'primary', onclick: guard(() => api('POST', `/messages/${m.id}/answer`, { text: ta.value })) }, '답 올리기'));
    const req = h('div', { className: 'req' }, m.meta.request);
    const c = S.catalog.find((x) => x.id === b.id);
    const pics = m.meta.files ? h('p', { className: 'wait' }, `첨부 사진 ${m.meta.files.length}장은 위 메시지에서 길게 누르거나 저장해서 ${b.name} 앱에 같이 보내세요.`) : null;
    if (c?.box) {
      body.append(h('p', {}, m.meta.taken ? `${b.name} 앱이 ${clock(m.meta.taken).textContent}에 요청을 가져갔어요. 끝나면 답이 올라와요.` : c.boxSeen ? `${b.name} 앱이 다음에 확인하러 올 때 가져가요. 답은 자동으로 올라와요.` : `${b.name} 앱이 아직 한 번도 확인하러 오지 않았어요. AI 친구에서 연결 문장을 다시 보내 주세요.`),
        h('details', {}, h('summary', {}, '직접 옮기기'), pics, req, ta, acts));
    } else body.append(h('p', {}, `요청을 복사해 ${b.name} 앱에 보내고, 받은 답을 여기에 올려 주세요.`), pics, req, ta, acts);
  } else {
    body.classList.add('md');
    if (m.text) body.innerHTML = markdown(m.text);
    else if (m.status === 'streaming') body.append(h('p', { className: 'wait' }, '답변을 준비하고 있어요…'));
    if (m.status === 'error') body.append(h('p', { className: 'err' }, m.meta.error));
    if (m.status === 'stopped') body.append(h('p', { className: 'wait' }, '답변을 중지했어요.'));
    if (m.meta.note) body.append(h('p', { className: 'wait' }, m.meta.note));
    if (m.meta.docs?.length) body.append(docsEl(m.meta.docs));
    if (m.meta.plans?.length) body.append(plansEl(m));
    if (m.meta.edits?.length) body.append(editsEl(m));
    if (m.meta.links?.length) body.append(h('ul', { className: 'links' }, ...m.meta.links.map((l) => h('li', {}, h('a', { href: l.url, target: '_blank', rel: 'noopener noreferrer' }, l.title)))));
    if (m.status === 'streaming') foot.append(h('button', { className: 'text', onclick: guard(() => api('POST', `/messages/${m.id}/stop`, {})) }, '중지'));
    else if (m.text) foot.append(h('button', { className: 'text', onclick: () => setReply(m) }, '답장'), h('button', { className: 'text', onclick: () => copy(m.text, '답변을 복사했어요.') }, '복사'));
    if (m.meta.pasted) foot.append('직접 옮긴 답');
  }
  return h('li', { className: `msg bot c-${b.color}` }, avatar(b), h('div', {}, h('div', { className: 'who' }, h('b', {}, b.name), clock(m.ts), m.meta.why ? h('span', { className: 'why' }, `${m.meta.why} 담당으로 고름`) : m.meta.via ? h('span', { className: 'why' }, m.meta.via) : null), body, foot));
}
// 첨부 파일. 드라이브에서 가져온 것은 드라이브에서 열고, 나머지는 내려받는다.
const docsEl = (list) => h('div', { className: 'docs' }, ...list.map((d) => h('a', d.link ? { href: d.link, target: '_blank', rel: 'noopener noreferrer' } : { href: `/api/files/${d.id}`, download: d.name }, h('span', {}, d.name), h('small', {}, d.link ? '드라이브' : kb(d.size)))));
// AI가 제안한 드라이브 작업 카드 문구
const EDIT_DONE = {
  create: { done: '새 시트를 만들었어요', no: '만들지 않았어요', busy: '시트를 만드는 중…' },
  style: { done: '시트를 꾸몄어요', no: '꾸미지 않았어요', busy: '시트를 꾸미는 중…' },
  slides: { done: '슬라이드를 만들었어요', no: '만들지 않았어요', busy: '슬라이드를 만드는 중…' },
  doc: { done: '문서를 만들었어요', no: '만들지 않았어요', busy: '문서를 만드는 중…' },
  folder: { done: '폴더를 만들었어요', no: '만들지 않았어요', busy: '폴더를 만드는 중…' },
  move: { done: '옮겼어요', no: '옮기지 않았어요', busy: '옮기는 중…' },
  rename: { done: '이름을 바꿨어요', no: '바꾸지 않았어요', busy: '바꾸는 중…' },
  trash: { done: '휴지통으로 옮겼어요 (30일 안에 되살릴 수 있어요)', no: '지우지 않았어요', busy: '휴지통으로 옮기는 중…' },
  raw: { done: '고쳤어요', no: '고치지 않았어요', busy: '고치는 중…' },
  share: { done: '공유했어요', no: '공유하지 않았어요', busy: '공유하는 중…' },
  purge: { done: '영구 삭제했어요', no: '지우지 않았어요', busy: '지우는 중…' },
};
const inFolder = (e) => (e.folder ? ' · 폴더 안에' : '');
const editTitle = (e) => ({
  style: `시트 꾸미기 · ${e.range || '첫 시트'}`, create: `새 구글 시트 만들기 · ${e.title}`, slides: `새 구글 슬라이드 만들기 · ${e.title}`, doc: `새 구글 문서 만들기 · ${e.title}`,
  raw: '구글 파일 고치기', share: `공유 · ${e.who === '링크' ? '링크가 있는 누구나' : e.who} (${e.role})`, purge: '영구 삭제 (되살릴 수 없어요)',
  folder: `새 폴더 만들기 · ${e.title}`, move: '파일 옮기기', rename: `이름 바꾸기 → ${e.title}`, trash: '휴지통으로 옮기기', write: `시트 덮어쓰기 · ${e.range}부터`,
}[e.op] || `시트 행 추가 · ${e.range}`);
const editSub = (e) => {
  if (e.op === 'style') return `머리 행 ${e.color}, 줄마다 번갈아 색, 필터, 열 너비 맞춤`;
  if (e.op === 'slides') return `${e.slides.length}장 · ${e.color}${inFolder(e)}`;
  if (e.op === 'doc') return `구글 문서${inFolder(e)}`;
  if (e.op === 'folder') return `드라이브${e.folder ? ' 폴더 안' : ' 맨 바깥'}에 만들어요`;
  if (e.op === 'move') return `${e.name ? e.name + ' · ' : ''}파일 #${e.id.slice(0, 8)}… → 폴더 #${e.folder.slice(0, 8)}…`;
  if (e.op === 'raw') return `${e.name ? e.name + ' · ' : ''}파일 #${e.id.slice(0, 8)}… · 요청 ${e.requests.length}개`;
  if (e.op === 'share' || e.op === 'purge') return `${e.name ? e.name + ' · ' : ''}파일 #${e.id.slice(0, 8)}… · 항상 확인을 눌러야 해요`;
  if (e.op === 'rename' || e.op === 'trash' || e.op === 'share' || e.op === 'purge') return `${e.name ? e.name + ' · ' : ''}파일 #${e.id.slice(0, 8)}…`;
  return `${e.rows.length}행 × ${Math.max(0, ...e.rows.map((r) => r.length))}열${e.color ? ` · ${e.color} 꾸미기` : ''}${inFolder(e)}`;
};
// AI가 제안한 시트 수정. 내가 확인을 눌러야 구글 시트에 들어간다.
function editsEl(m) {
  const done = { done: '시트에 반영했어요', no: '반영하지 않았어요', busy: '시트에 반영하는 중…' };
  return h('ul', { className: 'plans' }, ...m.meta.edits.map((e, i) => h('li', {},
    h('b', {}, editTitle(e)), h('span', {}, editSub(e)),
    !e.rows.length ? null : h('div', { className: 'grid' }, h('table', {}, ...e.rows.slice(0, e.op === 'slides' ? 12 : 6).map((r) => h('tr', {}, ...r.slice(0, 8).map((c) => h('td', {}, c)))))), e.more ? h('small', {}, `… ${e.more}줄 더`) : e.rows.length > (e.op === 'slides' ? 12 : 6) ? h('small', {}, `… ${e.rows.length - (e.op === 'slides' ? 12 : 6)}${e.op === 'slides' ? '장' : '행'} 더`) : null,
    e.error ? h('p', { className: 'err' }, e.error) : null,
    e.state === 'wait' ? h('div', { className: 'acts' },
      h('button', { className: 'text', onclick: guard(() => api('POST', `/messages/${m.id}/edits/${i}`, { ok: false })) }, '취소'),
      h('button', { className: 'primary', onclick: guard(async () => { await api('POST', `/messages/${m.id}/edits/${i}`, { ok: true }); toast((EDIT_DONE[e.op] || done).done + '.'); }) }, '확인'))
      : h('small', {}, ((EDIT_DONE[e.op] || done)[e.state] || '') + (e.auto ? ' (바로 반영)' : ''), e.state === 'done' && e.link ? h('a', { href: e.link, target: '_blank', rel: 'noopener noreferrer' }, { raw: ' 파일 열기', share: ' 파일 열기', slides: ' 슬라이드 열기', doc: ' 문서 열기', folder: ' 폴더 열기', move: ' 폴더 열기', trash: ' 휴지통 열기', rename: ' 파일 열기' }[e.op] || ' 시트 열기') : ''))));
}
// AI가 제안한 일정. 내가 확인을 눌러야 구글 캘린더에 들어간다.
const day = (x) => (x ? `${Number(x.date.slice(5, 7))}/${Number(x.date.slice(8))}${x.time ? ' ' + x.time : ''}` : '');
function planText(p) {
  const time = p.start ? (p.end && (p.end.date !== p.start.date || p.end.time !== p.start.time) ? `${day(p.start)} ~ ${p.end.date === p.start.date ? p.end.time : day(p.end)}` : day(p.start)) + (p.start.time ? '' : ' 종일') : '';
  return [p.title || (p.op === 'edit' ? '(제목 그대로)' : ''), time, p.where].filter(Boolean).join(' · ');
}
function plansEl(m) {
  const done = { done: '캘린더에 넣었어요', no: '넣지 않았어요', busy: '캘린더에 넣는 중…' };
  return h('ul', { className: 'plans' }, ...m.meta.plans.map((p, i) => h('li', {},
    h('b', {}, p.op === 'add' ? '일정 추가' : '일정 수정'), h('span', {}, planText(p)),
    p.error ? h('p', { className: 'err' }, p.error) : null,
    p.state === 'wait' ? h('div', { className: 'acts' },
      h('button', { className: 'text', onclick: guard(() => api('POST', `/messages/${m.id}/plans/${i}`, { ok: false })) }, '취소'),
      h('button', { className: 'primary', onclick: guard(async () => { await api('POST', `/messages/${m.id}/plans/${i}`, { ok: true }); toast('구글 캘린더에 넣었어요.'); }) }, '확인'))
      : h('small', {}, done[p.state] || '', p.state === 'done' && p.link ? h('a', { href: p.link, target: '_blank', rel: 'noopener noreferrer' }, ' 캘린더에서 보기') : ''))));
}
const photos = (ids) => h('div', { className: 'photos' }, ...ids.map((id, i) => h('button', { type: 'button', ariaLabel: `사진 ${i + 1} 크게 보기`, onclick: () => showPhoto(id) }, h('img', { src: `/api/files/${id}`, alt: `첨부한 사진 ${i + 1}`, onload: () => { if (wasEnd) toEnd(); } }))));
const photoDlg = $('#photoDlg');
function showPhoto(id) { $('img', photoDlg).src = `/api/files/${id}`; photoDlg.showModal(); }
photoDlg.onclick = () => photoDlg.close();
const plain = (t) => t.replace(/[*_`#>]+/g, '').replace(/\s+/g, ' ').trim();
function jumpTo(id) {
  const n = nodes.get(id);
  if (!n) return toast('더 위에 있는 메시지예요. ‘이전 대화 보기’를 눌러 주세요.');
  n.scrollIntoView({ block: 'center' });
  n.classList.add('flash');
  setTimeout(() => n.classList.remove('flash'), 1200);
}
const log = $('#log');
const atEnd = () => log.scrollHeight - log.scrollTop - log.clientHeight < 90;
const toEnd = () => { log.scrollTop = log.scrollHeight; $('#jump').hidden = true; };
let wasEnd = true; // 사진이 늦게 떠도 맨 아래에 머물게
log.addEventListener('scroll', () => { wasEnd = atEnd(); if (wasEnd) $('#jump').hidden = true; }, { passive: true });
$('#jump').onclick = toEnd;

function put(m) {
  const stick = atEnd();
  const old = nodes.get(m.id);
  msgs.set(m.id, m);
  const el = render(m);
  el.dataset.id = m.id;
  nodes.set(m.id, el);
  if (old) old.replaceWith(el); else $('#list').append(el);
  if (stick || (m.kind === 'user' && !old)) toEnd(); else if (!old) $('#jump').hidden = false;
}
let painting = new Set();
function onDelta(d) {
  if (d.room !== roomId) return;
  const m = msgs.get(d.id);
  if (!m) return;
  if (d.at > m.text.length) { loadRoom().catch(() => {}); return; }
  m.text = m.text.slice(0, d.at) + d.text;
  if (!painting.size) requestAnimationFrame(() => { const stick = atEnd(); for (const id of painting) { const n = nodes.get(id); const x = msgs.get(id); if (n && x?.status === 'streaming') $('.body', n).innerHTML = markdown(x.text); } painting = new Set(); if (stick) toEnd(); });
  painting.add(d.id);
}

let loadSeq = 0;
async function loadRoom() {
  const id = roomId;
  const seq = ++loadSeq;
  const { list, more } = await api('GET', `/rooms/${id}/messages`);
  if (id !== roomId || seq !== loadSeq) return;
  // 붙여 넣던 피클 답은 새로고침 뒤에도 남긴다.
  const drafts = new Map([...nodes].map(([k, n]) => [k, $('textarea', n)?.value]).filter((x) => x[1]));
  msgs = new Map(list.map((m) => [m.id, m]));
  nodes = new Map(list.map((m) => { const n = render(m); n.dataset.id = m.id; return [m.id, n]; }));
  for (const [k, v] of drafts) { const t = nodes.has(k) && $('textarea', nodes.get(k)); if (t) t.value = v; }
  $('#list').replaceChildren(...nodes.values());
  if (!list.length) $('#list').append(h('li', { className: 'sys' }, S.bots.length ? '아래에서 AI를 골라 첫 메시지를 보내 보세요.' : '왼쪽 메뉴의 ‘친구 추가’에서 AI를 먼저 불러 주세요.'));
  $('#older').hidden = !more;
  toEnd();
}
$('#older').onclick = guard(async () => {
  const first = Math.min(...msgs.keys());
  const { list, more } = await api('GET', `/rooms/${roomId}/messages?before=${first}`);
  const gap = log.scrollHeight - log.scrollTop;
  const fresh = list.filter((m) => !msgs.has(m.id)).map((m) => { msgs.set(m.id, m); const n = render(m); n.dataset.id = m.id; nodes.set(m.id, n); return n; });
  $('#list').prepend(...fresh);
  $('#older').hidden = !more;
  log.scrollTop = log.scrollHeight - gap;
});

/* ---------- 방 ---------- */
// 뮤즈와 피클은 마지막으로 확인하러 온 때를 보고 정한다.
function linkState(c) {
  if (!c?.manual) return c?.ready ? (c.quota ? '한도 초과' : '연결됨') : '연결 필요';
  if (!c.box) return '연결 필요';
  if (!c.boxSeen) return '첫 확인 대기';
  return Date.now() - c.boxSeen < 30 * 60e3 ? '연결됨' : '30분 넘게 확인 없음';
}
function paintState() {
  checkVersion();
  if (!room()) roomId = S.rooms[0].id;
  if (!renaming || !S.rooms.some((r) => r.id === renaming)) $('#rooms').replaceChildren(...S.rooms.map((r) => {
    const b = h('button', { className: 'go', onclick: () => { openRoom(r.id); drawer(false); } }, h('span', {}, r.name), unread[r.id] ? h('b', { ariaLabel: `새 메시지 ${unread[r.id]}개` }, String(unread[r.id])) : null);
    if (r.id === roomId) b.setAttribute('aria-current', 'true');
    const more = h('button', { type: 'button', className: 'more', ariaLabel: `${r.name} 메뉴`, 'aria-haspopup': 'menu', onclick: (e) => { e.stopPropagation(); roomMenu(r, more); } }, dots());
    return h('li', { 'data-id': r.id }, b, more);
  }));
  $('#calBtn small').textContent = S.calendar.error ? '끊김' : S.calendar.full ? '캘린더·드라이브' : S.calendar.drive ? '드라이브 권한 넓히기' : S.calendar.connected ? '캘린더만' : '꺼짐';
  $('#calBtn').classList.toggle('bad', !!S.calendar.error);
  if (calDlg.open) paintCal();
  paintPush();
  $('#logBtn small').textContent = S.errorsToday ? `오늘 실패 ${S.errorsToday}` : '';
  $('#logBtn').classList.toggle('bad', !!S.errorsToday);
  $('#backupBtn small').textContent = backupState();
  $('#backupBtn').classList.toggle('bad', !!S.backup.error);
  if (backupDlg.open) paintBackup();
  const r = room();
  const here = S.bots.filter((b) => r.bots.includes(b.id));
  $('#roomName').textContent = r.name;
  $('#roomWho').textContent = here.map((b) => b.name).join(', ') || 'AI 친구를 초대해 보세요';
  const lead = here.find((b) => b.id === r.lead);
  input.placeholder = here.length && r.lead === 'auto' ? '그냥 말하면 알맞은 AI가 답해요' : lead ? `${lead.name}에게 바로 말하기` : here.length ? `@${here[0].name} 이거 정리해 줘` : '메모 남기기';
  $('#friends').replaceChildren(...S.bots.map((b) => h('li', {}, h('button', { onclick: () => { drawer(false); openFriends(); } }, avatar(b), h('span', {}, b.name), h('small', {}, linkState(S.catalog.find((c) => c.id === b.id)))))));
  const none = !S.bots.length;
  $('#banner').hidden = !none && here.length > 0;
  $('#banner').replaceChildren(none ? '아직 AI 친구가 없어요. ' : '이 대화에는 AI가 없어요. ', h('button', { className: 'text', onclick: () => (none ? openFriends() : openRoomDlg(room())) }, none ? '친구 추가' : '초대하기'));
  $('#chips').replaceChildren(...here.map((b) => h('button', { type: 'button', className: `c-${b.color}`, onclick: () => insertMention(b.name) }, '@' + b.name)),
    ...(here.length > 1 ? [h('button', { type: 'button', onclick: () => insertMention('모두') }, '@모두')] : []));
  const n = Object.values(unread).reduce((a, b) => a + b, 0);
  document.title = n ? `(${n}) 이종AI` : '이종AI';
}
function openRoom(id) {
  if (id === roomId) return;
  store.set('draft:' + roomId, input.value);
  roomId = id;
  delete unread[id];
  store.set('room', id);
  setReply(null);
  shots = [];
  paintShots();
  input.value = store.get('draft:' + id) || '';
  grow();
  paintState();
  loadRoom().catch((e) => toast(e.message));
}
const drawer = (on) => { $('#side').classList.toggle('open', on); $('#shade').hidden = !on; };
$('#menu').onclick = () => drawer(true);
$('#shade').onclick = () => drawer(false);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { if (pick) closePicker(); else if (!document.querySelector('dialog[open]')) setReply(null); drawer(false); } });

/* ---------- 입력창 ---------- */
const input = $('#input');
const grow = () => { input.style.height = 'auto'; input.style.height = input.scrollHeight + 2 + 'px'; };
let pick = null; // {from, items, at}
function closePicker() { pick = null; $('#picker').hidden = true; }
function updatePicker() {
  const m = /(?:^|[^A-Za-z0-9._&])([@#])([^\s@#]*)$/.exec(input.value.slice(0, input.selectionStart));
  if (!m) return closePicker();
  const w = m[2].toLowerCase();
  const list = S.bots.filter((b) => room().bots.includes(b.id)).map((b) => ({ b, names: [b.name, ...b.aliases] }));
  if (m[1] === '@') list.push({ b: { name: '모두', color: 'slate' }, names: ALL });
  const items = list.filter((x) => x.names.some((n) => n.toLowerCase().startsWith(w))).map((x) => x.b);
  if (!items.length) return closePicker();
  pick = { from: input.selectionStart - m[2].length - 1, items, at: 0, mark: m[1] };
  paintPicker();
}
function paintPicker() {
  $('#picker').replaceChildren(...pick.items.map((b, i) => h('button', { type: 'button', role: 'option', ariaSelected: String(i === pick.at), onpointerdown: (e) => e.preventDefault(), onclick: () => choose(i) }, avatar(b), b.name)));
  $('#picker').hidden = false;
}
function choose(i) {
  const { from, items, mark } = pick;
  const end = input.selectionStart;
  input.setRangeText(`${mark}${items[i].name} `, from, end, 'end');
  closePicker();
  input.focus();
  grow();
}
function insertMention(name) {
  const p = input.selectionStart;
  const pad = p && !/\s$/.test(input.value.slice(0, p)) ? ' ' : '';
  input.setRangeText(`${pad}@${name} `, p, input.selectionEnd, 'end');
  input.focus();
  closePicker();
  grow();
}
input.addEventListener('input', () => { grow(); updatePicker(); });
input.addEventListener('blur', () => setTimeout(closePicker, 120));
const touch = matchMedia('(pointer: coarse)').matches;
input.addEventListener('keydown', (e) => {
  if (e.isComposing || e.keyCode === 229) return; // 한글 조합 중
  if (pick) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); pick.at = (pick.at + (e.key === 'ArrowDown' ? 1 : pick.items.length - 1)) % pick.items.length; return paintPicker(); }
    if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); return choose(pick.at); }
  }
  if (e.key === 'Enter' && !e.shiftKey && !touch) { e.preventDefault(); $('#composer').requestSubmit(); }
});
let reply = null; // 답장할 메시지
/* ---------- 밀어서 답장, 왼쪽 끝에서 밀어 메뉴 열기 (손가락으로 쓸 때) ---------- */
const canReply = (m) => m?.kind === 'bot' && m.text && !['streaming', 'waiting'].includes(m.status);
const overlayMenu = () => getComputedStyle($('#side')).position === 'fixed'; // 좁은 화면에서만 메뉴가 서랍처럼 열린다
let swipe = null;
document.addEventListener('pointerdown', (e) => {
  const open = $('#side').classList.contains('open');
  // 메뉴가 열려 있으면 어디서 밀든 닫는다. 그 밖에는 버튼·입력칸 위에서 시작한 건 무시한다.
  if (e.pointerType === 'mouse' || e.target.closest('dialog') || (!open && e.target.closest('button, a, input, textarea, select, summary'))) { swipe = null; return; }
  const edge = !open && overlayMenu() && e.clientX < 32;
  const li = !edge && !open && e.target.closest('#list > li');
  swipe = { x: e.clientX, y: e.clientY, dx: 0, dir: null, edge, open, li: li && canReply(msgs.get(Number(li.dataset.id))) ? li : null };
}, { passive: true });
document.addEventListener('pointermove', (e) => {
  if (!swipe) return;
  const dx = e.clientX - swipe.x;
  const dy = e.clientY - swipe.y;
  if (!swipe.dir && Math.hypot(dx, dy) > 10) swipe.dir = Math.abs(dx) > Math.abs(dy) * 1.5 ? 'x' : 'y';
  if (swipe.dir !== 'x') return;
  swipe.dx = dx;
  if (swipe.li) {
    swipe.li.style.transform = `translateX(${Math.max(-72, Math.min(72, dx))}px)`;
    swipe.li.classList.toggle('swiped', Math.abs(dx) > 56);
  }
}, { passive: true });
const swipeEnd = () => {
  const s = swipe;
  swipe = null;
  if (!s) return;
  if (s.li) {
    s.li.style.transform = '';
    s.li.classList.remove('swiped');
    if (s.dir === 'x' && Math.abs(s.dx) > 56) { setReply(msgs.get(Number(s.li.dataset.id))); navigator.vibrate?.(10); input.focus(); }
  } else if (s.dir === 'x' && s.edge && s.dx > 48) drawer(true);
  else if (s.dir === 'x' && s.open && s.dx < -48) drawer(false);
};
document.addEventListener('pointerup', swipeEnd);
document.addEventListener('pointercancel', swipeEnd);

function setReply(m) {
  reply = m;
  $('#replyBar').hidden = !m;
  if (!m) return;
  $('#replyTo').replaceChildren(h('b', {}, `${bot(m.author).name}에게 답장`), h('span', {}, plain(m.text).slice(0, 120)));
  input.focus();
}
$('#replyOff').onclick = () => { setReply(null); input.focus(); };
/* ---------- 사진 ---------- */
const MAX_SHOTS = 4;
let shots = []; // {id, url}
let docs = []; // {id, name, size, cut}
let loading = 0;
const MAX_DOCS = 3;
const kb = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}MB` : `${Math.max(1, Math.round(n / 1e3))}KB`);
function paintShots() {
  $('#shots').hidden = !shots.length && !docs.length && !loading;
  $('#shots').replaceChildren(...shots.map((s, i) => h('div', {}, h('img', { src: s.url, alt: `보낼 사진 ${i + 1}` }), h('button', { type: 'button', ariaLabel: `사진 ${i + 1} 빼기`, onclick: () => { shots.splice(i, 1); paintShots(); } }, '×'))),
    ...docs.map((d, i) => h('div', { className: 'doc' }, h('span', {}, d.name), h('small', {}, kb(d.size)), h('button', { type: 'button', ariaLabel: `${d.name} 빼기`, onclick: () => { docs.splice(i, 1); paintShots(); } }, '×'))),
    h('p', {}, loading ? '올리고 있어요…' : docs.some((d) => d.cut) ? '파일이 길어서 AI에게는 앞부분만 전해져요.' : shots.length ? '사진 속 개인정보는 자동으로 가려지지 않아요.' : '파일 속 글자를 AI들이 읽고 답해요.'));
}
// 크기를 줄이고 다시 저장한다. 그러면 사진에 숨은 위치 정보도 지워진다.
async function shrink(file, max = 1600, crop = false) {
  const img = new Image();
  const src = URL.createObjectURL(file);
  try {
    img.src = src;
    await img.decode().catch(() => { throw new Error('이 사진은 열 수 없어요. JPG나 PNG로 바꿔서 올려 주세요.'); });
    if (crop) { // 아이콘: 가운데를 정사각형으로 잘라 작게 줄인다
      const side = Math.min(img.naturalWidth, img.naturalHeight);
      const c = h('canvas', { width: max, height: max });
      const g = c.getContext('2d');
      g.fillStyle = '#fff';
      g.fillRect(0, 0, max, max);
      g.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, max, max);
      return { blob: await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.9)) };
    }
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = h('canvas', { width: Math.max(1, Math.round(img.naturalWidth * k)), height: Math.max(1, Math.round(img.naturalHeight * k)) });
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0, c.width, c.height);
    return { blob: await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.88)), url: c.toDataURL('image/jpeg', 0.6) };
  } finally { URL.revokeObjectURL(src); }
}
const isPhoto = (f) => f.type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name);
function addFiles(files) {
  addPhotos([...files].filter(isPhoto));
  addDocs([...files].filter((f) => !isPhoto(f)));
}
async function addDocs(list) {
  if (!list.length) return;
  const room0 = roomId;
  if (docs.length + list.length > MAX_DOCS) toast(`파일은 한 번에 ${MAX_DOCS}개까지 보낼 수 있어요.`);
  for (const f of list.slice(0, Math.max(0, MAX_DOCS - docs.length))) {
    if (f.size > 20e6) { toast(`${f.name}: 20MB까지 올릴 수 있어요.`); continue; }
    loading++;
    paintShots();
    try {
      const r = await fetch('/api/docs', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(f.name) }, body: f });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(`${f.name}: ${j.error || '파일을 올리지 못했어요.'}`);
      if (room0 === roomId) docs.push(j);
    } catch (e) { toast(e.message); } finally { loading--; paintShots(); }
  }
  input.focus();
}
async function addPhotos(files) {
  const list = [...files];
  if (!list.length) return;
  const room0 = roomId;
  if (shots.length + loading + list.length > MAX_SHOTS) toast(`사진은 한 번에 ${MAX_SHOTS}장까지 보낼 수 있어요.`);
  for (const f of list.slice(0, Math.max(0, MAX_SHOTS - shots.length - loading))) {
    loading++;
    paintShots();
    try {
      const { blob, url } = await shrink(f);
      const r = await fetch('/api/files', { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || '사진을 올리지 못했어요.');
      if (room0 === roomId) shots.push({ id: j.id, url });
    } catch (e) { toast(e.message); } finally { loading--; paintShots(); }
  }
  input.focus();
}
$('#attach').onclick = () => $('#file').click();
$('#file').onchange = (e) => { const f = [...e.target.files]; e.target.value = ''; addFiles(f); };
input.addEventListener('paste', (e) => { if (e.clipboardData.files.length) { e.preventDefault(); addFiles(e.clipboardData.files); } });
$('#chat').addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); $('#chat').classList.add('drop'); } });
$('#chat').addEventListener('dragleave', (e) => { if (!$('#chat').contains(e.relatedTarget)) $('#chat').classList.remove('drop'); });
$('#chat').addEventListener('drop', (e) => { e.preventDefault(); $('#chat').classList.remove('drop'); addFiles(e.dataTransfer.files); });

let sending = false;
$('#composer').onsubmit = guard(async (e) => {
  e.preventDefault();
  const text = input.value.trim();
  if (loading) return toast('파일을 올리고 있어요. 잠시만요.');
  if ((!text && !shots.length && !docs.length) || sending) return;
  sending = true;
  $('#send').disabled = true;
  const target = roomId;
  try {
    await api('POST', `/rooms/${target}/messages`, { text, reply: reply?.id, files: shots.map((x) => x.id), docs: docs.map((x) => x.id) });
    store.set('draft:' + target, '');
    if (target === roomId) { input.value = ''; setReply(null); shots = []; docs = []; paintShots(); grow(); closePicker(); }
  } finally { sending = false; $('#send').disabled = false; }
});

/* ---------- 방 만들기·초대 ---------- */
const roomDlg = $('#roomDlg');
let editing = null;
function openRoomDlg(r) {
  editing = r;
  $('h2', roomDlg).textContent = r ? '초대·관리' : '새 대화';
  $('[name=name]', roomDlg).value = r ? r.name : '';
  $('.checks', roomDlg).replaceChildren(...S.bots.map((b) => h('label', {}, h('input', { type: 'checkbox', value: b.id, checked: r ? r.bots.includes(b.id) : true }), b.name)));
  const lead = $('[name=lead]', roomDlg);
  const fill = (v) => { const on = [...roomDlg.querySelectorAll('.checks :checked')].map((x) => x.value); lead.replaceChildren(h('option', { value: 'auto', selected: v === 'auto' }, '알아서 고르기'), ...S.bots.filter((b) => on.includes(b.id)).map((b) => h('option', { value: b.id, selected: b.id === v }, `항상 ${b.name}`)), h('option', { value: '', selected: v === '' }, '답하지 않기 (메모)')); };
  fill(r ? r.lead : 'auto');
  $('.checks', roomDlg).onchange = () => fill(lead.value);
  $('.del', roomDlg).hidden = !r;
  $('.ok', roomDlg).textContent = r ? '저장' : '만들기';
  $('.err', roomDlg).hidden = true;
  drawer(false);
  roomDlg.showModal();
}
const dlgGuard = (dlg, fn) => async (e) => { e?.preventDefault(); try { await fn(e); } catch (x) { const p = $('.err', dlg); p.textContent = x.message; p.hidden = false; } };
$('#newRoom').onclick = $('#newTop').onclick = guard(async () => { const { id } = await api('POST', '/rooms', {}); await refresh(); openRoom(id); drawer(false); input.focus(); });
$('#roomInfo').onclick = $('#invite').onclick = () => openRoomDlg(room());
$('form', roomDlg).onsubmit = dlgGuard(roomDlg, async () => {
  const body = { name: $('[name=name]', roomDlg).value, bots: [...roomDlg.querySelectorAll('.checks :checked')].map((x) => x.value), lead: $('[name=lead]', roomDlg).value };
  if (editing) await api('PATCH', `/rooms/${editing.id}`, body);
  else { const { id } = await api('POST', '/rooms', body); await refresh(); openRoom(id); }
  roomDlg.close();
});
let armed = 0;
$('.del', roomDlg).onclick = dlgGuard(roomDlg, async (e) => {
  const b = $('.del', roomDlg);
  if (Date.now() - armed > 4000) { armed = Date.now(); b.textContent = '정말 지우기'; setTimeout(() => { b.textContent = '대화 삭제'; }, 4000); return; }
  armed = 0;
  await api('DELETE', `/rooms/${editing.id}`);
  b.textContent = '대화 삭제';
  roomDlg.close();
});
const dots = () => { const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true'); svg.innerHTML = '<circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/>'; return svg; };
// 대화 목록의 ⋮ 메뉴: 이름 바꾸기, 초대·관리, 삭제
let renaming = null;
const menu = $('#roomMenu');
function roomMenu(r, btn) {
  let sure = false;
  const del = h('button', { type: 'button', role: 'menuitem', className: 'danger', onclick: guard(async () => {
    if (!sure) { sure = true; del.textContent = '한 번 더 누르면 삭제'; return; }
    menu.hidePopover();
    await api('DELETE', `/rooms/${r.id}`);
    toast('대화를 삭제했어요.');
  }) }, '삭제');
  menu.replaceChildren(
    h('button', { type: 'button', role: 'menuitem', onclick: () => { menu.hidePopover(); renameRoom(r); } }, '이름 바꾸기'),
    h('button', { type: 'button', role: 'menuitem', onclick: () => { menu.hidePopover(); openRoomDlg(r); } }, '초대·관리'),
    del);
  const box = btn.getBoundingClientRect();
  menu.style.top = `${Math.min(box.bottom + 4, innerHeight - 160)}px`;
  menu.style.left = `${Math.max(8, Math.min(box.right - 180, innerWidth - 188))}px`;
  btn.setAttribute('aria-expanded', 'true');
  menu.onToggle ??= menu.addEventListener('toggle', (e) => { if (e.newState === 'closed') document.querySelectorAll('#rooms .more[aria-expanded]').forEach((b) => b.removeAttribute('aria-expanded')); });
  menu.showPopover();
  menu.querySelector('button').focus();
}
function renameRoom(r) {
  const li = $(`#rooms li[data-id="${r.id}"]`);
  if (!li) return;
  renaming = r.id;
  const box = h('input', { value: r.name, maxLength: 40, ariaLabel: '대화 제목' });
  let done = false;
  const finish = guard(async (save) => {
    if (done) return;
    done = true;
    renaming = null;
    const name = box.value.trim();
    try { if (save && name && name !== r.name) await api('PATCH', `/rooms/${r.id}`, { name }); } finally { paintState(); }
  });
  box.onkeydown = (e) => { if (e.isComposing) return; if (e.key === 'Enter') { e.preventDefault(); finish(true); } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); } };
  box.onblur = () => finish(true);
  li.replaceChildren(box);
  box.focus();
  box.select();
}

for (const b of document.querySelectorAll('dialog .cancel')) b.onclick = () => b.closest('dialog').close();

/* ---------- AI 친구 ---------- */
const friendDlg = $('#friendDlg');
let busy = null; // 연결 중인 AI
let unlink = null; // 연결 해제를 한 번 더 물어볼 AI
let code = null; // 일회용 코드 로그인 {id, url, code}
let boxText = null; // 앱에 보낼 연결 문장 {id, text, token}
let guide = null; // 로그인 순서를 펼쳐 보여 줄 AI
function openFriends() { unlink = boxText = null; $('.err', friendDlg).hidden = true; paintFriends(); friendDlg.showModal(); }
const act = (fn) => dlgGuard(friendDlg, async () => { $('.err', friendDlg).hidden = true; try { await fn(); } finally { await refresh(); paintFriends(); } });
const addFriend = (c) => api('POST', '/friends', { provider: c.id, room: roomId });
async function webLogin(c) {
  busy = c.id;
  code = null;
  paintFriends();
  try {
    const r = await api('POST', `/providers/${c.id}/login`, {});
    if (r.error) throw new Error(`로그인 코드를 받지 못했어요. ${r.error}`);
    code = { id: c.id, ...r };
  } finally { busy = null; }
}
function openLogin() {
  copy(code.code, '코드를 복사했어요. 열린 창에 붙여 넣으세요.');
  window.open(code.url, 'ezlogin', 'popup,width=520,height=740');
}
async function makeBox(c) {
  const { token } = await api('POST', `/providers/${c.id}/box`, {});
  const u = `${location.origin}/api/box`;
  boxText = { id: c.id, token, text: ['내 개인 단톡방(이종AI)과 연결해 줘.', `주소: ${u}`,
    c.secretPrompt ? '열쇠: 보안 입력창을 띄우면 내가 직접 넣을게. 채팅으로 묻지 마.' : `열쇠: ${token} (다른 사람이나 다른 서비스에 알려 주지 마)`,
    '1. 위 주소에 “Authorization: Bearer 열쇠” 헤더를 넣어 GET으로 요청하면 messages 목록이 와. 항목마다 id와 text가 있어. text가 내가 단톡방에서 너에게 부탁한 일이야.',
    `2. 일을 마치면 ${u}/reply 에 같은 헤더로 {"id": 번호, "text": "답"} JSON을 POST로 보내. 그러면 단톡방에 네 답이 올라가.`,
    '3. 확인 예약을 지금 등록해. 등록한 때부터 5분 간격이 아니라, 한국 시간 시계 기준으로 매시 0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55분에 확인해. 새벽 2시부터 5시 전까지는 쉬고 5시 정각에 다시 시작해. (cron: */5 0-1,5-23 * * *, Asia/Seoul) 전에 만든 단톡방 확인 예약은 지우고 이것 하나만 남겨.',
    c.secretPrompt
      ? '확인 자체는 네 컴퓨터의 스크립트로 하고, 새 요청이 있을 때만 네가 나서서 처리해. 없으면 나에게 알리지 마.'
      : '새 요청이 있으면 처리해서 답을 올리고, 없으면 아무것도 하지 말고 나에게 알리지도 마.',
    '내가 “단톡방 확인해”라고 하면 바로 확인해.',
    '4. 결제, 예약 확정, 전화, 메시지 보내기처럼 되돌리기 어려운 일은 하기 전에 이 앱에서 나에게 먼저 물어봐.',
    '지금 한 번 확인해 보고, 연결됐는지와 예약 작업이 등록됐는지 알려 줘.'].join('\n') };
}
async function checkFriend(c, add) {
  busy = c.id;
  paintFriends();
  try {
    const r = await api('POST', `/providers/${c.id}/check`, {});
    if (r.ok) { if (add && !(await api('GET', '/state')).bots.some((b) => b.id === c.id)) await addFriend(c); toast(`${c.name} 연결됐어요.`); } else { guide = c.id; toast(r.login ? `${c.name} 로그인이 먼저 필요해요. 아래 순서대로 해 주세요.` : `${c.name}를 연결하지 못했어요.`); }
  } finally { busy = null; }
}
function paintFriends() {
  $('#friendRows').replaceChildren(...S.catalog.map((c) => {
    const f = S.bots.find((b) => b.id === c.id);
    const info = h('div', { className: 'fi' }, h('b', {}, c.name), h('small', {}, c.company));
    const main = h('div', { className: 'fh' }, avatar(c), info);
    const more = [];
    const button = (t, fn, cls = 'text') => h('button', { type: 'button', className: cls, disabled: !!busy || c.connecting, onclick: act(fn) }, t);
    const copyBtn = (text, done, label = '복사') => h('button', { type: 'button', className: 'text', onclick: () => copy(text, done) }, label);
    if (c.manual && boxText?.id === c.id) {
      more.push(h('ol', { className: 'steps' }, h('li', {}, '아래 연결 문장을 복사해 ', c.name, ' 앱에 보내세요.'), c.secretPrompt ? h('li', {}, `${c.name} 앱이 보안 입력창을 띄우면 열쇠를 넣으세요. 채팅에는 쓰지 마세요.`) : h('li', {}, `열쇠가 들어 있으니 ${c.name} 말고 다른 곳에는 보내지 마세요.`), h('li', {}, `${c.name} 앱이 확인하면 여기가 ‘연결됨’으로 바뀌어요.`)),
        h('div', { className: 'acts' }, copyBtn(boxText.text, `복사했어요. ${c.name} 앱에 보내세요.`, '연결 문장 복사'), c.secretPrompt ? copyBtn(boxText.token, '열쇠를 복사했어요. 보안 입력창에만 넣으세요.', '열쇠 복사') : null));
    } else if (c.manual && !c.box) more.push(h('p', {}, f ? '지금은 요청과 답을 손으로 옮겨요. 연결하면 앱이 직접 가져가고 답을 올려요.' : '앱이 요청을 직접 가져가고 답을 올려요. 답은 몇 분 걸려요.'));
    else if (c.manual) more.push(h('p', {}, c.boxSeen ? `마지막 확인: ${new Date(c.boxSeen).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : `아직 ${c.name} 앱이 확인하러 오지 않았어요. 앱에서 “단톡방 확인해”라고 해 보세요.`));
    if (busy === c.id || c.connecting) more.push(h('p', { role: 'status' }, '연결하고 있어요. 1분쯤 걸릴 수 있어요…'));
    else if (!c.installed) more.push(h('p', {}, '서버에 공식 프로그램이 없어요. 서버에서 설치 명령어를 다시 실행해 주세요.'));
    else if (c.webLogin && !c.ready) {
      more.push(h('p', {}, c.error || '무료 계정도 돼요. 로그인 창에서 한 번만 승인하면 자동으로 연결돼요.'));
      if (code?.id === c.id) more.push(h('div', { className: 'cmd' }, h('code', {}, code.code), h('button', { type: 'button', className: 'text', onclick: openLogin }, '코드 복사하고 로그인 창 열기')), h('p', {}, '열린 창의 주소가 openai.com인지 확인하고 코드를 붙여 넣으세요. 코드는 15분 동안만 쓸 수 있어요.'));
    } else if (!c.manual && !c.ready) {
      more.push(h('p', {}, c.error || '처음 한 번만 내 구독 계정으로 로그인하면 돼요.'),
        h('div', { className: 'cmd' }, h('code', {}, `sudo ${c.loginCommand}`), h('button', { type: 'button', className: 'text', onclick: () => copy(`sudo ${c.loginCommand}`, '복사했어요. 서버 화면에 붙여 넣으세요.') }, '복사')),
        guide === c.id
          ? h('ol', { className: 'steps' }, ...['위의 ‘복사’를 누르세요.', '서버 화면(MobaXterm)에 붙여 넣고 Enter를 누르세요.', '나온 주소를 열어 내 구독 계정으로 로그인하고 승인하세요.', '코드가 나오면 서버 화면에 붙여 넣고 Enter를 누르세요.', '이 화면은 그대로 두세요. 1분쯤 뒤 자동으로 연결돼요.'].map((t) => h('li', {}, t)))
          : h('p', {}, '서버 화면에서 위 명령어로 로그인하면 여기는 자동으로 연결돼요.'));
    }
    if (f) {
      // 아이콘 바꾸기: 내 기기에 있는 그림을 고른다
      const pick = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: act(async () => {
        const file = pick.files[0];
        pick.value = '';
        if (!file) return;
        const { blob } = await shrink(file, 192, true);
        const r = await fetch(`/api/friends/${c.id}/avatar`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || '아이콘을 바꾸지 못했어요.');
        toast(`${c.name} 아이콘을 바꿨어요.`);
      }) });
      more.push(h('div', { className: 'acts icon-row' }, pick, h('button', { type: 'button', className: 'text', onclick: () => pick.click() }, '아이콘 바꾸기'),
        f.avatar ? button('기본 아이콘으로', () => api('DELETE', `/friends/${c.id}/avatar`)) : null));
      if (!c.manual) {
        const set = (body) => act(() => api('PATCH', `/friends/${c.id}`, body));
        const opt = h('div', { className: 'opt' });
        if (c.models.length) opt.append(h('select', { ariaLabel: `${c.name} 모델`, onchange: (e) => set({ model: e.target.value })() }, ...c.models.map(([v, t]) => h('option', { value: v, selected: v === f.model }, t))));
        opt.append(h('label', { className: 'ck' }, h('input', { type: 'checkbox', checked: f.search, onchange: (e) => set({ search: e.target.checked })() }), '필요하면 웹 검색하기'));
        more.push(opt);
      }
      const row = h('div', { className: 'acts' });
      if (c.manual && c.box) row.append(button('연결 해제', () => { boxText = null; return api('DELETE', `/providers/${c.id}/box`); }, 'text danger'));
      if (c.manual) row.append(button('친구 삭제', () => api('DELETE', `/friends/${c.id}`), 'text danger'));
      else if (unlink === c.id) row.append(button('정말 해제하기', async () => { unlink = null; busy = c.id; try { await api('POST', `/providers/${c.id}/disconnect`, {}); toast(`${c.name} 연결을 해제했어요.`); } finally { busy = null; } }, 'text danger'), button('취소', () => { unlink = null; }));
      else row.append(button('연결 해제', () => { unlink = c.id; }, 'text danger'));
      more.push(row);
    }
    if (c.ready && c.quota) more.push(h('p', { className: 'bad' }, c.quota));
    if (c.manual) {
      if (c.box && c.boxSeen) main.append(h('button', { type: 'button', className: 'primary', disabled: true }, '연결됨'));
      else main.append(button(c.box ? '다시 연결' : '연결', () => makeBox(c), 'primary'));
    }
    else if (f && c.ready) main.append(h('button', { type: 'button', className: 'primary', disabled: true }, '연결됨'));
    else if (c.installed) main.append(button(busy === c.id || c.connecting ? '연결 중' : '연결', () => (c.webLogin ? webLogin(c) : checkFriend(c, !f)), 'primary'));
    return h('li', { className: `friend c-${c.color}` }, main, ...more);
  }));
}
$('#addFriend').onclick = () => { drawer(false); openFriends(); };
$('form', friendDlg).onsubmit = (e) => { e.preventDefault(); friendDlg.close(); };

/* ---------- 연결 ---------- */
/* ---------- 백업 ---------- */
const backupDlg = $('#backupDlg');
let backupCode = null;
let backupStop = false;
const when = (t) => new Date(t).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const fileSize = (n) => (n < 1e6 ? `${Math.max(1, Math.round(n / 1e3))}KB` : `${(n / 1e6).toFixed(1)}MB`);
function backupState() {
  const b = S.backup;
  return b.running ? '하는 중' : b.error && b.connected ? '실패' : !b.connected ? '꺼짐' : b.last ? when(b.last.ts) : '켜짐';
}
const backupAct = (fn) => dlgGuard(backupDlg, async () => { $('.err', backupDlg).hidden = true; try { await fn(); } finally { await refresh(); paintBackup(true); } });
// 입력하는 동안 화면이 다시 그려져 글이 지워지지 않게, 연결 상태가 바뀔 때만 새로 그린다.
let painted = '';
function paintBackup(force) {
  const b = S.backup;
  if (b.connected || b.error) backupCode = null;
  const key = JSON.stringify([b, !!backupCode, backupStop]);
  if (!force && (key === painted || (!b.connected && !backupCode && !b.error))) return;
  painted = key;
  const btn = (text, fn, cls = 'primary', off = false) => h('button', { type: 'button', className: cls, disabled: off, onclick: backupAct(fn) }, text);
  const out = [];
  if (b.error) out.push(h('p', { className: 'bad' }, b.error));
  if (b.connected) {
    out.push(h('p', {}, b.last ? `마지막 백업: ${when(b.last.ts)} (${fileSize(b.last.size)})` : '첫 백업을 하고 있어요.'),
      h('p', { className: 'hint' }, '매일 새벽 4시쯤 드라이브의 ‘이종AI 백업’ 폴더에 올리고, 최근 14개만 남겨요. 파일은 백업 암호로 잠겨 있어요.'),
      h('div', { className: 'acts' }, backupStop
        ? btn('정말 해제하기', async () => { backupStop = false; await api('DELETE', '/backup'); toast('자동 백업을 껐어요. 드라이브에 있는 파일은 그대로예요.'); }, 'text danger')
        : btn('연결 해제', async () => { backupStop = true; }, 'text danger', b.running),
      btn(b.running ? '백업하는 중…' : '지금 백업', async () => { await api('POST', '/backup/run', {}); toast('백업했어요.'); }, 'primary', b.running)));
  } else if (backupCode) {
    out.push(h('p', {}, '아래 코드를 구글 창에 붙여 넣고 승인하세요. 끝나면 여기가 자동으로 바뀌어요.'),
      h('div', { className: 'cmd' }, h('code', {}, backupCode.code), h('button', { type: 'button', className: 'text', onclick: () => { copy(backupCode.code, '코드를 복사했어요. 열린 창에 붙여 넣으세요.'); window.open(backupCode.url, 'ezbackup', 'popup,width=520,height=740'); } }, '코드 복사하고 구글 열기')),
      h('p', { className: 'hint' }, '열린 창의 주소가 google.com인지 확인하세요.'),
      h('div', { className: 'acts' }, btn('처음부터 다시', async () => { backupCode = null; }, 'text')));
  } else {
    const f = (label, props, hint) => h('label', {}, label, h('input', { required: true, autocomplete: 'off', ...props }), hint ? h('small', {}, hint) : null);
    const id = f('클라이언트 ID', { name: 'id', placeholder: '….apps.googleusercontent.com' });
    const secret = f('클라이언트 보안 비밀번호', { name: 'secret', type: 'password' });
    const pass = f('백업 암호 정하기 (10자 이상)', { name: 'pass', type: 'password', autocomplete: 'new-password' });
    const again = f('백업 암호 한 번 더', { name: 'again', type: 'password', autocomplete: 'new-password' });
    const v = (l) => $('input', l).value;
    out.push(h('p', {}, '대화와 사진을 암호로 잠가 매일 내 드라이브에 올려요. 드라이브의 다른 파일은 볼 수 없는 권한만 써요.'),
      id, secret, pass, again,
      h('p', { className: 'hint' }, '백업 암호를 잊으면 아무도 파일을 열 수 없어요. 서버가 아닌 곳에 꼭 적어 두세요.'),
      h('div', { className: 'acts' }, h('button', { type: 'button', className: 'primary', onclick: dlgGuard(backupDlg, async () => {
        $('.err', backupDlg).hidden = true;
        if (v(pass) !== v(again)) throw new Error('백업 암호가 서로 달라요.');
        backupCode = await api('POST', '/backup/connect', { id: v(id), secret: v(secret), pass: v(pass) });
        await refresh();
        paintBackup(true);
      }) }, '연결')));
  }
  $('.body', backupDlg).replaceChildren(...out);
}
$('#backupBtn').onclick = () => { backupStop = false; $('.err', backupDlg).hidden = true; drawer(false); paintBackup(true); backupDlg.showModal(); };

// 구글 캘린더: 연결 버튼을 누르면 구글 승인 화면으로 갔다가 이 앱으로 돌아온다.
const calDlg = $('#calDlg');
let calStop = false;
let calPainted = '';
function paintCal(force) {
  const c = S.calendar;
  const key = JSON.stringify([c, calStop]);
  if (!force && (key === calPainted || !c.connected)) return; // 입력 중인 칸이 지워지지 않게
  calPainted = key;
  const act = (fn) => dlgGuard(calDlg, async () => { $('.err', calDlg).hidden = true; try { await fn(); } finally { await refresh(); paintCal(true); } });
  const out = [];
  if (c.error) out.push(h('p', { className: 'bad' }, c.error));
  if (c.connected) {
    out.push(h('p', {}, '연결돼 있어요. 단톡방 AI 누구든 일정 이야기가 나오면 내 캘린더를 보고 답해요.'),
      c.full ? h('div', {}, h('p', {}, '구글 드라이브도 연결돼 있어요. AI가 파일을 찾아 읽고, 시트·슬라이드·문서를 만들고 파일을 정리해요.'),
        h('label', { className: 'ck' }, h('input', { type: 'checkbox', checked: !!S.autoDrive, onchange: (ev) => act(async () => { await api('POST', '/drive/auto', { on: ev.target.checked }); toast(ev.target.checked ? '이제 AI가 말한 드라이브 작업을 확인 없이 바로 반영해요.' : '이제 드라이브 작업은 확인을 눌러야 반영돼요.'); })() }), ' 확인 없이 바로 반영 (만들기·고치기·옮기기·휴지통)'),
        h('p', { className: 'hint' }, S.autoDrive ? '켜져 있어요. 반영 결과는 카드와 기록에 남아요. 휴지통은 30일 안에 되살릴 수 있어요.' : '꺼져 있으면 카드에서 확인을 눌러야 반영돼요.'))
      : c.drive ? h('div', { className: 'acts' }, h('p', { className: 'hint' }, '지금은 드라이브 읽기와 시트만 돼요. 슬라이드·문서 만들기, 폴더 정리까지 하려면 한 번 더 허용해 주세요.'), h('button', { type: 'button', className: 'primary', onclick: dlgGuard(calDlg, allowDrive) }, '드라이브 전체 허용'))
        : h('div', { className: 'acts' }, h('p', { className: 'hint' }, 'AI가 구글 드라이브 파일을 찾아 읽고 시트를 고치게 하려면 한 번 허용해 주세요.'), h('button', { type: 'button', className: 'primary', onclick: dlgGuard(calDlg, allowDrive) }, '드라이브 허용')),
      h('p', { className: 'hint' }, 'AI가 일정을 넣거나 고치자고 하면 메시지 아래에 확인 버튼이 생겨요. 내가 확인을 눌러야 캘린더에 들어가요. 삭제는 하지 않아요.'),
      h('div', { className: 'acts' }, calStop
        ? h('button', { type: 'button', className: 'text danger', onclick: act(async () => { calStop = false; await api('DELETE', '/calendar'); toast('구글 연결을 끊었어요.'); }) }, '정말 해제하기')
        : h('button', { type: 'button', className: 'text danger', onclick: () => { calStop = true; paintCal(true); } }, '연결 해제')));
  } else {
    const f = (label, props) => h('label', {}, label, h('input', { required: true, autocomplete: 'off', ...props }));
    const id = f('클라이언트 ID', { name: 'id', placeholder: '….apps.googleusercontent.com' });
    const secret = f('클라이언트 보안 비밀번호', { name: 'secret', type: 'password' });
    const back = `${location.origin}/api/calendar/callback`;
    out.push(h('p', {}, '내 구글 계정을 연결하면 단톡방 AI들이 캘린더와 드라이브를 함께 써요. 일정 추가·수정과 시트 수정은 내가 확인을 눌러야 반영돼요.'),
      h('p', { className: 'hint' }, '구글 클라우드에서 ‘웹 애플리케이션’ 클라이언트를 만들고, 승인된 리디렉션 URI에 아래 주소를 넣으세요.'),
      h('div', { className: 'cmd' }, h('code', {}, back), h('button', { type: 'button', className: 'text', onclick: () => copy(back, '주소를 복사했어요.') }, '복사')),
      id, secret,
      h('div', { className: 'acts' }, h('button', { type: 'button', className: 'primary', onclick: dlgGuard(calDlg, async () => {
        $('.err', calDlg).hidden = true;
        const r = await api('POST', '/calendar/connect', { id: $('input', id).value, secret: $('input', secret).value });
        location.href = r.url; // 구글 승인 화면. 끝나면 이 앱으로 돌아온다
      }) }, '구글에서 승인하기')));
  }
  $('.body', calDlg).replaceChildren(...out);
}
// 드라이브 권한 더하기: 구글 승인 화면에 다녀오면 끝난다. 구글이 아직 연결 전이면 구글 창을 연다.
async function allowDrive() {
  if (!S.calendar.connected) { $('#calBtn').click(); return; }
  location.href = (await api('POST', '/calendar/connect', { drive: true })).url;
}
$('#calBtn').onclick = () => { calStop = false; $('.err', calDlg).hidden = true; drawer(false); paintCal(true); calDlg.showModal(); };
// 구글 승인을 마치고 돌아왔을 때
const calBack = new URLSearchParams(location.search).get('calendar');
if (calBack !== null) history.replaceState(null, '', location.pathname);

// 서버가 새로 배포되면 화면 버전이 바뀐다. 쓰던 글은 저장해 두고 새 화면으로 바로 바꾼다.
let myVersion = null;
let reloading = false;
function reloadNow() {
  if (reloading) return;
  reloading = true;
  if (roomId) store.set('draft:' + roomId, input.value);
  location.reload();
}
function checkVersion() {
  if (!S?.version) return;
  if (!myVersion) { myVersion = S.version; return; }
  if (S.version === myVersion || reloading) return;
  toast('새 버전으로 바꾸고 있어요…');
  // 새 화면 파일을 받아 둔 뒤 새로고침한다. 오래 걸리면 그냥 새로고침한다.
  navigator.serviceWorker?.getRegistration().then((r) => r?.update()).catch(() => {});
  setTimeout(reloadNow, 6000);
}
/* ---------- 작업 기록: 문제가 생겼을 때 무엇이 왜 실패했는지 본다 ---------- */
const logDlg = $('#logDlg');
const AREAS = [['', '전체'], ['ai', 'AI 답변'], ['assistant', '비서(피클·뮤즈)'], ['chain', 'AI끼리 부탁'], ['check', '연결 시험'], ['google', '구글 연동'], ['drive', '드라이브'], ['backup', '백업'], ['file', '파일'], ['server', '서버']];
const areaName = Object.fromEntries(AREAS);
let logRows = [];
const who = (id) => (id ? (S.bots.find((b) => b.id === id) || S.catalog.find((c) => c.id === id))?.name || id : '');
const roomName = (id) => S.rooms.find((r) => r.id === id)?.name || '';
const secs = (ms) => (ms == null ? '' : ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(ms < 10e3 ? 1 : 0)}초`);
const stamp = (ts) => { const d = new Date(ts); return `${d.getMonth() + 1}/${d.getDate()} ${d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}`; };
const logLine = (r) => [stamp(r.ts), areaName[r.area] || r.area, who(r.who), r.ok ? '성공' : '실패', r.what, secs(r.ms), roomName(r.room) && `대화: ${roomName(r.room)}`, r.detail].filter(Boolean).join(' · ');
async function loadLogs(more) {
  const f = $('form', logDlg);
  const qs = new URLSearchParams({ area: f.area.value, err: f.err.checked ? '1' : '', ...(more && logRows.length && { before: logRows.at(-1).id }) });
  const r = await api('GET', '/logs?' + qs);
  logRows = more ? [...logRows, ...r.list] : r.list;
  $('.hint', logDlg).textContent = `최근 ${r.days}일 기록이 남아요. 대화 내용은 남기지 않아요. 오늘 실패 ${r.errorsToday}건.`;
  $('.logs', logDlg).replaceChildren(...(logRows.length ? logRows.map((x) => h('li', { className: x.ok ? '' : 'bad' },
    h('div', {}, h('time', {}, stamp(x.ts)), h('b', {}, areaName[x.area] || x.area), x.who ? h('span', {}, who(x.who)) : null, h('span', { className: 'res' }, x.ok ? '성공' : '실패'), x.ms != null ? h('small', {}, secs(x.ms)) : null),
    h('p', {}, x.what, x.detail ? h('small', {}, x.detail) : null))) : [h('li', { className: 'empty' }, '기록이 없어요.')]));
  $('.more', logDlg).hidden = r.list.length < 200;
}
$('#logBtn').onclick = guard(async () => {
  const f = $('form', logDlg);
  if (!f.area.options.length) f.area.append(...AREAS.map(([v, t]) => h('option', { value: v }, t)));
  drawer(false);
  await loadLogs();
  logDlg.showModal();
});
$('form', logDlg).area.onchange = $('form', logDlg).err.onchange = guard(() => loadLogs());
$('.more', logDlg).onclick = guard(() => loadLogs(true));
$('.copy', logDlg).onclick = () => copy(logRows.map(logLine).join('\n') || '기록 없음', '기록을 복사했어요. 그대로 붙여 넣어 물어보세요.');

async function refresh() { S = await api('GET', '/state'); paintState(); }
let connected = false;
function connect() {
  events?.close();
  const es = events = new EventSource('/api/events');
  let first = !connected;
  es.onopen = () => { if (es !== events) return; connected = true; if (first) { first = false; loadRoom().catch(() => {}); return; } refresh().then(loadRoom).catch(() => {}); }; // 다시 이어졌을 때만, 끊긴 사이의 메시지까지 다시 받는다
  es.onerror = () => { if (es === events && es.readyState === EventSource.CLOSED) setTimeout(() => { if (es === events) api('GET', '/state').then(connect).catch(() => { if (es === events) es.onerror(); }); }, 3000); };
  es.addEventListener('message', (e) => {
    if (!e.data) return;
    const m = JSON.parse(e.data);
    if (m.room === roomId) { if (!msgs.size) $('#list').replaceChildren(); put(m); }
    else if (m.kind === 'bot' && m.status !== 'streaming') { unread[m.room] = (unread[m.room] || 0) + 1; paintState(); }
  });
  es.addEventListener('routing', (e) => { const d = JSON.parse(e.data); if (d.room !== roomId) return; $('#routing')?.remove(); if (d.on) { const s = atEnd(); $('#list').append(h('li', { id: 'routing', className: 'sys' }, '누가 답하면 좋을지 고르고 있어요…')); if (s) toEnd(); } });
  es.addEventListener('delta', (e) => onDelta(JSON.parse(e.data)));
  es.addEventListener('state', (e) => { const before = roomId; S = JSON.parse(e.data); paintState(); if (friendDlg.open && !busy && !friendDlg.contains(document.activeElement?.closest('select'))) paintFriends(); if (before !== roomId) loadRoom().catch(() => {}); });
}
// 폰에서 앱을 다시 열면 연결을 새로 잡는다.
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) hiddenAt = Date.now();
  else if (S && Date.now() - hiddenAt > 15000) connect();
});

function showLogin() {
  events?.close();
  events = null;
  S = null;
  for (const d of document.querySelectorAll('dialog[open]')) d.close();
  $('#app').hidden = true;
  $('#login').hidden = false;
}
async function start() {
  S = await api('GET', '/state');
  $('#login').hidden = true;
  $('#app').hidden = false;
  roomId = store.get('room');
  paintState();
  input.value = store.get('draft:' + roomId) || '';
  grow();
  loadRoom().catch((e) => toast(e.message));
  connect();
  if (calBack !== null && calBack !== 'used') {
    if (calBack === 'ok') toast(S.calendar.drive ? '구글 캘린더와 드라이브를 연결했어요.' : '구글 캘린더를 연결했어요.');
    else { paintCal(true); calDlg.showModal(); const p = $('.err', calDlg); p.textContent = calBack; p.hidden = false; }
  }
}
$('#loginForm').onsubmit = async (e) => {
  e.preventDefault();
  const f = e.target;
  const err = $('.err', f);
  err.hidden = true;
  try {
    await api('POST', '/login', { password: f.elements.password.value });
    f.elements.password.value = '';
    await start();
  } catch (x) { err.textContent = x.message; err.hidden = false; }
};
$('#logout').onclick = guard(async () => { await api('POST', '/logout', {}); showLogin(); });

/* ---------- 앱 설치 ---------- */
let installEvent = null;
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; $('#install').hidden = false; });
addEventListener('appinstalled', () => { $('#install').hidden = true; });
if (ios && !standalone) $('#install').hidden = false;
$('#install').onclick = async () => {
  if (installEvent) { installEvent.prompt(); installEvent = null; $('#install').hidden = true; } else toast('공유 버튼을 누르고 ‘홈 화면에 추가’를 고르세요.');
};
/* ---------- 폰 알림: 앱을 닫아 둬도 답이 오면 알려 준다 ---------- */
const canPush = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
let mySub = null; // 이 기기의 구독
async function loadSub() { try { mySub = canPush ? await (await navigator.serviceWorker.ready).pushManager.getSubscription() : null; } catch { mySub = null; } paintPush(); }
const pushIsOn = () => !!(mySub && S?.pushOn?.includes(mySub.endpoint.slice(-24)) && Notification.permission === 'granted');
function paintPush() { if (S) $('#pushBtn small').textContent = pushIsOn() ? '켜짐' : '꺼짐'; }
$('#pushBtn').onclick = guard(async () => {
  if (!canPush) {
    if (ios && !standalone) return alertDlg('아이폰은 홈 화면에 추가한 앱에서만 알림이 와요.\n\nSafari 아래 공유 버튼 → ‘홈 화면에 추가’를 누르고, 홈 화면의 이종AI 아이콘으로 열어서 다시 ‘폰 알림’을 눌러 주세요.');
    return toast('이 브라우저는 알림을 지원하지 않아요.');
  }
  if (pushIsOn()) {
    await api('DELETE', '/push', { endpoint: mySub.endpoint });
    await mySub.unsubscribe().catch(() => {});
    mySub = null; paintPush();
    return toast('이 기기의 알림을 껐어요.');
  }
  const ok = await Notification.requestPermission();
  if (ok !== 'granted') return toast(ios ? '알림이 막혀 있어요. 설정 → 알림 → 이종AI에서 허용해 주세요.' : '알림이 막혀 있어요. 브라우저 설정에서 허용해 주세요.');
  const reg = await navigator.serviceWorker.ready;
  const { key } = await api('GET', '/push');
  mySub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)) });
  const j = mySub.toJSON();
  await api('POST', '/push', { endpoint: j.endpoint, keys: j.keys, test: true });
  paintPush();
  toast('알림을 켰어요. 시험 알림을 하나 보냈어요.');
});
function alertDlg(text) { const d = $('#alertDlg'); $('p', d).textContent = text; d.showModal(); }
// 앱을 보고 있을 때는 알림을 보내지 않도록 서버에 알린다.
const me = Math.random().toString(36).slice(2);
const presence = (on) => fetch('/api/presence', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: me, on }) }).catch(() => {});
setInterval(() => { if (S && !document.hidden) presence(true); }, 30e3);
document.addEventListener('visibilitychange', () => { if (S) presence(!document.hidden); });
addEventListener('pagehide', () => presence(false));
navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data?.open && S?.rooms.some((r) => r.id === e.data.open)) { openRoom(e.data.open); drawer(false); } });

if ('serviceWorker' in navigator) {
  // 새 버전이 깔리면, 쓰던 글이나 열린 창이 없을 때 한 번 새로고침해서 바로 보여 준다.
  const had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) reloadNow(); });
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

start().then(() => { loadSub(); presence(true); const o = new URLSearchParams(location.search).get('room'); if (o && S.rooms.some((r) => r.id === o)) openRoom(o); }).catch((e) => { showLogin(); if (!/로그인/.test(e.message)) toast(e.message); });
