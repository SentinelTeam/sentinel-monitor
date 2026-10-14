// NOAA Space Weather Prediction Center: the alerts, watches and warnings it issues, from its public JSON (no key needed).
// eye-of-sauron's roadmap listed it; its X account @NWSSWPC is also collected (collect/twitter) and posts the same alerts.

export const SWPC_CONFIG = {
  alertsUrl: 'https://services.swpc.noaa.gov/products/alerts.json',

  // The page that describes these products. An alert has no address of its own, so every row links here.
  pageUrl: 'https://www.spaceweather.gov/products/alerts-watches-and-warnings',

  // Minutes between runs, and the wait after a failed run. The file is cached for a minute and has about 3 alerts a day.
  pollMinutes: 15,
  retryMinutes: 5,

  // The file holds the last month. Alerts issued longer ago than this are not stored, which is also the backfill of a first run.
  maxAgeDays: 7,

  userAgent: 'sentinel-monitor/1.0 (news collector)',
};
