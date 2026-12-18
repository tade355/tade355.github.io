// Suspected dozer problems, read from the requests made for each dozer. Pure: a ctx object is
// passed in. Nothing here writes a record. A suggestion is a prompt for a person to Confirm
// (which raises a real fault case) or Dismiss; it is never counted as a fault by itself.
import { DOZER_PROBLEM_WINDOW_DAYS, DOZER_PROBLEM_REPEAT_DAYS, DOZER_PROBLEM_REPEAT_COUNT, DOZER_PROBLEM_ROUTINE_COUNT,
  DOZER_PROBLEM_SPEND_DAYS, DOZER_PROBLEM_SPEND_LIMIT } from './rules.js';
import { uniqueFinancialRecords } from './requestDuplicates.js';
import { requestLineCategory, requestLineDescription } from './requestCostClassification.js';

// One keyword table. A request line can match more than one type. Routine types need more
// requests (DOZER_PROBLEM_ROUTINE_COUNT) before they count as a repeat, because oil and filters are bought every service.
// Site wording for topping up oil: "hydraulic oil", "transmission oil", "transmission and hydraulic".
const OIL_TOPUP = /\b(?:hydraulic|hydrolic|hydralic|transmission) oil\b|\btransmission (?:and|an|&) hydr[a-z]*\b|\bhydr[a-z]* (?:and|an|&) transmission\b/i;
const TOP_UP = /\btop(?:p)?ing\b|\btop[ -]?up\b|\brefill\w*\b/i;
export const PROBLEM_TYPES = [
  { type: 'Hydraulics', skip: OIL_TOPUP, re: /\bhydr[a-z]*lics?\b|\bhoses?\b|\bhydr\b|\bcylinders?\b|\bcontrol valves?\b|\bspool\b|\bseal kits?\b|\bo-?rings?\b|\bseals?\b|\btilt\b|\bhydraulic pump\b/i },
  { type: 'Undercarriage', re: /\btrack (?:pads?|shoes?|links?|chains?|bolts?|rollers?|adjusters?|groups?)\b|\bsprockets?\b|\bidlers?\b|\brollers?\b|\bundercarriage\b|\bbushings?\b|\bbushes\b|\btrack\b/i },
  { type: 'Engine', re: /\bengines?\b|\bpistons?\b|\bliners?\b|\bgaskets?\b|\bover-?heat\w*\b|\bradiators?\b|\bturbo\w*\b|\bwater pump\b|\bcoolant\b|\bfan belts?\b|\bcylinder heads?\b|\bcrank\w*\b/i, skip: /\bengine oil\b/i },
  { type: 'Fuel system', re: /\binjectors?\b|\bfuel (?:pump|filter|line|lines|tank|system)\b|\bdiesel filters?\b|\bnozzles?\b|\bgovernor\b|\bwater separator\b/i },
  { type: 'Electrical', re: /\bstarters?\b|\balternators?\b|\bbatter(?:y|ies)\b|\bwiring\b|\brelays?\b|\bfuses?\b|\bsolenoids?\b|\bswitch(?:es)?\b|\bsensors?\b|\blights?\b|\bcables?\b|\bharness\b/i },
  { type: 'Transmission / drive', skip: OIL_TOPUP, re: /\btransmission\b|\bgear ?box\b|\bclutch(?:es)?\b|\bfinal drives?\b|\bsteering\b|\bbrakes?\b|\btorque converter\b|\bdifferential\b|\baxle\b|\bbevel\b/i },
  { type: 'Blade / attachment', re: /\bblades?\b|\bripper\b|\bcutting edges?\b|\bend bits?\b|\bbuckets?\b|\bteeth\b|\btooth\b|\bshanks?\b|\bpush arms?\b|\bc-?frame\b|\btrunnion\b/i },
  { type: 'Cab / body', re: /\bwindscreen\b|\bglass\b|\bseat\b|\bmirrors?\b|\bdoor\b|\bcanopy\b|\bfire extinguisher\b|\brops\b|\bcab\b/i },
  { type: 'Servicing / oil', routine: true, re: /\btransmission (?:and|an|&) hydr[a-z]*\b|\bhydr[a-z]* (?:and|an|&) transmission\b|\btop(?:p)?ing\b|\btop[ -]?up\b|\brefill\w*\b|\b(?:engine|hydraulic|hydrolic|hydralic|transmission|gear) oil\b|\blubric\w*\b|\bgrease\b|\boil filters?\b|\bair filters?\b|\bservic(?:e|ing)\b|\bgear oil\b|\b15w\b|\boil\b/i },
];
export const SPEND_TYPE = 'Heavy repair spend';

