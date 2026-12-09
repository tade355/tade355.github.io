// Recruitment rules are advisory. Only an authorised reviewer changes an application stage.
export const RECRUITMENT_REVIEWERS = ['EMP-26', 'EMP-27', 'EMP-28'];
export const APPLICATION_STAGES = ['Received', 'Under review', 'Shortlisted', 'Interview', 'Offer', 'Hired', 'Rejected', 'Withdrawn'];
export const RECRUITMENT_BUCKET = 'recruitment-documents';
export function canManageRecruitment(user) {
  return !!user && user.status === 'Active' && RECRUITMENT_REVIEWERS.includes(user.id);
}
export function eligibilityChecks(a, minimum = 5) {
  const d = a.details || {};
  return [
    ['Degree/HND in Mechanical Engineering or a related discipline', ['Degree', 'HND'].includes(a.qualification) && d.qualification_relevant === true],
    [`At least ${minimum} years of relevant experience`, Number(a.years_experience) >= minimum],
    ['Heavy-duty equipment maintenance experience', d.heavy_equipment === true],
    ['Diesel engines, hydraulics and mechanical systems', d.diesel === true && d.hydraulics === true && d.mechanical === true],
    ['Available for field/project work in Nigeria', d.field_ready === true],
  ].map(([label, met]) => ({ label, met }));
}
export function fileProblem(file, kind) {
  if (!file || !file.size) return 'Choose a file.';
  const photo = kind === 'photo';
  if (file.size > (photo ? 2 : 5) * 1024 * 1024) return `Maximum file size is ${photo ? 2 : 5} MB.`;
  const types = photo ? { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' } : { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
  const ext = file.name.split('.').pop().toLowerCase();
  if (!types[ext] || (file.type && file.type !== types[ext])) return photo ? 'Use a JPG or PNG photograph.' : 'Use a PDF or DOCX document.';
  return '';
}
export function fileManifest(file) {
  const extension = file.name.split('.').pop().toLowerCase();
  const types = { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };
  return { name: file.name, extension, size: file.size, type: types[extension] };
}
export function refereeProblem(referees, applicantEmail) {
  if (!Array.isArray(referees) || referees.length !== 2) return 'Provide two referees.';
  const emails = referees.map(r => String(r.email || '').trim().toLowerCase());
  if (emails[0] === emails[1]) return 'The two referees must be different people.';
  if (emails.includes(String(applicantEmail || '').trim().toLowerCase())) return 'A referee cannot be the applicant.';
  for (const r of referees) if (['full_name', 'organisation', 'relationship', 'phone', 'email'].some(k => !String(r[k] || '').trim())) return 'Complete the details for both referees.';
  return '';
}
export function safeCsvValue(value) {
  const text = String(value ?? '');
  return /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
}
