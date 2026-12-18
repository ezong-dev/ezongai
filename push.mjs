// 웹 푸시: 앱을 닫아 둬도 폰에 "답이 왔어요" 알림을 보낸다. 외부 라이브러리 없이 표준(RFC 8291, 8292)대로 만든다.
// 알림 내용은 폰만 풀 수 있게 암호화해서 애플/구글 푸시 서버를 지나간다.
import crypto from 'node:crypto';

const b64u = (b) => Buffer.from(b).toString('base64url');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();

// 서버의 VAPID 열쇠 (처음 한 번 만들어 저장한다)
export function makeVapid() {
  const k = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return { pub: b64u(rawPub(k.publicKey)), priv: k.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString() };
}
function rawPub(key) {
  const j = key.export({ format: 'jwk' });
  return Buffer.concat([Buffer.from([4]), Buffer.from(j.x, 'base64url'), Buffer.from(j.y, 'base64url')]);
}

// 내용 암호화 (aes128gcm)
export function encrypt(payload, p256dh, auth) {
  const ua = Buffer.from(p256dh, 'base64url');
  const secret = Buffer.from(auth, 'base64url');
  if (ua.length !== 65 || secret.length < 16) throw new Error('알림 구독 정보가 올바르지 않아요.');
  const as = crypto.createECDH('prime256v1');
  as.generateKeys();
  const asPub = as.getPublicKey();
  const shared = as.computeSecret(ua);
  const ikm = hmac(hmac(secret, shared), Buffer.concat([Buffer.from('WebPush: info\0'), ua, asPub, Buffer.from([1])]));
  const salt = crypto.randomBytes(16);
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
  const c = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([c.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const head = Buffer.alloc(21);
  salt.copy(head, 0);
  head.writeUInt32BE(4096, 16);
  head[20] = asPub.length;
  return Buffer.concat([head, asPub, body]);
}

// 푸시 서버에 "이 서버가 보낸 것"임을 증명하는 서명 (ES256 JWT)
export function vapidHeader(endpoint, vapid, sub) {
  const aud = new URL(endpoint).origin;
  const part = (o) => b64u(JSON.stringify(o));
  const data = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub })}`;
  const sig = crypto.sign('sha256', Buffer.from(data), { key: vapid.priv, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${data}.${b64u(sig)}, k=${vapid.pub}`;
}

// 구독 하나에 보낸다. 410/404면 그 구독은 끝난 것이다.
export async function sendPush(s, payload, vapid, sub) {
  const r = await fetch(s.endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream', 'Content-Encoding': 'aes128gcm', TTL: '86400', Urgency: 'high', Authorization: vapidHeader(s.endpoint, vapid, sub) },
    body: encrypt(JSON.stringify(payload), s.keys.p256dh, s.keys.auth),
    signal: AbortSignal.timeout(15000),
  });
  if (r.status === 404 || r.status === 410) return 'gone';
  if (!r.ok) throw new Error(`푸시 서버 ${r.status} ${(await r.text().catch(() => '')).slice(0, 200)}`);
  return 'ok';
}
