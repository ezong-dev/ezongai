// 구글 슬라이드를 직접 그린다: 표지, 제목+강조선, 글머리, 표, 카드(단계·비교), 강조 상자, 타임라인.
// AI가 쓰는 본문 (한 장은 "# 제목"으로 시작):
//   - 글머리                         → 글머리 목록
//   | 머리 | 머리 |  다음 줄부터 | 값 | 값 |   → 표 (첫 줄이 머리 행)
//   [카드] 제목 :: 내용               → 색 박스 카드 (한 줄에 2~4개씩 자동 배치)
//   [단계] 제목 :: 내용               → 번호가 붙은 단계 카드 (STEP 1, 2, …)
//   [시간] 09:00 :: 할 일              → 왼쪽 시간, 오른쪽 내용의 타임라인
//   > 강조할 말                        → 색 상자 한 줄
//   그 밖의 줄                         → 글머리 목록
const EMU = 914400; // 1인치
const W = 10 * EMU, H = 5.625 * EMU;
const M = 0.45 * EMU; // 가장자리 여백
const FONT = 'Noto Sans KR';

const rgb = (hex) => ({ red: parseInt(hex.slice(1, 3), 16) / 255, green: parseInt(hex.slice(3, 5), 16) / 255, blue: parseInt(hex.slice(5, 7), 16) / 255 });
const solid = (hex) => ({ solidFill: { color: { rgbColor: rgb(hex) } } });
const len = (s) => [...s].reduce((n, c) => n + (c.charCodeAt(0) > 0x2e80 ? 1 : 0.55), 0); // 글자 폭(한글 1)

export function slidesOf(body) {
  const out = [];
  for (const raw of body.split('\n')) {
    const line = raw.trimEnd();
    const h1 = /^\s*#{1,3}\s+(.+)$/.exec(line);
    if (h1) { out.push({ title: h1[1].trim().slice(0, 200), blocks: [] }); continue; }
    if (!line.trim()) continue;
    if (!out.length) out.push({ title: '', blocks: [] });
    const blocks = out.at(-1).blocks;
    const last = blocks.at(-1);
    let m;
    if (/^\s*\|.*\|\s*$/.test(line)) {
      if (/^\s*\|[\s:|-]+\|\s*$/.test(line)) continue; // 구분 줄
      const cells = line.trim().slice(1, -1).split('|').map((c) => c.trim().slice(0, 200));
      if (last?.kind === 'table') last.rows.push(cells); else blocks.push({ kind: 'table', rows: [cells] });
    } else if ((m = /^\s*\[(카드|단계|시간)\]\s*(.+?)\s*(?:::|—|\|)\s*(.*)$/.exec(line)) || (m = /^\s*\[(카드|단계|시간)\]\s*(.+)$/.exec(line))) {
      const kind = { 카드: 'cards', 단계: 'steps', 시간: 'timeline' }[m[1]];
      const item = { title: m[2].trim().slice(0, 120), text: (m[3] || '').trim().slice(0, 300) };
      if (last?.kind === kind) last.items.push(item); else blocks.push({ kind, items: [item] });
    } else if ((m = /^\s*>\s*(.+)$/.exec(line))) blocks.push({ kind: 'callout', text: m[1].trim().slice(0, 300) });
    else {
      const t = line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim().slice(0, 300);
      if (last?.kind === 'bullets') last.lines.push(t); else blocks.push({ kind: 'bullets', lines: [t] });
    }
  }
  return out.slice(0, 40).map((s) => ({
    title: s.title,
    blocks: s.blocks.slice(0, 6).map((b) => (b.kind === 'table' ? { ...b, rows: b.rows.slice(0, 12).map((r) => r.slice(0, 7)) } : b.items ? { ...b, items: b.items.slice(0, 8) } : b.lines ? { ...b, lines: b.lines.slice(0, 10) } : b)),
  }));
}
// 미리보기 한 줄
export const slidePreview = (s) => s.blocks.map((b) => (b.kind === 'table' ? `표 ${b.rows.length}행` : b.kind === 'bullets' ? b.lines.join(' · ') : b.kind === 'callout' ? `강조: ${b.text}` : `${{ cards: '카드', steps: '단계', timeline: '타임라인' }[b.kind]} ${b.items.length}개`)).join(' / ');

