// 올린 문서에서 글자만 뽑는다. AI들은 이 글자를 받아 읽고 분석한다.
// 텍스트(.txt .csv .md .json 등), PDF, 워드(.docx), 엑셀(.xlsx), 파워포인트(.pptx), 한글(.hwpx)
import { spawn } from 'node:child_process';
import zlib from 'node:zlib';

export class DocError extends Error {}
export const MAX_DOC_BYTES = 20e6;
const MAX_TEXT = 300000; // 저장하는 글자 수. AI에게는 이 중 일부만 건넨다.

// zip 안의 파일 목록과 내용 (docx, xlsx, pptx, hwpx는 zip이다)
function unzip(buf) {
  let e = buf.length - 22;
  while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new DocError('파일이 손상됐거나 지원하지 않는 형식이에요.');
  const count = buf.readUInt16LE(e + 10);
  let p = buf.readUInt32LE(e + 16);
  const files = new Map();
  let total = 0;
  for (let i = 0; i < count && p + 46 <= buf.length && buf.readUInt32LE(p) === 0x02014b50; i++) {
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const skip = nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    const local = buf.readUInt32LE(p + 42);
    p += 46 + skip;
    files.set(name, () => {
      if (buf.readUInt32LE(local) !== 0x04034b50) throw new DocError('파일이 손상됐어요.');
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const raw = buf.subarray(start, start + size);
      total += 1;
      if (total > 2000) throw new DocError('파일 안에 든 것이 너무 많아요.');
      if (method === 0) return raw;
      if (method === 8) return zlib.inflateRawSync(raw, { maxOutputLength: 50e6 }); // 압축 폭탄 막기
      throw new DocError('이 파일의 압축 방식은 읽을 수 없어요.');
    });
  }
  return files;
}
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unent = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e] ?? all));
const xmlText = (xml, para, run) => xml.split(para).map((p) => [...p.matchAll(run)].map((m) => unent(m[1])).join('')).filter((t) => t.trim()).join('\n');
const byNumber = (a, b) => Number(/(\d+)\.xml$/.exec(a)?.[1] || 0) - Number(/(\d+)\.xml$/.exec(b)?.[1] || 0);