// Words that say the machine is already failing, not just being kept up.
const URGENT_RE = /\bbroke(?:n)?\b|\bburst\b|\bleak(?:s|ing|age)?\b|\bbreak ?down\b|\bbroken down\b|\bis down\b|\bmachine down\b|\bdamaged?\b|\bcracked?\b|\bseized?\b|\bstuck\b|\bfailed\b|\bfailure\b|\bnot (?:working|starting)\b|\bwon'?t start\b|\bcollapsed?\b|\burgent(?:ly)?\b|\bemergency\b|\bover-?heating\b|\bsmok(?:e|ing)\b|\bsnapped\b/i;

// A rule's `skip` phrase is blanked first, so "engine oil" is servicing, not an engine fault.
export const classifyText = (text) => {
  const t = String(text || '');
  if (TOP_UP.test(t)) return ['Servicing / oil']; // "Toping of engine and hydraulic" is topping up oil, not two faults
  return PROBLEM_TYPES.filter(r => r.re.test(r.skip ? t.replace(new RegExp(r.skip.source, 'gi'), ' ') : t)).map(r => r.type);
};
export const hasUrgentWording = (text) => URGENT_RE.test(String(text || ''));
const isRoutine = (type) => !!PROBLEM_TYPES.find(r => r.type === type)?.routine;

const dayNumber = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '')); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000 : null; };
const ageDays = (iso, today) => { const a = dayNumber(iso), b = dayNumber(today); return a == null || b == null ? null : b - a; };
const naira = (n) => '₦' + Math.round(n).toLocaleString('en-NG');
export const suggestionKey = (equipment, type) => equipment + '|' + type;
const tagged = (text) => /^\[([^\]]+)\]\s*(.*)$/.exec(String(text || ''));

// Every request line that names a dozer, with the problem types its wording points to.
// The dozer field sometimes holds two dozers ("EMG-007, EMG-004") or a person's name. Only names
// in the fleet register count; a request naming several dozers shares its amount between them.
function resolveDozers(raw, known) {
  const text = String(raw || '').trim();
  if (!text) return [];
  if (!known.length) return [text];
  const norm = (v) => String(v).toLowerCase().replace(/[\s_]+/g, '-');
  const t = norm(text);
  return known.filter(name => t.includes(norm(name)));
}

// Every request line that names a dozer, with the problem types its wording points to.
export function requestEvidence(ctx, today) {
  const known = [...new Set((ctx.inventory || []).map(i => i.name).filter(Boolean))];
  const requests = uniqueFinancialRecords((ctx.fundRequests || []).filter(r => ['Pending', 'Approved', 'Paid'].includes(r.status)),
    'fundRequests', ctx.recordSupersessions || []);
  const rows = [];
  for (const request of requests) {
    const age = ageDays(request.date, today);
    if (age == null || age < 0 || age > DOZER_PROBLEM_WINDOW_DAYS) continue;
    const items = request.items?.length ? request.items : [{ description: request.description, amount: 0 }];
    items.forEach((item, index) => {
      const raw = requestLineDescription(item);
      const tag = tagged(raw);
      const dozers = resolveDozers(request.equipment || (tag && tag[1]) || '', known);
      if (!dozers.length) return;
      const text = (tag ? tag[2] : raw).trim() || String(request.description || '');
      for (const equipment of dozers) rows.push({ source: request.id, index, kind: 'request', date: request.date, equipment, project: request.project || '',
        text, amount: (Number(item.amount) || 0) / dozers.length, age, urgent: hasUrgentWording(text + ' ' + (request.description || '')),
        maintenance: requestLineCategory(request, item) === 'Maintenance', types: classifyText(text) });
    });
  }
  return rows;
}

function logEvidence(ctx, today) {
  const rows = [];
  for (const log of ctx.maintenanceLogs || []) {
    if (!['Breakdown', 'Repair'].includes(log.type) || !log.equipment) continue;
    const age = ageDays(log.date, today);
    if (age == null || age < 0 || age > DOZER_PROBLEM_WINDOW_DAYS) continue;
    rows.push({ source: log.id, kind: 'log', date: log.date, equipment: log.equipment, project: '', text: log.description || log.type,
      amount: Number(log.cost) || 0, age, urgent: log.type === 'Breakdown' || hasUrgentWording(log.description), types: classifyText(log.description) });
  }
  return rows;
}

const SEVERITY_ORDER = { High: 0, Medium: 1 };
const snippet = (e) => `${e.source}${e.date ? ' (' + e.date + ')' : ''}: ${e.text.slice(0, 80)}`;

