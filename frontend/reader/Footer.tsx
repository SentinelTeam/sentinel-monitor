// The line at the bottom of every page (app/layout.tsx): how the reports are made, who runs the site, where the code is and whom to
// write to. The map hides it (globals.css): that page fills the window.
export function Footer() {
  return (
    <footer className="site-footer">
      <p>Reports are written by language models from public sources. Check the sources before relying on a claim.</p>
      <p>
        Sentinel Monitor · by <a href="https://sentinel-team.org">Sentinel</a> ·{' '}
        <a href="https://blog.sentinel-team.org/">Newsletter</a> ·{' '}
        <a href="https://github.com/SentinelTeam/sentinel-monitor">Source on GitHub</a> ·{' '}
        <a href="mailto:jcambra@sentinel-team.org">Contact</a>
      </p>
    </footer>
  );
}
