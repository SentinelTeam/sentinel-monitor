// Settings → Analysis: what the analysis runs with now, in tabs (Models, Rules, Usage; the open one is in the address: analysisTabs.ts). The numbers come
// from analyze/config.ts and .env, through the API; the models can be changed. Each tab asks the API only for what it shows. For administrators.
import { connection } from 'next/server';
import Link from 'next/link';
import { Suspense } from 'react';
import type { AnalysisSettings } from '../../api/contract';
import { getAnalysisSettings } from '../lib/api';
import { requireRole } from '../lib/session';
import { AnalysisUsage, UsageFallback } from './AnalysisUsage';
import { ANALYSIS_TABS, tabHref, type AnalysisTab } from './analysisTabs';
import { ModelPicker } from './ModelPicker';
import { SettingsShell } from './SettingsShell';

const money = (usd: number) => (usd === 0 ? '$0' : usd < 0.01 ? '<$0.01' : `$${usd.toFixed(2)}`);

export async function AnalysisPage({ tab }: { tab: AnalysisTab }) {
  await connection();
  await requireRole('admin');
  return (
    <SettingsShell active="analysis">
      <div className="head-title">
        <h2 className="st-title">Analysis</h2>
      </div>
      <nav className="as-tabs" aria-label="Analysis settings">
        {ANALYSIS_TABS.map((t) =>
          t.id === tab ? (
            <span key={t.id} className="as-tab active" aria-current="page">
              {t.label}
            </span>
          ) : (
            <Link key={t.id} href={tabHref(t.id)} className="as-tab">
              {t.label}
            </Link>
          ),
        )}
      </nav>
      {tab === 'usage' ? (
        <Suspense fallback={<UsageFallback />}>
          <AnalysisUsage />
        </Suspense>
      ) : (
        <SettingSections models={tab === 'models'} />
      )}
    </SettingsShell>
  );
}

// The Models tab is the Models section; the Rules tab is all the others.
async function SettingSections({ models }: { models: boolean }) {
  const { sections }: AnalysisSettings = await getAnalysisSettings();
  return (
    <>
      {sections
        .filter((section) => (section.title === 'Models') === models)
        .map((section) => (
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
    </>
  );
}
