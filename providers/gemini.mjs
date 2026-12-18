import path from 'node:path';
// 제미나이: 공식 프로그램 Antigravity CLI(agy)를 내 구독 계정으로 실행한다.
// agentMode ''는 '하나씩 허락받기'. 비워 두지 않으면 자동 허용(auto)이 기본값이다.
const DENY = ['command(*)', 'read_file(*)', 'write_file(*)', 'read_url(*)', 'execute_url(*)', 'unsandboxed(*)', 'mcp(*)'];
// 사진은 파일로만 줄 수 있어서, 사진이 있을 때는 그 파일만 읽게 허락한다. 나머지 파일은 허락을 받아야 하고, 물어볼 사람이 없으니 거절된다.
// 첨부 파일(문서)도 같은 방식으로 그 파일만 읽게 한다.
const settings = (dir, images = [], docs = []) => {
  const allow = [...images.map((f) => path.join(dir, f.name)), ...docs.map((d) => path.join(dir, 'docs', d.name))].map((f) => `read_file(${f})`);
  return { agentMode: '', toolPermission: 'request-review', permissions: { allow, deny: allow.length ? DENY.filter((d) => d !== 'read_file(*)') : DENY } };
};
export default {
  id: 'gemini', name: '제미나이', aliases: ['제미니', 'gemini'], company: 'Google', color: 'blue', role: '생활 질문, 검색, 추천, 잡담 담당.',
  bin: 'agy', binEnv: 'AGY_PATH', loginCommand: 'ezongai login gemini', logout: ['logout'],
  models: [],
  fileImages: true, // 사진을 줄 때도 다른 파일을 못 읽는지 따로 확인한다
  readsDocs: true,
 
  dropEnv: /^(GEMINI_API_KEY|GOOGLE_API_KEY|GOOGLE_GENAI_|GOOGLE_APPLICATION_CREDENTIALS)/,
  args: (dir) => ['--input-format', 'stream-json', '--output-format', 'stream-json', '--disable-slash-commands', '--settings', path.join(dir, 'settings.json')],
  files: (job, dir) => ({ 'settings.json': JSON.stringify(settings(dir, job.images, job.docs)) }),
  stdin: (job, dir) => JSON.stringify({ event: 'user', message: { content: `${job.system}\n${job.search ? '' : '웹 검색은 하지 마라.\n'}\n---\n${job.images?.length ? `첨부 사진 파일이다. 답하기 전에 read_file로 열어서 직접 봐라.\n${job.images.map((f, i) => `사진 ${i + 1}: ${path.join(dir, f.name)}`).join('\n')}\n\n` : ''}${job.prompt}` } }) + '\n',
  event(j, st, out) {
    const s = j.step_update;
    if (j.event === 'step_update' && s?.step_type === 'agent_response' && s.text_delta) {
      if (st.text && st.step !== s.step_index) out.push('\n\n');
      st.text = true;
      st.step = s.step_index;
      out.push(s.text_delta);
    } else if (j.event === 'result') {
      if (j.result.status === 'SUCCESS') out.done(j.result.response || undefined);
      else out.fail(j.result.error || '제미나이가 답하지 못했어요.');
    }
  },
};
