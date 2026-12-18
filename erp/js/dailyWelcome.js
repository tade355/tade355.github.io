// A local daily greeting: no network requests, timers or blocking dialog.
const messages = [
  'Small steps, done well, create lasting progress.',
  'Your care and attention make a difference to the whole team.',
  'Work safely, support each other, and take pride in todayâ€™s progress.',
  'Consistent effort turns a good plan into real results.',
  'A careful start helps everyone finish the day well.',
  'Every honest report helps the team make better decisions.',
  'Good teamwork makes difficult days easier.',
  'Progress begins with doing the next task well.',
  'Look after your equipment, your teammates and yourself.',
  'Quality work today builds trust for tomorrow.',
  'Every contribution matters. Thank you for doing your part.',
  'Stay focused on what you can improve today.',
  'Preparation, patience and teamwork move us forward.',
  'A safe day and a job well done are achievements worth celebrating.',
];
const shown = new Set();

export function welcomeFor(user, now = new Date()) {
  if (!user?.id) return null;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).map(p => [p.type, p.value]));
  const day = `${parts.year}-${parts.month}-${parts.day}`;
  const hour = Number(parts.hour);
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const name = String(user.name || '').trim().split(/\s+/)[0];
  const index = Math.floor(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)) / 86400000);
  return { key: `emagrims_daily_welcome:${user.id}`, day,
    greeting: name ? `${greeting}, ${name}.` : `${greeting}.`,
    message: messages[index % messages.length] };
}

export function showDailyWelcome(user, { now = new Date(), storage, doc = document } = {}) {
  const content = welcomeFor(user, now);
  const view = doc.getElementById('view');
  if (!content || !view || doc.getElementById('dailyWelcome')) return false;
  const token = `${content.key}:${content.day}`;
  if (shown.has(token)) return false;
  // Private/blocked storage must never prevent access to the ERP.
  try {
    storage ??= window.localStorage;
    if (storage.getItem(content.key) === content.day) return false;
    storage.setItem(content.key, content.day);
  } catch { /* Best effort: the in-memory guard still covers this page. */ }
  shown.add(token);
  const card = doc.createElement('section');
  card.id = 'dailyWelcome';
  card.setAttribute('aria-label', 'Daily encouragement');
  card.style.cssText = 'display:flex;align-items:center;gap:12px;margin:12px 16px 0;padding:12px 14px;border:1px solid var(--border,#cddbd2);border-left:3px solid var(--accent,#1f7045);border-radius:12px;background:var(--surface-1,#fcfcfb);color:var(--text-primary,#18342a);';
  const text = doc.createElement('div');
  text.style.cssText = 'flex:1;min-width:0;font-size:14px;line-height:1.45;overflow-wrap:anywhere;';
  const title = doc.createElement('strong');
  title.textContent = content.greeting;
  const message = doc.createElement('div');
  message.textContent = content.message;
  message.style.color = 'var(--text-secondary,#52514e)';
  text.append(title, message);
  const dismiss = doc.createElement('button');
  dismiss.type = 'button';
  dismiss.textContent = 'Ã—';
  dismiss.setAttribute('aria-label', 'Dismiss daily encouragement');
  dismiss.title = 'Dismiss';
  dismiss.style.cssText = 'flex:none;min-width:44px;min-height:44px;border:0;background:transparent;color:inherit;font-size:24px;cursor:pointer;border-radius:8px;';
  dismiss.addEventListener('click', () => card.remove());
  card.append(text, dismiss);
  view.before(card);
  // No autofocus, overlay, sound or route re-render.
  return true;
}
