import path from 'node:path';
// 챗GPT: 공식 프로그램 Codex CLI를 내 챗GPT 계정(무료 포함)으로 실행한다.
// 파일, 명령어, 브라우저처럼 대화에 필요 없는 기능은 모두 끈다.
const OFF = ['shell_tool', 'unified_exec', 'view_image', 'apps', 'plugins', 'remote_plugin', 'browser_use', 'browser_use_external', 'browser_use_full_cdp_access', 'computer_use', 'hooks', 'multi_agent', 'image_generation', 'goals', 'skill_mcp_dependency_install', 'tool_suggest', 'workspace_dependencies', 'sleep_tool', 'shell_snapshot', 'daemon_auto_start'];
export default {
  id: 'gpt', name: '챗GPT', aliases: ['챗지피티', '지피티', 'chatgpt', 'gpt'], company: 'OpenAI', color: 'green',
  bin: 'codex', binEnv: 'CODEX_PATH', loginCommand: 'ezongai login gpt', logout: ['logout'],
  // 로그인 주소와 일회용 코드를 보여 주고, 로그인은 OpenAI 페이지에서 끝난다. 이 앱은 로그인 정보를 받지 않는다.
  deviceLogin: { args: ['login', '--device-auth'], url: /https:\/\/(?:auth\.openai\.com|chatgpt\.com)\/\S+/, code: /\b[A-Z0-9]{4}-[A-Z0-9]{4,6}\b/ },
  models: [],
  dropEnv: /^(OPENAI_|CODEX_)/,
  args: (dir, job) => ['exec', '--json', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check', '--sandbox', 'read-only',
    ...(job.images || []).flatMap((f) => ['--image', path.join(dir, f.name)]),
    ...OFF.flatMap((f) => ['--disable', f]),
    '-c', 'approval_policy="never"', '-c', `web_search="${job.search ? 'live' : 'disabled'}"`, '-c', 'include_environment_context=false',
    '-c', `model_instructions_file=${JSON.stringify(path.join(dir, 'system.txt'))}`, '-'],
  files: (job) => ({ 'system.txt': job.system || '요청에 짧게 답해라.' }),
  stdin: (job) => job.prompt,
  event(j, st, out) {
    if (j.type === 'item.completed' && j.item?.type === 'agent_message') {
      if (st.text) out.push('\n\n');
      st.text = true;
      out.push(j.item.text);
    } else if (j.type === 'turn.completed') out.done();
    else if (j.type === 'turn.failed') out.fail(j.error?.message || '챗GPT가 답하지 못했어요.');
  },
};
