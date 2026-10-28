// The tabs of Settings → Analysis. The open one is in the address (?tab=usage), so a link and the back button work, and the page asks the API only
// for what the open tab shows (the Usage count takes about 12 s).
export const ANALYSIS_TABS = [
  { id: 'models', label: 'Models' },
  { id: 'rules', label: 'Rules' },
  { id: 'usage', label: 'Usage' },
] as const;
export type AnalysisTab = (typeof ANALYSIS_TABS)[number]['id'];

// The tab to open for a ?tab= value: the first one when it is missing, empty or not a tab (a repeated ?tab= gives its first value).
export function tabOf(raw: string | string[] | undefined): AnalysisTab {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return ANALYSIS_TABS.find((t) => t.id === value)?.id ?? 'models';
}

export const tabHref = (id: AnalysisTab) => (id === 'models' ? '/settings/analysis' : `/settings/analysis?tab=${id}`);
