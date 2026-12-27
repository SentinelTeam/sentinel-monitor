// What the analysis runs with now, for Settings → Analysis (read only). It is built from analyze/config.ts, so it is the numbers the workers use,
// with whatever .env changes (every service reads the same .env). Words, not names from the code: the page is for a person who does not read it.
import { ASK, MODELS, NOVELTY, PIPELINE, PLACES } from '../../analyze/config';
import { DEFAULT_ROUTES } from '../../analyze/lib/routing';
import { client as sql } from '../../store/db';
import type { AnalysisSettings } from './schemas';
import type { ModelKey, StoredModel } from './store';

type Setting = AnalysisSettings['sections'][number]['settings'][number];

// Dollars spent per stage of llm_spend (analyze/lib/spend.ts): UTC today, and the last 7 days.
export type Spend = Record<string, { today: number; week: number }>;
export type SpendStore = () => Promise<Spend>;

export const dbSpend: SpendStore = async () => {
  const rows = await sql<{ stage: string; today: string; week: string }[]>`
    SELECT stage,
      coalesce(sum(cost_usd) FILTER (WHERE at >= date_trunc('day', now() AT TIME ZONE 'utc') AT TIME ZONE 'utc'), 0)::text AS today,
      sum(cost_usd)::text AS week
    FROM llm_spend WHERE at >= now() - interval '7 days' GROUP BY stage`;
  return Object.fromEntries(rows.map((r) => [r.stage, { today: Number(r.today), week: Number(r.week) }]));
};

// For a server without this store, and for tests that do not care.
export const noSpend: SpendStore = async () => ({});

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const hour = (h: number) => `${String(h).padStart(2, '0')}:00 UTC`;
const onOff = (on: boolean) => (on ? 'on' : 'off');

// Which stage of llm_spend each setting's calls are recorded under. The ask's two calls share one stage, so the filter's row carries both.
const STAGE_OF: Record<string, string> = {
  'Stage 1: every item': 'stage1',
  'Stage 2: the full text': 'stage2',
  'Daily report': 'report',
  'Asks: the filter': 'ask',
  Places: 'places',
  'Original source': 'original',
};

// The name in config.ts's MODELS behind each row of the Models section.
const KEY_OF: Record<string, ModelKey> = {
  'Stage 1: every item': 'triage',
  'Stage 2: the full text': 'review',
  'Daily report': 'report',
  'Asks: the filter': 'askFilter',
  'Asks: the summary': 'askSummary',
  Places: 'places',
  'Original source': 'original',
};

