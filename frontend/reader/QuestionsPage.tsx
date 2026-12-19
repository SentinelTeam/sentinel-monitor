// Forecasting questions: yes/no questions about where a week's top storylines are going, each with a deadline and a rule that says what
// counts as yes. A model writes them from the weekly digest and a second one checks them (analyze/forecast/). The page lists the ones that
// passed, by storyline, and the ones that did not under them, with the reason.
import Link from 'next/link';
import { connection } from 'next/server';
import type {
  ForecastQuestion,
  ForecastQuestionsResponse,
  OutcomeReading,
  QuestionForecast,
  QuestionOutcome,
} from '../../api/schemas';
import { getForecastQuestions } from '../lib/api';
import * as f from '../lib/format';
import { atLeast } from '../lib/roles';
import { currentUser } from '../lib/session';
import { DigestToggle } from './DigestToggle';
import { Header } from './Header';
import { QuestionRating } from './QuestionRating';
import { ruleParts } from './questionRule';
import { Rationale } from './rationale';

const BASE = '/digest/questions';

// `review`: every question the job wrote for the week, the baseline's and the dropped ones too, with nothing that says which is which
// or what the verifier thought, so that a reviewer's marks are their own. Analysts and above; anyone else gets the page as usual.
export async function QuestionsPage({ date, review = false }: { date?: string; review?: boolean }) {
  await connection(); // per request: the data comes from the reading API, which does not exist while the image is built
  const me = await currentUser();
  const canRate = !!me && atLeast(me.role, 'analyst');
  const data = await getForecastQuestions(date, review && canRate);
  return (
    <>
      <Header place={{ section: 'digest' }} />
      <Head data={data} canRate={canRate} />
      <div className="page">
        <main className="dg-main wk-main">
          {!data.review && <Compare questions={data.questions} />}
          {data.questions.length ? (
            <Body questions={data.questions} review={data.review} canRate={canRate} />
          ) : (
            <Empty data={data} asked={date} />
          )}
        </main>
      </div>
    </>
  );
}

function Head({ data, canRate }: { data: ForecastQuestionsResponse; canRate: boolean }) {
  const at = data.weeks.indexOf(data.weekEnd);
  const older = at > 0 ? data.weeks[at - 1] : undefined;
  const newer = at >= 0 ? data.weeks[at + 1] : undefined;
  const shown = data.review ? data.questions.length : data.questions.filter((q) => q.kept).length;
  const rated = data.questions.filter((q) => q.myRating).length;
  const here = `${BASE}/${data.weekEnd}`;
  return (
    <div className="head">
      <div className="head-title">
        <h1>Forecasting questions</h1>
        {data.weekEnd && data.questions.length > 0 && (
          <Link
            href={`/digest/week/${data.weekEnd}`}
            className="period"
            title="The weekly digest these questions are about"
          >
            week ending {f.dayMonth(data.weekEnd)}
          </Link>
        )}
        <DigestToggle current="questions" />
        <div className="segmented" role="group" aria-label="Other weeks">
          {older ? <Link href={`${BASE}/${older}`}>← {f.dayMonth(older)}</Link> : <span className="dg-off">←</span>}
          {newer ? <Link href={`${BASE}/${newer}`}>{f.dayMonth(newer)} →</Link> : <span className="dg-off">→</span>}
        </div>
      </div>
      {data.questions.length > 0 && (
        <div className="dg-meta muted">
          <span className="mono">{f.plural(shown, 'question')}</span>
          {canRate && <span className="mono">{f.num(rated)} rated by you</span>}
          {canRate &&
            (data.review ? (
              <Link href={here} className="accent">
                Leave the review
              </Link>
            ) : (
              <Link
                href={`${here}?review=1`}
                className="accent"
                title="Every question written for this week, unmarked, to rate"
              >
                Review
              </Link>
            ))}
          {data.backfilled && <span>written after the fact: a sample, not to be scored</span>}
          <span className="info">
            <button type="button" className="info-icon" aria-label="About these questions">
              i
            </button>
            <span className="info-tip" role="tooltip">
              Yes/no questions about where the week’s top storylines are going. A model writes them from the weekly
              digest and a second one checks that each can be settled on its deadline. The percentage is that second
              model’s rough guess of “yes”: it is there to judge the question, and is not a forecast.
            </span>
          </span>
        </div>
      )}
    </div>
  );
}

