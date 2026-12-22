// 구글 드라이브: AI가 파일을 찾고 읽고, 구글 시트는 내가 확인을 눌러야 고친다. 지우기·옮기기는 하지 않는다.
import { CalendarError } from './calendar.mjs';
import { DocError, MAX_DOC_BYTES, readDoc } from './docs.mjs';
import { slidePreview, slideRequests, slidesOf } from './slides.mjs';

const FOLDER = 'application/vnd.google-apps.folder';
const KIND = { 'application/vnd.google-apps.document': '구글 문서', 'application/vnd.google-apps.spreadsheet': '구글 시트', 'application/vnd.google-apps.presentation': '구글 슬라이드', [FOLDER]: '폴더' };
const kindOf = (t) => KIND[t] || (/pdf/.test(t) ? 'PDF' : /sheet|excel|csv/.test(t) ? '표 파일' : /word|document/.test(t) ? '문서 파일' : /image/.test(t) ? '사진' : '파일');
const day = (t) => (t ? new Date(Date.parse(t) + 9 * 3600e3).toISOString().slice(0, 10) : '');
const csvCell = (v) => { v = String(v ?? ''); return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
const esc = (s) => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");

// AI가 답에 쓴 드라이브 줄
const FIND = /^[ \t>*-]*\[드라이브 검색\]\s*(\S[^\n]*)$/m;
const READ = /^[ \t>*-]*\[드라이브 읽기\s*#([\w-]{10,})\]/m;
export const driveAsk = (text) => {
  const f = FIND.exec(text);
  if (f) return { op: 'find', q: f[1].trim().slice(0, 100) };
  const r = READ.exec(text);
  return r ? { op: 'read', id: r[1] } : null;
};

// 시트 고치기 블록. 값은 CSV, [끝]까지.
//   [시트 쓰기 #아이디 시트1!A2]   덮어쓰기 (A2부터)
//   [시트 행추가 #아이디 시트1]    맨 아래에 행 추가
const EDIT = /^[ \t>*-]*\[시트 (쓰기|행추가)\s*#([\w-]{10,})\s*([^\]\n]*)\]\s*\n([\s\S]*?)\n[ \t]*\[끝\][ \t]*$/gm;
function csvRows(t) {
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"' && t[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; continue; }
    if (c === '"' && !cell) q = true;
    else if (c === ',') { row.push(cell.trim()); cell = ''; }
    else if (c === '\n') { row.push(cell.trim()); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  row.push(cell.trim());
  rows.push(row);
  return rows.filter((r) => r.some((x) => x !== ''));
}
// 새 시트 만들기: [시트 만들기] 제목 \n CSV \n [끝]
const CREATE = /^[ \t>*-]*\[시트 만들기\][ \t]*([^\n]{1,100})\n([\s\S]*?)\n[ \t]*\[끝\][ \t]*$/gm;
// 있는 시트를 보기 좋게: [시트 꾸미기 #아이디 시트이름 | 파랑]
const STYLE = /^[ \t>*-]*\[시트 꾸미기\s*#([\w-]{10,})\s*([^\]|\n]*?)\s*(?:\|\s*([^\]\n]*?))?\s*\][ \t]*$/gm;
// 머리 행 색. 나머지 줄은 같은 계열의 옅은 색과 흰색을 번갈아 칠한다.
const PALETTE = {
  파랑: ['#1f4e79', '#eaf1fb'], 초록: ['#1e6b45', '#e8f4ec'], 주황: ['#b35400', '#fdf0e3'], 빨강: ['#9c2a2a', '#fbeaea'],
  보라: ['#5b3a8c', '#f1ecf8'], 회색: ['#3c4043', '#f1f3f4'], 남색: ['#1a2a52', '#e9edf6'], 청록: ['#0f6466', '#e5f3f3'],
};
const colorOf = (c) => { c = String(c || '').replace(/\s|색$/g, ''); return PALETTE[c] ? c : '파랑'; };
export const SHEET_COLORS = Object.keys(PALETTE);
// "제목 | 초록 | 폴더 #아이디" -> 제목, 색, 폴더
function titleOpts(raw) {
  const [t, ...opts] = raw.split('|').map((x) => x.trim());
  let color = '파랑', folder = '';
  for (const o of opts) { const f = /#([\w-]{10,})/.exec(o); if (f) folder = f[1]; else if (o) color = colorOf(o); }
  return { title: t.replace(/^["'“]|["'”]$/g, '').slice(0, 100), color, folder };
}
const MAKE = /^[ \t>*-]*\[(슬라이드|문서) 만들기\][ \t]*([^\n]{1,200})\n([\s\S]*?)\n[ \t]*\[끝\][ \t]*$/gm;
const FILEOP = /^[ \t>*-]*\[(?:폴더 만들기\][ \t]*([^\n]{1,200})|파일 이동\s*#([\w-]{10,})\s*(?:→|->|to)?\s*#([\w-]{10,})\s*\]|이름 바꾸기\s*#([\w-]{10,})\s*\][ \t]*([^\n]{1,200})|휴지통\s*#([\w-]{10,})\s*\])[ \t]*$/gm;
// 무엇이든: 구글 문서·슬라이드·시트의 batchUpdate 요청(JSON)을 그대로 보낸다
const RAW = /^[ \t>*-]*\[구글 고치기\s*#([\w-]{10,})\s*\][ \t]*\n([\s\S]*?)\n[ \t]*\[끝\][ \t]*$/gm;
// 공유와 영구 삭제: '바로 반영'이어도 항상 주인이 확인을 눌러야 한다
const SHARE = /^[ \t>*-]*\[공유\s*#([\w-]{10,})\s+(링크|[^\s\]@]+@[^\s\]]+)\s*(보기|댓글|편집)?\s*\][ \t]*$/gm;
const PURGE = /^[ \t>*-]*\[영구 삭제\s*#([\w-]{10,})\s*\][ \t]*$/gm;
export const ALWAYS_ASK = ['share', 'purge'];
export function readEdits(text) {
  const edits = [];
  text = text.replace(MAKE, (all, kind, head, body) => {
    const o = titleOpts(head);
    if (!o.title || edits.length >= 5 || body.length > 60000) return all;
    if (kind === '슬라이드') {
      const slides = slidesOf(body);
      if (!slides.length) return all;
      edits.push({ op: 'slides', ...o, slides, rows: slides.map((x) => [x.title, slidePreview(x)]), state: 'wait' });
    } else {
      const lines = body.split('\n').filter((x) => x.trim());
      edits.push({ op: 'doc', ...o, body, rows: lines.slice(0, 8).map((x) => [x.slice(0, 120)]), more: Math.max(0, lines.length - 8), state: 'wait' });
    }
    return '';
  });
  text = text.replace(RAW, (all, id, body) => {
    if (edits.length >= 5 || body.length > 100000) return all;
    let r;
    try { r = JSON.parse(body.trim().replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { return all; }
    const requests = Array.isArray(r) ? r : r?.requests;
    if (!Array.isArray(requests) || !requests.length || requests.length > 300 || requests.some((x) => !x || typeof x !== 'object')) return all;
    edits.push({ op: 'raw', id, requests, rows: requests.slice(0, 12).map((x) => [Object.keys(x)[0], JSON.stringify(Object.values(x)[0]).slice(0, 80)]), state: 'wait' });
    return '';
  });
  text = text.replace(SHARE, (all, id, who, role) => {
    if (edits.length >= 5) return all;
    edits.push({ op: 'share', id, who: who.slice(0, 200), role: role || '보기', rows: [], state: 'wait' });
    return '';
  });
  text = text.replace(PURGE, (all, id) => {
    if (edits.length >= 5) return all;
    edits.push({ op: 'purge', id, rows: [], state: 'wait' });
    return '';
  });
  text = text.replace(FILEOP, (all, folderName, mvId, mvTo, rnId, rnName, trId) => {
    if (edits.length >= 5) return all;
    if (folderName) { const o = titleOpts(folderName); if (!o.title) return all; edits.push({ op: 'folder', title: o.title, folder: o.folder, rows: [], state: 'wait' }); }
    else if (mvId) edits.push({ op: 'move', id: mvId, folder: mvTo, rows: [], state: 'wait' });
    else if (rnId) edits.push({ op: 'rename', id: rnId, title: rnName.trim().slice(0, 200), rows: [], state: 'wait' });
    else if (trId) edits.push({ op: 'trash', id: trId, rows: [], state: 'wait' });
    return '';
  });
  text = text.replace(CREATE, (all, title, body) => {
    const rows = csvRows(body);
    if (rows.length > 500 || rows.some((r) => r.length > 50) || edits.length >= 5) return all;
    const o = titleOpts(title);
    if (!o.title) return all;
    edits.push({ op: 'create', ...o, range: '시트1!A1', rows, state: 'wait' });
    return '';
  });
  text = text.replace(STYLE, (all, id, sheet, color) => {
    if (edits.length >= 5) return all;
    edits.push({ op: 'style', id, range: sheet.trim(), color: colorOf(color), rows: [], state: 'wait' });
    return '';
  });
  const rest = text.replace(EDIT, (all, op, id, where, body) => {
    const rows = csvRows(body);
    where = where.trim();
    if (!rows.length || rows.length > 500 || rows.some((r) => r.length > 50) || edits.length >= 5) return all;
    if (op === '쓰기' && !/![A-Z]{1,3}\d{1,7}$/i.test(where) && !/^[A-Z]{1,3}\d{1,7}$/i.test(where)) return all;
    edits.push({ op: op === '쓰기' ? 'write' : 'append', id, range: where || 'A1', rows, state: 'wait' });
    return '';
  });
  return { text: rest.replace(/\n{3,}/g, '\n\n').trim(), edits };
}

const rgb = (hex) => ({ red: parseInt(hex.slice(1, 3), 16) / 255, green: parseInt(hex.slice(3, 5), 16) / 255, blue: parseInt(hex.slice(5, 7), 16) / 255 });
const textWidth = (v) => [...String(v ?? '')].reduce((n, c) => n + (c.charCodeAt(0) > 0x2e80 ? 14 : 7.5), 0);
// 머리 행 색·굵게·고정, 줄마다 번갈아 색, 필터, 열 너비(내용에 맞춰, 너무 넓으면 줄바꿈)
export function styleRequests(sheetId, rows, color, bandings = []) {
  const [head, band] = PALETTE[colorOf(color)];
  const nRows = Math.max(rows.length, 1), nCols = Math.max(1, ...rows.map((r) => r.length));
  const all = { sheetId, startRowIndex: 0, endRowIndex: nRows, startColumnIndex: 0, endColumnIndex: nCols };
  const reqs = bandings.map((b) => ({ deleteBanding: { bandedRangeId: b } }));
  reqs.push(
    { repeatCell: { range: all, cell: { userEnteredFormat: { verticalAlignment: 'MIDDLE', wrapStrategy: 'WRAP', textFormat: { fontSize: 10 } } }, fields: 'userEnteredFormat(verticalAlignment,wrapStrategy,textFormat.fontSize)' } },
    { repeatCell: { range: { ...all, endRowIndex: 1 }, cell: { userEnteredFormat: { backgroundColor: rgb(head), horizontalAlignment: 'CENTER', textFormat: { bold: true, foregroundColor: rgb('#ffffff'), fontSize: 10 } } }, fields: 'userEnteredFormat(backgroundColor,horizontalAlignment,textFormat)' } },
    { updateSheetProperties: { properties: { sheetId, gridProperties: { frozenRowCount: 1 } }, fields: 'gridProperties.frozenRowCount' } },
    { updateDimensionProperties: { range: { sheetId, dimension: 'ROWS', startIndex: 0, endIndex: 1 }, properties: { pixelSize: 34 }, fields: 'pixelSize' } },
    { updateBorders: { range: all, top: { style: 'SOLID', color: rgb('#d0d4d9') }, bottom: { style: 'SOLID', color: rgb('#d0d4d9') }, left: { style: 'SOLID', color: rgb('#d0d4d9') }, right: { style: 'SOLID', color: rgb('#d0d4d9') }, innerHorizontal: { style: 'SOLID', color: rgb('#e3e6ea') }, innerVertical: { style: 'SOLID', color: rgb('#e3e6ea') } } },
  );
  if (nRows > 1) {
    reqs.push({ addBanding: { bandedRange: { range: all, rowProperties: { headerColor: rgb(head), firstBandColor: rgb('#ffffff'), secondBandColor: rgb(band) } } } });
    reqs.push({ setBasicFilter: { filter: { range: all } } });
  }
  for (let c = 0; c < nCols; c++) {
    const w = Math.max(...rows.map((r, i) => textWidth(r[c]) + (i === 0 ? 24 : 16)));
    reqs.push({ updateDimensionProperties: { range: { sheetId, dimension: 'COLUMNS', startIndex: c, endIndex: c + 1 }, properties: { pixelSize: Math.round(Math.min(320, Math.max(70, w))) }, fields: 'pixelSize' } });
  }
  return reqs;
}

const html = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const inline = (t) => html(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>');
export function mdToHtml(md) {
  const out = [];
  const lines = md.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    let m;
    if ((m = /^(#{1,4})\s+(.+)$/.exec(l))) { out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`); continue; }
    if (/^\s*\|.*\|\s*$/.test(l)) { // 표
      const rows = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) { if (!/^\s*\|[\s:|-]+\|\s*$/.test(lines[i])) rows.push(lines[i].trim().slice(1, -1).split('|').map((c) => c.trim())); i++; }
      i--;
      out.push(`<table border="1" style="border-collapse:collapse">${rows.map((r, k) => `<tr>${r.map((c) => (k === 0 ? `<th style="background:#1f4e79;color:#fff;padding:4px">${inline(c)}</th>` : `<td style="padding:4px">${inline(c)}</td>`)).join('')}</tr>`).join('')}</table>`);
      continue;
    }
    if ((m = /^\s*(?:[-*•])\s+(.+)$/.exec(l)) || (m = /^\s*\d+[.)]\s+(.+)$/.exec(l))) {
      const ol = /^\s*\d/.test(l), items = [];
      while (i < lines.length && (ol ? /^\s*\d+[.)]\s+/ : /^\s*[-*•]\s+/).test(lines[i])) { items.push(`<li>${inline(lines[i].replace(/^\s*(?:[-*•]|\d+[.)])\s+/, ''))}</li>`); i++; }
      i--;
      out.push(ol ? `<ol>${items.join('')}</ol>` : `<ul>${items.join('')}</ul>`);
      continue;
    }
    out.push(l.trim() ? `<p>${inline(l)}</p>` : '');
  }
  return `<html><head><meta charset="utf-8"></head><body>${out.join('\n')}</body></html>`;
}

export function createDrive(g) {
  const drive = (p, raw) => g.google(`${g.api}/drive/v3${p}`, {}, raw);
  const sheets = (p, opt) => g.google(`${g.sheets}/v4/spreadsheets${p}`, opt);
  const listText = (files) => files.map((f) => `- ${f.name} (${kindOf(f.mimeType)}, ${day(f.modifiedTime)} 수정) #${f.id}`).join('\n');
  return {
    async find(q) {
      const fields = 'files(id,name,mimeType,modifiedTime)';
      const base = `trashed=false and (name contains '${esc(q)}' or fullText contains '${esc(q)}')`;
      const r = await drive(`/files?${new URLSearchParams({ q: base, fields, pageSize: '15', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true' })}`);
      const files = r.files || [];
      return { count: files.length, text: files.length ? listText(files) : `(드라이브에서 '${q}'에 맞는 파일이 없다)` };
    },
    // 파일 하나를 글자로 가져온다. 폴더면 안에 든 파일 목록.
    async read(id) {
      const f = await drive(`/files/${encodeURIComponent(id)}?fields=id,name,mimeType,size,modifiedTime,webViewLink&supportsAllDrives=true`);
      const out = (text, ext = '') => ({ name: f.name + (ext && !f.name.endsWith(ext) ? ext : ''), text, link: f.webViewLink, kind: kindOf(f.mimeType) });
      if (f.mimeType === 'application/vnd.google-apps.document') { const b = await drive(`/files/${encodeURIComponent(id)}/export?mimeType=text/plain`, true); return out(`구글 문서 아이디: ${id}\n\n${b.toString('utf8').replace(/^\uFEFF/, '')}`, '.txt'); }
      if (f.mimeType === FOLDER) {
        const r = await drive(`/files?${new URLSearchParams({ q: `'${esc(id)}' in parents and trashed=false`, fields: 'files(id,name,mimeType,modifiedTime)', pageSize: '100', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true' })}`);
        return { ...out(`[폴더: ${f.name}]\n${listText(r.files || []) || '(빈 폴더)'}`), folder: true };
      }
      if (f.mimeType === 'application/vnd.google-apps.spreadsheet') {
        const meta = await sheets(`/${encodeURIComponent(id)}?fields=sheets.properties.title`);
        const parts = [];
        for (const t of (meta.sheets || []).map((x) => x.properties.title).slice(0, 30)) {
          const v = await sheets(`/${encodeURIComponent(id)}/values/${encodeURIComponent(`'${t.replace(/'/g, "''")}'`)}?valueRenderOption=FORMATTED_VALUE`);
          parts.push(`[시트: ${t}]\n${(v.values || []).map((r) => r.map(csvCell).join(',')).join('\n')}`);
        }
        return out(`구글 시트 아이디: ${id}\n\n${parts.join('\n\n')}`, '.csv');
      }
      if (f.mimeType === 'application/vnd.google-apps.presentation') {
        const textOf = (t) => (t?.textElements || []).map((x) => x.textRun?.content || '').join('').trim();
        const p = await g.google(`${g.slides}/v1/presentations/${encodeURIComponent(id)}?fields=${encodeURIComponent('slides(objectId,pageElements(objectId,shape(shapeType,text),table(rows,columns,tableRows(tableCells(text)))))')}`);
        const parts = (p.slides || []).map((sl, n) => `[${n + 1}장 #${sl.objectId}]\n` + (sl.pageElements || []).map((el) => (el.table ? `- 표 #${el.objectId} (${el.table.rows}×${el.table.columns}): ${el.table.tableRows.map((r) => r.tableCells.map((c) => textOf(c.text)).join(' | ')).join(' / ')}` : el.shape ? `- ${el.shape.shapeType === 'TEXT_BOX' ? '글상자' : '도형'} #${el.objectId}: ${textOf(el.shape.text).replace(/\n/g, ' ⏎ ')}` : `- 개체 #${el.objectId}`)).join('\n'));
        return out(`구글 슬라이드 아이디: ${id} (개체 아이디로 [구글 고치기]에서 고칠 수 있다)\n\n${parts.join('\n\n')}`, '.txt');
      }
      if (/^application\/vnd\.google-apps\.(document|presentation)$/.test(f.mimeType)) {
        const b = await drive(`/files/${encodeURIComponent(id)}/export?mimeType=text/plain`, true);
        return out(b.toString('utf8').replace(/^\uFEFF/, ''), '.txt');
      }
      if (f.mimeType.startsWith('application/vnd.google-apps.')) throw new CalendarError(`${f.name}: 이 종류(${f.mimeType.split('.').pop()})는 글자로 가져올 수 없어요.`);
      if (Number(f.size) > MAX_DOC_BYTES) throw new CalendarError(`${f.name}: 20MB가 넘는 파일은 가져올 수 없어요.`);
      const data = await drive(`/files/${encodeURIComponent(id)}?alt=media&supportsAllDrives=true`, true);
      try { return { ...out((await readDoc(f.name, data)).text), data }; } catch (e) { throw e instanceof DocError ? new CalendarError(`${f.name}: ${e.message}`) : e; }
    },
    async apply(e) {
      const moveTo = async (id, folder) => {
        const f = await drive(`/files/${encodeURIComponent(id)}?fields=parents,name&supportsAllDrives=true`);
        await g.google(`${g.api}/drive/v3/files/${encodeURIComponent(id)}?${new URLSearchParams({ addParents: folder, removeParents: (f.parents || []).join(','), supportsAllDrives: 'true' })}`, { method: 'PATCH', body: '{}' });
        return f.name;
      };
      const meta = (id) => drive(`/files/${encodeURIComponent(id)}?fields=id,name,webViewLink&supportsAllDrives=true`);
      if (e.op === 'slides') {
        const made = await g.google(`${g.slides}/v1/presentations`, { method: 'POST', body: JSON.stringify({ title: e.title }) });
        const reqs = [...(made.slides || []).map((x) => ({ deleteObject: { objectId: x.objectId } })), ...slideRequests(e, PALETTE[colorOf(e.color)])];
        try { await g.google(`${g.slides}/v1/presentations/${encodeURIComponent(made.presentationId)}:batchUpdate`, { method: 'POST', body: JSON.stringify({ requests: reqs }) }); } catch (x) {
          // 빈 파일이 남지 않게 휴지통으로
          await g.google(`${g.api}/drive/v3/files/${encodeURIComponent(made.presentationId)}?supportsAllDrives=true`, { method: 'PATCH', body: JSON.stringify({ trashed: true }) }).catch(() => {});
          throw x;
        }
        if (e.folder) await moveTo(made.presentationId, e.folder);
        return { id: made.presentationId, link: `https://docs.google.com/presentation/d/${made.presentationId}/edit` };
      }
      if (e.op === 'doc' || e.op === 'folder') {
        const b = 'ezongai' + Date.now();
        const metaJson = JSON.stringify({ name: e.title, mimeType: e.op === 'doc' ? 'application/vnd.google-apps.document' : FOLDER, ...(e.folder && { parents: [e.folder] }) });
        let made;
        if (e.op === 'folder') made = await g.google(`${g.api}/drive/v3/files?fields=id,webViewLink&supportsAllDrives=true`, { method: 'POST', body: metaJson });
        else {
          const body = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metaJson}\r\n--${b}\r\nContent-Type: text/html; charset=UTF-8\r\n\r\n${mdToHtml(e.body)}\r\n--${b}--`;
          made = await g.google(`${g.api}/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink&supportsAllDrives=true`, { method: 'POST', body, headers: { 'Content-Type': `multipart/related; boundary=${b}` } });
        }
        return { id: made.id, link: made.webViewLink || (e.op === 'doc' ? `https://docs.google.com/document/d/${made.id}/edit` : `https://drive.google.com/drive/folders/${made.id}`) };
      }
      if (e.op === 'raw') {
        const f = await meta(e.id);
        const t = (await drive(`/files/${encodeURIComponent(e.id)}?fields=mimeType&supportsAllDrives=true`)).mimeType;
        const url = t === 'application/vnd.google-apps.document' ? `${g.docs}/v1/documents/${encodeURIComponent(e.id)}:batchUpdate`
          : t === 'application/vnd.google-apps.presentation' ? `${g.slides}/v1/presentations/${encodeURIComponent(e.id)}:batchUpdate`
          : t === 'application/vnd.google-apps.spreadsheet' ? `${g.sheets}/v4/spreadsheets/${encodeURIComponent(e.id)}:batchUpdate` : '';
        if (!url) throw new CalendarError(`${f.name}: 구글 문서·슬라이드·시트만 고칠 수 있어요.`);
        await g.google(url, { method: 'POST', body: JSON.stringify({ requests: e.requests }) });
        return { name: f.name, link: f.webViewLink };
      }
      if (e.op === 'share') {
        const f = await meta(e.id);
        const role = { 보기: 'reader', 댓글: 'commenter', 편집: 'writer' }[e.role] || 'reader';
        const body = e.who === '링크' ? { type: 'anyone', role } : { type: 'user', role, emailAddress: e.who };
        await g.google(`${g.api}/drive/v3/files/${encodeURIComponent(e.id)}/permissions?supportsAllDrives=true&sendNotificationEmail=${e.who === '링크' ? 'false' : 'true'}`, { method: 'POST', body: JSON.stringify(body) });
        return { name: f.name, link: f.webViewLink };
      }
      if (e.op === 'purge') {
        const f = await meta(e.id);
        await g.google(`${g.api}/drive/v3/files/${encodeURIComponent(e.id)}?supportsAllDrives=true`, { method: 'DELETE' }, true);
        return { name: f.name, link: '' };
      }
      if (e.op === 'move') { const name = await moveTo(e.id, e.folder); return { name, link: `https://drive.google.com/drive/folders/${e.folder}` }; }
      if (e.op === 'rename') { const old = (await meta(e.id)).name; const f = await g.google(`${g.api}/drive/v3/files/${encodeURIComponent(e.id)}?fields=webViewLink&supportsAllDrives=true`, { method: 'PATCH', body: JSON.stringify({ name: e.title }) }); return { name: old, link: f.webViewLink }; }
      if (e.op === 'trash') { const old = (await meta(e.id)).name; await g.google(`${g.api}/drive/v3/files/${encodeURIComponent(e.id)}?supportsAllDrives=true`, { method: 'PATCH', body: JSON.stringify({ trashed: true }) }); return { name: old, link: 'https://drive.google.com/drive/trash' }; }
      if (e.op === 'create') { // 새 구글 시트를 내 드라이브에 만들고 값을 넣는다
        const made = await sheets('', { method: 'POST', body: JSON.stringify({ properties: { title: e.title, locale: 'ko_KR', timeZone: 'Asia/Seoul' }, sheets: [{ properties: { title: '시트1' } }] }) });
        if (e.rows.length) await sheets(`/${encodeURIComponent(made.spreadsheetId)}/values/${encodeURIComponent("'시트1'!A1")}?valueInputOption=USER_ENTERED`, { method: 'PUT', body: JSON.stringify({ values: e.rows }) });
        const sheetId = made.sheets?.[0]?.properties?.sheetId ?? 0;
        await sheets(`/${encodeURIComponent(made.spreadsheetId)}:batchUpdate`, { method: 'POST', body: JSON.stringify({ requests: styleRequests(sheetId, e.rows, e.color) }) });
        if (e.folder) await moveTo(made.spreadsheetId, e.folder);
        return { id: made.spreadsheetId, link: made.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${made.spreadsheetId}/edit` };
      }
      if (e.op === 'style') {
        const meta = await sheets(`/${encodeURIComponent(e.id)}?fields=sheets(properties(sheetId,title),bandedRanges(bandedRangeId))`);
        const sh = (meta.sheets || []).find((x) => !e.range || x.properties.title === e.range) || (!e.range && meta.sheets?.[0]);
        if (!sh) throw new CalendarError(`'${e.range}' 시트를 찾지 못했어요.`);
        const v = await sheets(`/${encodeURIComponent(e.id)}/values/${encodeURIComponent(`'${sh.properties.title.replace(/'/g, "''")}'`)}?valueRenderOption=FORMATTED_VALUE`);
        const rows = (v.values || []).slice(0, 2000);
        if (!rows.length) throw new CalendarError('빈 시트라 꾸밀 게 없어요.');
        await sheets(`/${encodeURIComponent(e.id)}:batchUpdate`, { method: 'POST', body: JSON.stringify({ requests: styleRequests(sh.properties.sheetId, rows, e.color, (sh.bandedRanges || []).map((b) => b.bandedRangeId)) }) });
        return { link: `https://docs.google.com/spreadsheets/d/${e.id}/edit#gid=${sh.properties.sheetId}` };
      }
      const body = JSON.stringify({ values: e.rows });
      const path = `/${encodeURIComponent(e.id)}/values/${encodeURIComponent(e.range)}`;
      if (e.op === 'write') await sheets(`${path}?valueInputOption=USER_ENTERED`, { method: 'PUT', body });
      else await sheets(`${path}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`, { method: 'POST', body });
      return { link: `https://docs.google.com/spreadsheets/d/${e.id}/edit` };
    },
  };
}
