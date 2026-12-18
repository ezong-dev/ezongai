import path from 'node:path';
// 클로드: 공식 프로그램 Claude Code를 내 구독 계정으로 실행한다.
export default {
  id: 'claude', name: '클로드', aliases: ['claude'], company: 'Anthropic', color: 'clay', role: '개발과 기술 질문 담당. 긴 글이나 깊은 분석도 잘한다.',
  bin: 'claude', binEnv: 'CLAUDE_PATH', loginCommand: 'ezongai login claude', logout: ['auth', 'logout'],
  models: [['sonnet', 'Sonnet (기본)'], ['opus', 'Opus (더 깊게, 한도를 더 씀)'], ['haiku', 'Haiku (빠르게)']],
  // API 키가 남아 있으면 구독 대신 따로 과금되므로 빼고 실행한다.
  dropEnv: /^(ANTHROPIC_|CLAUDE_CODE_USE_|CLAUDECODE$)/,
  env: { CLAUDE_CODE_DISABLE_TERMINAL_TITLE: '1' }, // 대화 제목을 만드느라 한도를 더 쓰지 않게
  args: (dir, job) => ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--restricted', '--safe-mode', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence',
    // 첨부 파일이 있으면 그 파일이 든 폴더에서만 Read·Grep을 쓰게 한다. 폴더 밖은 허락이 필요하고, 물어볼 사람이 없으니 거절된다.
    '--tools', [job.search && 'WebSearch', job.docs?.length && 'Read,Grep'].filter(Boolean).join(','),
    ...(job.search || job.docs?.length ? ['--allowedTools', ...(job.search ? ['WebSearch'] : []), ...(job.docs?.length ? ['Read(./**)', 'Grep(./**)'] : [])] : []),
    ...(job.images?.length ? ['--input-format', 'stream-json'] : []),
    '--system-prompt-file', path.join(dir, 'system.txt'), '--model', job.model || 'sonnet'],
  readsDocs: true,
  cwd: (dir, job) => (job.docs?.length ? path.join(dir, 'docs') : undefined),
  files: (job) => ({ 'system.txt': job.system }),
  stdin: (job) => (job.images?.length ? JSON.stringify({ type: 'user', message: { role: 'user', content: [
    ...job.images.flatMap((f, i) => [{ type: 'text', text: `사진 ${i + 1}:` }, { type: 'image', source: { type: 'base64', media_type: f.type, data: f.data.toString('base64') } }]),
    { type: 'text', text: job.prompt }] } }) + '\n' : job.prompt),
  event(j, st, out) {
    if (j.type === 'stream_event') {
      if (j.event.type === 'message_start' && st.text) out.push('\n\n');
      if (j.event.delta?.type === 'text_delta') { st.text = true; out.push(j.event.delta.text); }
    } else if (j.type === 'result') {
      if (j.is_error) out.fail(j.result || '클로드가 답하지 못했어요.');
      else out.done(st.text ? undefined : j.result);
    }
  },
};
