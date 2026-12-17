#!/usr/bin/env node
// 시험용 가짜 codex: 로그인 안내와 JSONL 출력 형식만 흉내 낸다.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const auth = path.join(os.homedir(), 'codex-ok');
const a = process.argv.slice(2);
if (a[0] === 'logout') { fs.rmSync(auth, { force: true }); process.exit(0); }
if (a[0] === 'login') {
  console.log('1. Open this link in your browser\n   \x1b[94mhttps://auth.openai.com/codex/device\x1b[0m\n2. Enter this one-time code\n   \x1b[94mABCD-EF123\x1b[0m');
  await new Promise((r) => setTimeout(r, 400));
  fs.writeFileSync(auth, '');
  process.exit(0);
}
for await (const c of process.stdin) void c;
const e = (o) => console.log(JSON.stringify(o));
if (!fs.existsSync(auth)) { e({ type: 'turn.failed', error: { message: 'Not logged in' } }); process.exit(1); }
e({ type: 'item.completed', item: { type: 'agent_message', text: '챗GPT의 답' } });
e({ type: 'turn.completed', usage: {} });
