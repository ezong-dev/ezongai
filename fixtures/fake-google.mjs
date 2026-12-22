// 시험용 가짜 구글: 코드 로그인과 드라이브 올리기에 쓰는 응답만 흉내 낸다.
import crypto from 'node:crypto';
import http from 'node:http';
export async function fakeGoogle() {
  const g = { files: [], polls: 0, broken: false, revoked: false };
  const srv = http.createServer(async (req, res) => {
    const c = [];
    for await (const x of req) c.push(x);
    const body = Buffer.concat(c);
    const u = new URL(req.url, 'http://x');
    const send = (o, code = 200, h = {}) => { res.writeHead(code, { 'Content-Type': 'application/json', ...h }); res.end(o && JSON.stringify(o)); };
    const f = new URLSearchParams(body.toString());
    if (u.pathname === '/device/code') { g.scope = f.get('scope'); return send({ device_code: 'd', user_code: 'ABCD-EFGH', verification_url: 'https://www.google.com/device', expires_in: 60, interval: 1 }); }
    if (u.pathname === '/token') {
      if (f.get('grant_type') === 'refresh_token') return g.revoked ? send({ error: 'invalid_grant' }, 400) : send({ access_token: 'at' });
      if (f.get('grant_type') === 'authorization_code') { g.code = f.get('code'); g.redirect = f.get('redirect_uri'); return f.get('client_secret') === 'wrong-secret-1' ? send({ error: 'invalid_client' }, 401) : send({ access_token: 'at', refresh_token: 'crt', scope: g.grant || 'https://www.googleapis.com/auth/calendar.events' }); }
      return g.polls++ < 2 ? send({ error: 'authorization_pending' }, 428) : send({ access_token: 'at', refresh_token: 'rt' });
    }
    if (u.pathname === '/revoke') return send({});
    if (u.pathname.startsWith('/put/')) {
      const file = g.files.find((x) => x.id === u.pathname.slice(5));
      file.data = Buffer.concat([file.data, body]);
      const [, end, size] = /-(\d+)\/(\d+)/.exec(req.headers['content-range']).map(Number);
      if (end + 1 < size) return send(null, 308, { Range: `bytes=0-${end}` });
      const md5 = crypto.createHash('md5').update(file.data).digest('hex');
      return send({ id: file.id, md5Checksum: g.broken ? 'x' : md5 });
    }
    if (req.headers.authorization !== 'Bearer at') return send({}, 401);
    // 드라이브와 시트 (g.dfiles: 아이디 -> {name, mimeType, text 또는 sheets})
    // 슬라이드, 문서 올리기, 파일 고치기
    if (u.pathname === '/v1/presentations' && req.method === 'POST') { g.pres = { title: JSON.parse(body).title }; return send({ presentationId: 'pres1abcdefghij', slides: [{ objectId: 'p0' }] }); }
    if (/^\/v1\/presentations\/[\w-]+:batchUpdate$/.test(u.pathname)) { g.pres.requests = JSON.parse(body).requests; return send({}); }
    if (/^\/v1\/documents\/[\w-]+:batchUpdate$/.test(u.pathname)) { g.docEdits = [...(g.docEdits || []), { id: u.pathname.split('/').at(-1).split(':')[0], requests: JSON.parse(body).requests }]; return send({}); }
    if (/^\/drive\/v3\/files\/[\w-]+\/permissions$/.test(u.pathname) && req.method === 'POST') { g.shared = [...(g.shared || []), { id: u.pathname.split('/')[4], notify: u.searchParams.get('sendNotificationEmail'), ...JSON.parse(body) }]; return send({ id: 'perm1' }); }
    if (req.method === 'DELETE' && /^\/drive\/v3\/files\/[\w-]+$/.test(u.pathname) && g.dfiles?.[u.pathname.split('/').at(-1)]) { g.purged = [...(g.purged || []), u.pathname.split('/').at(-1)]; res.writeHead(204); return res.end(); }
    if (u.pathname === '/upload/drive/v3/files' && u.searchParams.get('uploadType') === 'multipart') { g.upload = { type: req.headers['content-type'], body: body.toString() }; return send({ id: 'doc1abcdefghij', webViewLink: 'https://docs.google.com/document/d/doc1abcdefghij/edit' }); }
    if (req.method === 'PATCH' && /^\/drive\/v3\/files\/[\w-]+$/.test(u.pathname)) { g.patched = [...(g.patched || []), { id: u.pathname.split('/').at(-1), add: u.searchParams.get('addParents'), remove: u.searchParams.get('removeParents'), body: JSON.parse(body.toString() || '{}') }]; return send({ webViewLink: 'https://drive.google.com/x' }); }
    const df = /^\/drive\/v3\/files\/([\w-]+)(\/export)?$/.exec(u.pathname);
    if (df && g.dfiles) {
      const f = g.dfiles[df[1]];
      if (!f) return send({ error: { code: 404 } }, 404);
      if (df[2] || u.searchParams.get('alt') === 'media') { res.writeHead(200); return res.end(f.text); }
      return send({ id: df[1], parents: ['root1'], name: f.name, mimeType: f.mimeType, size: String((f.text || '').length), modifiedTime: '2026-12-01T00:00:00Z', webViewLink: 'https://docs.google.com/x/' + df[1] });
    }
    if (u.pathname === '/drive/v3/files' && /fullText contains/.test(u.searchParams.get('q') || '')) {
      g.searched = u.searchParams.get('q');
      return send({ files: Object.entries(g.dfiles || {}).map(([id, f]) => ({ id, name: f.name, mimeType: f.mimeType, modifiedTime: '2026-12-01T00:00:00Z' })) });
    }
    if (u.pathname === '/v4/spreadsheets' && req.method === 'POST') {
      const b = JSON.parse(body);
      const id = 'made' + crypto.randomBytes(6).toString('hex');
      g.dfiles ??= {};
      g.dfiles[id] = { name: b.properties.title, mimeType: 'application/vnd.google-apps.spreadsheet', sheets: { [b.sheets[0].properties.title]: [] } };
      g.created = [...(g.created || []), { id, title: b.properties.title }];
      return send({ spreadsheetId: id, spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${id}/edit`, sheets: [{ properties: { sheetId: 7, title: b.sheets[0].properties.title } }] });
    }
    const bu = /^\/v4\/spreadsheets\/([\w-]+):batchUpdate$/.exec(u.pathname);
    if (bu) { g.styled = [...(g.styled || []), { id: bu[1], requests: JSON.parse(body).requests }]; return send({}); }
    const sh = /^\/v4\/spreadsheets\/([\w-]+)(?:\/values\/([^/:]+)(:append)?)?$/.exec(u.pathname);
    if (sh) {
      const f = g.dfiles?.[sh[1]];
      if (!f) return send({ error: { code: 404 } }, 404);
      if (!sh[2]) return send({ sheets: Object.keys(f.sheets).map((title, i) => ({ properties: { title, sheetId: 100 + i }, bandedRanges: i === 0 ? [{ bandedRangeId: 55 }] : [] })) });
      if (req.method === 'GET') return send({ values: f.sheets[decodeURIComponent(sh[2]).replace(/^'|'$/g, '')] || [] });
      g.sheetWrites = [...(g.sheetWrites || []), { range: decodeURIComponent(sh[2]), append: !!sh[3], how: u.searchParams.get('valueInputOption'), values: JSON.parse(body).values }];
      return send({});
    }
    const ev = /^\/calendar\/v3\/calendars\/primary\/events(?:\/([^/]+))?$/.exec(u.pathname);
    if (ev) {
      g.events ??= [];
      if (req.method === 'GET') return send({ items: g.events });
      const b = JSON.parse(body);
      if (req.method === 'POST') { const e = { id: 'new' + g.events.length, ...b, htmlLink: 'https://calendar.google.com/x' }; g.events.push(e); return send(e); }
      const e = g.events.find((x) => x.id === decodeURIComponent(ev[1]));
      if (!e) return send({ error: { code: 404 } }, 404);
      Object.assign(e, b);
      return send(e);
    }
    if (req.method === 'DELETE') { g.files = g.files.filter((x) => x.id !== u.pathname.split('/').at(-1)); return send(null, 204); }
    if (req.method === 'POST') {
      const file = { ...JSON.parse(body), id: 'f' + crypto.randomBytes(4).toString('hex'), data: Buffer.alloc(0), at: Date.now() };
      g.files.push(file);
      return u.pathname.startsWith('/upload/') ? send(null, 200, { Location: `http://127.0.0.1:${srv.address().port}/put/${file.id}` }) : send({ id: file.id });
    }
    const q = u.searchParams.get('q');
    const parent = /'(\w+)' in parents/.exec(q)?.[1];
    send({ files: g.files.filter((x) => (parent ? x.parents?.includes(parent) : x.mimeType?.endsWith('folder'))).sort((a, b) => b.at - a.at).map(({ id, name }) => ({ id, name })) });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  g.url = `http://127.0.0.1:${srv.address().port}`;
  g.close = () => srv.close();
  return g;
}
