const express = require('express');
const auth = require('../middleware/auth');
const cacheResponse = require('../middleware/cacheResponse');
const {
	createReport,
	getMyReports,
	getRescueSummary,
	getReports,
	getReportImage,
	getReportHistory,
	updateReportStatus,
	getReportLogs,
	getMyNotifications,
	markAllNotificationsRead,
	markNotificationRead,
	registerPushToken,
	unregisterPushToken,
	previewRescueRouting,
} = require('../controllers/reportController');

const router = express.Router();
const coalesceScopedRead = (name) => cacheResponse({
  key: (req) => `coalesced:${name}:${req.user?.role || ''}:${req.user?.barangayName || ''}:${req.originalUrl}`,
  ttlMs: 0,
});

// Incident reporting and workflow endpoints.
router.post('/routing-preview', auth, previewRescueRouting);
router.post('/', auth, createReport);
router.get('/mine', auth, getMyReports);
router.get('/rescue-summary', auth, getRescueSummary);
router.get('/notifications/mine', auth, getMyNotifications);
router.patch('/notifications/read-all', auth, markAllNotificationsRead);
router.patch('/notifications/:id/read', auth, markNotificationRead);
router.post('/notifications/push-token', auth, registerPushToken);
router.delete('/notifications/push-token', auth, unregisterPushToken);
router.get('/history', auth, getReportHistory);
router.get('/', auth, coalesceScopedRead('reports'), getReports);
router.get('/:id/image', auth, getReportImage);
router.patch('/:id/status', auth, updateReportStatus);
router.get('/:id/logs', auth, getReportLogs);

module.exports = router;
