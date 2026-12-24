import { LITRES_PER_HOUR, LITRES_PER_HOUR_AFTER_HOURS } from './rules.js';
// Matches the terminology actually used on the field (daily logs, milestone
// trackers) rather than the placeholder names this app originally shipped
// with. "Tree Felling" and "Direct Clearing" never appear
// in any real record — see LEGACY_OPERATION_TYPE_UNITS below for why
// they're still recognized even though they're gone from this list. Phase 1
// and Phase 2 were retired the same way but have since come back into real
// use, so they're active types again rather than legacy-only. Corrections is
// also selectable again, keeping the existing database value. It records
// rework hours, not new hectares or additional revenue.
export const OPERATION_TYPES = [
  { value: 'Felling', unit: 'Ha' },
  { value: 'Stacking', unit: 'Ha' },
  { value: 'Direct Stacking', unit: 'Ha' },
  { value: 'Root Picking', unit: 'Ha' },
  { value: 'Bonding', unit: 'Ha' },
  { value: 'Phase 1', unit: 'Ha' },
  { value: 'Phase 2', unit: 'Ha' },
  { value: 'Cross Cutting', unit: 'Ha' },
  { value: 'Corrections', unit: 'hrs' },
  { value: 'Road', unit: 'KM' },
  { value: 'Road Grading', unit: 'KM' },
  { value: 'Trekking', unit: 'hrs' },
];

// Old operation-type names this app used to offer, kept resolvable (unit
// only, not relabeled) so any report already saved under one of these
// still counts toward Ha totals and Profitability instead of silently
// dropping out after the rename above. Never shown in the dropdown.
const LEGACY_OPERATION_TYPE_UNITS = {
  'Tree Felling': 'Ha',
  'Direct Clearing': 'Ha',
  'Zero Bonding': 'Ha',
};

export function unitForOperationType(type) {
  return OPERATION_TYPES.find((t) => t.value === type)?.unit || LEGACY_OPERATION_TYPE_UNITS[type] || '';
}

export function isHaOperationType(type) {
  return unitForOperationType(type) === 'Ha';
}

export function isCorrectionOperationType(type) {
  return /^corrections?$/i.test(String(type || '').trim());
}

// Old correction rows can still contain an area. Retain the source record,
// but never credit that area again in production or provisional revenue.
export function creditedOperationQuantity(row) {
  return isCorrectionOperationType(row?.operationType) ? 0 : Number(row?.quantity) || 0;
}

// Fixed hex colors (not the themed --series-N chart vars) so each
// operation type reads consistently on the map regardless of light/dark
// mode and works as a plain SVG path color in Leaflet. Legacy names keep
// their original color too, for the same backward-compatibility reason.
const OPERATION_TYPE_COLORS = {
  Felling: '#2a78d6',
  Stacking: '#1baf7a',
  'Direct Stacking': '#eda100',
  'Root Picking': '#4a3aa7',
  Bonding: '#e34948',
  'Phase 1': '#12a4a4',
  'Phase 2': '#6c5ce7',
  'Cross Cutting': '#b5842a',
  Road: '#3d3d3d',
  'Road Grading': '#7a7a7a',
  Trekking: '#e87ba4',
  'Tree Felling': '#2a78d6',
  'Direct Clearing': '#eda100',
  Corrections: '#eb6834',
  'Zero Bonding': '#e34948',
};

export function colorForOperationType(type) {
  return OPERATION_TYPE_COLORS[type] || '#607d8b';
}

export const FUEL_STATIONS = [
  'Midejab Ltd',
  'SK Gold',
  'Asolak Ltd',
  'Iloamachi Ltd',
  'Total Enugu',
  'Akuebuolo Ltd',
  'Kabir Ltd',
];

// Fuel types tracked on credit from filling stations — see Fuel Credit Tracking.
export const FUEL_TYPES = ['Diesel', 'PMS'];

// Fleet-wide diesel consumption, applied to every dozer that doesn't carry
// its own override on its Fleet Roster record. The whole current fleet is
// D8K, so one set of rates covers all of it and nobody has to configure a
// rate per machine before Fuel Used will auto-calculate on a daily report.
// Trekking is a flat rate for every hour (no first-8-hrs tiering) because
// the machine is walking between sites, not pushing earth.
// If a future machine burns differently, set the three Diesel Consumption
// fields on its Fleet Roster record and those win over these defaults.
// The numbers come from rules.js so there is one place to change them.
export const DEFAULT_DIESEL_RATES = {
  first8h: LITRES_PER_HOUR,
  after8h: LITRES_PER_HOUR_AFTER_HOURS,
  trekking: LITRES_PER_HOUR_AFTER_HOURS,
};

