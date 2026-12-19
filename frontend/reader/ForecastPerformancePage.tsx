// Performance of the four forecasting versions and their combined forecast.
// Scores are calculated by the API for the selected model and date range.

import Link from 'next/link';
import { connection } from 'next/server';
import type { ForecastEvaluationResponse } from '../../api/schemas';
import { getForecastModels, getForecastScores } from '../lib/api';
import { DigestToggle } from './DigestToggle';
import { Header } from './Header';

interface PerformanceFilters {
  model?: string | string[];
  startDate?: string | string[];
  endDate?: string | string[];
}

// Labels and colors shared by the table and historical charts.
const VERSIONS = [
  { key: 'version1', label: 'Model alone', color: '#64748b' },
  { key: 'version2', label: 'Monitor only', color: '#2563a6' },
  { key: 'version3', label: 'Web only', color: '#b7791f' },
  { key: 'version4', label: 'Monitor + Web', color: '#27805b' },
  { key: 'combined', label: 'Combined', color: '#8655a3' },
] as const;

type History = ForecastEvaluationResponse['history'];
type Metric = 'brierScore' | 'accuracy';

// Date range for the last N days, including today, in UTC.
function lastDays(days: number) {
  const end = new Date();
  const start = new Date(end.getTime());

  start.setUTCDate(start.getUTCDate() - days + 1);

  return {
    startDate: start.toISOString().slice(0, 10),
    endDate: end.toISOString().slice(0, 10),
  };
}

// Check dates before sending them to the API.
function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const date = new Date(`${value}T00:00:00Z`);

  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

