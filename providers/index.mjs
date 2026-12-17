// role: 이름을 안 불렀을 때 누구에게 맡길지 고르는 설명 (router.mjs). 없으면 불렀을 때만 답한다.
// 새 AI를 붙일 때: 이 폴더에 파일을 하나 만들고 아래 목록에 넣는다.
import claude from './claude.mjs';
import gemini from './gemini.mjs';
// 자동 연결이 안 되는 AI. 요청을 복사해 그 앱에 보내고, 받은 답을 붙여 넣는다.
const manual = (id, name, aliases, company, color, role) => ({ id, name, aliases, company, color, role, manual: true });
export const PROVIDERS = [
  claude,
  gemini,
  manual('gpt', '챗GPT', ['챗지피티', '지피티', 'chatgpt', 'gpt'], 'OpenAI', 'green'),
  manual('muse', '뮤즈', ['muse'], 'Meta', 'violet', '비서. 메일과 일정 정리, 알림, 오래 챙겨야 하는 개인 일.'),
  manual('pickle', '피클', ['pickle'], 'Pickle', 'olive', '비서. 한국에서 전화 걸기, 식당 예약, 예매, 주문, 서류 발급.'),
];
export const provider = (id) => PROVIDERS.find((p) => p.id === id);
