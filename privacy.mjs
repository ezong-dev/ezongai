// 민감한 정보를 찾아 가린다. 형식이 정해진 것만 잡으며 이름·주소 같은 정보는 잡지 못한다.
const luhn = (d) => [...d].reverse().reduce((s, c, i) => { let n = +c; if (i % 2) { n *= 2; if (n > 9) n -= 9; } return s + n; }, 0) % 10 === 0;

// 저장도 전송도 하지 않는 정보
const SECRET = [
  ['주민등록번호', /(?<!\d)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])[ -]?[1-8]\d{6}(?!\d)/g],
  ['카드번호', /(?<![\d-])(?:\d{4}[ -]?\d{4}[ -]?\d{4}[ -]?\d{4}|3[47]\d{2}[ -]?\d{6}[ -]?\d{5})(?![\d-])/g, (m) => luhn(m.replace(/\D/g, ''))],
  ['API 키', /(?<![\w-])(?:sk-[\w-]{16,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|AIza[\w-]{30,}|AKIA[A-Z0-9]{16})/g],
  ['비밀번호', /(?<=(?:비밀번호|비번|패스워드|password|인증번호)\s*(?:은|는|[:=])\s*)[!-~]{4,}/gi],
];
// 방 안의 사람에게는 보이지만 AI에게는 가리는 정보
const PERSONAL = [
  ['전화번호', /(?<!\d)(?:\+?82[ -.]?|0)1[016789][ .-]?\d{3,4}[ .-]?\d{4}(?!\d)/g],
  ['계좌번호', /(?<=(?:은행|뱅크|계좌)[^\d\n]{0,12})\d[\d-]{8,18}\d(?!\d)/g],
];
function run(rules, text) {
  const found = new Set();
  for (const [label, re, check] of rules) {
    text = text.replace(re, (m) => { if (check && !check(m)) return m; found.add(label); return `[${label} 가림]`; });
  }
  return { text, found: [...found] };
}
export const hideSecrets = (t) => run(SECRET, t);
export const hideForAI = (t) => run([...SECRET, ...PERSONAL], t);
