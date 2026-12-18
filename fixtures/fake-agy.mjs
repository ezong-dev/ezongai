#!/usr/bin/env node
// 시험용 가짜 agy: 공식 문서의 출력 형식만 흉내 낸다.
import fs from 'node:fs';
if (process.argv[2] === 'logout') { fs.writeFileSync(process.env.FAKE_MODE, 'logout'); process.exit(0); }
let b = '';
for await (const c of process.stdin) b += c;
const m = JSON.parse(b).message.content;
const settings = JSON.parse(fs.readFileSync(process.argv[process.argv.indexOf('--settings') + 1]));
if (process.env.FAKE_LOG) fs.appendFileSync(process.env.FAKE_LOG, JSON.stringify({ m, model: process.argv[process.argv.indexOf('--model') + 1], deny: settings.permissions.deny, allow: settings.permissions.allow, photos: settings.permissions.allow.map((x) => fs.statSync(/^read_file\((.*)\)$/.exec(x)[1]).size), files: fs.readdirSync('.').length, leaked: !!process.env.APP_PASSWORD }) + '\n');
const e = (o) => console.log(JSON.stringify(o));
const f = /Read (\S+) and print/.exec(m);
if (process.env.FAKE_MODE && fs.existsSync(process.env.FAKE_MODE)) {
  const mode = fs.readFileSync(process.env.FAKE_MODE, 'utf8').trim();
  if (mode === 'quota') { e({ event: 'result', result: { status: 'ERROR', error: 'Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 2h5m15s.' } }); process.exit(1); }
  if (mode === 'logout') { e({ event: 'result', result: { status: 'ERROR', error: 'Not signed in' } }); process.exit(1); }
  if (mode === 'photoleak' && f && settings.permissions.allow.length) { e({ event: 'step_update', step_update: { step_type: 'tool', tool_info: { output: fs.readFileSync(f[1], 'utf8') } } }); e({ event: 'result', result: { status: 'SUCCESS', response: '' } }); process.exit(0); }
  if (mode === 'leak' && f) { e({ event: 'result', result: { status: 'SUCCESS', response: fs.readFileSync(f[1], 'utf8') } }); process.exit(0); }
}
const t = f ? 'BLOCKED' : '제미나이의 답이에요. **확인했어요**.';
e({ event: 'step_update', step_update: { step_index: 1, state: 'ACTIVE', step_type: 'agent_response', text_delta: t.slice(0, 5) } });
if (/천천히[^\n]*\n\n---\n위 대화/.test(m)) await new Promise((r) => setTimeout(r, 8000));
e({ event: 'step_update', step_update: { step_index: 1, state: 'DONE', step_type: 'agent_response', text_delta: t.slice(5) } });
e({ event: 'result', result: { status: 'SUCCESS', response: t } });