function docx(z) {
  const get = z.get('word/document.xml');
  if (!get) throw new DocError('워드 문서 내용을 찾지 못했어요.');
  const xml = get().toString('utf8').replace(/<w:tab\/>/g, '<w:t>\t</w:t>').replace(/<w:br\/>/g, '<w:t>\n</w:t>')
    // 표는 한 줄에 한 행, 칸은 | 로 나눈다
    .replace(/<w:tc\b[\s\S]*?<\/w:tc>/g, (tc) => tc.replace(/<\/w:p>/g, '<w:t> </w:t>') + '<w:t> | </w:t>').replace(/<\/w:tr>/g, '</w:p>');
  return xmlText(xml, /<\/w:p>/, /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g).replace(/[ \t]*\|[ \t]*$/gm, '').replace(/[ \t]+\|/g, ' |');
}
function pptx(z) {
  const slides = [...z.keys()].filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort(byNumber);
  if (!slides.length) throw new DocError('슬라이드 내용을 찾지 못했어요.');
  return slides.map((n, i) => `[슬라이드 ${i + 1}]\n${xmlText(z.get(n)().toString('utf8'), /<\/a:p>/, /<a:t>([^<]*)<\/a:t>/g)}`).join('\n\n');
}
function hwpx(z) {
  const parts = [...z.keys()].filter((n) => /^Contents\/section\d+\.xml$/i.test(n)).sort(byNumber);
  if (!parts.length) throw new DocError('한글 문서 내용을 찾지 못했어요.');
  return parts.map((n) => xmlText(z.get(n)().toString('utf8'), /<\/hp:p>/, /<hp:t(?:\s[^>]*)?>([^<]*)<\/hp:t>/g)).join('\n');
}
function xlsx(z) {
  const shared = z.get('xl/sharedStrings.xml') ? [...z.get('xl/sharedStrings.xml')().toString('utf8').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => [...m[1].matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map((t) => unent(t[1])).join('')) : [];
  const book = z.get('xl/workbook.xml')?.().toString('utf8') || '';
  const names = [...book.matchAll(/<sheet\b[^>]*\bname="([^"]*)"/g)].map((m) => unent(m[1]));
  const sheets = [...z.keys()].filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort(byNumber);
  if (!sheets.length) throw new DocError('엑셀 시트를 찾지 못했어요.');
  const col = (ref) => [...ref.replace(/\d+/g, '')].reduce((a, c) => a * 26 + c.charCodeAt(0) - 64, 0) - 1;
  const cell = (v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return sheets.map((n, i) => {
    const xml = z.get(n)().toString('utf8');
    const rows = [...xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)].map((r) => {
      const out = [];
      for (const c of r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = /\br="([A-Z]+\d+)"/.exec(c[1])?.[1];
        const t = /\bt="(\w+)"/.exec(c[1])?.[1];
        const v = /<v>([^<]*)<\/v>/.exec(c[2] || '')?.[1];
        const inline = /<is>([\s\S]*?)<\/is>/.exec(c[2] || '')?.[1];
        const val = t === 's' ? shared[Number(v)] ?? '' : t === 'inlineStr' ? [...(inline || '').matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map((x) => unent(x[1])).join('') : t === 'b' ? (v === '1' ? 'TRUE' : 'FALSE') : unent(v ?? '');
        out[ref ? col(ref) : out.length] = cell(val);
      }
      return Array.from(out, (x) => x ?? '').join(',');
    }).filter((r) => r.replace(/,/g, '').trim());
    return `[시트: ${names[i] || i + 1}]\n${rows.join('\n')}`;
  }).join('\n\n');
}
function pdf(buf) {
  return new Promise((ok, no) => {
    const p = spawn('pdftotext', ['-enc', 'UTF-8', '-layout', '-', '-'], { stdio: ['pipe', 'pipe', 'ignore'] });
    const out = [];
    let n = 0;
    const t = setTimeout(() => p.kill('SIGKILL'), 60e3);
    p.on('error', () => { clearTimeout(t); no(new DocError('서버에 PDF 읽는 도구가 없어요. sudo ezongai update 로 설치해 주세요.')); });
    p.stdout.on('data', (c) => { n += c.length; if (n < 20e6) out.push(c); });
    p.on('close', (code) => { clearTimeout(t); code === 0 ? ok(Buffer.concat(out).toString('utf8').replace(/\f/g, '\n\n')) : no(new DocError('PDF를 읽지 못했어요. 암호가 걸렸거나 손상된 파일일 수 있어요.')); });
    p.stdin.on('error', () => {});
    p.stdin.end(buf);
  });
}
// 글자 파일: UTF-8, UTF-16, 윈도우 한글(CP949) 순서로 읽어 본다.
function plain(buf) {
  if (buf[0] === 0xff && buf[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
  if (buf[0] === 0xfe && buf[1] === 0xff) return new TextDecoder('utf-16be').decode(buf);
  const head = buf.subarray(0, 8000);
  if (head.includes(0)) throw new DocError('이 파일은 읽을 수 없는 형식이에요.');
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^\uFEFF/, ''); } catch { /* 한글 윈도우 파일일 수 있다 */ }
  const t = new TextDecoder('euc-kr').decode(buf);
  if ((t.match(/\uFFFD/g) || []).length > t.length / 100) throw new DocError('글자가 깨져서 읽을 수 없어요. UTF-8로 저장해서 올려 주세요.');
  return t;
}

const OLD = { doc: '워드', xls: '엑셀', ppt: '파워포인트', hwp: '한글' };
export async function readDoc(name, buf) {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() || '';
  if (OLD[ext]) throw new DocError(`옛 ${OLD[ext]} 형식(.${ext})은 읽을 수 없어요. ${OLD[ext]}에서 .${ext === 'hwp' ? 'hwpx' : ext + 'x'} 형식으로 다시 저장해서 올려 주세요.`);
  let text;
  if (buf.subarray(0, 5).toString() === '%PDF-') text = await pdf(buf);
  else if (buf.readUInt32LE(0) === 0x04034b50) {
    const z = unzip(buf);
    if (z.has('word/document.xml')) text = docx(z);
    else if (z.has('xl/workbook.xml')) text = xlsx(z);
    else if (z.has('ppt/presentation.xml')) text = pptx(z);
    else if ([...z.keys()].some((n) => /^Contents\/section\d+\.xml$/i.test(n))) text = hwpx(z);
    else throw new DocError('압축 파일은 읽을 수 없어요. 문서나 글자 파일을 올려 주세요.');
  } else if (/^(png|jpe?g|gif|webp|heic|zip|exe|mp[34]|mov)$/.test(ext)) throw new DocError('이 파일은 읽을 수 없는 형식이에요.');
  else text = plain(buf);
  text = text.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{4,}/g, '\n\n\n').trim();
  if (!text) throw new DocError(ext === 'pdf' || buf.subarray(0, 5).toString() === '%PDF-' ? '이 PDF에서 글자를 찾지 못했어요. 스캔한 그림 PDF는 사진으로 올려 주세요.' : '파일에 읽을 글자가 없어요.');
  return { text: text.slice(0, MAX_TEXT), chars: text.length };
}
