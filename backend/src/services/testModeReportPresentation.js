function buildReportPresentation({ incidentType, details }) {
  const normalizedIncidentType = String(incidentType || '').trim() || 'Request Rescue';
  const normalizedDetails = String(details || '').trim() || 'Rescue request submitted via mobile app.';
  return { incidentType: normalizedIncidentType, details: normalizedDetails };
}

module.exports = { buildReportPresentation };
