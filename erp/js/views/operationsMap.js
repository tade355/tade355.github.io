import { store } from '../store.js';
import { formatDate, el, dateInRange, ico } from '../utils.js';
import { dateRangeFields } from '../ui.js';
import { colorForOperationType, unitForOperationType } from '../constants.js';
import { filterByProject } from '../session.js';
import { loadLeaflet } from '../maplib.js';
import { parseKml, isKmlAttachment, decodeAttachmentText } from '../kml.js';
import { parseGpx, isGpxAttachment } from '../gpx.js';
import { printOperationsMap } from '../print.js';
import { mapCoverageFor } from '../mapCoverage.js';
import { autoMapCoverage, autoCoverageHtml } from '../gisArea.js';

function siteOptions(rows) {
  return [...new Set(rows.map((r) => r.siteName).filter(Boolean))].sort();
}

// KML boundary files and GPX track logs (field GPS trackers export GPX,
// not KML) both map to the same { type, coords } geometry shape once
// parsed, so every consumer below treats them identically.
function isTrackAttachment(att) {
  return isKmlAttachment(att) || isGpxAttachment(att);
}
function parseTrackAttachment(att) {
  const text = decodeAttachmentText(att);
  return isGpxAttachment(att) ? parseGpx(text) : parseKml(text);
}

// One legend/print entry per operations record that carries at least one
// KML/GPX boundary — same attribution the on-screen tooltip already uses
// (every geometry in a record's file is credited to that record's
// date/operator/equipment, even if the file itself covers more than one
// dozer), so the printed key never disagrees with what the map on screen is
// showing.
function geoEntriesFor(rows, employees) {
  return rows
    .map((r) => {
      const geometries = (r.attachments || [])
        .filter(isTrackAttachment)
        .flatMap((att) => {
          try {
            return parseTrackAttachment(att);
          } catch {
            return [];
          }
        });
      if (!geometries.length) return null;
      return {
        date: r.date,
        operatorName: employees.find((e) => e.id === r.operatorId)?.name || 'Unknown',
        equipment: r.equipment,
        project: r.siteName,
        operationType: r.operationType,
        quantity: r.quantity,
        unit: unitForOperationType(r.operationType),
        geometries,
        coverage: mapCoverageFor(r, geometries),
      };
    })
    .filter(Boolean);
}