// Litres this asset burns per hour, tiered around the first 8 hrs in a day
// — the asset's own configured rates if it has them, otherwise the
// fleet-wide D8K defaults above. Shared by the Daily Operations auto-calc
// and anything else that needs "what should this dozer have burned".
export function dieselRatesFor(asset) {
  return {
    first8h: asset?.dieselRateFirst8h || DEFAULT_DIESEL_RATES.first8h,
    after8h: asset?.dieselRateAfter8h || DEFAULT_DIESEL_RATES.after8h,
    trekking: asset?.dieselRateTrekking || DEFAULT_DIESEL_RATES.trekking,
  };
}

// Litres for a given number of hours on a given operation type, using the
// tiering rule above. The single place that math lives.
export function dieselUsedFor(asset, operationType, hours) {
  const rates = dieselRatesFor(asset);
  if (operationType === 'Trekking') return hours * rates.trekking;
  const first8 = Math.min(hours, 8);
  const rest = Math.max(0, hours - 8);
  return first8 * rates.first8h + rest * rates.after8h;
}

export const LEAVE_TYPES = [
  'Annual',
  'Sick',
  'Casual',
  'Compassionate',
  'Unpaid',
];

// Shared "cost head" categories — used by Expenses, Fund Requests (once
// approved/disbursed), and manual entries so all three group together
// consistently on the Income & Expenditure report. Matches the real
// Project Expenditure ledger's cost heads. "Fuel" and "Logistics" are
// read by name in Profitability's cost split (erp/js/views/profitability.js)
// and "Payroll" is written by name when a Payroll/Dozer Payroll run is
// marked Paid (erp/js/views/payroll.js, dozerPayroll.js) — don't rename
// those three without updating that code too. "Equipment Rental" was
// renamed to "Bull Dozer Rentals" to match the real term; nothing reads
// it by name, and expenses.category has no DB constraint, so this is
// purely a dropdown-label change — no migration needed.
// "PMS" (bikes/Tacoma fuel) is deliberately its own category, not folded
// into "Fuel" — Profitability excludes "Fuel"-category expenses from Other
// Cost because diesel is already counted via the Daily Operations fuel-used
// calc; PMS has no equivalent computed figure, so tagging it "Fuel" would
// silently drop it from cost entirely instead of landing in Other Cost.
// "Loan Repayment / Profit Distribution" is for money moving between the
// company and its lenders/owners (loan repayments, ROI/profit-share
// payouts, equity-related movements) — a financing activity, not
// operations spend. Profitability excludes it from Other Cost the same way
// it excludes Fuel; before this category existed, two such payments had
// been bulk-imported under "Other" and were silently inflating Daily
// Operations' apparent loss.
export const EXPENSE_CATEGORIES = [
  'Fuel',
  'PMS',
  'Maintenance',
  'Vehicle Maintenance',
  'Extra Hours',
  'Business Deals',
  'Payroll',
  'Logistics',
  'Administration',
  'Bull Dozer Rentals',
  'Mobilization & Demobilization',
  'Salary and Allowance',
  'Labour',
  'Manual Operations',
  'MSc',
  'M&E',
  'IMPREST',
  'Loan Repayment / Profit Distribution',
  'Other',
];

export const LOAN_CATEGORIES = [
  'Bank Loan',
  'Director/Personal Loan',
  'Investor Loan',
  'Cooperative/Society Loan',
  'Other',
];

// Fleet ownership categories — see Fleet Management and Dozer Economics.
// Company: company owns + maintains it, pays operators per day.
// Partnership: a 2nd-party owner; company pays a day-rate rental and
// retains a flat management fee. Operators are paid directly by the
// partner-owner (changed Oct 2026 — this used to be company-paid, same as
// Company dozers; see payableEquipmentNames() in dozerPayroll.js).
// Rented: a 3rd-party owner who pays their own operators; company just
// pays a day rate.
export const OWNERSHIP_CATEGORIES = ['Company', 'Partnership', 'Rented'];

// Default overtime rate for day-rate dozer operators (₦/hr after the first
// 8 hours in a day) — editable per payroll line for exceptions.
export { DOZER_OVERTIME_RATE_DEFAULT } from './rules.js';

export const INCOME_CATEGORIES = [
  'Invoicing / Sales',
  'Loan / Advance',
  'Equity Injection',
  'Interest Income',
  'Other Income',
];

// Soft, UI-level access tiers only — not real security. See session.js.
export const ACCESS_TIERS = ['Admin', 'Accounts', 'Supervisor', 'Staff'];

export const ACCESS_TIER_LABELS = {
  Admin: 'Admin / Management — full access',
  Accounts: 'Office / Accounts — Sales, Purchasing, Accounting, Profitability',
  Supervisor: 'Site Supervisor — Operations, Fleet, Inventory for their project',
  Staff: 'General Staff — Leave, Attendance, Fund Requests only',
};