// Historical performance chart using SVG, without extra dependencies.
function HistoricalChart({ history, metric, title }: { history: History; metric: Metric; title: string }) {
  if (history.length === 0) {
    return (
      <section className="forecast-section">
        <h2>{title}</h2>
        <p className="muted">Not enough resolved questions yet.</p>
      </section>
    );
  }

  const width = 900;
  const height = 300;

  const left = 60;
  const right = 45;
  const top = 20;
  const bottom = 40;

  const plotWidth = width - left - right;
  const plotHeight = height - top - bottom;

  const max = metric === 'brierScore' ? 1 : 100;

  const times = history.map((point) => Date.parse(`${point.date}T00:00:00Z`));

  const firstTime = times[0] ?? 0;
  const lastTime = times.at(-1) ?? firstTime;

  function x(date: string): number {
    if (firstTime === lastTime) {
      return left + plotWidth / 2;
    }

    const time = Date.parse(`${date}T00:00:00Z`);

    return left + ((time - firstTime) / (lastTime - firstTime)) * plotWidth;
  }

  function y(value: number): number {
    return top + plotHeight - (value / max) * plotHeight;
  }

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((fraction) => fraction * max);

  const dateLabels = [
    ...new Set([history[0]?.date, history[Math.floor(history.length / 2)]?.date, history.at(-1)?.date]),
  ].filter((date): date is string => date !== undefined);

  return (
    <section className="forecast-section">
      <h2>{title}</h2>

      <p className="muted">
        {metric === 'brierScore'
          ? 'Lower scores indicate better probabilistic predictions.'
          : 'Higher percentages indicate more correct predictions.'}
      </p>

      <div className="forecast-chart">
        <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={title}>
          {/* Horizontal grid lines and Y-axis labels. */}
          {ticks.map((tick) => (
            <g key={tick}>
              <line x1={left} y1={y(tick)} x2={width - right} y2={y(tick)} stroke="currentColor" opacity={0.12} />

              <text x={left - 10} y={y(tick) + 4} textAnchor="end" fontSize={12} fill="currentColor">
                {metric === 'brierScore' ? tick.toFixed(2) : `${tick}%`}
              </text>
            </g>
          ))}

          {/* Date labels on the X-axis. */}
          {dateLabels.map((date) => (
            <text key={date} x={x(date)} y={height - 12} textAnchor="middle" fontSize={12} fill="currentColor">
              {date}
            </text>
          ))}

          {/* A separate line for each forecasting version. */}
          {VERSIONS.map((version) => {
            const points = history.flatMap((point) => {
              const score = point.scores[version.key];
              const value = score[metric];

              if (value === null) return [];

              return [
                {
                  date: point.date,
                  value,
                  count: score.totalQuestions,
                  x: x(point.date),
                  y: y(value),
                },
              ];
            });

            return (
              <g key={version.key}>
                <polyline
                  points={points.map((p) => `${p.x},${p.y}`).join(' ')}
                  fill="none"
                  stroke={version.color}
                  strokeWidth={version.key === 'combined' ? 3 : 2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />

                {points.map((point) => (
                  <circle key={point.date} cx={point.x} cy={point.y} r={3.5} fill={version.color}>
                    <title>
                      {version.label}: {metric === 'brierScore' ? point.value.toFixed(3) : `${point.value.toFixed(1)}%`}
                      {' — '}
                      {point.date}
                      {' — '}
                      {point.count} questions
                    </title>
                  </circle>
                ))}
              </g>
            );
          })}
        </svg>
      </div>

      {/* Chart legend. */}
      <div className="forecast-legend">
        {VERSIONS.map((version) => (
          <span key={version.key}>
            <span className="forecast-legend-color" style={{ backgroundColor: version.color }} />
            {version.label}
          </span>
        ))}
      </div>
    </section>
  );
}

export async function ForecastPerformancePage({ filters = {} }: { filters?: PerformanceFilters }) {
  await connection();

  const models = await getForecastModels();
  const model = models.find((m) => m === filters.model) ?? models[0];

  const startDate = validDate(filters.startDate) ? filters.startDate : undefined;

  const endDate = validDate(filters.endDate) ? filters.endDate : undefined;

  const invalidDate =
    (filters.startDate !== undefined && filters.startDate !== '' && !startDate) ||
    (filters.endDate !== undefined && filters.endDate !== '' && !endDate);

  const invalidRange = !!(startDate && endDate && startDate > endDate);

  // Retrieve the scores for the selected filters.
  const data = model && !invalidRange && !invalidDate ? await getForecastScores(model, { startDate, endDate }) : null;

  // Quick date filters.
  const ranges = [
    { label: '7 days', ...lastDays(7) },
    { label: '30 days', ...lastDays(30) },
    { label: '90 days', ...lastDays(90) },
    { label: 'All time', startDate: undefined, endDate: undefined },
  ];

  function rangeUrl(start?: string, end?: string) {
    const params = new URLSearchParams();

    if (model) params.set('model', model);
    if (start) params.set('startDate', start);
    if (end) params.set('endDate', end);

    const query = params.toString();

    return `/digest/performance${query ? `?${query}` : ''}`;
  }

  return (
    <>
      <Header place={{ section: 'digest' }} />

      <div className="head">
        <div className="head-title">
          <h1>Forecast performance</h1>
          <DigestToggle current="performance" />
        </div>
      </div>

      <div className="page">
        <main className="dg-main wk-main forecast-performance">
          <p className="muted">
            Compare the performance of the forecasting versions and evaluate whether the monitor improves predictions.
          </p>

          {/* Quick date range selection. */}
          <div className="segmented forecast-ranges" role="group" aria-label="Date range">
            {ranges.map((range) => (
              <Link
                key={range.label}
                href={rangeUrl(range.startDate, range.endDate)}
                aria-current={
                  !invalidDate && !invalidRange && startDate === range.startDate && endDate === range.endDate
                    ? 'true'
                    : undefined
                }
              >
                {range.label}
              </Link>
            ))}
          </div>

          {/* Model and custom date filters. */}
          <form
            key={`${model}-${startDate}-${endDate}`}
            action="/digest/performance"
            method="get"
            className="forecast-filters"
          >
            <label>
              Model
              <select name="model" defaultValue={model} disabled={models.length === 0}>
                {models.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>

            <label>
              From
              <input type="date" name="startDate" defaultValue={startDate} />
            </label>

            <label>
              To
              <input type="date" name="endDate" defaultValue={endDate} />
            </label>

            <button type="submit" className="btn-outline" disabled={models.length === 0}>
              Apply filters
            </button>
          </form>

          {(invalidDate || invalidRange) && (
            <p role="alert" className="forecast-warning">
              {invalidDate ? 'Please enter valid dates.' : 'The start date must be before or equal to the end date.'}
            </p>
          )}

          {data && (
            <>
              {/* Number of evaluated and excluded questions. */}
              <div className="forecast-counts">
                <div>
                  <span className="muted">Total</span>
                  <strong className="mono">{data.totalQuestions}</strong>
                </div>

                <div>
                  <span className="muted">Evaluated</span>
                  <strong className="mono">{data.evaluated}</strong>
                </div>

                <div>
                  <span className="muted">Unresolved</span>
                  <strong className="mono">{data.unresolved}</strong>
                </div>

                <div>
                  <span className="muted">Indeterminate</span>
                  <strong className="mono">{data.cantTell}</strong>
                </div>
              </div>

              {/* Only show missing forecasts when there are any. */}
              {data.incomplete > 0 && (
                <p className="forecast-warning">
                  {data.incomplete} resolved questions excluded because some forecasts are missing.
                </p>
              )}

              {/* Overall performance of the selected date range. */}
              <section className="forecast-section">
                <h2>Forecast scores</h2>

                <p className="muted">Lower Brier scores and higher accuracy indicate better forecasting performance.</p>

                <div className="forecast-table-wrap">
                  <table className="forecast-score-table">
                    <thead>
                      <tr>
                        <th scope="col">Version</th>
                        <th scope="col">Questions</th>
                        <th scope="col">Brier Score</th>
                        <th scope="col">Accuracy</th>
                      </tr>
                    </thead>

                    <tbody>
                      {VERSIONS.map((version) => {
                        const score = data.scores[version.key];

                        return (
                          <tr
                            key={version.key}
                            className={version.key === 'combined' ? 'forecast-combined' : undefined}
                          >
                            <td>
                              <span className="forecast-legend-color" style={{ backgroundColor: version.color }} />
                              {version.label}
                            </td>

                            <td className="mono">{score.totalQuestions}</td>

                            <td className="mono">{score.brierScore?.toFixed(3) ?? '—'}</td>

                            <td className="mono">{score.accuracy === null ? '—' : `${score.accuracy.toFixed(1)}%`}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {data.evaluated === 0 && (
                  <p className="muted">
                    No resolved questions with all four forecasts are available for the selected filters.
                  </p>
                )}
              </section>

              {/* Historical performance of each version. */}
              <HistoricalChart history={data.history} metric="brierScore" title="Brier Score over time" />

              <HistoricalChart history={data.history} metric="accuracy" title="Accuracy over time" />

              <p className="muted forecast-note">
                Historical scores are grouped by the date the questions were created, using their currently recorded
                resolutions. All dates are in UTC. All versions are evaluated on the same set of questions.
              </p>
            </>
          )}

          {!model && <p className="muted">No forecasts available yet.</p>}
        </main>
      </div>
    </>
  );
}