export function analysisSettings(spend: Spend = {}, stored: StoredModel[] = []): AnalysisSettings {
  const sections: { title: string; settings: Omit<Setting, 'spend' | 'key' | 'pin' | 'changed'>[] }[] = [
    {
      title: 'Models',
      settings: [
        {
          label: 'Stage 1: every item',
          value: MODELS.triage,
          info: 'The cheap model that reads each new item (title and the start of its text) and says whether it matters and how much. It sees everything, so it has to be cheap.',
        },
        {
          label: 'Stage 2: the full text',
          value: MODELS.review,
          info: 'The stronger model that reads the whole text of an item that passed stage 1, writes its summary and scores its importance.',
        },
        {
          label: 'Daily report',
          value: MODELS.report,
          info: 'Writes the daily digest from the items that passed stage 2: the sections, the points and the summary on top. The spend includes the weekly report.',
        },
        {
          label: 'Asks: the filter',
          value: MODELS.askFilter,
          info: 'Says yes or no for each tweet of an ask (the question an analyst puts to a list of accounts). The spend shown is for both calls of an ask, this one and the summary.',
        },
        {
          label: 'Asks: the summary',
          value: MODELS.askSummary,
          info: 'Writes the one answer of an ask from the tweets that passed the filter.',
        },
        {
          label: 'Places',
          value: MODELS.places,
          info: 'Lists the places below country level that an item names, for the map.',
        },
        {
          label: 'Original source',
          value: MODELS.original,
          info: 'Picks the original article among a web search’s results, for an item that names an article but links to none.',
        },
      ],
    },
    {
      title: 'Thresholds',
      settings: [
        {
          label: 'Stage 1 passes at',
          value: `${PIPELINE.stage1Pass} or more`,
          info: 'A relevant item needs at least this score from stage 1 to go on to stage 2. Higher: fewer items reach stage 2, and it costs less.',
        },
        {
          label: 'Stage 2 passes at',
          value: `${PIPELINE.stage2Pass} or more`,
          info: 'An item needs at least this importance from stage 2 to be in the daily report.',
        },
        {
          label: 'Oldest comment',
          value: PIPELINE.commentMaxAgeHours > 0 ? `${PIPELINE.commentMaxAgeHours} hours` : 'no limit',
          info: `A Reddit comment published longer ago than this is not analysed: it is skipped when it is collected, or when stage 1 takes it. A comment is news for about a day (the daily report covers 24 hours), and a backlog of old comments that stage 1 never reaches would otherwise hold the daily report back every morning. Set with COMMENT_MAX_AGE_HOURS in .env (0: no limit).`,
        },
        {
          label: 'Short comments skipped',
          value: PIPELINE.commentPrefilter.enabled
            ? `under ${PIPELINE.commentPrefilter.maxChars} characters, when their post was rejected`
            : 'off',
          info: `A Reddit comment this short under a post that stage 1 rejected is not sent to a model: in 14 days that was about a third of all comments and lost under 1% of those that pass stage 1. About one in ${PIPELINE.commentPrefilter.auditEvery} of them is asked anyway, to measure what the rule misses. Turned off in .env with PREFILTER_COMMENTS=off.`,
        },
        {
          label: 'Comments need',
          value: `${PIPELINE.commentOwnScore} on their own`,
          info: 'Comments are most of the volume and rarely matter. A Reddit comment that scores less than this at stage 1 goes on only if its post passed.',
        },
      ],
    },
    {
      title: 'Schedule',
      settings: [
        {
          label: 'Daily report runs',
          value: `after ${hour(PIPELINE.reportHourUtc)}`,
          info: `The report runs once a day after this hour, and the day it covers ends then. It waits up to ${PIPELINE.reportMaxWaitMinutes} minutes for items still in stage 1 or 2.`,
        },
        {
          label: 'Weekly report runs',
          value: `${DAYS[PIPELINE.weeklyDayUtc]} after ${hour(PIPELINE.weeklyHourUtc)}`,
          info: `Made once a week from the last ${PIPELINE.weeklyDays} daily reports.`,
        },
      ],
    },
    {
      title: 'Speed and limits',
      settings: [
        {
          label: 'Workers',
          value: `${PIPELINE.stage1Workers} + ${PIPELINE.stage2Workers}`,
          info: 'Loops running at once for stage 1 and for stage 2 (stage 1 + stage 2). Each makes one model call at a time, so more workers drain the queue faster and spend faster.',
        },
        {
          label: 'Items in a report',
          value: `importance ${PIPELINE.reportPass.bar}+, or ${PIPELINE.stage2Pass} with stage 1 ${PIPELINE.reportPass.news}+ (news) or ${PIPELINE.reportPass.other}+ (other); ${PIPELINE.reportPass.noDesk}+ with no desk`,
          info: `The items of the day a daily report is made from: those stage 2 rated ${PIPELINE.reportPass.bar} or more, and those it rated ${PIPELINE.stage2Pass} that stage 1 also scored high. An item that fits no desk (the Other section) needs only ${PIPELINE.reportPass.noDesk}. So a heavy day has a longer report. At most ${PIPELINE.reportMaxItems}, the most important first. The rest are kept but are in no report.`,
        },
        {
          label: 'Oldest item',
          value: `${PIPELINE.maxItemAgeDays} days`,
          info: 'An item published longer ago than this is skipped: the reports are about recent days.',
        },
        {
          label: 'Text read at stage 2',
          value: `${PIPELINE.stage2Chars.toLocaleString('en-US')} characters`,
          info: 'How much of an item’s text stage 2 is given. A longer text is cut here.',
        },
        {
          label: 'Tweets in an ask',
          value: `${ASK.maxTweets.toLocaleString('en-US')} at most`,
          info: 'An ask over more tweets than this is refused when it is made, to keep its cost in check.',
        },
      ],
    },
    {
      title: 'Switches',
      settings: [
        {
          label: '4chan analysis',
          value: onOff(PIPELINE.chan.enabled),
          info: 'Whether 4chan posts are analysed. Turned on in .env (ANALYSIS_CHAN=on).',
        },
        {
          label: 'Places on the map',
          value: onOff(PLACES.enabled),
          info: 'Whether the places an item names are found, for the map. Turned on in .env (PLACES=on).',
        },
        {
          label: 'Possibly new',
          value: onOff(NOVELTY.enabled),
          info: 'Whether items are compared with earlier ones to find what is new. Turned on in .env (NOVELTY=on).',
        },
        {
          label: 'Possibly new: 4chan',
          value: onOff(NOVELTY.chan.enabled),
          info: 'The same for the first post of each 4chan thread. Turned on in .env (NOVELTY_CHAN=on).',
        },
        {
          label: 'Possibly new: unwatched subreddits',
          value: onOff(NOVELTY.unwatched.enabled),
          info: 'The same for posts of subreddits nobody watches. Turned on in .env (NOVELTY_UNWATCHED=on).',
        },
        {
          label: 'Original-source search',
          value: onOff(!!process.env.BRAVE_KEY),
          info: 'Whether the report searches the web for the original article behind an item. On when BRAVE_KEY is in .env.',
        },
      ],
    },
  ];
  return {
    sections: sections.map((section) => ({
      ...section,
      settings: section.settings.map((setting) => {
        const stage = STAGE_OF[setting.label];
        const key = section.title === 'Models' ? (KEY_OF[setting.label] ?? null) : null;
        const own = stored.find((r) => r.key === key); // the value is the stored model, or what .env and config.ts say
        const value = own?.value ?? setting.value;
        const pin = key ? (own?.hosts ?? DEFAULT_ROUTES[value] ?? null) : null;
        return {
          ...setting,
          value,
          spend: stage ? (spend[stage] ?? { today: 0, week: 0 }) : null,
          key,
          pin: pin?.length ? pin : null,
          changed: own ? { by: own.changedBy, at: own.changedAt } : null,
        };
      }),
    })),
  };
}
