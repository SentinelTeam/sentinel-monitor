// A rule in its parts: when the answer is yes, when it is no, and the notes after that (what does not count, where to look). The rule is
// one text as the model wrote it ("Resolve Yes if … Resolve No if … Later publications do not count."), so this goes by its sentences;
// a rule that does not read that way comes back undefined and is shown whole.
export function ruleParts(rule: string): { yes: string; no: string; notes: string } | undefined {
  const sentences = rule.trim().split(/(?<=[.!?])\s+(?=[A-Z(])/);
  const isYes = /^(?:resolves?\s+)?yes\b[,:]?\s*/i;
  const isNo = /^(?:resolves?\s+)?no\b[,:]?\s*/i;
  const otherwiseNo = /^otherwise,?\s+no\b/i;
  if (!isYes.test(sentences[0]!)) return undefined;
  const at = sentences.findIndex((x, i) => i > 0 && (isNo.test(x) || otherwiseNo.test(x)));
  if (at < 0) return undefined;
  const upper = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
  const said = sentences[at]!;
  return {
    yes: upper(sentences.slice(0, at).join(' ').replace(isYes, '')),
    no: otherwiseNo.test(said) ? 'Otherwise.' : upper(said.replace(isNo, '')),
    notes: sentences.slice(at + 1).join(' '),
  };
}