function Empty({ data, asked }: { data: ForecastQuestionsResponse; asked?: string }) {
  return (
    <div className="empty">
      {asked ? `There are no questions for the week ending ${f.dayMonth(asked)}.` : 'No forecasting questions yet.'}{' '}
      They are written after each weekly digest.
      {data.weeks.length > 0 && (
        <p>
          Weeks with questions, by their last day:{' '}
          {data.weeks.map((w, i) => (
            <span key={w}>
              {i > 0 && ', '}
              <Link href={`${BASE}/${w}`} className="accent">
                {f.dayMonth(w)}
              </Link>
            </span>
          ))}
        </p>
      )}
    </div>
  );
}

function Body({ questions, review, canRate }: { questions: ForecastQuestion[]; review: boolean; canRate: boolean }) {
  // By storyline, in the order the storylines first appear among the kept questions, then the ones with none kept.
  const storylines = [...new Set(questions.map((q) => q.storyline))];
  return (
    <div className="wk-grid">
      {storylines.map((headline) => {
        const mine = questions.filter((q) => q.storyline === headline);
        const kept = review ? mine : mine.filter((q) => q.kept);
        const dropped = review ? [] : mine.filter((q) => !q.kept);
        return (
          <section key={headline} className="section wk-desk">
            <div className="section-head dg-section-head">
              <h2 className="section-title q-storyline">{headline}</h2>
              <span className="section-count">{f.plural(kept.length, 'question')}</span>
            </div>
            {kept.map((q) => (
              <Row key={q.id} q={q} review={review} canRate={canRate} />
            ))}
            {dropped.length > 0 && (
              <details className="wk-rest">
                <summary>
                  <span className="wk-rest-show">Show {f.num(dropped.length)} not kept</span>
                  <span className="wk-rest-hide">Hide the ones not kept</span>
                </summary>
                {dropped.map((q) => (
                  <Row key={q.id} q={q} review={review} canRate={canRate} />
                ))}
              </details>
            )}
          </section>
        );
      })}
    </div>
  );
}

// Why a question was not kept, in a few words.
function whyNot(q: ForecastQuestion): string {
  if (q.duplicateOf !== null) return 'It repeats an earlier question that is still open.';
  if (q.problems.length) return `${q.problems.join('; ')}.`;
  return q.verdict ? q.verdict.reason : 'The check of this question failed.';
}

// A background as it reads: some were stored with the keys of their sources in the text ("[n12, w3]"), which mean nothing to a reader.
const withoutKeys = (text: string) => text.replace(/\s*\[(?:[ncptxfw]\d+(?:,\s*)?)+\]/g, '');

// How long a question still has, from today's date (UTC): "in 24 days", "today", "closed".
function timeLeft(deadline: string, now = new Date()): string {
  const days = Math.round((Date.parse(deadline) - Date.parse(now.toISOString().slice(0, 10))) / 86_400_000);
  if (days < 0) return 'closed';
  return days === 0 ? 'today' : `in ${f.plural(days, 'day')}`;
}

function Rule({ rule }: { rule: string }) {
  const parts = ruleParts(rule);
  if (!parts) return <p className="q-rule">{rule}</p>;
  return (
    <>
      <dl className="q-rule q-yes-no">
        <dt>Yes</dt>
        <dd>{parts.yes}</dd>
        <dt>No</dt>
        <dd>{parts.no}</dd>
      </dl>
      {parts.notes && <p className="q-notes muted">{parts.notes}</p>}
    </>
  );
}

// What the forecaster read before it forecast, by version.
const VERSION_LABEL: Record<number, string> = {
  1: 'Model alone',
  2: 'Monitor only',
  3: 'Web only',
  4: 'Monitor and web',
};
const percent = (n: number) => `${Math.round(n)}%`;

const VERSIONS = [1, 2, 3, 4];
const tip = (x: QuestionForecast) =>
  `${VERSION_LABEL[x.version]}: ${percent(x.probability)}, between ${percent(x.low)} and ${percent(x.high)} over ${f.plural(x.runs.length, 'run')}. ${x.model}, ${f.dayMonth(x.createdAt)}`;

