// Operator Allowance rules for the owned EMG fleet — shared by Profitability
// (live daily cost estimate) and Dozer Payroll (live balance top-up), so the
// rate/rule only lives in one place. This file existing is itself a fix: the
// two used to each hardcode their own copy of the day-rate, and Jessie's
// discounted rate drifted out of sync between them (Payroll's employee
// record still said ₦30,000 after Profitability's formula had already been
// corrected to his real ₦25,000).
import { store } from './store.js';
import { ALLOWANCE_EQUIPMENT, calculateOperatorAllowance, createOperatorAllowanceLookup } from './operatorAllowanceCalculation.js';

// Owned dozers eligible for Operator Allowance — Partnership/Rented dozer
// operators are paid by their own side arrangement, not this one.
export { ALLOWANCE_EQUIPMENT };

// Only used if an operator's own employee record has no Day Rate set at all.
const ALLOWANCE_DAY_RATE_FALLBACK = 30000;

function dayRateFor(operatorId) {
  return store.get('employees').find((e) => e.id === operatorId)?.dayRate || ALLOWANCE_DAY_RATE_FALLBACK;
}

// Operator Allowance — grouped by operator+date first since an operator can
// have more than one report the same day. Prorates a day rate (the
// operator's own Day Rate from HR & Employees — ₦50,000 for everyone on a
// Sunday, overriding their usual rate) by hours/8 for the first 8 hours,
// plus a flat overtime rate for every hour beyond 8, Sunday included.
let allocationCache;
export function operatorAllowanceForRows(rows, eligibleEquipment = ALLOWANCE_EQUIPMENT) {
  const operations=store.get('operations'),employees=store.get('employees');
  const eligibility=[...eligibleEquipment].sort().join('|');
  if(!allocationCache || allocationCache.operations!==operations || allocationCache.employees!==employees || allocationCache.eligibility!==eligibility) {
    allocationCache={operations,employees,eligibility,ids:new Set(operations.map(row=>row.id).filter(Boolean)),
      lookup:createOperatorAllowanceLookup(operations,dayRateFor,eligibleEquipment)};
  }
  // Unsaved projections have no global record ID; retain the standalone
  // calculation used by estimators and private pay projections.
  if(rows.some(row=>!row.id || !allocationCache.ids.has(row.id)))return calculateOperatorAllowance(rows,dayRateFor,eligibleEquipment);
  const seen=new Set();
  return rows.reduce((sum,row)=>{if(seen.has(row.id))return sum;seen.add(row.id);return sum+allocationCache.lookup(row);},0);
}

// Payee name variants seen in the data for each owned-fleet operator,
// matched case-insensitively against an Expense's payee — these represent
// lump-sum payments (e.g. a bulk transfer-record upload) for day-rate work
// the formula above already counts, whether that work was captured by a
// saved Dozer Payroll run or, for anything after the run's period, the live
// top-up in liveBalanceOwed().
//
// Matching payee alone isn't enough — an operator can also be the payee on
// an unrelated expense in their own name (e.g. Paul Joshua as the contact
// for a towing-rope rental, Ephraim reimbursed for transport) that has
// nothing to do with his day-rate allowance. Every genuine allowance
// payment found in the data is tagged category "Salary and Allowance", so
// both the payee alias and that category must match.
const ALLOWANCE_EXPENSE_CATEGORY = 'Salary and Allowance';

export const OWNED_OPERATOR_PAYEE_ALIASES_BY_EMPLOYEE = {
  'EMP-34': ['ephraim ogheneriye'],
  'EMP-20': ['jenom daniel jessie'],
  'EMP-12': ['paul joshua obokparo', 'joshua obokparo paul'],
  'EMP-11': ['temitope ezekiel adebayo', 'adebayo temitope ezekiel'],
};

const ALL_OWNED_OPERATOR_ALIASES = new Set(Object.values(OWNED_OPERATOR_PAYEE_ALIASES_BY_EMPLOYEE).flat());

export function allowancePayeeFor(employeeId) {
  return store.get('employees').find((e) => e.id === employeeId)?.name
    || OWNED_OPERATOR_PAYEE_ALIASES_BY_EMPLOYEE[employeeId]?.[0] || '';
}

function allowanceAliasesFor(employeeId) {
  const aliases = OWNED_OPERATOR_PAYEE_ALIASES_BY_EMPLOYEE[employeeId] || [];
  const name = store.get('employees').find((e) => e.id === employeeId)?.name?.trim().toLowerCase();
  return name ? [...aliases, name] : aliases;
}

export function isOwnedOperatorAllowancePayment(payee, category) {
  return !!payee && category === ALLOWANCE_EXPENSE_CATEGORY
    && (ALL_OWNED_OPERATOR_ALIASES.has(payee.trim().toLowerCase())
      || store.get('employees').some((e) => allowanceAliasesFor(e.id).includes(payee.trim().toLowerCase())
        && store.get('operations').some((o) => o.operatorId === e.id && ALLOWANCE_EQUIPMENT.has(o.equipment))));
}

export function isOwnedOperatorAllowancePaymentFor(employeeId, payee, category) {
  if (!payee || category !== ALLOWANCE_EXPENSE_CATEGORY) return false;
  const aliases = allowanceAliasesFor(employeeId);
  return aliases.includes(payee.trim().toLowerCase());
}
