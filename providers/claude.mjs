import path from 'node:path';
// 클로드: 공식 프로그램 Claude Code를 내 구독 계정으로 실행한다.
export default {
  id: 'claude', name: '클로드', aliases: ['claude'], company: 'Anthropic', color: 'clay', role: '개발과 기술 질문 담당. 긴 글이나 깊은 분석도 잘한다.',
  bin: 'claude', binEnv: 'CLAUDE_PATH', loginCommand: 'ezongai login claude', logout: ['auth', 'logout'],
  models: [['sonnet', 'Sonnet (기본)'], ['opus', 'Opus (더 깊게, 한도를 더 씀)'], ['haiku', 'Haiku (빠르게)']],
  // API 키가 남아 있으면 구독 대신 따로 과금되므로 빼고 실행한다.
  dropEnv: /^(ANTHROPIC_|CLAUDE_CODE_USE_|CLAUDECODE$)/,
  args: (dir, job) => ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--restricted', '--safe-mode', '--strict-mcp-config', '--disable-slash-commands', '--no-session-persistence',
    '--tools', job.search ? 'WebSearch' : '', ...(job.search ? ['--allowedTools', 'WebSearch'] : []),
    '--system-prompt-file', path.join(dir, 'system.txt'), '--model', job.model || 'sonnet'],
  files: (job) => ({ 'system.txt': job.system }),
  stdin: (job) => job.prompt,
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
