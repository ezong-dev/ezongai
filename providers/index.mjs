// role: 이름을 안 불렀을 때 누구에게 맡길지 고르는 설명 (router.mjs). 없으면 불렀을 때만 답한다.
// 새 AI를 붙일 때: 이 폴더에 파일을 하나 만들고 아래 목록에 넣는다.
import claude from './claude.mjs';
import gemini from './gemini.mjs';
import gpt from './gpt.mjs';
// 서버에서 실행할 수 없는 AI. 그 앱이 우편함(/api/box)에서 요청을 가져가 답을 올리거나, 내가 복사해서 옮긴다.
const manual = (id, name, aliases, company, color, role, more) => ({ id, name, aliases, company, color, role, manual: true, ...more });
export const PROVIDERS = [
  claude,
  gemini,
  gpt,
  manual('muse', '뮤즈', ['muse'], 'Meta', 'violet', '비서. 메일과 일정 정리, 알림, 오래 챙겨야 하는 개인 일.', { secretPrompt: true }),
  manual('pickle', '피클', ['pickle'], 'Pickle', 'olive', '비서. 한국에서 전화 걸기, 식당 예약, 예매, 주문, 서류 발급.'),
];
export const provider = (id) => PROVIDERS.find((p) => p.id === id);
