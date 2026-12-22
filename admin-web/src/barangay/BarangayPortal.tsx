import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import WaterLevelAlert, { type WaterLevelNoticeKind } from './components/WaterLevelAlert';
import BackupModal from './components/BackupModal';
import type { RescueRequestRouteMapHandle } from './components/RescueRequestRouteMap';
import AssignedRescuerField from '../components/AssignedRescuerField';
import { API_BASE_URL, api, setAuthToken } from '../services/apiClient';
import { useRescuerAssignmentPreview } from '../services/rescuerAssignmentPreview';
import { loadWaterLevelSensors, WATER_LEVEL_POLL_INTERVAL_MS, type WaterLevelSensor } from './services/waterLevelSensors';
import { liveAlertKey, removeAlertKeysForId } from '../utils/liveAlertKey';
import { BarangayIncomingArrivalsProvider } from './components/BarangayShell';

const DashboardPage = lazy(() => import('./pages/DashboardPage'));
const MonitoringPage = lazy(() => import('./pages/MonitoringPage'));
const PersonnelAccountsPage = lazy(() => import('./pages/PersonnelAccountsPage'));
const FloodMonitoringPage = lazy(() => import('./pages/FloodMonitoringPage'));
const EvacuationCenterPage = lazy(() => import('./pages/EvacuationCenterPage'));
const HistoryPage = lazy(() => import('./pages/HistoryPage'));
const RescueRequestRouteMap = lazy(() => import('./components/RescueRequestRouteMap'));
const RescueImagePreview = lazy(() => import('./components/RescueImagePreview'));

type View = 'dashboard' | 'monitoring' | 'flood-monitoring' | 'evacuation-center' | 'account' | 'history';
type RescueRequestNotice = {
  id: number;
  report_code?: string | null;
  location: string;
  incident_type?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  contact_number?: string | null;
  email?: string | null;
  latitude?: number | string | null;
  longitude?: number | string | null;
  outside_normal_service_area?: boolean;
  evacuation_area_name?: string | null;
  evacuation_latitude?: number | string | null;
  evacuation_longitude?: number | string | null;
  estimated_people?: number | null;
  are_people_trapped?: boolean | null;
  notes?: string | null;
  image_base64?: string | null;
  has_image?: boolean;
  status: string;
  created_at: string;
};

type Props = {
  token: string;
  barangayName: string;
  onLogout: () => void;
  onAuthError: () => void;
};

