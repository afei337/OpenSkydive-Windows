// Is a command-bar utterance the same kind of edit again with a new amount ("再往后 5 秒",
// "向前10秒", "back 2 seconds")? Strict on purpose: the resident fast path (resident.js) runs it
// without asking the deciding model, so anything else in the words (another target, a second
// action, a question) makes it null and the words go to the decider as usual.
const CN = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

// "十" 10, "十五" 15, "二十" 20, "二十五" 25, "半" 0.5, "一个半" 1.5; null for anything else.
export function chineseNumber(s) {
  const half = /个?半$/.test(s) ? 0.5 : 0;
  const body = s.replace(/个?半$/, "");
  if (!body) return half || null;
  const m = /^([一二两三四五六七八九])?(十)?([一二三四五六七八九])?$/.exec(body);
  if (!m || (!m[2] && m[3])) return null;
  const n = m[2] ? (m[1] ? CN[m[1]] : 1) * 10 + (m[3] ? CN[m[3]] : 0) : CN[m[1]];
  return n + half;
}

const PLUS = /(往|向|朝)?(后|右)(面|边)?|延后|推后|后移|右移|later|forward|right/;
const MINUS = /(往|向|朝)?(前|左)(面|边)?|提前|前移|左移|earlier|backward|back|left/;
const AMOUNT = /(\d+(?:\.\d+)?|[零一二两三四五六七八九十]+个?半?|半)(秒钟?|seconds?|secs?|s|帧|frames?)/;
const FILLER = /再|又|继续|然后|把它|它|把|调整|调|移动|移|挪|拖动|拖|动|一下|一点|点|吧|呢|啊|了|请|帮我|给我|就|个|一些|again|move|shift|nudge|it|by|please|the|more|another|then/g;

// Words with punctuation and spaces removed, lower case.
const squash = (s) => String(s).toLowerCase().replace(/(\d)\.(\d)/g, "$1\u0000$2").replace(/[\s\p{P}\p{S}]+/gu, "").replace(/\u0000/g, ".");

// What is left of `text` once direction, amount and filler words are gone.
function rest(text) {
  return squash(text).replace(AMOUNT, "").replace(PLUS, "").replace(MINUS, "").replace(FILLER, "");
}

// {by, unit: "s" | "frames"} or null. `previous`: the words of the run that set up the edit; words
// left over in `text` must also appear there ("bgm" is fine when the first task said "BGM").
// `lastSign`: the direction of the previous move, for "再来5秒" with no direction.
export function parseFollowup(text, { previous = "", lastSign = 0 } = {}) {
  const s = squash(text);
  if (!s || s.length > 40) return null;
  const a = AMOUNT.exec(s);
  if (!a) return null;
  const n = /^\d/.test(a[1]) ? Number(a[1]) : chineseNumber(a[1]);
  if (!Number.isFinite(n) || n <= 0) return null;
  const plus = PLUS.test(s.replace(AMOUNT, ""));
  const minus = MINUS.test(s.replace(AMOUNT, ""));
  if (plus && minus) return null;
  const sign = plus ? 1 : minus ? -1 : /再|又|again|more|another/.test(s) ? lastSign : 0;
  if (!sign) return null;
  const left = rest(text).replace(/来/g, "");
  if (left && !rest(previous).includes(left)) return null;
  return { by: sign * n, unit: /帧|frame/.test(a[2]) ? "frames" : "s" };
}
