// Settling a question with scripted models: when the readers agree, when they do not, when one fails, and the tool that opens a page.
import { describe, expect, it } from 'vitest';
import {
  type Reading,
  type ResolveDeps,
  type ToResolve,
  RESOLVE,
  openPageTool,
  resolveQuestion,
} from '../forecast/resolve';
import type { ChatMessage, ToolTurn } from '../lib/openrouter';

const question: ToResolve = {
  title: 'Will the ceasefire be signed between 2026-10-16 and 2026-11-30?',
  start: '2026-10-16',
  deadline: '2026-11-30',
  resolution: 'Yes if both governments sign a ceasefire text in the window, according to Reuters. No otherwise.',
  sources: [{ name: 'Reuters', url: null }],
};
const reading = (outcome: Reading['outcome'], explanation = 'Because.'): Reading => ({
  outcome,
  evidence: [{ url: 'https://example.org/a', quote: 'They signed.', date: '2026-11-02' }],
  explanation,
  weaknesses: 'The date could be the announcement, not the signing.',
  searches: ['ceasefire signed'],
});
const says = (answer: unknown): ToolTurn => {
  const content = typeof answer === 'string' ? answer : JSON.stringify(answer);
  return { content, toolCalls: [], message: { role: 'assistant', content } };
};

// Readers answer by their system prompt: the first prompt's two readers take from `first`, the second prompt's reader gives `second`.
function setup(first: unknown[], second: unknown, decides?: unknown) {
  const queue = [...first];
  const decider: ChatMessage[][] = [];
  const deps: ResolveDeps = {
    today: '2026-12-18',
    prompts: { reader: 'READER', second: 'SECOND', decide: 'DECIDE' },
    makeTools: () => [],
    reader: async (o) => says(o.messages[0]!.content === 'SECOND' ? second : queue.shift()),
    decider: async (o) => {
      decider.push([...o.messages]);
      return says(decides);
    },
  };
  return { deps, decider };
}

describe('resolveQuestion', () => {
  it('takes the outcome all three readers give, and asks nobody else', async () => {
    const { deps, decider } = setup([reading('yes'), reading('yes')], reading('yes'));
    const out = await resolveQuestion(question, deps);
    expect(out).toMatchObject({ outcome: 'yes', agreed: true });
    expect(out.readings).toHaveLength(RESOLVE.readers);
    expect(out.decision).toBeUndefined();
    expect(decider).toHaveLength(0);
  });

  it('agreeing that it cannot be told is an agreement too', async () => {
    const { deps } = setup([reading('cant_tell'), reading('cant_tell')], reading('cant_tell'));
    expect(await resolveQuestion(question, deps)).toMatchObject({ outcome: 'cant_tell', agreed: true });
  });

  it('has the stronger model decide when one reader differs, shows it every reading, and says they did not agree', async () => {
    const { deps, decider } = setup(
      [reading('yes'), reading('yes')],
      reading('no', 'The text was initialled, not signed.'),
      reading('no'),
    );
    const out = await resolveQuestion(question, deps);
    expect(out).toMatchObject({ outcome: 'no', agreed: false, decision: { outcome: 'no' } });
    const shown = String(decider[0]![1]!.content);
    expect(decider[0]![0]!.content).toBe('DECIDE');
    expect(shown).toContain('READER 1: yes');
    expect(shown).toContain('READER 3: no');
    expect(shown).toContain('The text was initialled, not signed.');
    expect(shown).toContain(question.resolution);
  });

  it('gives the readers the title, the window and the rule', async () => {
    const seen: string[] = [];
    const { deps } = setup([], reading('yes'));
    deps.reader = async (o) => {
      seen.push(String(o.messages[1]!.content));
      return says(reading('yes'));
    };
    await resolveQuestion(question, deps);
    expect(seen).toHaveLength(3);
    expect(seen[0]).toContain(question.title);
    expect(seen[0]).toContain('WINDOW: 2026-10-16 to 2026-11-30');
    expect(seen[0]).toContain(question.resolution);
  });

  it('counts a reader that gives no usable answer, after a second try, as not agreeing', async () => {
    const { deps } = setup([reading('yes'), reading('yes')], 'not json', reading('yes'));
    const out = await resolveQuestion(question, deps);
    expect(out).toMatchObject({ outcome: 'yes', agreed: false });
    expect(out.readings.filter((r) => 'error' in r)).toHaveLength(1);
  });

  it('runs a reader again, with fresh tools, when its first try breaks', async () => {
    const { deps, decider } = setup([], reading('yes'));
    let calls = 0;
    let toolSets = 0;
    deps.makeTools = () => (toolSets++, []);
    deps.reader = async () => {
      if (++calls === 1) throw new Error('write CONNECT_TIMEOUT');
      return says(reading('yes'));
    };
    const out = await resolveQuestion(question, deps);
    expect(out).toMatchObject({ outcome: 'yes', agreed: true });
    expect(calls).toBe(RESOLVE.readers + 1);
    expect(toolSets).toBe(RESOLVE.readers + 1);
    expect(decider).toHaveLength(0);
  });

  it('says it cannot be told when the readers disagree and the decider fails', async () => {
    const { deps } = setup([reading('yes'), reading('no')], reading('yes'), 'not json');
    expect(await resolveQuestion(question, deps)).toMatchObject({
      outcome: 'cant_tell',
      agreed: false,
      decision: { error: expect.any(String) },
    });
  });
});

describe('open_page', () => {
  it('returns the text of a page, cut to its limit, with the date the page gives', async () => {
    const tool = openPageTool(async () => ({ text: 'word '.repeat(5000), publishedTime: '2026-11-02T10:00:00Z' }));
    const out = await tool.execute('{"url":"https://example.org/report"}');
    expect(out).toContain('PAGE: https://example.org/report');
    expect(out).toContain('PUBLISHED: 2026-11-02T10:00:00Z');
    expect(out).toContain(`the first ${RESOLVE.pageChars} of`);
    expect(out.length).toBeLessThan(RESOLVE.pageChars + 400);
  });

  it('refuses an address that is not a public web page, without asking for it', async () => {
    let asked = 0;
    const tool = openPageTool(async () => {
      asked++;
      return { text: 'x' };
    });
    expect(await tool.execute('{"url":"http://localhost:5432/admin"}')).toContain('not a public web address');
    expect(await tool.execute('{"url":"file:///etc/passwd"}')).toContain('not a public web address');
    expect(asked).toBe(0);
  });

  it('tells the model when a page could not be read, so it can look elsewhere', async () => {
    const tool = openPageTool(async () => ({ why: 'HTTP 403' }));
    expect(await tool.execute('{"url":"https://example.org/report"}')).toContain('could not be read (HTTP 403)');
  });
});
