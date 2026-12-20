// Fixed Nigeria-time season. Outside this window the normal ERP is used.
export const CHRISTMAS_START = Date.parse('2026-12-19T23:00:00Z');
export const CHRISTMAS_END = Date.parse('2027-01-03T23:00:00Z');
export function isChristmasSeason(now = new Date()) {
  const time = now.getTime();
  return time >= CHRISTMAS_START && time < CHRISTMAS_END;
}
const christmasMessages = [
  "Season's greetings! Thank you for the care and effort you bring to the team.",
  'Merry Christmas! A safe day and good teamwork are gifts we can give each other.',
  'Thank you for your hard work this year. Every contribution has helped us move forward.',
  'As the year draws to a close, take pride in the progress you have helped make.',
  'Wishing you a peaceful festive season. Work safely and look out for your teammates.',
];
const newYearMessages = [
  'Happy New Year! Let us build another year of safe work, honest reports and teamwork.',
  'Welcome to 2027! Small, careful steps today create strong results tomorrow.',
  'Happy New Year! Thank you for being part of the Emagrims team.',
];
export function christmasMotivation(now = new Date()) {
  if (!isChristmasSeason(now)) return null;
  const time = now.getTime();
  const messages = time >= Date.parse('2026-12-31T23:00:00Z') ? newYearMessages : christmasMessages;
  const day = Math.floor((time + 3600000) / 86400000);
  return messages[day % messages.length];
}
