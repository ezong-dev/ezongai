// 새 AI를 붙일 때: 이 폴더에 파일을 하나 만들고 아래 목록에 넣는다.
import claude from './claude.mjs';
import gemini from './gemini.mjs';
// 자동 연결이 안 되는 AI. 요청을 복사해 그 앱에 보내고, 받은 답을 붙여 넣는다.
const manual = (id, name, aliases, company, color) => ({ id, name, aliases, company, color, manual: true });
export const PROVIDERS = [
  claude,
  gemini,
  manual('gpt', '챗GPT', ['챗지피티', '지피티', 'chatgpt', 'gpt'], 'OpenAI', 'green'),
  manual('muse', '뮤즈', ['muse'], 'Meta', 'violet'),
  manual('pickle', '피클', ['pickle'], 'Pickle', 'olive'),
];
export const provider = (id) => PROVIDERS.find((p) => p.id === id);
