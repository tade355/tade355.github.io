import {dieselUsedFor, unitForOperationType,isCorrectionOperationType} from './constants.js';

// Only activity rows enter accounting. A displayed report is never persisted
// as an additional total row.
export function activityFuel(lines, asset, hoursBefore = 0) {
  let worked = Math.max(0, Number(hoursBefore) || 0);
  return lines.map(line => {
    const hours = Number(line.hoursWorked) || 0;
    if (line.operationType === 'Trekking') return dieselUsedFor(asset, 'Trekking', hours);
    const fuel = dieselUsedFor(asset, line.operationType, worked + hours) - dieselUsedFor(asset, line.operationType, worked);
    worked += hours;
    return fuel;
  });
}

export function validateActivities(lines, totalHours) {
  if (!lines.length || lines.length > 12) throw new Error('Enter between 1 and 12 activities.');
  for (const line of lines) {
    if (!unitForOperationType(line.operationType)) throw new Error('Choose an activity for every line.');
    if (!Number.isFinite(Number(line.hoursWorked)) || Number(line.hoursWorked) < 0 || Number(line.hoursWorked) > 24)
      throw new Error('Enter valid activity hours between 0 and 24.');
    if (lines.length > 1 && Number(line.hoursWorked) === 0) throw new Error('Enter hours for each activity.');
    if (!Number.isFinite(Number(line.quantity)) || Number(line.quantity) < 0) throw new Error('Output cannot be negative.');
  }
  const hours = lines.reduce((sum,line) => sum + Number(line.hoursWorked), 0);
  if (!Number.isFinite(Number(totalHours)) || totalHours < 0 || hours > 24 || Math.abs(hours - Number(totalHours)) > 0.005)
    throw new Error('Activity hours must add up to the report’s total hours.');
  return hours;
}

export function splitActivityReport(shared, lines, {groupId, asset, hoursBefore = 0} = {}) {
  validateActivities(lines, shared.hoursWorked);
  const fuels = activityFuel(lines, asset, hoursBefore);
  let opening = Number(shared.openingDiesel) || 0;
  return lines.map((line,index) => {
    const first = index === 0, last = index === lines.length - 1;
    const fuel = fuels[index];
    const result = {...shared, ...line, reportGroupId:groupId, activitySequence:index,
      timeResumed:shared.timeResumed, timeClosed:shared.timeClosed,
      quantity:isCorrectionOperationType(line.operationType)?0:unitForOperationType(line.operationType) === 'hrs' ? Number(line.hoursWorked) : Number(line.quantity),
      hoursWorked:Number(line.hoursWorked), fuelUsed:fuel, openingDiesel:opening, closingDiesel:opening-fuel,
      dieselSupplied:first ? shared.dieselSupplied : 0,
      managerDieselSupplied:first ? shared.managerDieselSupplied : 0,
      measuredClosingDiesel:last ? shared.measuredClosingDiesel : null,
      dieselMeasurementNote:last ? shared.dieselMeasurementNote : null,
      downtimeHours:last ? shared.downtimeHours : null, downtimeMinutes:last ? shared.downtimeMinutes : null,
      downtimeReason:last ? shared.downtimeReason : null,
      attachments:first ? shared.attachments : [], notes:first ? shared.notes : '',
      // A shared private deal amount is divided, never repeated per activity.
      businessAmount:shared.businessAmount == null ? null : Number(shared.hoursWorked) > 0
        ? Number(shared.businessAmount) * Number(line.hoursWorked) / Number(shared.hoursWorked) : first ? shared.businessAmount : 0,
    };
    opening -= fuel;
    return result;
  });
}

export function groupActivityReports(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = row.reportGroupId || row.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return [...groups.values()].map(lines => {
    if (!lines[0].reportGroupId) return lines[0];
    lines.sort((a,b) => a.activitySequence-b.activitySequence);
    const first = lines[0], last = lines.at(-1);
    return {...first, _activities:lines, hoursWorked:lines.reduce((s,r) => s+Number(r.hoursWorked||0),0),
      fuelUsed:lines.reduce((s,r) => s+Number(r.fuelUsed||0),0),
      businessAmount:lines.reduce((s,r) => s+Number(r.businessAmount||0),0),
      timeClosed:last.timeClosed, closingDiesel:last.closingDiesel, measuredClosingDiesel:last.measuredClosingDiesel,
      dieselMeasurementNote:last.dieselMeasurementNote, downtimeHours:last.downtimeHours,
      downtimeMinutes:last.downtimeMinutes, downtimeReason:last.downtimeReason};
  });
}