// 한 블록이 차지할 높이(EMU)와 글자 크기
function measure(b, width, scale) {
  const fs = (n) => Math.max(9, Math.round(n * scale));
  const lineH = (pt) => pt * 1.45 * 12700;
  const wrap = (text, pt, w) => Math.max(1, Math.ceil((len(text) * pt * 12700) / Math.max(w, 1)));
  if (b.kind === 'bullets') { const pt = fs(15); return { pt, h: b.lines.reduce((n, l) => n + wrap(l, pt, width - 0.4 * EMU) * lineH(pt), 0) + 0.1 * EMU }; }
  if (b.kind === 'callout') { const pt = fs(15); return { pt, h: wrap(b.text, pt, width - 0.5 * EMU) * lineH(pt) + 0.3 * EMU }; }
  if (b.kind === 'table') {
    const pt = fs(b.rows.length > 7 ? 10 : 12);
    const cols = Math.max(...b.rows.map((r) => r.length));
    const rowsH = b.rows.reduce((n, r) => n + Math.max(...r.map((c) => wrap(c, pt, width / cols - 0.15 * EMU))) * lineH(pt) + 0.12 * EMU, 0);
    return { pt, h: rowsH };
  }
  if (b.kind === 'timeline') { const pt = fs(13); return { pt, h: b.items.reduce((n, it) => n + Math.max(1, wrap(it.text || it.title, pt, width - 1.6 * EMU)) * lineH(pt) + 0.12 * EMU, 0) }; }
  // 카드·단계: 한 줄에 n개
  const per = b.items.length <= 4 ? b.items.length : Math.ceil(b.items.length / 2);
  const cw = (width - (per - 1) * 0.15 * EMU) / per;
  const pt = fs(per >= 4 ? 11 : 12);
  const rows = Math.ceil(b.items.length / per);
  const cardH = Math.max(...b.items.map((it) => lineH(pt + 2) * wrap(it.title, pt + 2, cw - 0.25 * EMU) + lineH(pt) * (it.text ? wrap(it.text, pt, cw - 0.25 * EMU) : 0))) + 0.3 * EMU + (b.kind === 'steps' ? lineH(pt) : 0);
  return { pt, h: rows * cardH + (rows - 1) * 0.15 * EMU, per, cw, cardH };
}

