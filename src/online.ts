// (Joined in before app.js, so its constants are set before the app starts and calls setupOnline.)
// Online: what the game does when it is served from a website rather than opened from a file.
//
// - Your data (profile, devices, race setup, the standard field, your results) lives in this browser,
//   under the site's address, and a new version of the game never wipes it: every stored item is read
//   with a fallback, old shapes are moved forward in place (see the loaders), and the data's own
//   version (DATA_VERSION) is kept beside it so a later version knows what it is reading.
// - Updates: the site has a small version.json next to the game. Every ten minutes, and when you come
//   back to the tab, the game reads it; if a newer version is up, a bar offers to reload into it. Never
//   in the middle of a race, and never by itself.
// - Backup: your data saved to a file and loaded back (another browser, another computer, or after
//   clearing the browser).

const DATA_KEY = 'velodrome.dataVersion';
/** The shape of the stored data. Bump only with a migration step in migrateData. */
const DATA_VERSION = 1;

function migrateData(): void {
  let have = 0;
  try { have = Number(localStorage.getItem(DATA_KEY) ?? '0') || 0; } catch { return; }
  // 0 → 1: nothing to move (the loaders already accept every earlier shape); just mark it.
  if (have < DATA_VERSION) { try { localStorage.setItem(DATA_KEY, String(DATA_VERSION)); } catch { /* blocked */ } }
}

/** Every item of the game's data in this browser. */
function dataItems(): Record<string, string> {
  const out: Record<string, string> = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('velodrome.')) out[k] = localStorage.getItem(k) ?? '';
    }
  } catch { /* blocked */ }
  return out;
}

function saveBackup(): void {
  const body = JSON.stringify({ app: 'Velodrome', version: APP_VERSION, saved: new Date().toISOString(), data: dataItems() }, null, 1);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([body], { type: 'application/json' }));
  a.download = `velodrome-backup-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

async function loadBackup(file: File): Promise<string> {
  let parsed: { app?: string; data?: Record<string, unknown> };
  try { parsed = JSON.parse(await file.text()); } catch { return 'That file isn\'t a Velodrome backup.'; }
  if (parsed.app !== 'Velodrome' || !parsed.data || typeof parsed.data !== 'object') return 'That file isn\'t a Velodrome backup.';
  const items = Object.entries(parsed.data).filter(([k, v]) => k.startsWith('velodrome.') && typeof v === 'string');
  if (!confirm(`Replace the data in this browser with the backup (${items.length} items: profile, devices, settings, standard field and results)?`)) return '';
  try { for (const [k, v] of items) localStorage.setItem(k, v as string); } catch { return 'This browser wouldn\'t store it.'; }
  location.reload();
  return '';
}

/** Served from a website (not a file, not inside another page). */
function onSite(): boolean {
  return (location.protocol === 'https:' || location.protocol === 'http:') && !webVersion();
}

let updateOffered = '';
async function checkForUpdate(): Promise<void> {
  if (!onSite() || document.body.classList.contains('racing')) return;
  try {
    const r = await fetch(`version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) return;
    const v = (await r.json()) as { version?: string; notes?: string };
    if (!v.version || v.version === APP_VERSION || v.version === updateOffered) return;
    if (newer(v.version, APP_VERSION)) {
      updateOffered = v.version;
      text('update-text', `Version ${v.version} is ready${v.notes ? `: ${v.notes}` : ''}. Your profile, settings and results are kept.`);
      const bar = document.getElementById('update-bar');
      if (bar) bar.hidden = false;
    }
  } catch { /* offline: try again later */ }
}

function newer(a: string, b: string): boolean {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); }
  return false;
}

function setupOnline(): void {
  migrateData();
  const save = document.getElementById('data-save'), load = document.getElementById('data-load') as HTMLInputElement | null;
  if (save) save.onclick = () => saveBackup();
  if (load) load.onchange = async () => { const f = load.files?.[0]; if (f) { const msg = await loadBackup(f); if (msg) text('data-status', msg); } load.value = ''; };
  const reload = document.getElementById('update-reload'), later = document.getElementById('update-later');
  if (reload) reload.onclick = () => location.reload();
  if (later) later.onclick = () => { const bar = document.getElementById('update-bar'); if (bar) bar.hidden = true; };
  if (onSite()) {
    setTimeout(checkForUpdate, 5000);
    setInterval(checkForUpdate, 10 * 60 * 1000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void checkForUpdate(); });
  }
}
