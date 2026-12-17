// 진짜 AI가 사진을 보는지 확인한다: 왼쪽 빨강, 오른쪽 파랑인 사진의 색을 묻는다. (sudo ezongai photo)
import { PROVIDERS } from './providers/index.mjs';
import { check, findBin, run, testImage } from './runner.mjs';
for (const p of PROVIDERS.filter((x) => !x.manual && findBin(x))) {
  const c = await check(p);
  const r = c.ok && c.images ? await run(p, { system: 'Answer in English.', search: false, prompt: 'What two colors are in the photo, left then right? Reply with two words only.', images: [testImage()] }) : {};
  const ok = /red/i.test(r.text || '') && /blue/i.test(r.text || '');
  console.log(`${p.id}: login=${c.ok ? 'ok' : 'NO'} safe=${c.images ? 'ok' : 'NO'} photo=${ok ? 'OK' : 'NO'} ${ok ? r.text.trim() : String(r.text || r.error || c.why || c.error || '').replace(/\s+/g, ' ').slice(0, 300)}`);
}
process.exit(0);
