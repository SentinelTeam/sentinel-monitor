// Which hosts of a model are suggested for a pin.
import { describe, expect, it } from 'vitest';
import { toHosts } from './model-hosts';

const ep = (tag: string, price: string, extra: Record<string, unknown> = {}) => ({
  tag,
  quantization: 'fp8',
  status: 0,
  uptime_last_1d: 100,
  pricing: { prompt: price },
  supported_parameters: ['structured_outputs'],
  ...extra,
});

describe('toHosts', () => {
  const raw = [
    ep('costly/fp8', '0.000001'),
    ep('cheap/fp8', '0.0000001'),
    ep('nostructure/fp8', '0.00000005', { supported_parameters: ['tools'] }),
    ep('fp4host/fp4', '0.00000006', { quantization: 'fp4' }),
    ep('down/fp8', '0.00000007', { status: -5 }),
    ep('flaky/fp8', '0.00000008', { uptime_last_1d: 90 }),
    ep('mid/fp8', '0.0000002'),
    ep('mid/fp8/us-east-1', '0.0000003'),
    ep('another/fp8', '0.0000004'),
  ];
  const r = toHosts('a/b', raw);

  it('names a host by the start of its tag, once, with its cheapest endpoint, cheapest first', () => {
    expect(r.hosts.map((h) => h.name)).toEqual([
      'nostructure',
      'fp4host',
      'down',
      'flaky',
      'cheap',
      'mid',
      'another',
      'costly',
    ]);
    expect(r.hosts.find((h) => h.name === 'mid')?.inputPerMillion).toBeCloseTo(0.2);
  });

  it('suggests the three cheapest that support structured outputs, are up, were up 99% and run fp8 or better', () => {
    expect(r.hosts.filter((h) => h.suggested).map((h) => h.name)).toEqual(['cheap', 'mid', 'another']);
  });

  it('suggests a pin only for a model with many hosts', () => {
    expect(r.pin).toBe(true);
    expect(toHosts('openai/x', [ep('openai/x', '0.000001'), ep('azure', '0.000001')]).pin).toBe(false);
  });
});