// The forecasts of a question, one line per version on the same scale from 0 to 100: a dot at the forecast, a bar under it from the
// smallest to the largest run, and the numbers beside it. The scale makes it plain when what the forecaster read moved the forecast.
// A line opens to that version's reasoning: what the model wrote in the run nearest its forecast, and before it, behind one more click,
// what the version was given to read.
function Forecasts({ forecasts }: { forecasts: QuestionForecast[] }) {
  return (
    <div className="q-fc">
      {forecasts.map((x) => (
        <details key={`${x.version} ${x.model}`} className="q-fc-version">
          <summary className="q-fc-row" title={`${tip(x)}. Click for its reasoning`}>
            <span className="q-fc-label">{VERSION_LABEL[x.version]}</span>
            <span className="q-fc-track" aria-hidden="true">
              <span className="q-fc-range" style={{ left: `${x.low}%`, width: `${x.high - x.low}%` }} />
              <span className="q-fc-dot" style={{ left: `${x.probability}%` }} />
            </span>
            <span className="q-fc-value">
              <strong>{percent(x.probability)}</strong>{' '}
              <span className="muted">
                ({percent(x.low)} to {percent(x.high)})
              </span>
            </span>
          </summary>
          <div className="q-fc-why">
            {x.research && (
              <details className="wk-rest q-more">
                <summary>
                  <span className="wk-rest-show">What it read</span>
                  <span className="wk-rest-hide">Hide what it read</span>
                </summary>
                <Rationale text={x.research} />
                {x.sources.length > 0 && (
                  <ul className="wk-themes q-fc-sources">
                    {x.sources.map((s) => (
                      <li key={s.key}>
                        [{s.key}] {s.what}
                      </li>
                    ))}
                  </ul>
                )}
              </details>
            )}
            <p className="story-summary muted">
              The reasoning of the run nearest {percent(x.probability)}, of {f.num(x.runs.length)}.
            </p>
            <Rationale text={x.rationale} />
          </div>
        </details>
      ))}
    </div>
  );
}

// How a question turned out, once its deadline has passed and the resolver has run: the outcome on one line, which opens to why. Three
// readers settle a question on their own; when they do not agree a stronger model decides, and its reading comes first.
const OUTCOME: Record<QuestionOutcome['outcome'], string> = { yes: 'Yes', no: 'No', cant_tell: 'Can’t tell' };
// The site of a web address, to show as the link; null when it is not one (a model wrote it), and then it is shown as plain text.
function site(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.hostname : null;
  } catch {
    return null;
  }
}

function Reading({ who, r }: { who: string; r: OutcomeReading | null }) {
  if (!r)
    return (
      <p className="story-summary muted">
        <strong>{who}:</strong> gave no usable answer.
      </p>
    );
  return (
    <div className="q-reading">
      <p className="story-summary">
        <strong>
          {who}: {OUTCOME[r.outcome]}.
        </strong>{' '}
        {r.explanation}
      </p>
      {r.evidence.length > 0 && (
        <ul className="wk-themes q-fc-sources">
          {r.evidence.map((e, i) => (
            <li key={i}>
              “{e.quote}”{' '}
              {site(e.url) ? (
                <a href={e.url} target="_blank" rel="noreferrer" className="accent">
                  {site(e.url)}
                </a>
              ) : (
                e.url
              )}
              {e.date && `, ${e.date}`}
            </li>
          ))}
        </ul>
      )}
      {r.weaknesses && <p className="story-summary muted">Where it could be wrong: {r.weaknesses}</p>}
    </div>
  );
}

function Outcome({ o }: { o: QuestionOutcome }) {
  return (
    <details className="q-fc-version q-outcome">
      <summary className="q-outcome-row" title="Click for the reasoning">
        <span className="q-fc-label">Outcome</span>
        <strong>{OUTCOME[o.outcome]}</strong>
        <span className="muted">
          {o.agreed ? 'three readers agree' : 'the readers did not agree, a stronger model decided'} · experimental
        </span>
      </summary>
      <div className="q-fc-why">
        <p className="story-summary muted">
          Settled by models on {f.dayMonth(o.createdAt)}, not by a person. How often they are right has not been
          measured yet.
        </p>
        {o.decision && <Reading who="The decision" r={o.decision} />}
        {o.readings.map((r, i) => (
          <Reading key={i} who={`Reader ${i + 1}`} r={r} />
        ))}
      </div>
    </details>
  );
}

