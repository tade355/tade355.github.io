// The business rules the ERP counts by, in one place. Dates before
// DASHBOARD_BASIS_FROM keep the older Profitability rules and must not move;
// from that date every dashboard, report, planner and Ask answer uses the
// values below. Change a number here and add a rate-history entry or a test;
// do not copy it into another file.

export const DASHBOARD_BASIS_FROM = '2026-10-10';

// Diesel
export const LITRES_PER_HOUR = 25; // diesel counted per hour worked
export const LITRES_PER_HOUR_AFTER_HOURS = 20; // per hour beyond TARGET_HOURS
export const TARGET_HOURS = 8;
export const DIESEL_RESERVE_LITRES = 50;
export const DIESEL_FILL_LITRES = TARGET_HOURS * LITRES_PER_HOUR + DIESEL_RESERVE_LITRES; // 250 L target per working dozer
export const KEG_LITRES = 30;
export const DIESEL_READING_VARIANCE_LITRES = 0.5; // matches the guarded physical-reading comparison in Postgres
export const DIESEL_LOGISTICS_PER_LITRE = 50; // naira per litre supplied to Company-owned and Rented dozers

// Output
export const EXPECTED_HA_PER_8HRS = 1.3;
export const WEEWOOD_PHASE1_HA_PER_8HRS = 1;
export const WEEWOOD_PHASE2_HA_PER_8HRS = 3.5;
export const EXPECTED_OUTPUT_NOTE = `Standard target: ${EXPECTED_HA_PER_8HRS} ha per 8 hrs. WeeWood D7-equivalent: Phase 1: ${WEEWOOD_PHASE1_HA_PER_8HRS} ha; Phase 2: ${WEEWOOD_PHASE2_HA_PER_8HRS} ha per 8 hrs. Targets are prorated by clearing hours.`;

export function isWeeWoodDozer(machine = {}, equipment = '') {
  const owner = String(machine.ownerName || '').trim();
  if (owner) return /\bwee\s*wood\b/i.test(owner);
  // Existing WeeWood register entries are named after their operators.
  // Exact aliases support those records until ownerName is populated.
  return /^(?:francis|muhammed|mohammed|shaibu|shuaib)$/i.test(String(machine.name || equipment).trim());
}

export function expectedHaForOperation(row, machine = {}) {
  const hours = Math.max(0, Number(row?.hoursWorked) || 0);
  const type = String(row?.operationType || '').trim();
  if (/^(?:Trekking|Road|Corrections)$/i.test(type)) return 0;
  let rate = EXPECTED_HA_PER_8HRS;
  if (isWeeWoodDozer(machine, row?.equipment)) {
    if (/^(?:phase\s*1|first\s+phase)$/i.test(type)) rate = WEEWOOD_PHASE1_HA_PER_8HRS;
    if (/^(?:phase\s*2|second\s+phase)$/i.test(type)) rate = WEEWOOD_PHASE2_HA_PER_8HRS;
  }
  return hours / TARGET_HOURS * rate;
}
export const IDEAL_START = '07:00';
export const LATE_FLAG_MINUTES = 60; // a start this much past IDEAL_START is flagged

// Staff ranking (Daily Dashboard > Staff Performance): pooled hectares over expected hectares across the rolling window,
// ranked only with enough recorded hours. The 3-day columns are a trend, never the rank.
export const STAFF_RANK_WINDOW_DAYS = 30; // days ending on the viewed date (never earlier than the since date)
export const STAFF_RANK_MIN_HOURS = 40; // about five full days; below this the percentage is shown but the person is not ranked

// Operator pay
export const DOZER_OVERTIME_RATE_DEFAULT = 10000; // naira per hour beyond TARGET_HOURS
export const SUNDAY_FLAT_DAY_RATE = 50000;

// Only working time earns the company operator allowance. Keep non-working
// activities in Operations for fuel/maintenance history, outside paid hours.
export function isOperatorAllowanceWork(row) {
  return !/\btrek(?:king)?\b|\bmaintenance\b|\brepairs?\b|\btest[\s-]*running\b|\bidling\b/i
    .test([row?.operationType,row?.workType].filter(Boolean).join(' '));
}

// Sunday bonus policy for supervisors: dozers working at least the minimum hours -> naira, then a factor for days worked that week.
export const SUNDAY_BONUS_MIN_HOURS = 6;
export const SUNDAY_BONUS_TIERS = [[3, 20000], [2, 10000], [1, 5000]]; // [dozers at minimum hours or more, naira]
export const SUNDAY_BONUS_DAYS = [[5, 1], [3, 0.5]]; // [days worked Monday to Saturday or more, share of the bonus]

// What the dashboards flag as needing attention (attention.js)
export const REQUEST_WAIT_DAYS = 7; // a Pending or Approved request older than this is chased
export const VOUCHER_WAIT_DAYS = 1; // a fueling voucher waiting for approval longer than this is chased
export const STOCK_COUNT_MAX_AGE_DAYS = 2; // diesel on ground is a calculation until Oki counts again
export const BACKUP_MAX_AGE_DAYS = 7;

// Suspected dozer problems read from the requests made for a dozer (dozerProblemSuggest.js)
export const DOZER_PROBLEM_WINDOW_DAYS = 60; // older requests are not evidence
export const DOZER_PROBLEM_REPEAT_DAYS = 30; // the same problem type asked for again inside this many days is a repeat
export const DOZER_PROBLEM_REPEAT_COUNT = 2; // distinct requests that make a repeat
export const DOZER_PROBLEM_ROUTINE_COUNT = 5; // routine oil and filters are bought every service: only this many in the repeat window is a pattern
export const DOZER_PROBLEM_SPEND_DAYS = 14; // look-back for heavy repair spend on one dozer
export const DOZER_PROBLEM_SPEND_LIMIT = 500000; // naira requested for one dozer inside that look-back


 
// Project transport charges are dated so past profitability retains its rate.
export function dieselLogisticsRateAsOf(project, date) {
  if (/\b(?:kangidi|kankidi)\b/i.test(String(project || '')) && date >= '2026-11-01') return 2000 / 30;
  return DIESEL_LOGISTICS_PER_LITRE;
}

export function dieselLogisticsCost(litres, project, date) {
  return Math.round(Number(litres || 0) * dieselLogisticsRateAsOf(project, date) * 100) / 100;
}
