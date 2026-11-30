// Evidence-based explanations for a generated report; no network or AI calls.
export function buildProfitClarifications(r) {
  const notes = [];
  const num = value => typeof value === 'number' && Number.isFinite(value);
  const f = value => Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 });
  const cash = value => '₦' + f(value);
  const add = (id, question, explanation, check = '') => notes.push({ id, question, explanation, check, status: check ? 'Needs confirmation' : 'Explained from records' });
  const t = r.totals || {}, d = r.diesel || {}, l = r.logistics || {};
  if (num(d.collected) && num(d.distributed)) {
    const gap = d.collected - d.distributed;
    const days = (d.daily || []).filter(x => Math.abs(x.collected - x.distributed) > 0.01);
    add('station-distribution', 'Why do station collections and dozer supplies differ?',
      'Station collections are ' + f(d.collected) + ' L and gross supplies to dozers are ' + f(d.distributed) + ' L: a difference of ' + f(gap) + ' L. Recorded drilling returns ' + f(d.drilled || 0) + ' L to ground stock and may be issued again without a new station purchase. Other site use is ' + f(d.otherUse || 0) + ' L. Internal tank transfers are not purchases.' +
      (days.length ? ' Dates with different collection and supply totals: ' + days.slice(0, 8).map(x => x.date + ' (' + f(x.collected) + ' L collected / ' + f(x.distributed) + ' L supplied)').join('; ') + (days.length > 8 ? '; plus ' + (days.length - 8) + ' more date(s).' : '.') : ''),
      Math.abs(gap) > 0.01 || d.drilled || d.otherUse ? 'Reconcile opening ground stock, dated collections, drilling returns, issues and ground-stock uses against verified closing counts. This difference alone is neither a confirmed loss nor a verified closing balance; maintenance withdrawals may come from a dozer tank or ground stock.' : '');
  }
  if (num(d.distributed) && num(d.used)) add('supply-use', 'Why is diesel supplied different from diesel used?',
    'Supplied: ' + f(d.distributed) + ' L; reported operation use: ' + f(d.used) + ' L; difference: ' + f(d.distributed - d.used) + ' L. Use can draw on opening tank stock, while supplies can remain in tanks. Recorded tank losses: ' + f(d.tankLoss || 0) + ' L; maintenance fuel: ' + f(d.maintenanceFuel || 0) + ' L. Drilling and transfers also change tank balances.',
    Math.abs(d.distributed - d.used) > 0.01 ? 'Check each dozer’s opening and closing tank balances and dated movements. Do not classify the supplied-minus-used difference as waste. A zero recorded loss does not prove that no physical loss occurred.' : '');
  if (num(l.actualTotal) || num(l.estimateTotal)) add('logistics', 'Which logistics costs are actual and which are estimates?',
    'Recorded actual logistics: ' + cash(l.actualTotal || 0) + '; remaining estimates: ' + cash(l.estimateTotal || 0) + '. Actual costs replace matching estimates for the same incurred date and component. Staff transport, diesel transport and bike fuel belong here; lowbed transport belongs to project profitability. Payment and approval dates do not move the incurred cost to another day.',
    l.reviewCount ? f(l.reviewCount) + ' logistics record(s) need review for dates, allocation or possible duplication. Review the logistics register before treating the total as final.' : (l.estimateTotal ? 'Confirm estimated components with actual dated costs when available.' : ''));
  if (num(t.opsProfit) && num(t.totalProfit)) add('profit-recovery', 'Why does total profit differ from operations profit?',
    'Operations profit is ' + cash(t.opsProfit) + '; total profit is ' + cash(t.totalProfit) + ', a difference of ' + cash(t.totalProfit - t.opsProfit) + '. Machine recovery and its maintenance deductions are accounted for separately from operations profit. Recovery is an internal management measure, not a bank receipt.' +
    (num(t.mcRecovered) ? ' Gross machine recovery: ' + cash(t.mcRecovered) + '.' : '') +
    (num(t.maintenanceIncurred) ? ' Incurred maintenance: ' + cash(t.maintenanceIncurred) + '.' : ''),
    num(t.mcRecovered) && num(t.maintenanceIncurred) && Math.abs(t.totalProfit - t.opsProfit - t.mcRecovered + t.maintenanceIncurred) > 1 ? 'The difference is not fully explained by gross recovery less maintenance. Review additional project adjustments in the summary.' : '');
  if (num(t.provisionalRevenue)) add('revenue', 'Does this revenue mean the customer has paid?',
    'Operations revenue of ' + cash(t.provisionalRevenue) + ' is based on reported production and applicable contract rates. It is not proof of invoicing or cash collection. Invoice and receipt records use their own dates and can cover different work periods.');
  const negative = (r.daily || []).filter(x => num(x.opsProfit) && x.opsProfit < 0);
  if (negative.length) {
    const worst = negative.reduce((a,b) => a.opsProfit < b.opsProfit ? a : b);
    add('negative-days', 'Why are some days showing a loss?',
      negative.length + ' day(s) have negative operations profit. The lowest is ' + worst.date + ': revenue ' + cash(worst.revenue) + ', cost ' + cash(worst.cost) + ', operations profit ' + cash(worst.opsProfit) + (num(worst.outputPct) ? ', output ' + f(worst.outputPct) + '% of expected' : '') + '. Costs can be incurred even when production is low.',
      'Review the dated cost breakdown, reported hours, output and rate history for these days. Low output or late starts alone do not establish the cause of a loss.');
  }
  const q = r.requests;
  if (q && num(q.requested) && q.requested) add('requests', 'Why do requests and payments not equal profitability costs?',
    'Requests submitted in this period total ' + cash(q.requested) + '; the request summary shows ' + cash(q.paid || 0) + ' paid. This is request activity by submission date. It can include prior balances, multiple work dates and costs outside daily operations. Profitability follows when costs were incurred; paying an already recorded cost must not create it again.');
  if (r.overall && num(r.overall.cost) && num(t.totalCost) && Math.abs(r.overall.cost - t.totalCost) > 1) add('dozer-project', 'Why do dozer costs not add up to the project total?',
    'Dozer-level costs total ' + cash(r.overall.cost) + '; project costs total ' + cash(t.totalCost) + ', a difference of ' + cash(t.totalCost - r.overall.cost) + '. Project totals can include site-level costs and actual logistics that are not allocated to individual dozers.',
    'Use the summary and logistics register to identify the remaining site-level components. Do not add the dozer table to the project total: it is another view of overlapping costs.');
  if (!notes.length) add('limited-data', 'Is there enough evidence to explain this period?', 'No supported numerical comparison is available for this report.', 'Check the selected project, dates and underlying operation and cost records.');
  return notes;
}