// Every kept question against the four versions, as a table: the view that says whether the monitor's data changes a forecast.
function Compare({ questions }: { questions: ForecastQuestion[] }) {
  const rows = questions.filter((q) => q.forecasts.length > 0);
  if (!rows.length) return null;
  const resolved = rows.some((q) => q.outcome);
  const versions = VERSIONS.filter((v) => rows.some((q) => q.forecasts.some((x) => x.version === v)));
  return (
    <section className="q-compare">
      <h2 className="label-caps">Forecasts, by what the forecaster read</h2>
      <table>
        <thead>
          <tr>
            <th scope="col">Question</th>
            {versions.map((v) => (
              <th key={v} scope="col" className="q-num">
                {VERSION_LABEL[v]}
              </th>
            ))}
            {resolved && (
              <th scope="col" className="q-num">
                Outcome
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((q) => (
            <tr key={q.id}>
              <th scope="row">
                <a href={`#q${q.id}`}>{q.title}</a>
              </th>
              {versions.map((v) => {
                const x = q.forecasts.find((y) => y.version === v);
                return (
                  <td key={v} className="q-num" title={x ? tip(x) : undefined}>
                    {x ? percent(x.probability) : ''}
                  </td>
                );
              })}
              {resolved && <td className="q-num">{q.outcome ? OUTCOME[q.outcome.outcome] : ''}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

// One question, open: the question, the rule that settles it, then a line with the time left, the deadline and who settles it. The
// background, what the check said and what it was written from are behind a click, and the rating behind another (open in the review). The check's rough guess of "yes" is in there too,
// beside its reason, so that nobody reads it as a forecast.
function Row({ q, review, canRate }: { q: ForecastQuestion; review: boolean; canRate: boolean }) {
  return (
    <article className="q-block" id={`q${q.id}`}>
      <h3 className="q-title">{q.title}</h3>
      <Rule rule={q.resolution} />
      <div className="dg-source-line">
        <span>
          {timeLeft(q.deadline)} · by {f.dayMonth(q.deadline)}
        </span>
        <span>
          settled by{' '}
          {q.sources.map((s, i) => (
            <span key={i}>
              {i > 0 && '; '}
              {s.url ? (
                <a href={s.url} target="_blank" rel="noreferrer" className="accent">
                  {s.name}
                </a>
              ) : (
                s.name
              )}
            </span>
          ))}
        </span>
        {canRate && q.myRating && <span>rated</span>}
      </div>
      {q.outcome && <Outcome o={q.outcome} />}
      {q.forecasts.length > 0 && <Forecasts forecasts={q.forecasts} />}
      <div className="q-toggles">
        <details className="wk-rest q-more">
          <summary>
            <span className="wk-rest-show">Background</span>
            <span className="wk-rest-hide">Hide the background</span>
          </summary>
          {!review && !q.kept && <p className="story-summary muted">Not kept. {whyNot(q)}</p>}
          <p className="story-summary">{withoutKeys(q.background)}</p>
          {q.kept && q.verdict && (
            <p className="story-summary muted">
              {q.verdict.reason} The check’s rough guess of “yes”: ~{Math.round(q.verdict.probability)}%.
            </p>
          )}
          <p className="story-summary muted">
            Counts from {f.dayMonth(q.windowStart)} to {f.dayMonth(q.deadline)}.
          </p>
          {q.used.length > 0 && (
            <>
              <p className="story-summary muted">Written from {f.plural(q.used.length, 'source')}:</p>
              <ul className="wk-themes">
                {q.used.map((u) => (
                  <li key={u.key}>{u.what}</li>
                ))}
              </ul>
            </>
          )}
        </details>
        {canRate && (
          <details className="wk-rest q-more" open={review}>
            <summary>
              <span className="wk-rest-show">{q.myRating ? 'Your rating' : 'Rate'}</span>
              <span className="wk-rest-hide">Hide the rating</span>
            </summary>
            <QuestionRating id={q.id} initial={q.myRating} />
          </details>
        )}
      </div>
    </article>
  );
}
