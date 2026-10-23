import { describe, expect, it } from 'vitest';
import { isEnglish } from './english';

describe('isEnglish', () => {
  it('takes English headlines and summaries, short ones too', () => {
    expect(isEnglish('Iran will not abandon uranium enrichment or hand over its uranium, nuclear chief says.')).toBe(
      true,
    );
    expect(
      isEnglish(
        'Trump announces Russia - Ukraine energy ceasefire, Russia later strikes Ukraine - YouTube. A YouTube item says President Trump announced that he had secured an energy ceasefire.',
      ),
    ).toBe(true);
    expect(
      isEnglish('Bloomberg reported on October 9, 2026, that multiple cyberattacks had struck Japanese companies.'),
    ).toBe(true);
  });

  it('leaves out text in another script', () => {
    expect(isEnglish('Президент України Володимир Зеленський повідомив, що зустрівся з представниками')).toBe(false);
    expect(isEnglish('量子位报道称，OpenAI于10月7日至8日开始向ChatGPT付费用户推送')).toBe(false);
    expect(isEnglish('सुर्खियां: तिब्बत समेत तीन देशों में भूकंप के झटके')).toBe(false);
  });

  it('leaves out other languages in Latin script', () => {
    expect(isEnglish('Nederland en Frankrijk praten voor het eerst over samenwerking rond kernwapens.')).toBe(false);
    expect(
      isEnglish('Citado por Lula, Defesa terá sexto maior orçamento em 2027, com submarino nuclear e caças.'),
    ).toBe(false);
    expect(isEnglish('Médecins Sans Frontières a indiqué avoir déployé une équipe d’urgence dans la province.')).toBe(
      false,
    );
  });

  it('leaves out a title in another script in front of an English summary', () => {
    const title = 'Кассация поддержала взыскание с Euroclear 18,2 трлн рублей по иску Банка России.';
    const summary =
      'On October 22, Interfax reported that the Moscow District Arbitration Court upheld lower-court rulings.';
    expect(isEnglish(`${title} ${summary}`)).toBe(false);
  });

  it('cannot tell a bare headline with no function word at all (the stored text always has the summary after it)', () => {
    expect(isEnglish('Ukraine drone attack sets oil tanker ablaze')).toBe(false);
  });

  it('leaves out text that is only HTML entities, and empty text', () => {
    expect(isEnglish('&#x627;&#x644;&#x62C;&#x64A;&#x634; &#x627;&#x644;&#x64A;&#x645;&#x646;&#x64A;: 780')).toBe(
      false,
    );
    expect(isEnglish('')).toBe(false);
    expect(isEnglish('2026 — 12, 45')).toBe(false);
  });
});
