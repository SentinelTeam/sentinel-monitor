import { afterEach, describe, expect, it, vi } from 'vitest';
import { errorText, exitIfHung } from '../util';

describe('errorText', () => {
  it('shows the cause that a wrapper error hides', () => {
    const e = new Error('Failed query: select "id" from "news_articles"\nparams: pending,40', {
      cause: new Error('Connection terminated unexpectedly'),
    });
    expect(errorText(e)).toBe('Failed query: select "id" from "news_articles" ← Connection terminated unexpectedly');
  });
  it('is one line, and works for things that are not errors', () => {
    expect(errorText(new Error('a\nb'))).toBe('a');
    expect(errorText('plain text')).toBe('plain text');
  });
});

describe('exitIfHung', () => {
  afterEach(() => vi.useRealTimers());

  it('exits the process when the step does not finish in time', () => {
    vi.useFakeTimers();
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    exitIfHung('A pass', 10);
    vi.advanceTimersByTime(9 * 60_000);
    expect(exit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2 * 60_000);
    expect(exit).toHaveBeenCalledWith(1);
    exit.mockRestore();
  });

  it('does nothing when the step finishes and the watchdog is disarmed', () => {
    vi.useFakeTimers();
    const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
    const disarm = exitIfHung('A pass', 10);
    vi.advanceTimersByTime(5 * 60_000);
    disarm();
    vi.advanceTimersByTime(60 * 60_000);
    expect(exit).not.toHaveBeenCalled();
    exit.mockRestore();
  });
});
