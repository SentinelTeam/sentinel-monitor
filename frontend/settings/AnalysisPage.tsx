// Settings → Analysis: what the analysis runs with now. Read only: the numbers come from analyze/config.ts and .env, through the API. For administrators.
import { connection } from 'next/server';
import { getAnalysisSettings } from '../lib/api';
import { requireRole } from '../lib/session';
import { ModelPicker } from './ModelPicker';
import { SettingsShell } from './SettingsShell';

const money = (usd: number) => (usd === 0 ? '$0' : usd < 0.01 ? '<$0.01' : `$${usd.toFixed(2)}`);

export async function AnalysisPage() {
  await connection();
  await requireRole('admin');
  const { sections } = await getAnalysisSettings();
  return (
    <SettingsShell active="analysis">
      <div className="head-title">
        <h2 className="st-title">Analysis</h2>
      </div>
      {sections.map((section) => (
        <section key={section.title} className="as-section">
          <h3>{section.title}</h3>
          {section.settings.map((s) => (
            <div key={s.label} className="as-item">
              <div className="as-row">
                <span className="as-label">
                  {s.label}
                  <span className="info">
                    <button type="button" className="info-icon" aria-label={`About ${s.label}`}>
                      i
                    </button>
                    <span className="info-tip" role="tooltip">
                      {s.info}
                    </span>
                  </span>
                </span>
                <span className="as-value">
                  {s.value}
                  {s.pin && <span className="muted as-spend">pinned to {s.pin.join(', ')}</span>}
                  {s.changed && (
                    <span className="muted as-spend">
                      set by {s.changed.by}, {s.changed.at.slice(0, 16).replace('T', ' ')} UTC
                    </span>
                  )}
                  {s.spend && (
                    <span className="muted as-spend">
                      today {money(s.spend.today)} · 7 days {money(s.spend.week)}
                    </span>
                  )}
                </span>
              </div>
              {s.key && (
                <ModelPicker label={s.label} settingKey={s.key} current={s.value} changed={s.changed !== null} />
              )}
            </div>
          ))}
        </section>
      ))}
    </SettingsShell>
  );
}