export function renderOperationsMap(container) {
  container.innerHTML = '';

  const baseRows = filterByProject(store.get('operations'), 'siteName');
  const employees = store.get('employees');

  const filterBar = el('div', { class: 'filter-bar' });
  const siteSelect = el('select', {}, [
    el('option', { value: '' }, 'All Sites'),
    ...siteOptions(baseRows).map((s) => el('option', { value: s }, s)),
  ]);
  const { fromInput, toInput, elements } = dateRangeFields({ onChange: () => { if (map) draw(); } });
  filterBar.appendChild(el('label', { class: 'filter-field' }, [el('span', {}, 'Site'), siteSelect]));
  elements.forEach((e) => filterBar.appendChild(e));
  const printBtn = el('button', { type: 'button', class: 'btn btn-ghost' }, [ico('printer'), 'Print Map (PDF)']);
  filterBar.appendChild(printBtn);
  container.appendChild(filterBar);
  const colourBy = el('select', {}, [el('option', { value: 'dozer' }, 'Dozer'), el('option', { value: 'type' }, 'Operation type')]);
  filterBar.insertBefore(el('label', { class: 'filter-field' }, [el('span', {}, 'Colour by'), colourBy]), printBtn);
  const coveragePanel=el('div',{class:'map-coverage-summary'});
  container.appendChild(coveragePanel);

  const mapShell = el('div', { class: 'map-shell' });
  const legend = el('div', { class: 'map-legend' });
  const mapEl = el('div', { class: 'map-canvas' });
  mapShell.appendChild(legend);
  mapShell.appendChild(mapEl);
  container.appendChild(mapShell);

  const status = el('p', { class: 'table-empty' }, 'Loading map…');
  legend.appendChild(status);

  let leaflet;
  let map;
  let layerGroups = {};

  // One stable colour per dozer (alphabetical over every dozer on this map) so a dozer keeps its colour when filters change.
  const dozerNames = [...new Set(baseRows.filter((r) => (r.attachments || []).some(isTrackAttachment)).map((r) => r.equipment || 'Unknown'))].sort();
  const DOZER_COLOURS = ['#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#008080', '#f032e6', '#9a6324', '#800000', '#808000', '#000075', '#469990', '#c9a400', '#a9a9a9'];
  const dozerColour = (name) => DOZER_COLOURS[Math.max(0, dozerNames.indexOf(name || 'Unknown')) % DOZER_COLOURS.length];

  function filteredRows() {
    const site = siteSelect.value;
    return baseRows.filter((r) => (!site || r.siteName === site) && dateInRange(r.date, fromInput.value, toInput.value));
  }

  function draw() {
    Object.values(layerGroups).forEach((lg) => lg.remove());
    layerGroups = {};

    const rows = filteredRows();

    const bounds = [];
    const typesPresent = new Set();

    rows.forEach((r) => {
      const trackAttachments = (r.attachments || []).filter(isTrackAttachment);
      trackAttachments.forEach((att) => {
        let geometries;
        try {
          geometries = parseTrackAttachment(att);
        } catch {
          return;
        }
        if (!geometries.length) return;

        const byDozer = colourBy.value === 'dozer', groupKey = byDozer ? (r.equipment || 'Unknown') : r.operationType;
        typesPresent.add(groupKey);
        const color = byDozer ? dozerColour(groupKey) : colorForOperationType(r.operationType);
        const group = layerGroups[groupKey] || leaflet.layerGroup();
        layerGroups[groupKey] = group;

        const coverage=mapCoverageFor(r,geometries);
        const tooltipHtml = `<strong>${r.operationType}</strong> — ${r.siteName}<br>`
          + `Size: ${r.quantity} ${unitForOperationType(r.operationType)}<br>`
          + `Dozer: ${r.equipment || 'Unknown'}<br>`
          + `Date: ${formatDate(r.date)}`
          + (coverage?`<br>GPS mapped footprint: ${coverage.areaHa.toFixed(4)} ha (see coverage summary for shared ground)`:'');

        geometries.forEach((g) => {
          let layer;
          if (g.type === 'Polygon') layer = leaflet.polygon(g.coords, { color, fillColor: color, fillOpacity: 0.35, weight: 2 });
          else if (g.type === 'LineString') layer = leaflet.polyline(g.coords, { color, weight: 4 });
          else layer = leaflet.circleMarker(g.coords[0], { color, radius: 6, fillOpacity: 0.9 });
          layer.bindTooltip(tooltipHtml, { sticky: true, direction: 'top' });
          layer.addTo(group);
          g.coords.forEach((c) => bounds.push(c));
        });
        group.addTo(map);
      });
    });

    legend.innerHTML = '';
    if (!typesPresent.size) {
      legend.appendChild(el('p', { class: 'table-empty' }, 'No KML boundaries uploaded for these filters yet.'));
    } else {
      [...typesPresent].sort().forEach((type) => {
        const checkbox = el('input', { type: 'checkbox' });
        checkbox.checked = true;
        checkbox.addEventListener('change', () => {
          const group = layerGroups[type];
          if (!group) return;
          if (checkbox.checked) group.addTo(map);
          else group.remove();
        });
        const swatch = el('span', { class: 'legend-swatch', style: `background:${colourBy.value === 'dozer' ? dozerColour(type) : colorForOperationType(type)}` });
        legend.appendChild(el('label', { class: 'legend-item' }, [checkbox, swatch, el('span', {}, type)]));
      });
    }

    coveragePanel.innerHTML=autoCoverageHtml(autoMapCoverage(geoEntriesFor(rows,employees)), colourBy.value === 'dozer' ? Object.fromEntries(dozerNames.map((n) => [n, dozerColour(n)])) : {});
    if (bounds.length) map.fitBounds(bounds, { padding: [24, 24] });
  }

  loadLeaflet().then((L) => {
    leaflet = L;
    status.remove();
    map = L.map(mapEl).setView([9.082, 8.6753], 6);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '© OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);
    draw();
  }).catch((err) => {
    status.textContent = err.message;
  });

  siteSelect.addEventListener('change', () => { if (map) draw(); });
  colourBy.addEventListener('change', () => { if (map) draw(); });

  printBtn.addEventListener('click', async () => {
    const entries = geoEntriesFor(filteredRows(), employees);
    printBtn.disabled = true;
    printBtn.textContent = 'Loading map tiles…';
    try {
      await printOperationsMap(entries, { from: fromInput.value, to: toInput.value, site: siteSelect.value });
    } finally {
      printBtn.disabled = false;
      printBtn.replaceChildren(ico('printer'), 'Print Map (PDF)');
    }
  });
}