export function slideRequests(e, colors) {
  const [head, band] = colors;
  let n = 0;
  const id = (i) => `ez${i}o${n++}`;
  const reqs = [];
  const box = (page, x, y, w, h, kind = 'TEXT_BOX') => {
    const objectId = id(page);
    reqs.push({ createShape: { objectId, shapeType: kind, elementProperties: { pageObjectId: `ezslide${page}`, size: { width: { magnitude: Math.round(w), unit: 'EMU' }, height: { magnitude: Math.round(h), unit: 'EMU' } }, transform: { scaleX: 1, scaleY: 1, translateX: Math.round(x), translateY: Math.round(y), unit: 'EMU' } } } });
    return objectId;
  };
  const fill = (objectId, hex, outline = null) => reqs.push({ updateShapeProperties: { objectId, shapeProperties: { shapeBackgroundFill: solid(hex), outline: outline ? { outlineFill: solid(outline), weight: { magnitude: 1, unit: 'PT' } } : { propertyState: 'NOT_RENDERED' }, contentAlignment: 'MIDDLE' }, fields: 'shapeBackgroundFill.solidFill.color,outline,contentAlignment' } });
  const text = (objectId, t, pt, color = '#202124', bold = false, align = 'START', extra = {}) => {
    if (!t) return;
    reqs.push({ insertText: { objectId, text: t, ...extra } });
    reqs.push({ updateTextStyle: { objectId, ...extra, textRange: { type: 'ALL' }, style: { fontFamily: FONT, fontSize: { magnitude: pt, unit: 'PT' }, bold, foregroundColor: { opaqueColor: { rgbColor: rgb(color) } } }, fields: 'fontFamily,fontSize,bold,foregroundColor' } });
    reqs.push({ updateParagraphStyle: { objectId, ...extra, textRange: { type: 'ALL' }, style: { alignment: align, lineSpacing: 115 }, fields: 'alignment,lineSpacing' } });
  };
  const boldPart = (objectId, end, pt, color, start = 0) => reqs.push({ updateTextStyle: { objectId, textRange: { type: 'FIXED_RANGE', startIndex: start, endIndex: end }, style: { bold: true, fontSize: { magnitude: pt, unit: 'PT' }, foregroundColor: { opaqueColor: { rgbColor: rgb(color) } } }, fields: 'bold,fontSize,foregroundColor' } });

  e.slides.forEach((s, i) => {
    reqs.push({ createSlide: { objectId: `ezslide${i}`, insertionIndex: i, slideLayoutReference: { predefinedLayout: 'BLANK' } } });
    if (i === 0) { // 표지: 색 배경, 큰 제목, 부제
      reqs.push({ updatePageProperties: { objectId: `ezslide${i}`, pageProperties: { pageBackgroundFill: solid(head) }, fields: 'pageBackgroundFill.solidFill.color' } });
      const t = box(i, M * 1.4, H * 0.3, W - M * 2.8, H * 0.25);
      text(t, s.title || e.title, len(s.title || e.title) > 22 ? 30 : 38, '#ffffff', true);
      const bar = box(i, M * 1.4, H * 0.57, 1.1 * EMU, 0.06 * EMU, 'RECTANGLE'); fill(bar, '#ffffff');
      const sub = s.blocks.flatMap((b) => b.lines || (b.text ? [b.text] : b.items ? b.items.map((x) => x.title) : [])).join('\n');
      if (sub) { const st = box(i, M * 1.4, H * 0.62, W - M * 2.8, H * 0.3); text(st, sub, 16, '#ffffff'); }
      return;
    }
    // 제목 + 강조선
    const t = box(i, M, 0.28 * EMU, W - 2 * M, 0.62 * EMU);
    text(t, s.title, len(s.title) > 30 ? 20 : 24, head, true);
    const bar = box(i, M, 0.92 * EMU, 0.9 * EMU, 0.05 * EMU, 'RECTANGLE'); fill(bar, head);
    // 몸통: 블록을 위에서부터 쌓는다. 넘치면 글자를 줄인다.
    const top = 1.12 * EMU, room = H - top - 0.3 * EMU, width = W - 2 * M, gap = 0.18 * EMU;
    let scale = 1, sizes;
    for (;;) { sizes = s.blocks.map((b) => measure(b, width, scale)); if (sizes.reduce((a, x) => a + x.h, 0) + gap * (s.blocks.length - 1) <= room || scale <= 0.62) break; scale -= 0.06; }
    let y = top;
    s.blocks.forEach((b, k) => {
      const z = sizes[k];
      if (b.kind === 'bullets') {
        const o = box(i, M, y, width, z.h);
        text(o, b.lines.join('\n'), z.pt);
        reqs.push({ createParagraphBullets: { objectId: o, textRange: { type: 'ALL' }, bulletPreset: 'BULLET_DISC_CIRCLE_SQUARE' } });
      } else if (b.kind === 'callout') {
        const o = box(i, M, y, width, z.h, 'ROUND_RECTANGLE'); fill(o, band);
        const accent = box(i, M, y, 0.08 * EMU, z.h, 'RECTANGLE'); fill(accent, head);
        reqs.push({ updateShapeProperties: { objectId: o, shapeProperties: { contentAlignment: 'MIDDLE' }, fields: 'contentAlignment' } });
        text(o, '   ' + b.text, z.pt, head, true);
      } else if (b.kind === 'table') {
        const o = id(i);
        const rows = b.rows.length, cols = Math.max(...b.rows.map((r) => r.length));
        reqs.push({ createTable: { objectId: o, rows, columns: cols, elementProperties: { pageObjectId: `ezslide${i}`, size: { width: { magnitude: Math.round(width), unit: 'EMU' }, height: { magnitude: Math.round(z.h), unit: 'EMU' } }, transform: { scaleX: 1, scaleY: 1, translateX: Math.round(M), translateY: Math.round(y), unit: 'EMU' } } } });
        reqs.push({ updateTableCellProperties: { objectId: o, tableRange: { location: { rowIndex: 0, columnIndex: 0 }, rowSpan: 1, columnSpan: cols }, tableCellProperties: { tableCellBackgroundFill: solid(head), contentAlignment: 'MIDDLE' }, fields: 'tableCellBackgroundFill.solidFill.color,contentAlignment' } });
        for (let r = 1; r < rows; r++) reqs.push({ updateTableCellProperties: { objectId: o, tableRange: { location: { rowIndex: r, columnIndex: 0 }, rowSpan: 1, columnSpan: cols }, tableCellProperties: { tableCellBackgroundFill: solid(r % 2 ? '#ffffff' : band), contentAlignment: 'MIDDLE' }, fields: 'tableCellBackgroundFill.solidFill.color,contentAlignment' } });
        b.rows.forEach((row, r) => row.forEach((c, col) => text(o, c, z.pt, r === 0 ? '#ffffff' : '#202124', r === 0 || col === 0, r === 0 ? 'CENTER' : 'START', { cellLocation: { rowIndex: r, columnIndex: col } })));
      } else if (b.kind === 'timeline') {
        let ty = y;
        const lineH = z.h / b.items.length;
        const rail = box(i, M + 1.18 * EMU, y, 0.03 * EMU, z.h, 'RECTANGLE'); fill(rail, band);
        b.items.forEach((it) => {
          const tm = box(i, M, ty, 1.05 * EMU, lineH); text(tm, it.title, z.pt, head, true, 'END');
          const dot = box(i, M + 1.12 * EMU, ty + lineH / 2 - 0.07 * EMU, 0.15 * EMU, 0.15 * EMU, 'ELLIPSE'); fill(dot, head);
          const tx = box(i, M + 1.4 * EMU, ty, width - 1.4 * EMU, lineH); text(tx, it.text || '', z.pt);
          ty += lineH;
        });
      } else { // 카드, 단계
        b.items.forEach((it, j) => {
          const r = Math.floor(j / z.per), c = j % z.per;
          const x = M + c * (z.cw + 0.15 * EMU), cy = y + r * (z.cardH + 0.15 * EMU);
          const o = box(i, x, cy, z.cw, z.cardH, 'ROUND_RECTANGLE'); fill(o, band, b.kind === 'steps' ? null : '#d0d4d9');
          const top2 = box(i, x, cy, z.cw, 0.07 * EMU, 'RECTANGLE'); fill(top2, head);
          const label = b.kind === 'steps' ? `STEP ${j + 1}\n` : '';
          const body = `${label}${it.title}${it.text ? '\n' + it.text : ''}`;
          reqs.push({ updateShapeProperties: { objectId: o, shapeProperties: { contentAlignment: 'TOP' }, fields: 'contentAlignment' } });
          text(o, body, z.pt);
          if (label) boldPart(o, label.length - 1, z.pt - 1, head);
          boldPart(o, label.length + it.title.length, z.pt + 2, b.kind === 'steps' ? '#202124' : head, label.length);
        });
      }
      y += z.h + gap;
    });
  });
  return reqs;
}
