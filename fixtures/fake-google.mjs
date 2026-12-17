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
      if (f.get('grant_type') === 'authorization_code') { g.code = f.get('code'); g.redirect = f.get('redirect_uri'); return f.get('client_secret') === 'wrong-secret-1' ? send({ error: 'invalid_client' }, 401) : send({ access_token: 'at', refresh_token: 'crt', scope: 'https://www.googleapis.com/auth/calendar.events' }); }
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
