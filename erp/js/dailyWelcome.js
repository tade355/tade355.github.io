import {christmasMotivation} from './holidaySeason.js';
// A local daily greeting: no network requests, timers or blocking dialog.
const messages = [
  'Small steps, done well, create lasting progress.',
  'Your care and attention make a difference to the whole team.',
  'Work safely, support each other, and take pride in today\u2019s progress.',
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

// The message of the day needs no user, storage or network, so the loading
// screens can show it instantly. Same Lagos-day rule as the welcome card.
export function motivationFor(now = new Date()) {
  const seasonal = christmasMotivation(now);
  if (seasonal) return seasonal;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Lagos', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now).map(p => [p.type, p.value]));
  const index = Math.floor(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day)) / 86400000);
  return messages[index % messages.length];
}

// Fills the quote block on the first loading screen (index.html). Cheap and
// synchronous once this module is loaded: no timers, fetches or layout work.
export function showLoadingMotivation(doc = document, now = new Date()) {
  const box = doc.getElementById('loadingQuote');
  const text = doc.getElementById('loadingQuoteText');
  if (!box || !text) return false;
  text.textContent = motivationFor(now);
  box.hidden = false;
  return true;
}

// A small quote for the "Loading records for this page" panel.
export function motivationNode(doc = document, now = new Date()) {
  const note = doc.createElement('p');
  note.className = 'loading-quote';
  note.textContent = motivationFor(now);
  return note;
}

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
  return { key: `emagrims_daily_welcome:${user.id}`, day,
    greeting: name ? `${greeting}, ${name}.` : `${greeting}.`,
    message: motivationFor(now) };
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
  card.className = 'daily-welcome';
  card.setAttribute('aria-label', 'Daily encouragement');
  const text = doc.createElement('div');
  text.className = 'daily-welcome-text';
  const title = doc.createElement('strong');
  title.className = 'daily-welcome-greeting';
  title.textContent = content.greeting;
  const message = doc.createElement('div');
  message.className = 'daily-welcome-message';
  message.textContent = content.message;
  text.append(title, message);
  const dismiss = doc.createElement('button');
  dismiss.type = 'button';
  dismiss.className = 'daily-welcome-dismiss';
  dismiss.textContent = '\u00d7';
  dismiss.setAttribute('aria-label', 'Dismiss daily encouragement');
  dismiss.title = 'Dismiss';
  dismiss.addEventListener('click', () => card.remove());
  card.append(text, dismiss);
  view.before(card);
  // No autofocus, overlay, sound or route re-render.
  return true;
}
