import { describe, expect, it } from 'vitest';
import { remember } from '../remember';

describe('remember', () => {
  it('builds an answer once and gives it again for the same key', async () => {
    const once = remember<number>(2);
    let builds = 0;
    const build = async () => ++builds;
    expect(await once('a', build)).toBe(1);
    expect(await once('a', build)).toBe(1);
    expect(builds).toBe(1);
    expect(await once('b', build)).toBe(2); // another key is another answer
  });

  it('lets those who ask during a build wait for that one build', async () => {
    const once = remember<string>(2);
    let builds = 0;
    let finish: (v: string) => void = () => {};
    const build = () => {
      builds++;
      return new Promise<string>((resolve) => (finish = resolve));
    };
    const first = once('a', build);
    const second = once('a', build);
    finish('done');
    expect(await Promise.all([first, second])).toEqual(['done', 'done']);
    expect(builds).toBe(1);
  });

  it('does not keep a build that failed', async () => {
    const once = remember<string>(2);
    await expect(once('a', async () => Promise.reject(new Error('database down')))).rejects.toThrow('database down');
    expect(await once('a', async () => 'fine')).toBe('fine');
  });

  it('drops the answer asked for longest ago when there are more than it keeps', async () => {
    const once = remember<string>(2);
    const builds: string[] = [];
    const build = (k: string) => async () => (builds.push(k), k);
    await once('a', build('a'));
    await once('b', build('b'));
    await once('a', build('a')); // a is now the newest
    await once('c', build('c')); // b goes
    await once('a', build('a'));
    await once('b', build('b'));
    expect(builds).toEqual(['a', 'b', 'c', 'b']);
  });
});