export default function BarangayPortal({ token, barangayName, onLogout, onAuthError }: Props) {
  const [view, setView] = useState<View>('dashboard');
  const [pendingRescueRequests, setPendingRescueRequests] = useState<RescueRequestNotice[]>([]);
  const [incomingArrivalCount, setIncomingArrivalCount] = useState(0);
  const [dismissedRescueIds, setDismissedRescueIds] = useState<Set<string>>(() => new Set());
  const [openedRescueRequestId, setOpenedRescueRequestId] = useState<number | null>(null);
  const [rescueDecisionId, setRescueDecisionId] = useState<number | null>(null);
  const [rescueDecisionError, setRescueDecisionError] = useState('');
  const [rescueRouteMetrics, setRescueRouteMetrics] = useState<{ distanceKm: number; etaMinutes: number } | null>();
  const [showRescueImage, setShowRescueImage] = useState(false);
  const [rescueProofImage, setRescueProofImage] = useState<string | null>(null);
  const [rescueProofLoading, setRescueProofLoading] = useState(false);
  const [focusReportId, setFocusReportId] = useState<number | null>(null);
  const [notices, setNotices] = useState<Array<{ id: number; alert: WaterLevelSensor; kind: WaterLevelNoticeKind }>>([]);
  const noticeIdRef = useRef(0);
  const lastWarningLevelRef = useRef<number | null>(null);
  const rescueMapRef = useRef<RescueRequestRouteMapHandle | null>(null);

  const showNotice = useCallback((alert: WaterLevelSensor, kind: WaterLevelNoticeKind) => {
    setNotices([{ id: ++noticeIdRef.current, alert, kind }]);
  }, []);

  useEffect(() => {
    setAuthToken(token);
    return () => setAuthToken(null);
  }, [token]);

  useEffect(() => {
    let stopped = false;
    const checkRescueRequests = async () => {
      try {
        const { data } = await api.get<{ reports: RescueRequestNotice[]; incomingArrivalCount: number }>('/barangay/reports/mine', {
          params: { includeArrivalSummary: 1 },
        });
        if (stopped) return;
        const next = (Array.isArray(data?.reports) ? data.reports : []).filter((report) =>
          String(report.status || '').toLowerCase() === 'pending'
        );
        setIncomingArrivalCount(Math.max(0, Number(data?.incomingArrivalCount || 0)));
        setPendingRescueRequests((current) => JSON.stringify(current) === JSON.stringify(next) ? current : next);
      } catch (error: unknown) {
        if ((error as { response?: { status?: number } })?.response?.status === 401) onAuthError();
      }
    };
    void checkRescueRequests();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void checkRescueRequests();
    }, 5_000);
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') void checkRescueRequests();
    };
    window.addEventListener('focus', refreshWhenVisible);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshWhenVisible);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [onAuthError, token]);

  useEffect(() => {
    let stopped = false;
    const sendHeartbeat = () => { if (!stopped) api.post('/barangay/presence/heartbeat').catch(() => {}); };
    sendHeartbeat();
    const timer = window.setInterval(sendHeartbeat, 15_000);
    document.addEventListener('visibilitychange', sendHeartbeat);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', sendHeartbeat);
    };
  }, [token]);

  useEffect(() => {
    let stopped = false;
    const normalizedBarangay = barangayName
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/^(barangay|brgy)\s+/, '')
      .trim();
    const checkWaterLevel = async () => {
      const sensors = await loadWaterLevelSensors();
      if (stopped) return;
      const ownSensor = sensors.find((sensor) => sensor.barangayName
        .toLowerCase()
        .replace(/^(barangay|brgy)\s+/, '')
        .trim() === normalizedBarangay);
      const warning = Boolean(ownSensor?.status === 'Active' && ownSensor.hasReading && ownSensor.waterLevelPercentage >= 40);
      if (!ownSensor || !warning) {
        lastWarningLevelRef.current = null;
        setNotices([]);
        return;
      }
      const lastLevel = lastWarningLevelRef.current;
      if (lastLevel === null || ownSensor.waterLevelPercentage >= lastLevel + 10) {
        lastWarningLevelRef.current = ownSensor.waterLevelPercentage;
        showNotice(ownSensor, 'warning');
      }
    };
    void checkWaterLevel();
    const timer = window.setInterval(() => void checkWaterLevel(), WATER_LEVEL_POLL_INTERVAL_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [barangayName, showNotice, token]);

  useEffect(() => {
    const markOffline = () => {
      const blob = new Blob([JSON.stringify({ token })], { type: 'application/json' });
      navigator.sendBeacon(`${API_BASE_URL.replace(/\/$/, '')}/barangay/presence/offline`, blob);
    };
    window.addEventListener('pagehide', markOffline);
    return () => window.removeEventListener('pagehide', markOffline);
  }, [token]);

  const activeNotice = notices[0];
  const popup = activeNotice ? <WaterLevelAlert key={activeNotice.id} alert={activeNotice.alert} kind={activeNotice.kind} onClose={() => setNotices((current) => current.filter((item) => item.id !== activeNotice.id))} onSeeDetails={() => { setNotices([]); setView('flood-monitoring'); }} /> : null;
  const activeRescueRequest = (
    openedRescueRequestId == null
      ? null
      : pendingRescueRequests.find((request) => request.id === openedRescueRequestId)
  ) || pendingRescueRequests.find((request) => !dismissedRescueIds.has(liveAlertKey(request.id, request.created_at))) || null;
  const assignmentPreviewUrl = activeRescueRequest ? `/barangay/reports/${activeRescueRequest.id}/rescuer-preview` : null;
  const {
    preview: assignmentPreview,
    loading: assignmentPreviewLoading,
    error: assignmentPreviewError,
    refresh: refreshAssignmentPreview,
  } = useRescuerAssignmentPreview(assignmentPreviewUrl);
  const residentName = activeRescueRequest
    ? [activeRescueRequest.first_name, activeRescueRequest.last_name].filter(Boolean).join(' ').trim() || 'Resident'
    : 'Resident';
  const residentLatitude = Number(activeRescueRequest?.latitude);
  const residentLongitude = Number(activeRescueRequest?.longitude);
  const evacuationLatitude = Number(activeRescueRequest?.evacuation_latitude);
  const evacuationLongitude = Number(activeRescueRequest?.evacuation_longitude);
  const hasRouteLocations = [residentLatitude, residentLongitude, evacuationLatitude, evacuationLongitude].every(Number.isFinite);
  const assignedRescuer = assignmentPreview?.rescuer;
  const assignedRescuerLocation = assignedRescuer?.latitude != null && assignedRescuer.longitude != null
    ? { latitude: assignedRescuer.latitude, longitude: assignedRescuer.longitude }
    : null;

  useEffect(() => {
    setRescueRouteMetrics(undefined);
    setShowRescueImage(false);
    setRescueProofImage(null);
    setRescueProofLoading(false);
  }, [activeRescueRequest?.id]);

  const standbyRescueRequest = (request: RescueRequestNotice) => {
    setDismissedRescueIds((current) => new Set(current).add(liveAlertKey(request.id, request.created_at)));
    setOpenedRescueRequestId((current) => current === request.id ? null : current);
    setRescueDecisionError('');
  };

  const reopenPendingRescueRequest = (reportId: number) => {
    setDismissedRescueIds((current) => removeAlertKeysForId(current, reportId));
    setOpenedRescueRequestId(reportId);
    setRescueDecisionError('');
  };

  const decideRescueRequest = async (request: RescueRequestNotice) => {
    if (rescueDecisionId !== null) return;
    setRescueDecisionId(request.id);
    setRescueDecisionError('');
    try {
      await api.patch(`/barangay/reports/${request.id}/status`, {
        status: 'accepted',
        notes: `Barangay ${barangayName} confirmed dispatch from the resident rescue notification.`,
        rescuerId: assignmentPreview?.rescuer?.rescuerId,
      });
      setPendingRescueRequests((current) => current.filter((item) => item.id !== request.id));
      setDismissedRescueIds((current) => new Set(current).add(liveAlertKey(request.id, request.created_at)));
      setOpenedRescueRequestId(null);
      setFocusReportId(request.id);
    } catch (error: unknown) {
      const apiError = error as { response?: { status?: number; data?: { message?: string } } };
      if (apiError.response?.status === 401) {
        onAuthError();
        return;
      }
      if (apiError.response?.status === 409) refreshAssignmentPreview();
      setRescueDecisionError(apiError.response?.data?.message || 'Unable to update this rescue request. Please try again.');
    } finally {
      setRescueDecisionId(null);
    }
  };

  const rescueDescription = String(activeRescueRequest?.notes || '').trim();
  const visibleRescueDescription = /^selected evacuation area:/i.test(rescueDescription) ? '' : rescueDescription;

  const openRescueProof = async (request: RescueRequestNotice) => {
    if (request.image_base64) {
      setRescueProofImage(request.image_base64);
      setShowRescueImage(true);
      return;
    }
    setRescueProofLoading(true);
    setRescueDecisionError('');
    try {
      const { data } = await api.get<{ image_base64?: string | null }>(`/barangay/reports/${request.id}/image`);
      if (data.image_base64) {
        setRescueProofImage(data.image_base64);
        setShowRescueImage(true);
      }
    } catch (error: unknown) {
      const apiError = error as { response?: { status?: number; data?: { message?: string } } };
      if (apiError.response?.status === 401) return onAuthError();
      setRescueDecisionError(apiError.response?.data?.message || 'Unable to load the proof image.');
    } finally {
      setRescueProofLoading(false);
    }
  };

  const rescuePopup = activeRescueRequest ? (
    <BackupModal title="Urgent Rescue Request" variant="rescue-request" onClose={() => standbyRescueRequest(activeRescueRequest)}>
      <div className="rescue-request-layout">
        <div className="rescue-request-content">
          <p className="rescue-request-eyebrow">Urgent Rescue Request</p>
          <h2 className="rescue-request-title">{residentName}</h2>
          <p className="rescue-request-subtitle">{String(activeRescueRequest.incident_type || 'Emergency rescue').replace(/_/g, ' ')}</p>
          {activeRescueRequest.outside_normal_service_area ? <p className="rescue-request-description"><strong>OUTSIDE NORMAL SERVICE AREA</strong> — this is a real dispatch to the resident's reported GPS. Response availability and operational suitability require review.</p> : null}
          <dl className="rescue-request-details">
            <div><dt>Contact</dt><dd>{activeRescueRequest.contact_number || activeRescueRequest.email || 'Not provided'}</dd></div>
            <div><dt>People</dt><dd>{activeRescueRequest.estimated_people || 1}</dd></div>
            <div><dt>Rescue location</dt><dd><button type="button" className="rescue-request-detail-button" onClick={() => rescueMapRef.current?.focusResident()}>{activeRescueRequest.location}</button></dd></div>
            <div><dt>Assigned evacuation</dt><dd>{activeRescueRequest.evacuation_area_name || 'Automatic nearest center'}</dd></div>
            <div><dt>Destination verification</dt><dd>Capacity and road reachability only. Hazard clearance and incident suitability data require operational review.</dd></div>
            <AssignedRescuerField responderLabel="Barangay Rescuer" rescuer={assignedRescuer} loading={assignmentPreviewLoading} onSelect={assignedRescuerLocation ? () => rescueMapRef.current?.focusRescuer() : undefined} />
            <div><dt>Shortest route</dt><dd>{rescueRouteMetrics ? `${rescueRouteMetrics.distanceKm.toFixed(2)} km · about ${rescueRouteMetrics.etaMinutes} min` : rescueRouteMetrics === null ? 'Road route unavailable' : 'Calculating…'}</dd></div>
          </dl>
          {visibleRescueDescription ? <p className="rescue-request-description">{visibleRescueDescription}</p> : null}
          {activeRescueRequest.has_image || activeRescueRequest.image_base64 ? (
            <div className="rescue-request-meta-row">
              <span>{activeRescueRequest.report_code || `RPT-${String(activeRescueRequest.id).padStart(6, '0')}`}</span>
              <button type="button" disabled={rescueProofLoading} className="rescue-request-view-image" onClick={() => void openRescueProof(activeRescueRequest)}>{rescueProofLoading ? 'Loading…' : 'View Image'}</button>
            </div>
          ) : (
            <p className="rescue-request-meta">
              {activeRescueRequest.report_code || `RPT-${String(activeRescueRequest.id).padStart(6, '0')}`} · Requested {new Date(activeRescueRequest.created_at).toLocaleString()}
            </p>
          )}
        </div>
        {hasRouteLocations ? (
          <Suspense fallback={<div className="rescue-request-route-unavailable">Loading route map...</div>}>
            <RescueRequestRouteMap
              ref={rescueMapRef}
              resident={{ latitude: residentLatitude, longitude: residentLongitude }}
              evacuationArea={{ latitude: evacuationLatitude, longitude: evacuationLongitude }}
              rescuer={assignedRescuerLocation}
              responderKind="barangay"
              residentName={residentName}
              evacuationAreaName={activeRescueRequest.evacuation_area_name || 'Assigned evacuation center'}
              rescuerName={assignedRescuer?.rescuerName}
              onRouteMetrics={setRescueRouteMetrics}
            />
          </Suspense>
        ) : <div className="rescue-request-route-unavailable">Route location unavailable</div>}
      </div>
      {rescueDecisionError || assignmentPreviewError ? <p className="rescue-request-error" role="alert">{rescueDecisionError || assignmentPreviewError}</p> : null}
      <div className="rescue-request-actions">
        <button className="rescue-request-button rescue-request-button-primary" disabled={rescueDecisionId !== null || assignmentPreviewLoading || !assignmentPreview?.rescuer} onClick={() => void decideRescueRequest(activeRescueRequest)}>
          {rescueDecisionId === activeRescueRequest.id
            ? 'Confirming…'
            : assignmentPreviewLoading
              ? 'Finding Rescuer…'
              : assignmentPreview?.rescuer
                ? 'Confirm Dispatch'
                : 'No Rescuer Available'}
        </button>
        <button className="rescue-request-button" disabled={rescueDecisionId !== null} onClick={() => standbyRescueRequest(activeRescueRequest)}>Standby Request</button>
      </div>
    </BackupModal>
  ) : null;
  const pageProps = { barangayName, onLogout, onAuthError, onOpenDashboard: () => setView('dashboard'), onOpenHistory: () => setView('history') };

  return (
    <BarangayIncomingArrivalsProvider value={{ count: incomingArrivalCount, setCount: setIncomingArrivalCount }}>
    <div className="barangay-font-manrope">
      {rescuePopup || popup}
      {showRescueImage && activeRescueRequest && rescueProofImage ? (
        <Suspense fallback={null}>
          <RescueImagePreview
            image={rescueProofImage}
            residentName={residentName}
            createdAt={activeRescueRequest.created_at}
            onClose={() => setShowRescueImage(false)}
          />
        </Suspense>
      ) : null}
      <Suspense fallback={<p className="p-6 text-sm text-slate-600">Loading portal...</p>}>
        {view === 'dashboard' ? <DashboardPage {...pageProps} onOpenMonitoring={() => setView('monitoring')} onOpenFloodMonitoring={() => setView('flood-monitoring')} onOpenEvacuationCenter={() => setView('evacuation-center')} onOpenAccount={() => setView('account')} onOpenPendingRescue={reopenPendingRescueRequest} /> : null}
        {view === 'account' ? <PersonnelAccountsPage {...pageProps} onOpenMonitoring={() => setView('monitoring')} onOpenFloodMonitoring={() => setView('flood-monitoring')} onOpenEvacuationCenter={() => setView('evacuation-center')} /> : null}
        {view === 'flood-monitoring' ? <FloodMonitoringPage {...pageProps} onOpenMonitoring={() => setView('monitoring')} onOpenEvacuationCenter={() => setView('evacuation-center')} onOpenAccount={() => setView('account')} /> : null}
        {view === 'evacuation-center' ? <EvacuationCenterPage {...pageProps} onOpenMonitoring={() => setView('monitoring')} onOpenFloodMonitoring={() => setView('flood-monitoring')} onOpenAccount={() => setView('account')} /> : null}
        {view === 'monitoring' ? <MonitoringPage {...pageProps} focusReportId={focusReportId} onOpenFloodMonitoring={() => setView('flood-monitoring')} onOpenEvacuationCenter={() => setView('evacuation-center')} onOpenAccount={() => setView('account')} /> : null}
        {view === 'history' ? <HistoryPage {...pageProps} onOpenMonitoring={() => setView('monitoring')} onOpenFloodMonitoring={() => setView('flood-monitoring')} onOpenEvacuationCenter={() => setView('evacuation-center')} onOpenAccount={() => setView('account')} /> : null}
      </Suspense>
    </div>
    </BarangayIncomingArrivalsProvider>
  );
}
