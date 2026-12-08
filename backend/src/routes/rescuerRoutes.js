const express = require('express');
const auth = require('../middleware/auth');
const cacheResponse = require('../middleware/cacheResponse');
const controller = require('../controllers/rescuerController');

const router = express.Router();
const asyncHandler = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);

router.use(auth);
router.get('/live-locations', cacheResponse({
  key: (req) => `coalesced:live-locations:${req.user?.role || ''}:${req.user?.barangayName || ''}`,
  ttlMs: 0,
}), asyncHandler(controller.listLiveLocations));
router.get('/accounts', asyncHandler(controller.listAccounts));
router.get('/accounts/archived', asyncHandler(controller.listArchivedAccounts));
router.post('/accounts', asyncHandler(controller.createAccount));
router.patch('/accounts/:id', asyncHandler(controller.updateAccount));
router.patch('/accounts/:id/restore', asyncHandler(controller.restoreAccount));
router.delete('/accounts/:id/permanent', asyncHandler(controller.permanentlyDeleteAccount));
router.delete('/accounts/:id', asyncHandler(controller.archiveAccount));
router.get('/incidents/mine', asyncHandler(controller.listMyIncidents));
router.get('/incidents/history', asyncHandler(controller.listMyIncidentHistory));
router.get('/incidents/history/all', asyncHandler(controller.listMyCompleteIncidentHistory));
router.get('/flood-reports', asyncHandler(controller.listFloodReports));
router.get('/flood-reports/logs', asyncHandler(controller.listFloodReportLogs));
router.get('/water-level-sensors', asyncHandler(controller.listWaterLevelSensors));
router.post('/presence/heartbeat', asyncHandler(controller.heartbeatPresence));
router.patch('/location', asyncHandler(controller.updateMyLocation));

module.exports = router;
