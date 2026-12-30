// Says the browser's most common script errors in plain words. Anything else stays as it is:
// the engine's own messages are already written for people.
const PLAIN = [
  [/^Unexpected token\b.*$/, () => 'Something is missing or out of place here, such as a word, a bracket or a comma.'],
  [/^Unterminated (string constant|template)$/, () => 'A text is missing its closing quote.'],
  [/^Unterminated comment$/, () => 'A remark that starts with /* is missing its closing */.'],
  [/^Cannot (read|set) properties of (undefined|null) \((?:reading|setting) '(.+)'\)$/, (m) => `“${m[3]}” was asked of something that is not there. Check the spelling of the word before “.${m[3]}”.`],
  [/^([\w$.]+) is not defined$/, (m) => `“${m[1]}” is not known here. Check its spelling.`],
  [/^([\w$.]+) is not a function$/, (m) => `“${m[1]}(…)” does not exist. Check its spelling.`],
  [/^Assignment to constant variable\.$/, () => 'A value made with “const” cannot change. Use “let” instead.'],
];

export function plainError(message) {
  // Browsers put the kind in front ("TypeError: …"), and the syntax checker may add "(6:44)".
  const text = String(message ?? '').replace(/^(?:Uncaught )?\w*Error: /, '').replace(/ \(\d+:\d+\)$/, '').trim();
  for (const [pattern, say] of PLAIN) {
    const match = pattern.exec(text);
    if (match) return say(match);
  }
  return text || 'Something went wrong.';
}
