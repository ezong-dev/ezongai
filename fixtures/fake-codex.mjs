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
let prompt = '';
for await (const c of process.stdin) prompt += c;
const e = (o) => console.log(JSON.stringify(o));
if (!fs.existsSync(auth)) { e({ type: 'turn.failed', error: { message: 'Not logged in' } }); process.exit(1); }
// 시험에서 답을 정하고 싶으면 HOME/gpt-says에 적는다. 부탁한 답을 받아 마무리할 때는 'gpt-always'가 없으면 '마무리했어요'라고 한다.
const says = path.join(os.homedir(), 'gpt-says');
const sys = a.find((x) => x.startsWith('model_instructions_file='));
fs.appendFileSync(path.join(os.homedir(), 'gpt-log'), JSON.stringify({ prompt, system: sys ? fs.readFileSync(JSON.parse(sys.split('=').slice(1).join('=')), 'utf8') : '' }) + '\n');
const back = /그 답이 왔다/.test(prompt) && !fs.existsSync(path.join(os.homedir(), 'gpt-always'));
// 드라이브 결과를 받고 이어서 할 때는 gpt-next에 ===로 나눠 적은 답을 차례로 쓴다.
const nextFile = path.join(os.homedir(), 'gpt-next');
let next = null;
if (!back && /원래 요청을 이어서/.test(prompt) && fs.existsSync(nextFile)) {
  const list = fs.readFileSync(nextFile, 'utf8').split('\n===\n');
  next = list.shift();
  if (list.length) fs.writeFileSync(nextFile, list.join('\n===\n')); else fs.rmSync(nextFile);
}
e({ type: 'item.completed', item: { type: 'agent_message', text: back ? '마무리했어요' : next ?? (fs.existsSync(says) ? fs.readFileSync(says, 'utf8') : '챗GPT의 답') } });
e({ type: 'turn.completed', usage: {} });