// Suggestions for today. ctx: { fundRequests, recordSupersessions, maintenanceLogs, inventory,
// decisions (earlier Confirm/Dismiss), issues (cases already raised, any status) }.
export function buildSuggestions(ctx, today) {
  const evidence = [...requestEvidence(ctx, today), ...logEvidence(ctx, today)];
  const groups = new Map();
  const add = (equipment, type, row) => {
    const key = suggestionKey(equipment, type);
    if (!groups.has(key)) groups.set(key, { equipment, type, rows: [] });
    groups.get(key).rows.push(row);
  };
  for (const row of evidence) for (const type of row.types) add(row.equipment, type, row);
  // Heavy spend: maintenance money requested for one dozer inside the spend look-back.
  const spend = new Map();
  for (const row of evidence) {
    if (row.kind !== 'request' || row.age > DOZER_PROBLEM_SPEND_DAYS || !(row.maintenance || row.types.length)) continue;
    if (!spend.has(row.equipment)) spend.set(row.equipment, []);
    spend.get(row.equipment).push(row);
  }
  for (const [equipment, rows] of spend) if (rows.reduce((t, r) => t + r.amount, 0) >= DOZER_PROBLEM_SPEND_LIMIT) for (const r of rows) add(equipment, SPEND_TYPE, r);

  const openIssues = (ctx.issues || []).filter(i => i.status !== 'Resolved');
  const decisions = ctx.decisions || [];
  const out = [];
  for (const { equipment, type, rows } of groups.values()) {
    const key = suggestionKey(equipment, type);
    const requestRows = rows.filter(r => r.kind === 'request');
    if (!requestRows.length) continue; // a maintenance log alone is already a logged problem
    const sources = [...new Set(rows.map(r => r.source))];
    const recent = rows.filter(r => r.age <= DOZER_PROBLEM_REPEAT_DAYS);
    const recentSources = new Set(recent.map(r => r.source));
    const need = isRoutine(type) ? DOZER_PROBLEM_ROUTINE_COUNT : DOZER_PROBLEM_REPEAT_COUNT;
    const reasons = [];
    let high = false;
    if (type === SPEND_TYPE) {
      const total = rows.reduce((t, r) => t + r.amount, 0);
      reasons.push(`${naira(total)} requested for this dozer in the last ${DOZER_PROBLEM_SPEND_DAYS} days (limit ${naira(DOZER_PROBLEM_SPEND_LIMIT)})`);
      high = total >= DOZER_PROBLEM_SPEND_LIMIT * 2;
    } else {
      if (recentSources.size >= need) { reasons.push(`${type} asked for ${recentSources.size} times in ${DOZER_PROBLEM_REPEAT_DAYS} days`); high = !isRoutine(type) && recentSources.size > need; }
      const urgent = recent.filter(r => r.urgent && r.kind === 'request');
      if (urgent.length) { reasons.push('request wording says it is failing: "' + urgent[0].text.slice(0, 60) + '"'); high = true; }
    }
    if (!reasons.length) continue;
    // Already raised: an open fault case for this dozer that names the same problem.
    const raised = openIssues.find(i => i.equipment === equipment && (String(i.description || '').includes('[Suggested: ' + type + ']') || classifyText(i.description).includes(type)));
    if (raised) continue;
    // Already decided on exactly this evidence: only a newer request brings it back.
    const covered = decisions.some(d => d.equipment === equipment && d.problemType === type &&
      sources.every(id => String(d.evidenceIds || '').split(',').includes(id)));
    if (covered) continue;
    const item = (ctx.inventory || []).find(i => i.name === equipment);
    out.push({ key, equipment, type, severity: high ? 'High' : 'Medium', reason: reasons.join('; '), sources, evidence: rows.map(snippet),
      project: item?.currentProject || requestRows.find(r => r.project)?.project || '',
      lastDate: rows.map(r => r.date).sort().pop(), requestIds: [...new Set(requestRows.map(r => r.source))] });
  }
  return out.sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || (b.lastDate || '').localeCompare(a.lastDate || '') || a.equipment.localeCompare(b.equipment));
}

// The text of the fault case raised when a person confirms a suggestion (10 to 2000 characters).
export function issueDescriptionFor(s) {
  const text = `[Suggested: ${s.type}] ${s.reason}. Read from requests: ${s.evidence.join(' | ')}`;
  return text.length > 1900 ? text.slice(0, 1897) + '...' : text;
}
export const evidenceIdsFor = (s) => [...s.sources].sort().join(',');
