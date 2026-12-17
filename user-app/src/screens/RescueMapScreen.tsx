import { submissionErrorNotice, useNoticeModal } from '../components/useNoticeModal';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  InteractionManager,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  View,
} from 'react-native';
import { AppText as Text, AppTextInput as TextInput } from '../components/Typography';
import { DashboardHeader } from '../components/DashboardHeader';
import { editorial } from '../components/EditorialTheme';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useFocusEffect, useIsFocused, useNavigation } from '@react-navigation/native';
import PlatformMap from '../components/PlatformMap';
import * as ImagePicker from 'expo-image-picker';
import { api, assignAuthBarangayFromLocation, setApiAuthorizationToken } from '../services/api';
import { fetchBestRoadRoute, fetchRoadRoute } from '../services/routingService';
import { rankEligibleEvacuationCenters } from '../services/evacuationSelection';
import { canReuseRescuePreviewLocation, loadRescueSubmissionPreflightConcurrently, waitForSubmissionFeedbackPaint } from '../services/residentRescuePerformance';
import { loadSession } from '../services/session';
import { MAX_MAP_CONTENT_WIDTH, useResponsiveLayout, WEB_DESKTOP_MAP_WIDTH } from '../utils/responsive';
import { keepIfEqual } from '../utils/stableData';
import { buildHardwareFloodRuntimeScript } from '../utils/waterLevelHazard';
import { buildPopulationDensityMapRuntimeScript } from '../utils/populationDensityMapRuntime';
import { requireEmergencyRoutingLocation, requireLiveLocation } from '../services/locationAccess';
import { beginPerformanceStage, endPerformanceStage, recordPerformanceMeasurement } from '../utils/performanceDiagnostics';
import { isNetworkAvailable, subscribeToNetworkAvailability } from '../services/networkState';

type Coordinate = {
  latitude: number;
  longitude: number;
  accuracyMeters?: number;
  capturedAt?: number;
};
type EvacuationArea = {
  id: string;
  name: string;
  barangay: string;
  placeType: string;
  locationText: string;
  capacity: number;
  evacuees: number;
  status: 'available' | 'full';
  latitude: number;
  longitude: number;
};
type RescuePlan = {
  area: EvacuationArea;
  distanceKm: number;
  etaMinutes: number;
  etaText: string;
  routeCoordinates: Coordinate[];
  source: 'osrm';
};

type RescueRecord = {
  id: number;
  report_code?: string | null;
  status: 'Pending' | 'Accepted' | 'In Progress' | 'Resolved' | 'Declined';
  created_at: string;
  updated_at?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  assigned_team?: string | null;
  decline_explanation?: string | null;
  rescuer_name?: string | null;
  responder_acknowledged_at?: string | null;
};

type UserMapLayerVisibility = {
  boundary: boolean;
  floodHazard: boolean;
  evacuationAreas: boolean;
  userMarker: boolean;
  route: boolean;
  rainOverlay: boolean;
  temperatureOverlay: boolean;
  humidityOverlay: boolean;
  windOverlay: boolean;
  populationDensity: boolean;
};

type Props = {
  testModeEnabled?: boolean;
  floodAlertRescueRequest?: { notificationId: number | null; requestedAt: number } | null;
};

function normalizeRescueStatus(value: unknown): RescueRecord['status'] {
  const normalized = String(value || 'pending').toLowerCase();
  if (normalized === 'accepted') {
    return 'Accepted';
  }
  if (normalized === 'in_progress') {
    return 'In Progress';
  }
  if (normalized === 'resolved') {
    return 'Resolved';
  }
  if (normalized === 'declined') {
    return 'Declined';
  }
  return 'Pending';
}

function normalizeEvacueesValue(item: any) {
  const currentAndIncoming = Number(item?.evacuees);
  if (Number.isFinite(currentAndIncoming)) {
    return Math.max(0, currentAndIncoming);
  }

  const fallback = Number(item?.rescued_evacuees);
  return Number.isFinite(fallback) ? Math.max(0, fallback) : 0;
}

function hasCapacityFor(area: EvacuationArea, peopleCount: number) {
  return area.status !== 'full' && area.capacity - area.evacuees >= peopleCount;
}

function isAreaFull(area: EvacuationArea) {
  return !hasCapacityFor(area, 1);
}

function isInBarangay(area: EvacuationArea, barangayName: string) {
  return String(area.barangay || '').trim().toLowerCase() === String(barangayName || '').trim().toLowerCase();
}

const CALAMBA_BOUNDS = {
  latMin: 14.137703,
  latMax: 14.2662133,
  lonMin: 121.0218057,
  lonMax: 121.2214277,
};

const CALAMBA_NOMINATIM = {
  latitude: 14.206021,
  longitude: 121.1556496,
  bounds: [
    [14.137703, 121.0218057],
    [14.2662133, 121.2214277],
  ] as [[number, number], [number, number]],
};

const CALAMBA_BOUNDARY_GEOJSON = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { name: 'Calamba City Boundary' },
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [121.0218057, 14.137703],
          [121.0702, 14.2531],
          [121.1434, 14.2662133],
          [121.2214277, 14.2498],
          [121.2098, 14.1712],
          [121.1784, 14.1425],
          [121.0896, 14.1397],
          [121.0218057, 14.137703],
        ]],
      },
    },
  ],
} as const;

function formatEtaText(etaMinutes: number) {
  return `${Math.max(etaMinutes - 1, 1)} - ${etaMinutes + 3} mins`;
}

async function resolveBestRoadPlan(
  userLocation: Coordinate,
  evacuationAreas: EvacuationArea[],
  barangayName: string,
  peopleCount = 1,
  signal?: AbortSignal,
): Promise<RescuePlan | null> {
  const rankingMarker = beginPerformanceStage('center-filter-and-rank');
  const rankedAreas = rankEligibleEvacuationCenters(
    userLocation,
    evacuationAreas,
    barangayName,
    peopleCount,
    3,
  );
  endPerformanceStage(rankingMarker, { candidateCount: rankedAreas.length });
  const availableAreas = rankedAreas.map((candidate) => candidate.area);
  const bestRoute = await fetchBestRoadRoute(
    userLocation,
    availableAreas.map((area) => ({
      id: area.id,
      latitude: area.latitude,
      longitude: area.longitude,
    })),
    3,
    signal,
  );
  if (!bestRoute) {
    return null;
  }

  const area = availableAreas.find((candidate) => candidate.id === bestRoute.destinationId);
  if (!area) {
    return null;
  }

  return {
    area,
    distanceKm: bestRoute.distanceKm,
    etaMinutes: bestRoute.etaMinutes,
    etaText: formatEtaText(bestRoute.etaMinutes),
    routeCoordinates: bestRoute.routeCoordinates,
    source: 'osrm',
  };
}

function buildLeafletHtml(
  userLocation: Coordinate,
  allAreas: EvacuationArea[],
  selectedAreaId: EvacuationArea['id'] | null,
  showAreas: boolean,
  requestStarted: boolean,
  routeCoordinates: Coordinate[],
  apiBaseUrl: string,
  layerVisibility: UserMapLayerVisibility,
  showForecastTimeline: boolean,
) {
  const serialized = JSON.stringify({
    userLocation,
    allAreas,
    selectedAreaId,
    showAreas,
    requestStarted,
    routeCoordinates,
    residentFriendlyLabels: true,
    windDataUrl: `${apiBaseUrl}/weather/wind-field`,
    rainImpactUrl: `${apiBaseUrl}/flood-risk/calamba/rain-impact`,
    floodHazardUrl: `${apiBaseUrl}/flood-risk/calamba/barangays`,
    layerVisibility,
    showForecastTimeline,
    boundaryGeoJson: CALAMBA_BOUNDARY_GEOJSON,
  });

  return `
<!DOCTYPE html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" crossorigin="" />
    <style>
      html,body,#map{margin:0;padding:0;width:100%;height:100%;overscroll-behavior:contain;touch-action:none}
      body{margin:0;padding:0;background:#eef2f7}
      .map-legend{
        background:rgba(255,255,255,.96);
        border:1px solid rgba(148,163,184,.55);
        border-radius:10px;
        box-shadow:0 6px 18px rgba(15,23,42,.22);
        color:#0f172a;
        font:12px/1.35 Arial,sans-serif;
        padding:9px 10px;
        pointer-events:none;
        width:192px;
      }
      .legend-toggle{
        background:rgba(15,23,42,.9);
        border:1px solid #1e3a5f;
        border-radius:8px;
        color:#fff;
        cursor:pointer;
        font:700 11px/1 Arial,sans-serif;
        padding:8px 10px;
      }
      .map-legend .title{font-size:10px;font-weight:800;margin-bottom:4px;text-shadow:0 1px 2px #fff}
      .map-legend .row{align-items:center;display:flex;flex-direction:row;justify-content:flex-start;gap:4px;margin:2px 0;min-height:18px}
      .map-legend .swatch{border:1px solid rgba(15,23,42,.25);flex-shrink:0;height:11px;width:11px}
      .map-legend .line{border-top:3px solid #111111;flex-shrink:0;width:14px}
      .map-legend .pin{background:#e11d48;border:2px solid #fff;border-radius:999px;box-shadow:0 1px 4px rgba(0,0,0,.25);flex-shrink:0;height:10px;width:10px}
      .map-legend .user{background:#ef4444;border:2px solid #fff;border-radius:999px;box-shadow:0 1px 4px rgba(0,0,0,.25);flex-shrink:0;height:10px;width:10px}
      .map-legend .route{border-top:4px solid #16a34a;flex-shrink:0;width:16px}
      .legend-map-icon{align-items:center;border:2px solid #fff;border-radius:999px;box-shadow:0 1px 4px rgba(0,0,0,.3);display:flex;flex-shrink:0;height:18px;justify-content:center;width:18px}.legend-map-icon img{filter:brightness(0) invert(1);height:11px;width:11px}.legend-map-line{border-top:3px solid #16a34a;flex-shrink:0;width:18px}.legend-map-boundary{border:1px dashed #2563eb;flex-shrink:0;height:12px;width:18px}.map-legend .row{font-size:10px;font-weight:800;text-shadow:0 1px 2px #fff}
      .map-legend .updated{color:#64748b;font-size:10px;margin-top:5px}
      .legend-section-label{align-items:center;border-top:1px solid #e2e8f0;color:#1e40af;display:flex;flex-direction:row;font-size:10px;font-weight:800;justify-content:flex-start;gap:4px;margin-top:7px;padding-top:5px;text-transform:uppercase;letter-spacing:0.04em}
      .legend-section-dot{border-radius:999px;display:inline-block;flex-shrink:0;height:8px;width:8px}
      .layer-control{font-family:Inter,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;height:34px;max-width:calc(100vw - 16px);position:relative;width:240px}.layer-control-button{align-items:center;background:rgba(15,23,42,.94);border:1px solid rgba(148,163,184,.6);border-radius:8px;color:#fff;cursor:pointer;display:flex;font-family:inherit;font-size:12px;font-weight:700;gap:5px;height:34px;line-height:1;min-width:88px;padding:0 10px;position:absolute;right:0;top:0;white-space:nowrap}.layer-control-button svg{height:16px;width:16px}.layer-control-panel{background:rgba(13,20,35,.98);border:1px solid rgba(148,163,184,.4);border-radius:12px;box-shadow:0 8px 28px rgba(0,0,0,.6);box-sizing:border-box;display:none;max-height:calc(100vh - 66px);max-height:calc(100dvh - 66px);overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain;padding:10px 9px 9px;position:absolute;right:0;scrollbar-width:thin;top:40px;width:min(240px,calc(100vw - 16px))}.layer-control-panel.open{display:block}.layer-control-panel.scrollable{max-height:min(270px,calc(100vh - 66px));max-height:min(270px,calc(100dvh - 66px))}.layer-control-title{border-bottom:1px solid rgba(148,163,184,.3);color:#a8b5c5;font-size:9px;font-weight:700;letter-spacing:.12em;margin-bottom:8px;padding-bottom:5px;text-align:center;text-transform:uppercase}.layer-icon-grid{display:grid;gap:6px;grid-template-columns:repeat(3,minmax(0,1fr))}.layer-icon-item{align-items:center;background:transparent;border:1.5px solid transparent;border-radius:10px;color:#d8e0e9;cursor:pointer;display:flex;flex-direction:column;font-family:inherit;gap:4px;justify-content:center;min-height:60px;min-width:0;padding:6px 3px 5px;text-align:center;user-select:none}.layer-icon-item.layer-icon-on{background:rgba(56,189,248,.15);border-color:rgba(56,189,248,.8);color:#38bdf8}.layer-icon-svg{display:block;flex-shrink:0;height:26px;width:26px}.layer-icon-label{font-size:10px;font-weight:650;letter-spacing:0;line-height:1.18;overflow-wrap:normal;word-break:normal}
      .flood-info{font:13px/1.35 Arial,sans-serif;min-width:220px}
      .flood-info .head{background:#0891b2;color:#fff;font-weight:800;margin:-10px -12px 10px;padding:10px 12px}
      .flood-info table{border-collapse:collapse;width:100%}
      .flood-info td{border:1px solid #cbd5e1;padding:6px 8px}
      .flood-info td:first-child{background:#f8fafc;font-weight:700;width:42%}
      .evacuation-detail-overlay{background:#fff;border:1px solid #99a8b8;border-radius:9px;box-shadow:0 5px 18px rgba(15,23,42,.3);box-sizing:border-box;left:50%;max-width:calc(100% - 76px);overflow:hidden;position:absolute;top:46px;transform:translateX(-50%);width:208px;z-index:800}
      .evacuation-detail-overlay[hidden]{display:none}
      .evacuation-detail-close{align-items:center;background:transparent;border:0;color:#dbeafe;cursor:pointer;display:flex;font:700 17px/1 Arial,sans-serif;height:27px;justify-content:center;padding:0;position:absolute;right:2px;top:1px;width:27px;z-index:1}
      .evac-info{font:10px/1.2 Arial,sans-serif;min-width:0;width:100%}
      .evac-info .head{background:#0f766e;color:#fff;font-size:12px;font-weight:800;line-height:1.15;min-height:16px;padding:6px 31px 6px 8px}
      .evac-info .selected{color:#ccfbf1;display:block;font-size:8px;font-weight:700;letter-spacing:.02em;margin-top:2px;text-transform:uppercase}
      .evac-info table{border-collapse:collapse;width:100%}
      .evac-info td{border:1px solid #d6dee8;padding:2px 4px;vertical-align:top}
      .evac-info td:first-child{background:#f8fafc;font-weight:700;width:32%}
      .evac-status{border-radius:999px;display:inline-block;font-size:8px;font-weight:800;padding:1px 4px}
      .evac-status.available{background:#dcfce7;color:#166534}
      .evac-status.full{background:#fee2e2;color:#991b1b}
      .map-rain-canvas{left:0;opacity:.5;pointer-events:none;position:absolute;top:0;z-index:429}.map-wind-canvas{left:0;opacity:.5;pointer-events:none;position:absolute;top:0;z-index:430}.forecast-timebar{backdrop-filter:blur(9px);background:rgba(7,17,24,.94);border:1px solid rgba(148,163,184,.35);border-radius:18px;bottom:10px;box-shadow:0 5px 18px rgba(0,0,0,.38);color:#fff;display:none;left:50%;max-width:calc(100% - 16px);padding:8px 10px 7px;pointer-events:auto;position:absolute;transform:translateX(-50%);width:calc(100% - 16px);z-index:700}.forecast-time-track{position:relative}.forecast-time-labels{display:flex;justify-content:space-between;margin:0 5px 3px}.forecast-time-label{color:#f8fafc;font:700 10px/1.1 Arial,sans-serif;text-align:center}.forecast-time-date{color:#cbd5e1;display:block;font:8px/1 Arial,sans-serif}.forecast-time-range{appearance:none;background:repeating-linear-gradient(90deg,rgba(203,213,225,.7) 0 1px,transparent 1px 9px);border:0;display:block;height:26px;margin:0;outline:none;width:100%}.forecast-time-range::-webkit-slider-thumb{appearance:none;background:#f97316;border:2px solid #fff;border-radius:50%;box-shadow:0 0 0 2px rgba(249,115,22,.3);cursor:grab;height:17px;width:5px}.forecast-time-range::-moz-range-thumb{background:#f97316;border:2px solid #fff;border-radius:50%;cursor:grab;height:17px;width:5px}.forecast-time-summary{color:#dbeafe;font:700 9px/1.3 Arial,sans-serif;overflow:hidden;text-align:center;text-overflow:ellipsis;white-space:nowrap}
      .forecast-disclaimer{color:#cbd5e1;font:600 8px/1.25 Arial,sans-serif;margin-top:3px;text-align:center}
      @media (max-width:420px){.forecast-timebar{bottom:6px;padding:6px 7px}.forecast-time-label{font-size:9px}.forecast-time-date{font-size:7px}.leaflet-control-zoom a{height:28px!important;line-height:28px!important;width:28px!important}.layer-control{width:232px}.layer-control-button{font-size:11px;height:32px;min-width:84px;padding:0 9px}.layer-control-panel{border-radius:10px;padding:8px 7px 7px;top:37px;width:min(232px,calc(100vw - 14px))}.layer-control-title{font-size:8.5px;margin-bottom:5px;padding-bottom:4px}.layer-icon-grid{gap:4px}.layer-icon-item{border-radius:8px;gap:3px;min-height:54px;padding:5px 2px}.layer-icon-svg{height:23px;width:23px}.layer-icon-label{font-size:9.25px;font-weight:650;line-height:1.14}.map-legend{box-sizing:border-box;max-height:min(58vh,calc(100vh - 88px));overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain;padding:6px 7px;pointer-events:auto;scrollbar-width:thin;width:min(168px,calc(100vw - 84px))}.map-legend .title{font-size:9px;margin-bottom:2px}.map-legend .row{font-size:8.5px;gap:3px;line-height:1.08;margin:1px 0;min-height:14px}.legend-map-icon{border-width:1px;height:14px;width:14px}.legend-map-icon img{height:8px;width:8px}.legend-map-line{border-top-width:2px;width:14px}.legend-map-boundary{height:9px;width:14px}.legend-section-label{font-size:8px;gap:3px;margin-top:4px;padding-top:3px}.map-legend .updated{font-size:8px;margin-top:2px}}
    </style>
  </head>
  <body>
    <div id="map"></div>
    <script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js" crossorigin=""></script>
    <script>
      var data = ${serialized};
      ${buildHardwareFloodRuntimeScript()}
      var visibility = Object.assign({
        boundary: true,
        evacuationAreas: true,
        userMarker: true,
        route: false,
        floodHazard: true,
        rainOverlay: false,
        temperatureOverlay: false,
        humidityOverlay: false,
        windOverlay: false,
        populationDensity: false
      }, data.layerVisibility || {});
      function normalizeDataLayerVisibility() {
        var thematicKeys = ['populationDensity', 'floodHazard', 'rainOverlay', 'temperatureOverlay', 'humidityOverlay', 'windOverlay'];
        var activeKey = thematicKeys.find(function(key) { return Boolean(visibility[key]); }) || null;
        visibility.populationDensity = activeKey === 'populationDensity';
        visibility.floodHazard = activeKey === 'floodHazard';
        visibility.rainOverlay = activeKey === 'rainOverlay';
        visibility.temperatureOverlay = activeKey === 'temperatureOverlay';
        visibility.humidityOverlay = activeKey === 'humidityOverlay';
        visibility.windOverlay = activeKey === 'windOverlay';
      }
      normalizeDataLayerVisibility();
      var calambaCenter = [${CALAMBA_NOMINATIM.latitude}, ${CALAMBA_NOMINATIM.longitude}];
      var calambaBounds = L.latLngBounds([
        [${CALAMBA_NOMINATIM.bounds[0][0]}, ${CALAMBA_NOMINATIM.bounds[0][1]}],
        [${CALAMBA_NOMINATIM.bounds[1][0]}, ${CALAMBA_NOMINATIM.bounds[1][1]}]
      ]);
      var map = L.map('map', {
        zoomControl: true,
        attributionControl: false,
        minZoom: 11,
        maxZoom: 18,
        maxBounds: calambaBounds.pad(0.08),
        maxBoundsViscosity: 0.8,
      }).setView([data.userLocation.latitude, data.userLocation.longitude], 14);

      var evacuationDetail = L.DomUtil.create('div', 'evacuation-detail-overlay');
      evacuationDetail.hidden = true;
      evacuationDetail.setAttribute('role', 'dialog');
      evacuationDetail.setAttribute('aria-label', 'Evacuation center details');
      evacuationDetail.innerHTML = '<button class="evacuation-detail-close" type="button" aria-label="Close evacuation details">&times;</button><div class="evacuation-detail-content"></div>';
      map.getContainer().appendChild(evacuationDetail);
      L.DomEvent.disableClickPropagation(evacuationDetail);
      L.DomEvent.disableScrollPropagation(evacuationDetail);
      evacuationDetail.querySelector('.evacuation-detail-close').addEventListener('click', function() {
        evacuationDetail.hidden = true;
      });

      function showEvacuationDetail(area, isSelected) {
        evacuationDetail.querySelector('.evacuation-detail-content').innerHTML =
          '<div class="evac-info">' +
            '<div class="head">' + escapeHtml(area.name) +
              (isSelected ? '<span class="selected">Selected evacuation center</span>' : '') +
            '</div>' +
            '<table>' +
              '<tr><td>Type</td><td>' + escapeHtml(area.placeType || 'Evacuation Site') + '</td></tr>' +
              '<tr><td>Barangay</td><td>' + escapeHtml(area.barangay) + '</td></tr>' +
              '<tr><td>Location</td><td>' + escapeHtml(area.locationText) + '</td></tr>' +
              '<tr><td>Capacity</td><td>' + escapeHtml(area.capacity) + '</td></tr>' +
              '<tr><td>' + (data.residentFriendlyLabels ? 'People currently there' : 'Evacuees') + '</td><td>' + escapeHtml(area.evacuees) + '</td></tr>' +
              '<tr><td>Status</td><td><span class="evac-status ' + (area.status === 'full' ? 'full' : 'available') + '">' + (area.status === 'full' ? 'Full' : 'Available') + '</span></td></tr>' +
            '</table>' +
          '</div>';
        evacuationDetail.hidden = false;
      }

      var osmLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: ''
      }).addTo(map);

      var cdrrmdIcon = L.divIcon({
        className: '',
        html: '<div style="align-items:center;background:#16a34a;border:3px solid #fff;border-radius:50% 50% 50% 0;box-shadow:0 3px 9px rgba(0,0,0,.45);display:flex;height:25px;justify-content:center;transform:rotate(-45deg);width:25px"><img alt="" src="https://unpkg.com/boxicons@2.1.4/svg/solid/bxs-landmark.svg" style="filter:brightness(0) invert(1);height:15px;transform:rotate(45deg);width:15px" /></div>',
        iconSize: [31, 31],
        iconAnchor: [15, 30],
        popupAnchor: [0, -28]
      });
      L.marker([14.194052, 121.159688], { icon: cdrrmdIcon, zIndexOffset: 1200 })
        .addTo(map)
        .bindTooltip('CDRRMD - Calamba City Hall', { direction: 'top', offset: [0, -25] })
        .bindPopup('<strong>CDRRMD</strong><br>Calamba City Hall<br>14.194052, 121.159688');

      function applyIronMapTint() {
        var tilePane = map.getPanes().tilePane;
        if (tilePane) {
          tilePane.style.filter = Boolean(visibility.windOverlay) || isScalarWeatherVisible()
            ? 'grayscale(0.28) brightness(0.94) contrast(0.98)'
            : '';
        }
      }

      var legendVisible = false;
      var legendControl = null;
      var legendToggleControl = null;
      var weatherTimelineData = null;
      var weatherTimelineLoading = false;
      var weatherTimeframe = 'hour_0';
      var forecastTimebar = null;

      function isScalarWeatherVisible() {
        return Boolean(visibility.rainOverlay) || Boolean(visibility.temperatureOverlay) || Boolean(visibility.humidityOverlay);
      }

      function activeScalarMetric() {
        if (Boolean(visibility.temperatureOverlay)) return 'temperature';
        if (Boolean(visibility.humidityOverlay)) return 'humidity';
        return 'rain';
      }

      function buildLegendHtml() {
        var weatherOn = Boolean(visibility.windOverlay);
        var rainOn = isScalarWeatherVisible();
        var floodOn = Boolean(visibility.floodHazard);

        var densitySection = '';
        if (Boolean(visibility.populationDensity)) {
          densitySection =
            '<div class="legend-section-label"><span class="legend-section-dot" style="background:#7f1d1d;"></span>Derived Population Density</div>' +
            '<div class="row"><span class="swatch" style="background:#7f1d1d;"></span>30,000+ people/km&sup2;</div>' +
            '<div class="row"><span class="swatch" style="background:#dc2626;"></span>20,000&ndash;29,999</div>' +
            '<div class="row"><span class="swatch" style="background:#f97316;"></span>15,000&ndash;19,999</div>' +
            '<div class="row"><span class="swatch" style="background:#facc15;"></span>10,000&ndash;14,999</div>' +
            '<div class="row"><span class="swatch" style="background:#86efac;"></span>Below 10,000</div>';
        }

        var floodSection = '';
        if (floodOn) {
          floodSection = hardwareFloodLegendHtml();
        }

        var windSection = '';
        if (weatherOn) {
          windSection =
            '<div class="legend-section-label" style="margin-top:' + (floodOn ? '6px' : '0') + '">' +
              '<span class="legend-section-dot" style="background:#0ea5e9;"></span>' +
              'Wind Layer' +
            '</div>' +
            '<div class="row"><span class="swatch" style="background:linear-gradient(90deg,#526fd0,#29d287,#efa447,#8b49b5);"></span>Wind speed</div>' +
            '<div class="row"><span class="line" style="border-top-color:#ffffff;"></span>Wind direction</div>';
        }

        var rainSection = '';
        if (rainOn) {
          if (Boolean(visibility.temperatureOverlay)) {
            rainSection = '<div class="legend-section-label"><span class="legend-section-dot" style="background:#fb7185;"></span>Temperature (\u00b0C)</div><div style="height:10px;border-radius:999px;margin:6px 0 3px;background:linear-gradient(90deg,#313695,#4575b4,#74add1,#fee090,#f46d43,#a50026);"></div><div style="display:flex;justify-content:space-between;font-size:9px;"><span>16</span><span>22</span><span>26</span><span>30</span><span>34</span><span>40</span></div><div class="updated">Source: hardware sensors</div>';
          } else if (Boolean(visibility.humidityOverlay)) {
            rainSection = '<div class="legend-section-label"><span class="legend-section-dot" style="background:#38bdf8;"></span>Relative humidity (%)</div><div style="height:10px;border-radius:999px;margin:6px 0 3px;background:linear-gradient(90deg,#78350f,#f59e0b,#facc15,#22d3ee,#2563eb,#312e81);"></div><div style="display:flex;justify-content:space-between;font-size:9px;"><span>0</span><span>30</span><span>50</span><span>70</span><span>85</span><span>100</span></div><div class="updated">Source: hardware sensors</div>';
          } else {
            rainSection =
            '<div class="legend-section-label" style="margin-top:' + ((floodOn || weatherOn) ? '6px' : '0') + '">' +
              '<span class="legend-section-dot" style="background:#22d3ee;"></span>' +
              'Rain Accumulation' +
            '</div>' +
            '<div class="row"><span class="swatch" style="background:#4b56be;"></span>Light</div>' +
            '<div class="row"><span class="swatch" style="background:#29ee8f;"></span>Moderate</div>' +
            '<div class="row"><span class="swatch" style="background:#ff7514;"></span>Heavy</div>';
          }
        }

        var mapSymbolSection =
          '<div class="row"><span class="legend-map-icon" style="background:#16a34a"><img alt="" src="https://unpkg.com/boxicons@2.1.4/svg/solid/bxs-landmark.svg" /></span>CDRRMD Office</div>' +
          '<div class="row"><span class="legend-map-icon" style="background:#ef4444"><img alt="" src="https://unpkg.com/boxicons@2.1.4/svg/solid/bxs-user.svg" /></span>Your Location</div>' +
          '<div class="row"><span class="legend-map-icon" style="background:#e11d48"><img alt="" src="https://unpkg.com/boxicons@2.1.4/svg/solid/bxs-ambulance.svg" /></span>Evacuation Area</div>' +
          '<div class="row"><span class="legend-map-icon" style="background:#14b8a6"><img alt="" src="https://unpkg.com/boxicons@2.1.4/svg/solid/bxs-ambulance.svg" /></span>Selected Center</div>' +
          '<div class="row"><span class="legend-map-line"></span>' + (data.residentFriendlyLabels ? 'Route to Evacuation Center' : 'Rescue Route') + '</div>';

        var noLayers = !Boolean(visibility.populationDensity) && !floodOn && !weatherOn && !rainOn;
        return (
          '<div class="map-legend">' +
            '<div class="title">Map Legend</div>' +
            mapSymbolSection +
            (noLayers ? '' : (densitySection + floodSection + windSection + rainSection)) +
          '</div>'
        );
      }

      function renderLegendControl() {
        if (!legendToggleControl) {
          legendToggleControl = L.control({ position: 'bottomleft' });
          legendToggleControl.onAdd = function() {
            var button = L.DomUtil.create('button', 'legend-toggle');
            button.type = 'button';
            button.textContent = legendVisible ? 'Hide Legend' : 'Show Legend';
            L.DomEvent.disableClickPropagation(button);
            L.DomEvent.on(button, 'click', function(event) {
              L.DomEvent.stopPropagation(event);
              legendVisible = !legendVisible;
              button.textContent = legendVisible ? 'Hide Legend' : 'Show Legend';
              renderLegendControl();
            });
            return button;
          };
          legendToggleControl.addTo(map);
        }

        if (legendControl) {
          map.removeControl(legendControl);
          legendControl = null;
        }

        if (legendVisible) {
          legendControl = L.control({ position: 'bottomleft' });
          legendControl.onAdd = function() {
            var wrap = L.DomUtil.create('div');
            wrap.innerHTML = buildLegendHtml();
            var first = wrap.firstChild;
            if (first) {
              L.DomEvent.disableClickPropagation(first);
              L.DomEvent.disableScrollPropagation(first);
              return first;
            }
            return L.DomUtil.create('div', 'map-legend');
          };
          legendControl.addTo(map);
        }
      }

      function inCalamba(lat, lon) {
        return calambaBounds.contains([lat, lon]);
      }

      function isWithinCalambaBoundary(latlng) {
        var boundaryFeature = data.boundaryGeoJson && data.boundaryGeoJson.features && data.boundaryGeoJson.features[0];
        var ring = boundaryFeature && boundaryFeature.geometry && boundaryFeature.geometry.coordinates && boundaryFeature.geometry.coordinates[0];
        if (!Array.isArray(ring) || ring.length < 4) {
          return false;
        }

        var x = Number(latlng.lng);
        var y = Number(latlng.lat);
        var inside = false;

        for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
          var xi = Number(ring[i][0]);
          var yi = Number(ring[i][1]);
          var xj = Number(ring[j][0]);
          var yj = Number(ring[j][1]);

          var intersects = ((yi > y) !== (yj > y)) &&
            (x < ((xj - xi) * (y - yi)) / ((yj - yi) || 1e-12) + xi);
          if (intersects) {
            inside = !inside;
          }
        }

        return inside;
      }

      function toCapitalWord(value) {
        var text = String(value || '');
        if (!text) {
          return '-';
        }
        return text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();
      }

      function escapeHtml(value) {
        return String(value == null ? '' : value).replace(/[&<>"']/g, function(char) {
          return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' })[char];
        });
      }

      var boundaryLayer = L.layerGroup();
      var floodHazardLayer = L.layerGroup();
      var hardwareClimateLayer = L.layerGroup();
      var areaLayer = L.layerGroup();
      var userLayer = L.layerGroup();
      var routeLayer = L.layerGroup();
      var hardwareClimateByBarangay = {};
      var rainImpactLoading = false;
      var hardwareClimateGeoJson = null;

      var cityWindSpeedKph=8,cityWindDirectionDegrees=225;
      var windCanvas = null;
      var windCtx = null;
      var windAnimationFrame = null;
      var windParticles=[],weatherFrameTick=0;
      var rainCanvas = null;
      var rainCtx = null;
      var rainAmountMm = 0;
      var windBackgroundCanvas = null;

      var rainColorStops = [
        { value: 0, color: [62, 62, 62, 0] },
        { value: 0.2, color: [75, 86, 190, 105] },
        { value: 2, color: [44, 105, 229, 175] },
        { value: 10, color: [16, 198, 244, 210] },
        { value: 25, color: [41, 238, 143, 225] },
        { value: 55, color: [175, 247, 56, 228] },
        { value: 100, color: [255, 214, 42, 232] },
        { value: 180, color: [255, 117, 20, 238] },
        { value: 300, color: [196, 25, 12, 242] },
      ];
      var temperatureColorStops = [
        { value: 16, color: [49, 54, 149, 220] }, { value: 22, color: [69, 117, 180, 224] },
        { value: 26, color: [116, 173, 209, 228] }, { value: 30, color: [254, 224, 144, 232] },
        { value: 34, color: [244, 109, 67, 236] }, { value: 40, color: [165, 0, 38, 242] },
      ];
      var humidityColorStops = [
        { value: 0, color: [120, 53, 15, 218] }, { value: 30, color: [245, 158, 11, 224] },
        { value: 50, color: [250, 204, 21, 226] }, { value: 70, color: [34, 211, 238, 232] },
        { value: 85, color: [37, 99, 235, 236] }, { value: 100, color: [49, 46, 129, 242] },
      ];

      function interpolateColorStops(value, stops) {
        var amount = Number(value);
        if (!Number.isFinite(amount)) return [0, 0, 0, 0];
        if (amount <= stops[0].value) return stops[0].color.slice();
        for (var i = 1; i < stops.length; i += 1) {
          var left = stops[i - 1], right = stops[i];
          if (amount <= right.value) {
            var mix = (amount - left.value) / Math.max(0.0001, right.value - left.value);
            return left.color.map(function(channel, index) { return Math.round(channel + (right.color[index] - channel) * Math.max(0, Math.min(1, mix))); });
          }
        }
        return stops[stops.length - 1].color.slice();
      }

      function scalarColor(value) {
        var metric = activeScalarMetric();
        if (metric !== 'rain' && !Number.isFinite(Number(value))) return [0, 0, 0, 0];
        if (metric === 'temperature') return interpolateColorStops(value, temperatureColorStops);
        if (metric === 'humidity') return interpolateColorStops(value, humidityColorStops);
        return interpolateRainColor(value);
      }

      function pointScalarValue(point) {
        return Math.max(0, Number(point && point.rainAmountMm) || 0);
      }

      function interpolateRainColor(value) {
        var amount = Math.max(0, Number(value) || 0);
        for (var i = 1; i < rainColorStops.length; i += 1) {
          var left = rainColorStops[i - 1];
          var right = rainColorStops[i];
          if (amount <= right.value) {
            var mix = (amount - left.value) / Math.max(0.0001, right.value - left.value);
            return left.color.map(function(channel, index) {
              return Math.round(channel + (right.color[index] - channel) * Math.max(0, Math.min(1, mix)));
            });
          }
        }
        return rainColorStops[rainColorStops.length - 1].color.slice();
      }

      function activeForecastFrame() {
        return weatherTimelineData && weatherTimelineData.frames ? weatherTimelineData.frames[weatherTimeframe] : null;
      }

      function rainAmountAt(lat, lon) {
        var frame = activeForecastFrame();
        if (!frame || !Array.isArray(frame.points) || frame.points.length === 0) return rainAmountMm;
        var bounds = frame.bounds || {};
        var rows = Math.max(2, Number(frame.rows) || 2);
        var cols = Math.max(2, Number(frame.cols) || 2);
        var latSpan = Math.max(0.000001, Number(bounds.latMax) - Number(bounds.latMin));
        var lonSpan = Math.max(0.000001, Number(bounds.lonMax) - Number(bounds.lonMin));
        var rowFloat = Math.max(0, Math.min(rows - 1, ((Number(bounds.latMax) - lat) / latSpan) * (rows - 1)));
        var colFloat = Math.max(0, Math.min(cols - 1, ((lon - Number(bounds.lonMin)) / lonSpan) * (cols - 1)));
        var row0 = Math.floor(rowFloat), row1 = Math.min(rows - 1, row0 + 1);
        var col0 = Math.floor(colFloat), col1 = Math.min(cols - 1, col0 + 1);
        var rowMix = rowFloat - row0, colMix = colFloat - col0;
        function at(row, col) { return pointScalarValue(frame.points[row * cols + col]); }
        var top = at(row0, col0) + (at(row0, col1) - at(row0, col0)) * colMix;
        var bottom = at(row1, col0) + (at(row1, col1) - at(row1, col0)) * colMix;
        return top + (bottom - top) * rowMix;
      }

      function renderRainAccumulationSurface() {
        if (!rainCtx || !rainCanvas) return;
        rainCtx.clearRect(0, 0, rainCanvas.width, rainCanvas.height);
        if (!Boolean(visibility.rainOverlay)) return;
        var scale = 4;
        var width = Math.max(1, Math.ceil(rainCanvas.width / scale));
        var height = Math.max(1, Math.ceil(rainCanvas.height / scale));
        var fieldCanvas = document.createElement('canvas');
        fieldCanvas.width = width; fieldCanvas.height = height;
        var fieldCtx = fieldCanvas.getContext('2d');
        if (!fieldCtx) return;
        var pixels = fieldCtx.createImageData(width, height);
        for (var y = 0; y < height; y += 1) {
          for (var x = 0; x < width; x += 1) {
            var latlng = map.containerPointToLatLng([x * scale, y * scale]);
            var color = scalarColor(rainAmountAt(latlng.lat, latlng.lng));
            var offset = (y * width + x) * 4;
            pixels.data[offset] = color[0]; pixels.data[offset + 1] = color[1]; pixels.data[offset + 2] = color[2]; pixels.data[offset + 3] = color[3];
          }
        }
        fieldCtx.putImageData(pixels, 0, 0);
        rainCtx.save();
        clipCanvasToCalamba(rainCtx);
        rainCtx.imageSmoothingEnabled = true;
        rainCtx.filter = 'blur(3px) saturate(1.12)';
        rainCtx.drawImage(fieldCanvas, 0, 0, rainCanvas.width, rainCanvas.height);
        rainCtx.filter = 'none';
        rainCtx.restore();
      }

      function ensureWindCanvas() {
        if (windCanvas) return;
        var pane = map.getPanes && map.getPanes().overlayPane;
        if (!pane) return;
        windCanvas = document.createElement('canvas');
        windCanvas.className = 'map-wind-canvas';
        pane.appendChild(windCanvas);
        windCtx = windCanvas.getContext('2d');
        refreshWindCanvasSize();
      }

      function refreshWindCanvasSize() {
        if (!windCanvas) return;
        var size = map.getSize();
        windCanvas.width = Math.max(1, Number(size.x) || 1);
        windCanvas.height = Math.max(1, Number(size.y) || 1);
        L.DomUtil.setPosition(windCanvas, map.containerPointToLayerPoint([0, 0]));
        renderWindBackground();
        seedWindParticles();
      }

      function seedWindParticles() {
        if (!windCanvas) return;
        var count = Math.round(110 + Math.min(230, Math.max(0, cityWindSpeedKph) * 3));
        windParticles = [];
        for (var i = 0; i < count; i += 1) {
          windParticles.push({ x: Math.random() * windCanvas.width, y: Math.random() * windCanvas.height, age: Math.random() * 140, life: 65 + Math.random() * 120, length: 7 + Math.random() * 18, alpha: .16 + Math.random() * .42, phase: Math.random() * Math.PI * 2 });
        }
      }

      function updateForecastTimebar(){
        if(!forecastTimebar)return;
        forecastTimebar.style.display=Boolean(data.showForecastTimeline)&&(Boolean(visibility.windOverlay)||Boolean(visibility.rainOverlay))?'block':'none';
        var frame=activeForecastFrame();
        var range=forecastTimebar.querySelector('.forecast-time-range');
        if(range)range.value=String(Number(String(weatherTimeframe).slice(5))||0);
        forecastTimebar.querySelectorAll('.forecast-time-label').forEach(function(label){var dayOffset=Number(label.dataset.dayOffset||0);var dayFrame=weatherTimelineData&&weatherTimelineData.frames?weatherTimelineData.frames['hour_'+(dayOffset*24)]:null;label.innerHTML=dayFrame?String(dayFrame.label)+'<span class="forecast-time-date">'+String(dayFrame.dateLabel)+'</span>':'Day '+(dayOffset+1);});
        var summary=forecastTimebar.querySelector('.forecast-time-summary');
        if(summary)summary.textContent=!frame?'Loading Open-Meteo forecast...':Boolean(visibility.rainOverlay)?String(frame.label)+' '+String(frame.dateLabel||'')+' '+String(frame.hourLabel||'')+' - Rain is possible; estimate '+Number(frame.averageRainAmountMm||0).toFixed(1)+' mm':String(frame.label)+' '+String(frame.dateLabel||'')+' '+String(frame.hourLabel||'')+' - Wind forecast estimate '+Number(frame.averageSpeedKph||0).toFixed(0)+' km/h';
      }
      function applyWeatherTimeframe(key){var frame=weatherTimelineData&&weatherTimelineData.frames?weatherTimelineData.frames[key]:null;if(!frame)return;weatherTimeframe=key;var point=frame.points&&frame.points[0];if(point){rainAmountMm=Number(point.rainAmountMm)||0;cityWindSpeedKph=Number(point.speedKph)||0;cityWindDirectionDegrees=Number(point.directionDegrees)||225;seedWindParticles();}updateForecastTimebar();updateRainEffectVisibility();updateWindEffectVisibility();}
      function ensureForecastTimebar(){
        if(forecastTimebar)return;
        forecastTimebar=document.createElement('div');forecastTimebar.className='forecast-timebar';
        var track=document.createElement('div');track.className='forecast-time-track';
        var labels=document.createElement('div');labels.className='forecast-time-labels';
        for(var dayOffset=0;dayOffset<7;dayOffset+=1){var label=document.createElement('div');label.className='forecast-time-label';label.dataset.dayOffset=String(dayOffset);labels.appendChild(label);}
        var range=document.createElement('input');range.type='range';range.className='forecast-time-range';range.min='0';range.max='167';range.step='1';range.value='0';range.addEventListener('input',function(event){event.stopPropagation();applyWeatherTimeframe('hour_'+event.target.value);});
        track.appendChild(labels);track.appendChild(range);forecastTimebar.appendChild(track);var summary=document.createElement('div');summary.className='forecast-time-summary';forecastTimebar.appendChild(summary);var disclaimer=document.createElement('div');disclaimer.className='forecast-disclaimer';disclaimer.textContent='Open-Meteo estimate. Check PAGASA for official advisories and warnings.';forecastTimebar.appendChild(disclaimer);map.getContainer().appendChild(forecastTimebar);updateForecastTimebar();
      }
      function loadWeatherTimeline(){
        if(!data.windDataUrl||weatherTimelineData||weatherTimelineLoading)return;
        weatherTimelineLoading=true;
        fetch(data.windDataUrl).then(function(response){return response.ok?response.json():null;}).then(function(weather){if(!weather||!weather.frames)return;weatherTimelineData=weather;ensureForecastTimebar();applyWeatherTimeframe('hour_0');}).catch(function(){}).finally(function(){weatherTimelineLoading=false;});
      }

      function ensureRainCanvas(){
        if(rainCanvas)return;
        var pane=map.getPanes&&map.getPanes().overlayPane;
        if(!pane)return;
        rainCanvas=document.createElement('canvas');rainCanvas.className='map-rain-canvas';pane.appendChild(rainCanvas);rainCtx=rainCanvas.getContext('2d');refreshRainCanvasSize();
      }
      function refreshRainCanvasSize(){if(!rainCanvas)return;var size=map.getSize();rainCanvas.width=Math.max(1,Number(size.x)||1);rainCanvas.height=Math.max(1,Number(size.y)||1);L.DomUtil.setPosition(rainCanvas,map.containerPointToLayerPoint([0,0]));renderRainAccumulationSurface();}
      function renderHardwareClimateLayer(){
        hardwareClimateLayer.clearLayers();
        if(!Boolean(visibility.temperatureOverlay)&&!Boolean(visibility.humidityOverlay))return;
        if(!hardwareClimateGeoJson||!Array.isArray(hardwareClimateGeoJson.features))return;
        var metric=Boolean(visibility.temperatureOverlay)?'temperature':'humidity';
        var features=hardwareClimateGeoJson.features.filter(function(feature){var props=feature&&feature.properties?feature.properties:{};var key=normalizeHardwareBarangayName(props.barangay_name||props.barangayName||props.name);var reading=hardwareClimateByBarangay[key];var value=metric==='temperature'?reading&&reading.temperatureCelsius:reading&&reading.humidityPercentage;return value!=null&&Number.isFinite(Number(value));});
        L.geoJSON({type:'FeatureCollection',features:features},{interactive:false,style:function(feature){var props=feature&&feature.properties?feature.properties:{};var key=normalizeHardwareBarangayName(props.barangay_name||props.barangayName||props.name);var reading=hardwareClimateByBarangay[key]||{};var value=metric==='temperature'?reading.temperatureCelsius:reading.humidityPercentage;var color=scalarColor(Number(value));return{color:'transparent',weight:0,fill:true,fillColor:'rgb('+color[0]+','+color[1]+','+color[2]+')',fillOpacity:.58};},onEachFeature:function(_feature,layer){if(typeof layer.bringToBack==='function')layer.bringToBack();}}).addTo(hardwareClimateLayer);
      }
      function updateRainEffectVisibility(){var enabled=Boolean(visibility.rainOverlay);if(enabled)ensureRainCanvas();if(!rainCanvas)return;rainCanvas.style.display=enabled?'block':'none';if(!enabled){if(rainCtx)rainCtx.clearRect(0,0,rainCanvas.width,rainCanvas.height);return;}renderRainAccumulationSurface();}
      function loadRainImpact(){
        if(!data.rainImpactUrl||rainImpactLoading||hardwareClimateGeoJson)return;
        rainImpactLoading=true;
        fetch(data.rainImpactUrl).then(function(response){return response.ok?response.json():null;}).then(function(payload){var weather=payload&&payload.cityWeather?payload.cityWeather:{};var amount=Number(weather.rainIntensityMmPerHour);if(Number.isFinite(amount)&&!weatherTimelineData)rainAmountMm=amount;hardwareClimateByBarangay={};(Array.isArray(payload&&payload.barangayImpacts)?payload.barangayImpacts:[]).forEach(function(item){var key=normalizeHardwareBarangayName(item&&item.barangayName);if(key)hardwareClimateByBarangay[key]={temperatureCelsius:item.temperatureCelsius,humidityPercentage:item.humidityPercentage};});hardwareClimateGeoJson=payload&&payload.barangayOverlay&&Array.isArray(payload.barangayOverlay.features)?payload.barangayOverlay:null;renderHardwareClimateLayer();updateRainEffectVisibility();}).catch(function(){}).finally(function(){rainImpactLoading=false;});
      }
      var windColorStops = [
        { value: 0, color: [82, 111, 208, 218] }, { value: 5, color: [45, 174, 224, 224] },
        { value: 10, color: [41, 210, 135, 228] }, { value: 20, color: [155, 209, 79, 232] },
        { value: 30, color: [239, 164, 71, 236] }, { value: 40, color: [211, 72, 145, 240] },
        { value: 60, color: [139, 73, 181, 242] },
      ];

      function interpolateWindColor(value) {
        var speed = Math.max(0, Number(value) || 0);
        for (var i = 1; i < windColorStops.length; i += 1) {
          var left = windColorStops[i - 1], right = windColorStops[i];
          if (speed <= right.value) {
            var mix = (speed - left.value) / Math.max(0.0001, right.value - left.value);
            return left.color.map(function(channel, index) { return Math.round(channel + (right.color[index] - channel) * Math.max(0, Math.min(1, mix))); });
          }
        }
        return windColorStops[windColorStops.length - 1].color.slice();
      }

      function windVectorAt(lat, lon) {
        var frame = activeForecastFrame();
        if (!frame || !Array.isArray(frame.points) || frame.points.length === 0) return null;
        var bounds = frame.bounds || {}, rows = Math.max(2, Number(frame.rows) || 2), cols = Math.max(2, Number(frame.cols) || 2);
        var latSpan = Math.max(0.000001, Number(bounds.latMax) - Number(bounds.latMin));
        var lonSpan = Math.max(0.000001, Number(bounds.lonMax) - Number(bounds.lonMin));
        var rowFloat = Math.max(0, Math.min(rows - 1, ((Number(bounds.latMax) - lat) / latSpan) * (rows - 1)));
        var colFloat = Math.max(0, Math.min(cols - 1, ((lon - Number(bounds.lonMin)) / lonSpan) * (cols - 1)));
        var row0 = Math.floor(rowFloat), row1 = Math.min(rows - 1, row0 + 1), col0 = Math.floor(colFloat), col1 = Math.min(cols - 1, Math.floor(colFloat) + 1);
        var rowMix = rowFloat - row0, colMix = colFloat - col0;
        function at(row, col) { return frame.points[row * cols + col] || { u: 0, v: 0 }; }
        var topLeft = at(row0, col0), topRight = at(row0, col1), bottomLeft = at(row1, col0), bottomRight = at(row1, col1);
        var topU = Number(topLeft.u) + (Number(topRight.u) - Number(topLeft.u)) * colMix;
        var topV = Number(topLeft.v) + (Number(topRight.v) - Number(topLeft.v)) * colMix;
        var bottomU = Number(bottomLeft.u) + (Number(bottomRight.u) - Number(bottomLeft.u)) * colMix;
        var bottomV = Number(bottomLeft.v) + (Number(bottomRight.v) - Number(bottomLeft.v)) * colMix;
        var u = topU + (bottomU - topU) * rowMix, v = topV + (bottomV - topV) * rowMix;
        return { u: u, v: v, speedKph: Math.sqrt(u * u + v * v) * 3.6 };
      }

      function clipCanvasToCalamba(context) {
        var ring = data.boundaryGeoJson && data.boundaryGeoJson.features && data.boundaryGeoJson.features[0] && data.boundaryGeoJson.features[0].geometry && data.boundaryGeoJson.features[0].geometry.coordinates ? data.boundaryGeoJson.features[0].geometry.coordinates[0] : null;
        if (!Array.isArray(ring) || ring.length < 4) return false;
        context.beginPath();
        ring.forEach(function(coord, index) { var point = map.latLngToContainerPoint([Number(coord[1]), Number(coord[0])]); if (index === 0) context.moveTo(point.x, point.y); else context.lineTo(point.x, point.y); });
        context.closePath(); context.clip(); return true;
      }

      function renderWindBackground() {
        if (!windCanvas || !windCtx || !activeForecastFrame()) return;
        var scale = 4, width = Math.max(1, Math.ceil(windCanvas.width / scale)), height = Math.max(1, Math.ceil(windCanvas.height / scale));
        windBackgroundCanvas = document.createElement('canvas'); windBackgroundCanvas.width = windCanvas.width; windBackgroundCanvas.height = windCanvas.height;
        var lowCanvas = document.createElement('canvas'); lowCanvas.width = width; lowCanvas.height = height;
        var lowCtx = lowCanvas.getContext('2d'), backgroundCtx = windBackgroundCanvas.getContext('2d'); if (!lowCtx || !backgroundCtx) return;
        var pixels = lowCtx.createImageData(width, height);
        for (var y = 0; y < height; y += 1) for (var x = 0; x < width; x += 1) {
          var latlng = map.containerPointToLatLng([x * scale, y * scale]), vector = windVectorAt(latlng.lat, latlng.lng) || { speedKph: 0 }, color = interpolateWindColor(vector.speedKph), offset = (y * width + x) * 4;
          pixels.data[offset] = color[0]; pixels.data[offset + 1] = color[1]; pixels.data[offset + 2] = color[2]; pixels.data[offset + 3] = color[3];
        }
        lowCtx.putImageData(pixels, 0, 0); backgroundCtx.save(); clipCanvasToCalamba(backgroundCtx); backgroundCtx.imageSmoothingEnabled = true; backgroundCtx.drawImage(lowCanvas, 0, 0, windCanvas.width, windCanvas.height); backgroundCtx.restore();
      }

      function animateWindCanvas() {
        if (!windCtx || !windCanvas || !Boolean(visibility.windOverlay) || !activeForecastFrame()) { windAnimationFrame = null; return; }
        windCtx.clearRect(0, 0, windCanvas.width, windCanvas.height);
        if (windBackgroundCanvas) windCtx.drawImage(windBackgroundCanvas, 0, 0);
        windCtx.save();
        clipCanvasToCalamba(windCtx);
        weatherFrameTick += 1;
        for (var w=0; w<windParticles.length; w+=1) {
          var particle=windParticles[w], latlng=map.containerPointToLatLng([particle.x,particle.y]), vector=windVectorAt(latlng.lat,latlng.lng);
          if (!vector || !isWithinCalambaBoundary(latlng) || particle.age >= particle.life) { particle.x=Math.random()*windCanvas.width; particle.y=Math.random()*windCanvas.height; particle.age=0; continue; }
          var motionScale=.42+Math.min(1.5,vector.speedKph/28), vx=vector.u*motionScale, vy=-vector.v*motionScale, tailScale=6+Math.min(9,vector.speedKph/2.8), ageFade=Math.min(1,particle.age/8)*Math.min(1,(particle.life-particle.age)/12);
          windCtx.strokeStyle='rgba(255,255,255,'+(.52+ageFade*.42)+')'; windCtx.lineWidth=vector.speedKph>=35?1.7:1.25; windCtx.beginPath(); windCtx.moveTo(particle.x-vx*tailScale,particle.y-vy*tailScale); windCtx.lineTo(particle.x,particle.y); windCtx.stroke(); particle.x+=vx; particle.y+=vy; particle.age+=1;
        }
        windCtx.restore();
        windAnimationFrame = requestAnimationFrame(animateWindCanvas);
      }

      function updateWindEffectVisibility() {
        var enabled=Boolean(visibility.windOverlay);
        if (enabled) ensureWindCanvas();
        if (!windCanvas) return;
        windCanvas.style.display=enabled?'block':'none';
        if (!enabled) { if (windCtx) windCtx.clearRect(0,0,windCanvas.width,windCanvas.height); if (windAnimationFrame) { cancelAnimationFrame(windAnimationFrame); windAnimationFrame=null; } return; }
        renderWindBackground();
        seedWindParticles();
        if (!windAnimationFrame) animateWindCanvas();
      }

      function refreshWeatherCanvases() {
        refreshWindCanvasSize();
        refreshRainCanvasSize();
      }
      map.on('resize', refreshWeatherCanvases);
      map.on('moveend zoomend', refreshWeatherCanvases);
      var shorelinePolyline = [
        [14.254, 121.217],
        [14.239, 121.218],
        [14.224, 121.219],
        [14.209, 121.218],
        [14.194, 121.215],
        [14.179, 121.212],
        [14.164, 121.208],
        [14.149, 121.204],
      ];
      var waterwaysState = {
        status: 'idle',
        lines: [],
      };

      function toMetersXY(lat, lon) {
        var refLat = 14.206021;
        var x = lon * 111320 * Math.cos(refLat * Math.PI / 180);
        var y = lat * 110540;
        return [x, y];
      }

      function distanceToSegmentMeters(point, a, b) {
        var p = toMetersXY(point[0], point[1]);
        var p1 = toMetersXY(a[0], a[1]);
        var p2 = toMetersXY(b[0], b[1]);

        var dx = p2[0] - p1[0];
        var dy = p2[1] - p1[1];
        if (dx === 0 && dy === 0) {
          var fx = p[0] - p1[0];
          var fy = p[1] - p1[1];
          return Math.sqrt(fx * fx + fy * fy);
        }

        var t = ((p[0] - p1[0]) * dx + (p[1] - p1[1]) * dy) / (dx * dx + dy * dy);
        if (t < 0) {
          t = 0;
        }
        if (t > 1) {
          t = 1;
        }

        var cx = p1[0] + t * dx;
        var cy = p1[1] + t * dy;
        var rx = p[0] - cx;
        var ry = p[1] - cy;
        return Math.sqrt(rx * rx + ry * ry);
      }

      function distanceToPolylineMeters(point, polyline) {
        if (!Array.isArray(polyline) || polyline.length < 2) {
          return Number.POSITIVE_INFINITY;
        }

        var best = Number.POSITIVE_INFINITY;
        for (var i = 1; i < polyline.length; i += 1) {
          var segmentDistance = distanceToSegmentMeters(point, polyline[i - 1], polyline[i]);
          if (segmentDistance < best) {
            best = segmentDistance;
          }
        }
        return best;
      }

      function inferTerrainBand(lat, lon) {
        if (lon <= 121.10 && lat <= 14.22) {
          return 'upland';
        }
        if (lon >= 121.16) {
          return 'lowland';
        }
        return 'midland';
      }

      function classifyRiskAt(latlng) {
        var point = [Number(latlng.lat), Number(latlng.lng)];
        var waterDistance = Number.POSITIVE_INFINITY;

        if (Array.isArray(waterwaysState.lines) && waterwaysState.lines.length > 0) {
          waterwaysState.lines.forEach(function(line) {
            var distance = distanceToPolylineMeters(point, line);
            if (distance < waterDistance) {
              waterDistance = distance;
            }
          });
        }

        var shorelineDistance = distanceToPolylineMeters(point, shorelinePolyline);
        var terrainBand = inferTerrainBand(point[0], point[1]);

        var risk = 'LOW';
        if (shorelineDistance <= 350 || waterDistance <= 100 || terrainBand === 'lowland') {
          risk = 'HIGH';
        } else if (waterDistance <= 300 || (shorelineDistance <= 700 && terrainBand !== 'upland') || terrainBand === 'midland') {
          risk = 'MODERATE';
        }

        if (terrainBand === 'upland' && waterDistance > 300 && shorelineDistance > 900) {
          risk = 'LOW';
        }

        return {
          risk: risk,
          waterDistance: Number.isFinite(waterDistance) ? Math.round(waterDistance) : null,
          shorelineDistance: Number.isFinite(shorelineDistance) ? Math.round(shorelineDistance) : null,
          terrainBand: terrainBand,
        };
      }

      function fetchWithTimeout(url, options, timeoutMs) {
        return new Promise(function(resolve, reject) {
          var settled = false;
          var timer = setTimeout(function() {
            if (!settled) {
              settled = true;
              reject(new Error('Timeout'));
            }
          }, timeoutMs);

          fetch(url, options)
            .then(function(response) {
              if (settled) {
                return;
              }
              settled = true;
              clearTimeout(timer);
              resolve(response);
            })
            .catch(function(error) {
              if (settled) {
                return;
              }
              settled = true;
              clearTimeout(timer);
              reject(error);
            });
        });
      }

      function parseOverpassLines(data) {
        var elements = Array.isArray(data && data.elements) ? data.elements : [];
        return elements
          .map(function(element) {
            if (!Array.isArray(element.geometry)) {
              return null;
            }

            var line = element.geometry
              .map(function(p) { return [Number(p.lat), Number(p.lon)]; })
              .filter(function(p) { return Number.isFinite(p[0]) && Number.isFinite(p[1]); });
            return line.length > 1 ? line : null;
          })
          .filter(Boolean);
      }

      function loadOsmWaterways() {
        if (waterwaysState.status === 'loading' || waterwaysState.status === 'ready') {
          return;
        }

        waterwaysState.status = 'loading';

        var query =
          '[out:json][timeout:20];' +
          '(' +
            'way["waterway"~"river|stream|canal|drain"](${CALAMBA_BOUNDS.latMin},${CALAMBA_BOUNDS.lonMin},${CALAMBA_BOUNDS.latMax},${CALAMBA_BOUNDS.lonMax});' +
          ');' +
          'out geom;';

        var endpoints = [
          'https://overpass-api.de/api/interpreter',
          'https://overpass.kumi.systems/api/interpreter',
          'https://overpass.openstreetmap.fr/api/interpreter',
        ];

        function tryEndpoint(index) {
          if (index >= endpoints.length) {
            waterwaysState.lines = [];
            waterwaysState.status = 'failed';
            return;
          }

          var endpoint = endpoints[index];
          fetchWithTimeout(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
            body: 'data=' + encodeURIComponent(query),
          }, 9000)
            .then(function(response) {
              if (!response.ok) {
                throw new Error('POST failed');
              }
              return response.json();
            })
            .then(function(data) {
              var lines = parseOverpassLines(data);
              if (lines.length === 0) {
                throw new Error('No waterways');
              }
              waterwaysState.lines = lines;
              waterwaysState.status = 'ready';
            })
            .catch(function() {
              fetchWithTimeout(endpoint + '?data=' + encodeURIComponent(query), {
                method: 'GET',
              }, 9000)
                .then(function(response) {
                  if (!response.ok) {
                    throw new Error('GET failed');
                  }
                  return response.json();
                })
                .then(function(data) {
                  var lines = parseOverpassLines(data);
                  if (lines.length === 0) {
                    throw new Error('No waterways');
                  }
                  waterwaysState.lines = lines;
                  waterwaysState.status = 'ready';
                })
                .catch(function() {
                  tryEndpoint(index + 1);
                });
            });
        }

        tryEndpoint(0);
      }

      function renderBoundary() {
        boundaryLayer.clearLayers();
        L.geoJSON(data.boundaryGeoJson, {
          style: function() {
            return {
              color: '#111111',
              weight: 3,
              fillOpacity: 0,
            };
          }
        }).addTo(boundaryLayer);
      }

      function onHardwareFloodLevelsUpdated() {
        if (barangayGeoJsonData) renderFloodHazardLayer(barangayGeoJsonData);
        renderLegendControl();
      }

      function renderFloodHazardLayer(geojsonData) {
        floodHazardLayer.clearLayers();
        if (!geojsonData) { return; }
        L.geoJSON(geojsonData, {
          style: function(feature) {
            var props = (feature && feature.properties) ? feature.properties : {};
            var name = props.barangay_name || props.barangayName || props.name || 'Barangay';
            var style = hardwareFloodBoundaryStyle(name, false);
            var geometryType = feature && feature.geometry ? feature.geometry.type : '';
            if (geometryType !== 'Polygon' && geometryType !== 'MultiPolygon') {
              style.fill = false;
              style.fillOpacity = 0;
            }
            if (Boolean(visibility.temperatureOverlay) || Boolean(visibility.humidityOverlay)) {
              style.fill = false;
              style.fillOpacity = 0;
            }
            return style;
          },
          interactive: true,
          onEachFeature: function(feature, layer) {
            var props = (feature && feature.properties) ? feature.properties : {};
            var name = props.barangay_name || props.barangayName || props.name || 'Barangay';
            layer.bindPopup(hardwareFloodPopupHtml(name));
          }
        }).addTo(floodHazardLayer);
      }

      // Fetch barangay boundaries with flood risk from the backend (same source as admin map)
      var barangayGeoJsonData = null;
      function loadBarangayFloodLayer() {
        if (barangayGeoJsonData) {
          renderFloodHazardLayer(barangayGeoJsonData);
          return;
        }
        fetch(data.floodHazardUrl)
          .then(function(r) { return r.ok ? r.json() : null; })
          .then(function(d) {
            if (d) {
              barangayGeoJsonData = d;
              renderFloodHazardLayer(d);
            }
          })
          .catch(function() {});
      }

      function setLayerVisible(layer, visible) {
        if (visible) {
          if (!map.hasLayer(layer)) {
            map.addLayer(layer);
          }
          return;
        }

        if (map.hasLayer(layer)) {
          map.removeLayer(layer);
        }
      }

      function applyLayerVisibility() {
        var weatherLayerVisible = Boolean(
          visibility.rainOverlay || visibility.temperatureOverlay || visibility.humidityOverlay || visibility.windOverlay
        );
        setLayerVisible(boundaryLayer, false);
        setLayerVisible(areaLayer, Boolean(visibility.evacuationAreas));
        setLayerVisible(userLayer, Boolean(visibility.userMarker));
        setLayerVisible(routeLayer, Boolean(visibility.route));
        setLayerVisible(floodHazardLayer, Boolean(visibility.floodHazard) && !weatherLayerVisible);
        if (barangayGeoJsonData) renderFloodHazardLayer(barangayGeoJsonData);
        setLayerVisible(hardwareClimateLayer, Boolean(visibility.temperatureOverlay) || Boolean(visibility.humidityOverlay));
        renderHardwareClimateLayer();
        updateRainEffectVisibility();
        updateWindEffectVisibility();
        applyIronMapTint();
        renderLegendControl();
      }

      var layerControl = null;
      var populationDensityAvailable = false;
      var thematicLayerKeys = ['populationDensity', 'floodHazard', 'rainOverlay', 'temperatureOverlay', 'humidityOverlay', 'windOverlay'];

      function refreshLayerControlItem(key) {
        var item = document.querySelector('.layer-icon-item[data-key="' + key + '"]');
        if (!item) return;
        var active = Boolean(visibility[key]);
        item.classList.toggle('layer-icon-on', active);
        item.setAttribute('aria-pressed', active ? 'true' : 'false');
      }

      function renderLayerControl() {
        if (layerControl) map.removeControl(layerControl);
        layerControl = L.control({ position: 'topright' });
        layerControl.onAdd = function() {
          var wrap = L.DomUtil.create('div', 'layer-control');
          var button = L.DomUtil.create('button', 'layer-control-button', wrap);
          button.type = 'button';
          button.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg><span>Layers</span>';
          var panel = L.DomUtil.create('div', 'layer-control-panel', wrap);
          if (!data.showForecastTimeline) panel.classList.add('scrollable');
          var title = L.DomUtil.create('div', 'layer-control-title', panel);
          title.textContent = 'Map Layers';
          var grid = L.DomUtil.create('div', 'layer-icon-grid', panel);
          var definitions = [
            { key: 'floodHazard', label: data.residentFriendlyLabels ? 'Flood Risk Areas' : 'Flood Hazard', icon: '<svg class="layer-icon-svg" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" stroke-width="1.8" stroke-linecap="round"><path d="M2 15c3 0 3-3 6-3s3 3 6 3 3-3 6-3 3 3 4 3"/><path d="M2 20c3 0 3-3 6-3s3 3 6 3 3-3 6-3 3 3 4 3"/><path d="M5 10l4-5 3 3 3-4 4 6"/></svg>' },
            { key: 'evacuationAreas', label: data.residentFriendlyLabels ? 'Evacuation Centers' : 'Evacuation Areas', icon: '<svg class="layer-icon-svg" viewBox="0 0 24 24" fill="none" stroke="#10d9a0" stroke-width="1.8"><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0z"/><circle cx="12" cy="10" r="2.5"/></svg>' },
            { key: 'userMarker', label: 'Your Location', icon: '<svg class="layer-icon-svg" viewBox="0 0 24 24" fill="none" stroke="#fb7185" stroke-width="1.8"><circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="8"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>' },
            { key: 'route', label: data.residentFriendlyLabels ? 'Route to Evacuation Center' : 'Rescue Route', icon: '<svg class="layer-icon-svg" viewBox="0 0 24 24" fill="none" stroke="#4ade80" stroke-width="1.8"><path d="M5 17h14l-1-5-2-3H8l-2 3-1 5z"/><circle cx="8" cy="17" r="2"/><circle cx="16" cy="17" r="2"/><path d="M9 9V6h6"/></svg>' },
            { key: 'rainOverlay', label: 'Rain Forecast', icon: '<svg class="layer-icon-svg" viewBox="0 0 24 24" fill="none" stroke="#c084fc" stroke-width="1.8"><path d="M7 18h11a4 4 0 0 0 .5-8 7 7 0 0 0-13-1.5A5 5 0 0 0 7 18z"/></svg>' },
            { key: 'temperatureOverlay', label: 'Temperature Estimate', icon: '<svg class="layer-icon-svg" viewBox="0 0 24 24" fill="none" stroke="#fb7185" stroke-width="1.8"><path d="M10 14.8V5a2 2 0 1 1 4 0v9.8a4 4 0 1 1-4 0z"/><path d="M12 11v6"/></svg>' },
            { key: 'humidityOverlay', label: 'Humidity Estimate', icon: '<svg class="layer-icon-svg" viewBox="0 0 24 24" fill="none" stroke="#38bdf8" stroke-width="1.8"><path d="M12 2.5S5.5 9.5 5.5 15a6.5 6.5 0 0 0 13 0C18.5 9.5 12 2.5 12 2.5z"/></svg>' },
            { key: 'windOverlay', label: 'Wind Forecast', icon: '<svg class="layer-icon-svg" viewBox="0 0 24 24" fill="none" stroke="#facc15" stroke-width="1.8" stroke-linecap="round"><path d="M3 8h11a3 3 0 1 0-3-3"/><path d="M3 12h16a3 3 0 1 1-3 3"/><path d="M3 16h8"/></svg>' },
          ];
          if (populationDensityAvailable) {
            definitions.unshift({ key: 'populationDensity', label: data.residentFriendlyLabels ? 'Population by Area' : 'Population Density', icon: '<svg class="layer-icon-svg" viewBox="0 0 24 24" fill="none" stroke="#94a3b8" stroke-width="1.8"><rect x="4" y="4" width="5" height="5" rx="1"/><rect x="15" y="4" width="5" height="5" rx="1"/><rect x="4" y="15" width="5" height="5" rx="1"/><rect x="15" y="15" width="5" height="5" rx="1"/><path d="M9 6.5h6M6.5 9v6M17.5 9v6M9 17.5h6" stroke-dasharray="2 2"/></svg>' });
          }
          function refreshLayerTiles() {
            grid.querySelectorAll('.layer-icon-item').forEach(function(item) {
              item.classList.toggle('layer-icon-on', Boolean(visibility[item.dataset.key]));
              item.setAttribute('aria-pressed', Boolean(visibility[item.dataset.key]) ? 'true' : 'false');
            });
          }
          definitions.forEach(function(definition) {
            var item = L.DomUtil.create('button', 'layer-icon-item' + (visibility[definition.key] ? ' layer-icon-on' : ''), grid);
            item.type = 'button';
            item.dataset.key = definition.key;
            item.setAttribute('aria-pressed', Boolean(visibility[definition.key]) ? 'true' : 'false');
            item.innerHTML = definition.icon + '<span class="layer-icon-label">' + definition.label + '</span>';
            item.addEventListener('click', function() {
              var key = definition.key;
              if (thematicLayerKeys.indexOf(key) !== -1) {
                var nextThematicState = !Boolean(visibility[key]);
                thematicLayerKeys.forEach(function(thematicKey) {
                  visibility[thematicKey] = thematicKey === key ? nextThematicState : false;
                });
                if (window.cdrrmdPopulationDensityLayer) {
                  window.cdrrmdPopulationDensityLayer.setVisible(key === 'populationDensity' && nextThematicState);
                }
              } else {
                visibility[key] = !Boolean(visibility[key]);
              }
              normalizeDataLayerVisibility();
              if (Boolean(visibility.rainOverlay)) { loadWeatherTimeline(); loadRainImpact(); }
              if (Boolean(visibility.windOverlay)) loadWeatherTimeline();
              if (Boolean(visibility.temperatureOverlay) || Boolean(visibility.humidityOverlay)) loadRainImpact();
              refreshLayerTiles();
              applyLayerVisibility();
              updateForecastTimebar();
              var message = JSON.stringify({ type: 'layer-visibility', visibility: visibility });
              if (window.ReactNativeWebView) {
                window.ReactNativeWebView.postMessage(message);
              } else if (window.parent !== window) {
                window.parent.postMessage(message, '*');
              }
            });
          });
          button.addEventListener('click', function(event) {
            event.preventDefault();
            event.stopPropagation();
            panel.classList.toggle('open');
          });
          L.DomEvent.disableClickPropagation(wrap);
          return wrap;
        };
        layerControl.addTo(map);
      }

      window.addEventListener('cdrrmd:population-density-ready', function(event) {
        populationDensityAvailable = Boolean(event && event.detail && event.detail.enabled);
        if (!populationDensityAvailable) visibility.populationDensity = false;
        renderLayerControl();
      });

      window.addEventListener('cdrrmd:population-density-visibility', function(event) {
        visibility.populationDensity = Boolean(event && event.detail && event.detail.visible);
        renderLegendControl();
      });

      var userPinIcon = L.divIcon({
        className: '',
        html: '<div style="align-items:center;background:#ef4444;border:3px solid #fff;border-radius:999px;box-shadow:0 2px 7px rgba(0,0,0,.35);display:flex;height:19px;justify-content:center;width:19px"><img alt="" src="https://unpkg.com/boxicons@2.1.4/svg/solid/bxs-user.svg" style="filter:brightness(0) invert(1);height:14px;width:14px" /></div>',
        iconSize: [25, 25],
        iconAnchor: [12, 12],
        popupAnchor: [0, -12]
      });
      var userMarker = L.marker([data.userLocation.latitude, data.userLocation.longitude], {
        icon: userPinIcon,
        zIndexOffset: 1000
      }).addTo(userLayer).bindPopup('Your location');

      var areaPinIcon = L.divIcon({
        className: '',
        html: '<div style="align-items:center;background:#e11d48;border:3px solid #fff;border-radius:999px;box-shadow:0 2px 6px rgba(0,0,0,.35);display:flex;height:20px;justify-content:center;width:20px"><img alt="" src="https://unpkg.com/boxicons@2.1.4/svg/solid/bxs-ambulance.svg" style="filter:brightness(0) invert(1);height:15px;width:15px" /></div>',
        iconSize: [26, 26],
        iconAnchor: [13, 13],
        popupAnchor: [0, -13]
      });

      var selectedAreaPinIcon = L.divIcon({
        className: '',
        html: '<div style="align-items:center;background:#14b8a6;border:3px solid #fff;border-radius:999px;box-shadow:0 2px 8px rgba(0,0,0,.45);display:flex;height:22px;justify-content:center;width:22px"><img alt="" src="https://unpkg.com/boxicons@2.1.4/svg/solid/bxs-ambulance.svg" style="filter:brightness(0) invert(1);height:16px;width:16px" /></div>',
        iconSize: [28, 28],
        iconAnchor: [14, 14],
        popupAnchor: [0, -14]
      });

      var selectedAreaMarker = null;

      function renderRescueData(nextData) {
        data = Object.assign({}, data, nextData || {});
        if (nextData && typeof nextData.routeVisible === 'boolean' && visibility.route !== nextData.routeVisible) {
          visibility.route = nextData.routeVisible;
          setLayerVisible(routeLayer, visibility.route);
          refreshLayerControlItem('route');
          renderLegendControl();
        }
        areaLayer.clearLayers();
        routeLayer.clearLayers();
        selectedAreaMarker = null;
        evacuationDetail.hidden = true;
        userMarker.setLatLng([data.userLocation.latitude, data.userLocation.longitude]);
        var fitBounds = L.latLngBounds([[data.userLocation.latitude, data.userLocation.longitude]]);

        if (!data.showAreas) {
          map.setView([data.userLocation.latitude, data.userLocation.longitude], 15);
          return;
        }

        data.allAreas.forEach(function(area){
          if (!inCalamba(Number(area.latitude), Number(area.longitude))) {
            return;
          }
          var isSelected = area.id === data.selectedAreaId;
          var marker = L.marker([area.latitude, area.longitude], {
            icon: isSelected ? selectedAreaPinIcon : areaPinIcon
          }).addTo(areaLayer);
          marker.on('click', function() {
            showEvacuationDetail(area, isSelected);
          });

          if (isSelected) {
            selectedAreaMarker = marker;
          }

          fitBounds.extend([area.latitude, area.longitude]);
        });

        var routePoints = Array.isArray(data.routeCoordinates)
          ? data.routeCoordinates
              .map(function(point) { return [Number(point.latitude), Number(point.longitude)]; })
              .filter(function(point) { return Number.isFinite(point[0]) && Number.isFinite(point[1]) && inCalamba(point[0], point[1]); })
          : [];

        if (routePoints.length > 1) {
          var routeLine = L.polyline(
            routePoints,
            {
              color: '#16a34a',
              weight: 5,
              opacity: 0.9,
            }
          ).addTo(routeLayer);
          setLayerVisible(routeLayer, Boolean(visibility.route));

          var routeBounds = routeLine.getBounds();
          if (routeBounds && routeBounds.isValid()) {
            map.fitBounds(routeBounds.pad(0.12), { maxZoom: 16 });
          } else if (fitBounds.isValid()) {
            map.fitBounds(fitBounds.pad(0.08), { maxZoom: 15 });
          }
        } else if (data.requestStarted && fitBounds.isValid()) {
          map.fitBounds(fitBounds.pad(0.08), { maxZoom: 15 });
        } else if (!data.requestStarted) {
          map.setView([data.userLocation.latitude, data.userLocation.longitude], 15);
        }
        if (selectedAreaMarker) {
          var selectedArea = data.allAreas.find(function(area) { return area.id === data.selectedAreaId; });
          if (selectedArea) showEvacuationDetail(selectedArea, true);
        }
        if (nextData && Number.isFinite(Number(nextData.renderRequestedAt)) && Array.isArray(data.routeCoordinates) && data.routeCoordinates.length > 1) {
          var renderRequestedAt = Number(nextData.renderRequestedAt);
          window.requestAnimationFrame(function() {
            var message = JSON.stringify({
              type: 'rescue-map-rendered',
              durationMs: Math.max(0, Date.now() - renderRequestedAt)
            });
            if (window.parent !== window) window.parent.postMessage(message, '*');
          });
        }
      }

      var lastRescueUpdatePayload = '';
      function receiveRescueUpdate(event) {
        var payload = event && event.data;
        if (typeof payload === 'string') {
          if (payload === lastRescueUpdatePayload) return;
          lastRescueUpdatePayload = payload;
          try { payload = JSON.parse(payload); } catch (_error) { return; }
        } else if (payload) {
          var serializedPayload = JSON.stringify(payload);
          if (serializedPayload === lastRescueUpdatePayload) return;
          lastRescueUpdatePayload = serializedPayload;
        }
        if (!payload || payload.type !== 'rescue-map-update') return;
        renderRescueData(payload.data);
      }
      document.addEventListener('message', receiveRescueUpdate);
      window.addEventListener('message', receiveRescueUpdate);
      renderRescueData(data);

      loadBarangayFloodLayer();
      ${buildPopulationDensityMapRuntimeScript('data.floodHazardUrl')}
      if (Boolean(visibility.floodHazard)) refreshHardwareFloodLevels();
      setInterval(function() {
        if (document.visibilityState === 'visible' && navigator.onLine !== false && Boolean(visibility.floodHazard)) refreshHardwareFloodLevels();
      }, 5000);
      window.setTimeout(loadOsmWaterways, 1200);
      renderBoundary();
      renderLayerControl();
      applyLayerVisibility();
      if (!selectedAreaMarker) {
        userMarker.openPopup();
      }
      window.setTimeout(function() {
        map.invalidateSize();
        refreshWeatherCanvases();
      }, 150);
    </script>
  </body>
</html>
`;
}

export default function RescueMapScreen({ testModeEnabled = false, floodAlertRescueRequest = null }: Props) {
  const { showNotice, noticeModal } = useNoticeModal();
  const navigation = useNavigation<any>();
  const isScreenFocused = useIsFocused();
  const [mapVisualReady, setMapVisualReady] = useState(false);
  const { isSmall, horizontalPadding, uiScale, height: viewportHeight, isWebDesktop } = useResponsiveLayout(MAX_MAP_CONTENT_WIDTH);
  const [userLocation, setUserLocation] = useState<Coordinate | null>(null);
  const [requestStarted, setRequestStarted] = useState(false);
  const [selectedAreaId, setSelectedAreaId] = useState<EvacuationArea['id'] | null>(null);
  const [proofImageUri, setProofImageUri] = useState<string | null>(null);
  const [proofImageBase64, setProofImageBase64] = useState<string | null>(null);
  const [routeCoordinates, setRouteCoordinates] = useState<Coordinate[]>([]);
  const [routeDistanceKm, setRouteDistanceKm] = useState<number | null>(null);
  const [routeEtaText, setRouteEtaText] = useState<string | null>(null);
  const [routeSource, setRouteSource] = useState<'osrm' | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [mapGestureActive, setMapGestureActive] = useState(false);
  const [routingRecommendation, setRoutingRecommendation] = useState(false);
  const [preliminaryArea, setPreliminaryArea] = useState<EvacuationArea | null>(null);
  const [rescueNotes, setRescueNotes] = useState('');
  const [peopleCount, setPeopleCount] = useState(1);
  const [floodAlertNotificationId, setFloodAlertNotificationId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [evacuationAreas, setEvacuationAreas] = useState<EvacuationArea[]>([]);
  const [rescueBarangay, setRescueBarangay] = useState('');
  const [profileBarangay, setProfileBarangay] = useState('');
  const [mapEvacuationAreas, setMapEvacuationAreas] = useState<EvacuationArea[]>([]);
  const [recentRescueRecords, setRecentRescueRecords] = useState<RescueRecord[]>([]);
  const layerVisibilityRef = useRef<UserMapLayerVisibility>({
    boundary: true,
    evacuationAreas: true,
    userMarker: true,
    route: false,
    floodHazard: true,
    rainOverlay: false,
    temperatureOverlay: false,
    humidityOverlay: false,
    windOverlay: false,
    populationDensity: false,
  });
  const [isMapFullscreen, setIsMapFullscreen] = useState(false);
  const recordSyncInFlightRef = useRef(false);
  const autoOpenedTrackerReportIdsRef = useRef(new Set<number>());
  const evacuationLoadsInFlightRef = useRef(new Map<string, Promise<EvacuationArea[]>>());
  const recommendationGenerationRef = useRef(0);
  const recommendationAbortRef = useRef<AbortController | null>(null);
  const appliedRoadPlanAreaIdRef = useRef<EvacuationArea['id'] | null>(null);
  const handledFloodAlertRequestRef = useRef<number | null>(null);
  const initialMapHtmlRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isScreenFocused) setIsMapFullscreen(false);
  }, [isScreenFocused]);

  useEffect(() => {
    if (!isScreenFocused) return undefined;
    const mapTask = InteractionManager.runAfterInteractions(() => setMapVisualReady(true));
    return () => {
      mapTask.cancel();
    };
  }, [isScreenFocused]);

  const loadEvacuationAreas = useCallback(async (
    updateMap = true,
    barangayName = '',
    signal?: AbortSignal,
    authoritative = false,
  ) => {
    const requestKey = `${barangayName.trim().toLowerCase()}|${authoritative ? 'authoritative' : 'cached'}`;
    const existingRequest = evacuationLoadsInFlightRef.current.get(requestKey);
    if (existingRequest) return existingRequest;
    const request = (async () => {
      try {
      const areasResult = await api.get('/content/evacuation-areas', {
        params: barangayName ? { barangay: barangayName } : undefined,
        headers: authoritative ? { 'Cache-Control': 'no-cache' } : undefined,
        signal,
      }).then((res) => res.data);
      if (!Array.isArray(areasResult) || areasResult.length === 0) {
        setEvacuationAreas((current) => keepIfEqual(current, []));
        if (updateMap) setMapEvacuationAreas((current) => keepIfEqual(current, []));
        return [];
      }

      const normalized: EvacuationArea[] = areasResult
        .map((item: any, index: number) => {
          const lat = Number(item?.latitude);
          const lon = Number(item?.longitude);
          if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
            return null;
          }

          const capacity = Math.max(0, Number(item?.capacity || 0));
          const evacuees = normalizeEvacueesValue(item);
          const reportedStatus = String(item?.evacuation_status || '').toLowerCase();
          const status: EvacuationArea['status'] = reportedStatus === 'full' || capacity <= 0 || evacuees >= capacity
            ? 'full'
            : 'available';

          return {
            id: String(item?.id ?? `db-${index + 1}`),
            name: String(item?.name || 'Evacuation Area'),
            barangay: String(item?.barangay || 'Calamba'),
            placeType: String(item?.place_type || item?.placeType || 'Evacuation Site'),
            locationText: String(
              item?.address ||
                `${String(item?.name || 'Evacuation Area')}, Barangay ${String(item?.barangay || 'Calamba')}, Calamba City, Laguna, Philippines`,
            ),
            capacity,
            evacuees,
            status,
            latitude: lat,
            longitude: lon,
          };
        })
        .filter((item: EvacuationArea | null): item is EvacuationArea => Boolean(item));

      if (normalized.length > 0) {
        setEvacuationAreas((current) => keepIfEqual(current, normalized));
        if (updateMap) setMapEvacuationAreas((current) => keepIfEqual(current, normalized));
        return normalized;
      }

      setEvacuationAreas((current) => keepIfEqual(current, []));
      if (updateMap) setMapEvacuationAreas((current) => keepIfEqual(current, []));
      return [];
      } catch {
        return [];
      }
    })();
    evacuationLoadsInFlightRef.current.set(requestKey, request);
    try {
      return await request;
    } finally {
      if (evacuationLoadsInFlightRef.current.get(requestKey) === request) {
        evacuationLoadsInFlightRef.current.delete(requestKey);
      }
    }
  }, []);

  const resolveRoutingBarangay = useCallback(async (location: Coordinate) => {
    if (testModeEnabled) {
      return api.post('/reports/routing-preview', {
        latitude: location.latitude,
        longitude: location.longitude,
        testModeEnabled: true,
      }).then((response) => String(response.data?.handlingBarangay || '').trim()).catch(() => '');
    }
    return assignAuthBarangayFromLocation(location.latitude, location.longitude)
      .then((response) => String(response.data?.barangayName || '').trim()).catch(() => '');
  }, [testModeEnabled]);

  const beginRescueRequest = useCallback(async (partySizeOverride?: number) => {
    if (!userLocation) {
      return;
    }

    // Alert-triggered requests always start as a one-person rescue. React state
    // updates are asynchronous, so use the explicit value throughout this
    // calculation instead of accidentally reusing a previous form value.
    const routingPartySize = Number.isInteger(partySizeOverride) && Number(partySizeOverride) > 0
      ? Number(partySizeOverride)
      : peopleCount;

    recommendationAbortRef.current?.abort();
    const controller = new AbortController();
    recommendationAbortRef.current = controller;
    const generation = recommendationGenerationRef.current + 1;
    recommendationGenerationRef.current = generation;
    const isCurrent = () => recommendationGenerationRef.current === generation && !controller.signal.aborted;

    const feedbackMarker = beginPerformanceStage('button-to-visual-feedback');
    setRequestStarted(true);
    setSelectedAreaId(null);
    setRouteCoordinates([]);
    setRouteDistanceKm(null);
    setRouteEtaText(null);
    setRouteSource(null);
    setPreliminaryArea(null);
    layerVisibilityRef.current = {
      ...layerVisibilityRef.current,
      evacuationAreas: true,
      userMarker: true,
      route: true,
    };
    setRoutingRecommendation(true);
    if (Platform.OS === 'web' && typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => endPerformanceStage(feedbackMarker));
    } else {
      endPerformanceStage(feedbackMarker);
    }
    const areasMarker = beginPerformanceStage('center-api-authoritative');
    const areasPromise = loadEvacuationAreas(false, '', controller.signal, true);
    const locationPromise = canReuseRescuePreviewLocation(userLocation)
      ? Promise.resolve({ ok: true as const, location: userLocation })
      : requireEmergencyRoutingLocation();

    const preliminaryMarker = beginPerformanceStage('preliminary-center-selection');
    const preliminary = rankEligibleEvacuationCenters(userLocation, evacuationAreas, profileBarangay, routingPartySize, 3);
    setPreliminaryArea(preliminary[0]?.area ?? null);
    endPerformanceStage(preliminaryMarker, { candidateCount: preliminary.length });

    const gpsMarker = beginPerformanceStage('authoritative-gps');
    const locationResult = await locationPromise;
    endPerformanceStage(gpsMarker, { success: locationResult.ok });
    if (!isCurrent()) return;
    if (!locationResult.ok) {
      controller.abort();
      setPreliminaryArea(null);
      setRoutingRecommendation(false);
      showNotice('Location unavailable', locationResult.message);
      return;
    }
    const authoritativeLocation = locationResult.location;
    setUserLocation(authoritativeLocation);

    const barangayMarker = beginPerformanceStage('barangay-jurisdiction');
    const [resolvedBarangay, latestAreas] = await Promise.all([
      resolveRoutingBarangay(authoritativeLocation),
      areasPromise,
    ]);
    const reportBarangay = resolvedBarangay;
    endPerformanceStage(barangayMarker, { success: Boolean(reportBarangay) });
    endPerformanceStage(areasMarker, { success: latestAreas.length > 0, candidateCount: latestAreas.length });
    if (!isCurrent()) return;
    if (!reportBarangay) {
      setPreliminaryArea(null);
      showNotice(
        Platform.OS === 'web' ? 'Location could not be confirmed' : 'Barangay unavailable',
        Platform.OS === 'web' ? 'We could not identify your barangay from your current location. Check location access and try again.' : 'Your barangay could not be determined. Please refresh your location and try again.',
      );
      setRoutingRecommendation(false);
      return;
    }
    setRescueBarangay(reportBarangay);
    if (!isCurrent()) return;
    if (!latestAreas.some((area) => isInBarangay(area, reportBarangay) && hasCapacityFor(area, routingPartySize))) {
      setPreliminaryArea(null);
      showNotice(
        Platform.OS === 'web' ? 'No available evacuation center nearby' : 'No eligible local evacuation center',
        Platform.OS === 'web' ? `The evacuation centers in Barangay ${reportBarangay} do not have enough space right now. Your request form will stay open. Please contact CDRRMD for help.` : `No available evacuation center in Barangay ${reportBarangay} currently has enough capacity. Your rescue form remains open; contact CDRRMD so authorized personnel can resolve the destination.`,
      );
      setRoutingRecommendation(false);
      return;
    }
    const authoritativeShortlist = rankEligibleEvacuationCenters(
      authoritativeLocation,
      latestAreas,
      reportBarangay,
      routingPartySize,
      3,
    );
    setPreliminaryArea(authoritativeShortlist[0]?.area ?? null);

    const routeMarker = beginPerformanceStage('route-calculation');
    try {
      const plan = await resolveBestRoadPlan(authoritativeLocation, latestAreas, reportBarangay, routingPartySize, controller.signal);
      endPerformanceStage(routeMarker, { success: Boolean(plan) });
      if (!isCurrent()) return;
      if (!plan) {
        setPreliminaryArea(null);
        showNotice(
          Platform.OS === 'web' ? 'No road route available' : 'No reachable evacuation area',
          Platform.OS === 'web' ? 'We could not find a usable road route to an available evacuation center. Please try again shortly.' : `No available evacuation center could be reached through the current road network. Please try again shortly.`,
        );
        return;
      }
      applyRoadPlan(plan);
      setPreliminaryArea(null);
    } catch {
      endPerformanceStage(routeMarker, { success: false });
      if (!isCurrent()) return;
      setPreliminaryArea(null);
      showNotice(
        Platform.OS === 'web' ? 'Route could not be checked' : 'Road routing unavailable',
        Platform.OS === 'web' ? 'We could not check the road route to an evacuation center. Check your connection and try again.' : 'Unable to verify a safe road route to an evacuation center. Please check your connection and try again.',
      );
    } finally {
      if (isCurrent()) setRoutingRecommendation(false);
    }
  }, [evacuationAreas, loadEvacuationAreas, peopleCount, profileBarangay, resolveRoutingBarangay, showNotice, testModeEnabled, userLocation]);

  useEffect(() => () => {
    recommendationAbortRef.current?.abort();
    recommendationGenerationRef.current += 1;
  }, []);

  useEffect(() => {
    if (!floodAlertRescueRequest || !userLocation
      || handledFloodAlertRequestRef.current === floodAlertRescueRequest.requestedAt) return;
    handledFloodAlertRequestRef.current = floodAlertRescueRequest.requestedAt;
    setFloodAlertNotificationId(floodAlertRescueRequest.notificationId);
    setPeopleCount(1);
    setRescueNotes('');
    setProofImageUri(null);
    setProofImageBase64(null);
    void beginRescueRequest(1);
  }, [beginRescueRequest, floodAlertRescueRequest, userLocation]);

  const loadRecentRescueRecords = useCallback(async () => {
    if (recordSyncInFlightRef.current) {
      return;
    }

    recordSyncInFlightRef.current = true;
    try {
      const rows = await api.get('/reports/rescue-summary', { params: { limit: 6 } })
        .then((res) => (Array.isArray(res.data) ? res.data : []));
      const rescueRows = rows
        // This endpoint is server-scoped to owned rescue reports. Accept the
        // legacy lightweight shape during rolling deploys, while still
        // rejecting any explicitly mislabeled row.
        .filter((item: any) => item?.report_type == null || String(item.report_type).toLowerCase() === 'rescue')
        .slice(0, 6)
        .map((item: any) => ({
          id: Number(item.id),
          report_code: item.report_code || null,
          status: normalizeRescueStatus(item.status),
          created_at: item.created_at,
          updated_at: item.updated_at || null,
          latitude: Number.isFinite(Number(item.latitude)) ? Number(item.latitude) : null,
          longitude: Number.isFinite(Number(item.longitude)) ? Number(item.longitude) : null,
          assigned_team: item.assigned_team || null,
          decline_explanation: item.decline_explanation || null,
          rescuer_name: item.rescuer_name || null,
          responder_acknowledged_at: item.responder_acknowledged_at || null,
        }));

      setRecentRescueRecords((current) => keepIfEqual(current, rescueRows));
    } catch {
      // Preserve the last successful snapshot during background refresh failures.
    } finally {
      recordSyncInFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    async function bootstrap() {
      setLoading(true);
      const [, locationResult, , sessionResult] = await Promise.allSettled([
        loadEvacuationAreas(true),
        requireLiveLocation(false),
        loadRecentRescueRecords(),
        loadSession(),
      ]);
      if (sessionResult.status === 'fulfilled') {
        setProfileBarangay(String(sessionResult.value?.user?.barangayName || '').trim());
      }
      if (locationResult.status === 'fulfilled' && locationResult.value.ok) {
        setUserLocation(locationResult.value.location);
      } else {
        setUserLocation({ latitude: 14.2128, longitude: 121.1671 });
      }
      setLoading(false);
    }

    bootstrap().catch(() => {
      setLoading(false);
    });
  }, [loadEvacuationAreas, loadRecentRescueRecords]);

  const hasOpenRescueRequest = recentRescueRecords.some(
    (record) => record.status === 'Pending' || record.status === 'Accepted' || record.status === 'In Progress',
  );
  const assignedActiveRescue = recentRescueRecords.find(
    (record) => (record.status === 'Accepted' || record.status === 'In Progress')
      && Boolean(record.assigned_team || record.rescuer_name || record.responder_acknowledged_at),
  ) ?? null;

  useEffect(() => {
    if (!isScreenFocused || !assignedActiveRescue) return;
    if (autoOpenedTrackerReportIdsRef.current.has(assignedActiveRescue.id)) return;

    autoOpenedTrackerReportIdsRef.current.add(assignedActiveRescue.id);
    navigation.navigate('Rescue Status', { reportId: assignedActiveRescue.id });
  }, [assignedActiveRescue, isScreenFocused, navigation]);

  useFocusEffect(
    useCallback(() => {
      const refresh = () => {
        if (!isNetworkAvailable()) return;
        loadRecentRescueRecords().catch(() => {});
        loadEvacuationAreas(true, rescueBarangay).catch(() => {});
      };
      refresh();

      const refreshIntervalMs = requestStarted ? 4_000 : hasOpenRescueRequest ? 4_000 : 30_000;
      const timer = setInterval(refresh, refreshIntervalMs);
      const unsubscribeNetwork = subscribeToNetworkAvailability((available) => {
        if (available) refresh();
      });

      return () => {
        clearInterval(timer);
        unsubscribeNetwork();
      };
    }, [hasOpenRescueRequest, loadEvacuationAreas, loadRecentRescueRecords, requestStarted, rescueBarangay]),
  );

  const selectedArea = useMemo(
    () => evacuationAreas.find((area) => area.id === selectedAreaId) ?? null,
    [evacuationAreas, selectedAreaId],
  );

  function applyRoadPlan(plan: RescuePlan) {
    appliedRoadPlanAreaIdRef.current = plan.area.id;
    setSelectedAreaId(plan.area.id);
    setRouteCoordinates(plan.routeCoordinates);
    setRouteDistanceKm(plan.distanceKm);
    setRouteEtaText(plan.etaText);
    setRouteSource(plan.source);
  }

  useEffect(() => {
    if (!requestStarted || !userLocation || !selectedArea) {
      setRouteCoordinates([]);
      setRouteDistanceKm(null);
      setRouteEtaText(null);
      setRouteSource(null);
      return;
    }

    if (appliedRoadPlanAreaIdRef.current === selectedArea.id) {
      appliedRoadPlanAreaIdRef.current = null;
      return;
    }

    let active = true;
    const controller = new AbortController();
    setRoutingRecommendation(true);

    fetchRoadRoute(userLocation, {
      latitude: selectedArea.latitude,
      longitude: selectedArea.longitude,
    }, true, 3, controller.signal)
      .then((road) => {
        if (!active) {
          return;
        }

        setRouteCoordinates(road.routeCoordinates);
        setRouteDistanceKm(road.distanceKm);
        setRouteEtaText(formatEtaText(road.etaMinutes));
        setRouteSource('osrm');
      })
      .catch(() => {
        if (!active) {
          return;
        }
        setSelectedAreaId(null);
        setRouteCoordinates([]);
        setRouteDistanceKm(null);
        setRouteEtaText(null);
        setRouteSource(null);
        showNotice(
          'Evacuation center unreachable',
          `${selectedArea.name} does not have a practical driving route from your current location. Please choose another center.`,
        );
      })
      .finally(() => {
        if (active) {
          setRoutingRecommendation(false);
        }
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [requestStarted, selectedArea?.id, selectedArea?.latitude, selectedArea?.longitude, showNotice, userLocation]);

  const apiBaseUrl = String(api.defaults.baseURL || 'http://localhost:4000/api').replace(/\/$/, '');

  if (userLocation && mapVisualReady && !initialMapHtmlRef.current) {
    initialMapHtmlRef.current = buildLeafletHtml(
      userLocation,
      requestStarted && selectedArea ? [selectedArea] : mapEvacuationAreas,
      selectedAreaId,
      true,
      requestStarted,
      routeCoordinates,
      apiBaseUrl,
      layerVisibilityRef.current,
      isMapFullscreen,
    );
  }
  const mapHtml = initialMapHtmlRef.current;
  const mapUpdateMessage = useMemo(() => userLocation ? ({
    type: 'rescue-map-update',
    data: {
      userLocation,
      allAreas: requestStarted && selectedArea ? [selectedArea] : mapEvacuationAreas,
      selectedAreaId,
      showAreas: true,
      requestStarted,
      routeCoordinates,
      routeVisible: requestStarted,
      ...(Platform.OS === 'web' && routeCoordinates.length > 1 ? { renderRequestedAt: Date.now() } : {}),
    },
  }) : null, [mapEvacuationAreas, requestStarted, routeCoordinates, selectedArea, selectedAreaId, userLocation]);

  function applyProofImage(asset: ImagePicker.ImagePickerAsset) {
    setProofImageUri(asset.uri || null);
    if (asset.base64) {
      const mimeType = asset.mimeType || 'image/jpeg';
      setProofImageBase64(`data:${mimeType};base64,${asset.base64}`);
    } else {
      setProofImageBase64(null);
    }
  }

  async function handleUploadProof() {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      showNotice('Camera needed', 'Please allow camera access to capture a photo of the current situation.');
      return;
    }

    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      quality: 0.8,
      base64: true,
    });

    if (!result.canceled && result.assets.length > 0) {
      applyProofImage(result.assets[0]);
    }
  }

  const handleMapMessage = useCallback((data: string) => {
    try {
      const payload = JSON.parse(data) as {
        type?: string;
        areaId?: string;
        visibility?: Partial<UserMapLayerVisibility>;
        durationMs?: number;
      };
      if (payload.type === 'rescue-map-rendered' && typeof payload.durationMs === 'number') {
        recordPerformanceMeasurement('map-route-render', payload.durationMs);
        return;
      }
      if (payload.type === 'layer-visibility' && payload.visibility) {
        const nextVisibility = { ...layerVisibilityRef.current, ...payload.visibility };
        nextVisibility.floodHazard = !Boolean(
          nextVisibility.rainOverlay || nextVisibility.temperatureOverlay || nextVisibility.humidityOverlay || nextVisibility.windOverlay
        );
        layerVisibilityRef.current = nextVisibility;
        return;
      }
    } catch {
      // Ignore malformed messages from the map.
    }
  }, []);

  async function handleSubmitRescue() {
    const hasVerifiedAlertProof = Number.isInteger(floodAlertNotificationId);
    if (!userLocation || !selectedArea || !rescueBarangay || (!hasVerifiedAlertProof && (!proofImageUri || !proofImageBase64)) || submitting) {
      return;
    }

    let submissionLocation = userLocation;
    let submissionBarangay = rescueBarangay;
    setSubmitting(true);
    try {
      const sessionPromise = loadSession();
      await waitForSubmissionFeedbackPaint();
      const locationResult = await requireEmergencyRoutingLocation(userLocation);
      if (!locationResult.ok) {
        showNotice('Location unavailable', locationResult.message);
        return;
      }
      const authoritativeLocation = locationResult.location;
      const [authoritativeBarangay, latestAreas, routeResult, session] = await loadRescueSubmissionPreflightConcurrently(
        () => resolveRoutingBarangay(authoritativeLocation),
        () => loadEvacuationAreas(true, '', undefined, true),
        () => fetchRoadRoute(authoritativeLocation, {
          latitude: selectedArea.latitude,
          longitude: selectedArea.longitude,
        }, true, 3).then((route) => ({ route, error: false as const })).catch(() => ({ route: null, error: true as const })),
        () => sessionPromise,
      );
      if (!authoritativeBarangay) {
        showNotice('Barangay unavailable', 'Your current barangay could not be verified. Refresh your location and try again.');
        return;
      }
      submissionLocation = authoritativeLocation;
      submissionBarangay = authoritativeBarangay;

      const refreshedSelected = latestAreas.find((area) => area.id === selectedArea.id);
      if (!refreshedSelected) {
        showNotice(
          Platform.OS === 'web' ? 'Evacuation center is no longer available' : 'Evacuation center unavailable',
          Platform.OS === 'web' ? 'Please find another route before sending your rescue request.' : 'The selected evacuation center is no longer available. Recalculate the route before submitting.',
        );
        return;
      }

      setUserLocation(authoritativeLocation);
      setRescueBarangay(authoritativeBarangay);

      const hasLocalCapacity = latestAreas.some((area) =>
        isInBarangay(area, authoritativeBarangay) && hasCapacityFor(area, peopleCount));
      if (!isInBarangay(refreshedSelected, authoritativeBarangay) && hasLocalCapacity) {
        setSelectedAreaId(null);
        showNotice('Select a local center', `Rescue requests from Barangay ${authoritativeBarangay} must use an evacuation center in the same barangay.`);
        return;
      }

      if (!hasCapacityFor(refreshedSelected, peopleCount)) {
        setRoutingRecommendation(true);
        try {
          const plan = await resolveBestRoadPlan(authoritativeLocation, latestAreas, authoritativeBarangay, peopleCount);
        if (plan) {
          applyRoadPlan(plan);
          showNotice(
            'Area at full capacity',
            `${refreshedSelected.name} is full. The shortest reachable road route is to ${plan.area.name}.`,
          );
        } else {
          setSelectedAreaId(null);
          showNotice('No reachable evacuation area', 'No available evacuation center is reachable through the current road network.');
        }
        } catch {
          setSelectedAreaId(null);
          showNotice('Road routing unavailable', 'Unable to verify another reachable evacuation center right now.');
        } finally {
          setRoutingRecommendation(false);
        }
        return;
      }

      let verifiedRoute = routeResult.route;
      const destinationChanged = refreshedSelected.latitude !== selectedArea.latitude
        || refreshedSelected.longitude !== selectedArea.longitude;
      if (destinationChanged) {
        try {
          verifiedRoute = await fetchRoadRoute(authoritativeLocation, {
            latitude: refreshedSelected.latitude,
            longitude: refreshedSelected.longitude,
          }, true, 3);
        } catch {
          verifiedRoute = null;
        }
      }
      if (!verifiedRoute || (!destinationChanged && routeResult.error)) {
        showNotice(
          Platform.OS === 'web' ? 'Route could not be checked' : 'Road routing unavailable',
          Platform.OS === 'web' ? 'We could not confirm the road route. Find the route again before sending your request.' : 'The selected evacuation route could not be verified. Recalculate the route before submitting.',
        );
        return;
      }
      setRouteCoordinates(verifiedRoute.routeCoordinates);
      setRouteDistanceKm(verifiedRoute.distanceKm);
      setRouteEtaText(formatEtaText(verifiedRoute.etaMinutes));
      setRouteSource('osrm');

      const locationText = `Lat ${authoritativeLocation.latitude.toFixed(6)}, Lng ${authoritativeLocation.longitude.toFixed(6)}`;
      const token = String(session?.token || '').trim();
      if (!token) {
        showNotice('Session expired', 'Please log in again before submitting a rescue request.');
        return;
      }

      // Ensure auth header is present for this submit call.
      setApiAuthorizationToken(token);
      const fullName = `${session?.user?.firstName || ''} ${session?.user?.lastName || ''}`.trim() || session?.user?.username || '';
      const contactNumber = session?.user?.contactNumber || '';

      await api.post('/reports', {
        reportType: 'rescue',
        testModeBypassServiceArea: testModeEnabled,
        incidentType: 'Request Rescue',
        location: locationText,
        latitude: authoritativeLocation.latitude,
        longitude: authoritativeLocation.longitude,
        locationCapturedAt: authoritativeLocation.capturedAt,
        locationAccuracyMeters: authoritativeLocation.accuracyMeters,
        evacuationAreaId: refreshedSelected.id,
        evacuationAreaName: refreshedSelected.name,
        arePeopleTrapped: true,
        estimatedPeople: peopleCount,
        imageBase64: hasVerifiedAlertProof ? null : proofImageBase64,
        floodAlertNotificationId: hasVerifiedAlertProof ? floodAlertNotificationId : null,
        fullName,
        contactNumber,
        notes: rescueNotes.trim()
          ? `${rescueNotes.trim()} | Selected evacuation area: ${refreshedSelected.name}.`
          : `Selected evacuation area: ${refreshedSelected.name}.`,
      });

      setRequestStarted(false);
      setSelectedAreaId(null);
      setProofImageUri(null);
      setProofImageBase64(null);
      setRescueNotes('');
      setPeopleCount(1);
      setRescueBarangay('');
      setFloodAlertNotificationId(null);
      setRouteCoordinates([]);
      setRouteDistanceKm(null);
      setRouteEtaText(null);
      setRouteSource(null);
      showNotice('Request submitted', hasVerifiedAlertProof
        ? Platform.OS === 'web'
          ? 'Your request was sent. The official flood warning confirmed your situation, so no photo was needed.'
          : 'Your rescue request has been submitted using the official water-level alert as verification.'
        : Platform.OS === 'web'
          ? 'Your rescue request and photo were sent.'
          : 'Your rescue request has been submitted with image proof.');
      void loadRecentRescueRecords();
    } catch (err: any) {
      const status = Number(err?.response?.status || 0);
      const errorCode = String(err?.response?.data?.code || '');
      if (errorCode === 'NO_AVAILABLE_EVACUATION_AREA' && submissionLocation) {
        setRoutingRecommendation(true);
        try {
          const refreshedAreas = await loadEvacuationAreas(true, submissionBarangay, undefined, true);
          const replacementPlan = await resolveBestRoadPlan(submissionLocation, refreshedAreas, submissionBarangay, peopleCount);
          if (replacementPlan) {
            applyRoadPlan(replacementPlan);
            showNotice(
              Platform.OS === 'web' ? 'Evacuation center changed' : 'Evacuation route updated',
              Platform.OS === 'web'
                ? `${replacementPlan.area.name} is now the closest available center with a usable road route. Please review it and send your request again.`
                : `The previous center became unavailable. The shortest reachable road route is now to ${replacementPlan.area.name}. Please review and submit again.`,
            );
          } else {
            setSelectedAreaId(null);
            showNotice('No reachable evacuation area', 'No available evacuation center is currently reachable through the road network.');
          }
        } catch {
          setSelectedAreaId(null);
          showNotice('Road routing unavailable', 'Unable to calculate a replacement evacuation route right now.');
        } finally {
          setRoutingRecommendation(false);
        }
        return;
      }
      const message =
        err?.response?.data?.message ||
        (status === 401
          ? 'Your session has expired. Please log in again, then resubmit your rescue request.'
          : status === 413
            ? 'Uploaded image is too large. Please choose a smaller image and try again.'
            : !err?.response
              ? 'Cannot reach the server right now. Please check your connection and try again.'
              : 'Unable to submit rescue request.');
      const notice = submissionErrorNotice(err, message);
      showNotice(notice.title, notice.message);
    } finally {
      setSubmitting(false);
    }
  }

  function statusLabel(status: RescueRecord['status']) {
    if (Platform.OS === 'web') {
      if (status === 'Pending') return 'Waiting for review';
      if (status === 'Accepted') return 'A rescue team has been assigned';
      if (status === 'In Progress') return 'Rescue in progress';
      if (status === 'Resolved') return 'Completed';
      if (status === 'Declined') return 'Request could not be accepted';
    }
    return status;
  }

  const isAlertVerifiedRequest = Number.isInteger(floodAlertNotificationId);
  const locationVerified = !loading && Boolean(userLocation);

  return (
    <View style={st.root}>
      {noticeModal}
      <DashboardHeader />

      <ScrollView scrollEnabled={!mapGestureActive} contentContainerStyle={[st.scrollContent, {
        paddingHorizontal: horizontalPadding,
        maxWidth: isWebDesktop ? WEB_DESKTOP_MAP_WIDTH : MAX_MAP_CONTENT_WIDTH,
      }]}>
        <Text style={st.pageTitle}>Request Rescue</Text>
        {/* Fullscreen map modal */}
        {isScreenFocused && mapVisualReady && mapHtml && isMapFullscreen ? <Modal visible animationType="fade" statusBarTranslucent onRequestClose={() => setIsMapFullscreen(false)}>
          <View style={{ flex: 1, backgroundColor: '#000' }}>
            <PlatformMap style={{ flex: 1 }} html={mapHtml} baseUrl={apiBaseUrl} onMessage={handleMapMessage} preserveState updateMessage={mapUpdateMessage} />
            {/* Exit fullscreen — bottom-right */}
            <TouchableOpacity
              style={st.fsExitBtn}
              activeOpacity={0.85}
              onPress={() => setIsMapFullscreen(false)}
            >
              <MaterialCommunityIcons name="fullscreen-exit" size={22} color="#fff" />
            </TouchableOpacity>
          </View>
        </Modal> : null}

        <View style={[st.mapContainer, isWebDesktop && {
          height: Math.min(620, Math.max(440, viewportHeight - 270)),
          maxHeight: 620,
          aspectRatio: undefined,
        }]}>
          {!isMapFullscreen && mapVisualReady && mapHtml
            ? <PlatformMap style={st.map} html={mapHtml} baseUrl={apiBaseUrl} onMessage={handleMapMessage} preserveState updateMessage={mapUpdateMessage} onGestureActiveChange={setMapGestureActive} />
            : <View style={[st.map, st.mapPlaceholder]}>
                <ActivityIndicator size="small" color="#0d3558" />
                <Text style={st.mapPlaceholderTitle}>Preparing rescue map</Text>
                <Text style={st.mapPlaceholderText}>The screen is ready while location and map layers load.</Text>
              </View>}
          {/* Fullscreen enter — bottom-right */}
          <TouchableOpacity
            style={st.fsEnterBtn}
            activeOpacity={0.85}
            disabled={!mapHtml}
            onPress={() => setIsMapFullscreen(true)}
          >
            <MaterialCommunityIcons name="fullscreen" size={18} color="#fff" />
          </TouchableOpacity>
        </View>

        {requestStarted ? (
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={st.mapBottomActionsWrap}
          >
            <View style={[
              st.bottomActionRow,
              isAlertVerifiedRequest && st.stackOnSmall,
            ]}>
              {!isAlertVerifiedRequest ? (
                <View style={st.uploadButtonContainer}>
                  <TouchableOpacity style={st.uploadBtn} activeOpacity={0.88} onPress={handleUploadProof}>
                    <MaterialCommunityIcons name="camera" size={17} color="#fff" />
                    <Text style={st.uploadBtnText}>Add Photo</Text>
                  </TouchableOpacity>
                </View>
              ) : null}
              <View style={[
                st.submitButtonContainer,
                isAlertVerifiedRequest && st.fullWidthButton,
                isAlertVerifiedRequest && st.centeredSubmitContainer,
              ]}>
                <TouchableOpacity
                  style={[
                    st.submitBtn,
                    isAlertVerifiedRequest && st.centeredSubmitButton,
                    (!isAlertVerifiedRequest && (!proofImageUri || !proofImageBase64)) || !selectedArea || routeSource !== 'osrm' || routingRecommendation || submitting
                      ? st.submitBtnDisabled
                      : null,
                  ]}
                  activeOpacity={0.88}
                  disabled={(!isAlertVerifiedRequest && (!proofImageUri || !proofImageBase64)) || !selectedArea || routeSource !== 'osrm' || routingRecommendation || submitting}
                  onPress={handleSubmitRescue}
                >
                  {submitting ? <ActivityIndicator color="#fff" /> : <Text style={st.submitBtnText}>{Platform.OS === 'web' ? 'Send Rescue Request' : 'Submit'}</Text>}
                </TouchableOpacity>
              </View>
            </View>
            {!isAlertVerifiedRequest ? (
              <View style={st.photoReminderRow}>
                <Text style={st.photoReminder}>Add a photo of the situation before sending your request.</Text>
                <View style={st.photoReminderSpacer} />
              </View>
            ) : null}
            <View style={[st.peopleSelector, isSmall && st.stackOnSmall]}>
              <View style={st.peopleSelectorCopy}>
                <Text style={st.peopleSelectorLabel}>{Platform.OS === 'web' ? 'People who need help' : 'People needing rescue'}</Text>
                <Text style={st.peopleSelectorHint}>{Platform.OS === 'web' ? 'Enter how many people need transport to the evacuation center.' : 'This number will be transported to the evacuation site.'}</Text>
              </View>
              <View style={st.peopleSelectorControls}>
                <TouchableOpacity
                  style={[st.peopleSelectorButton, peopleCount <= 1 && st.peopleSelectorButtonDisabled]}
                  onPress={() => setPeopleCount((count) => Math.max(1, count - 1))}
                  disabled={peopleCount <= 1}
                  accessibilityLabel="Decrease people count"
                >
                  <Text style={st.peopleSelectorButtonText}>−</Text>
                </TouchableOpacity>
                <Text style={st.peopleSelectorValue}>{peopleCount}</Text>
                <TouchableOpacity
                  style={[st.peopleSelectorButton, peopleCount >= 100 && st.peopleSelectorButtonDisabled]}
                  onPress={() => setPeopleCount((count) => Math.min(100, count + 1))}
                  disabled={peopleCount >= 100}
                  accessibilityLabel="Increase people count"
                >
                  <Text style={st.peopleSelectorButtonText}>+</Text>
                </TouchableOpacity>
              </View>
            </View>
            <TextInput
              style={st.notesInput}
              value={rescueNotes}
              onChangeText={setRescueNotes}
              placeholder={Platform.OS === 'web' ? 'Add details (optional), such as injuries or immediate dangers.' : 'Add notes (optional) — describe your situation, number of people, injuries, etc.'}
              placeholderTextColor="#94a3b8"
              multiline
              numberOfLines={3}
              textAlignVertical="top"
              maxLength={500}
            />
            {Number.isInteger(floodAlertNotificationId) ? (
              <Text style={st.areaCountText}>{Platform.OS === 'web'
                ? 'The official flood warning confirms your situation. You do not need to add a photo.'
                : 'The official water-level alert serves as verification. No image upload is required.'}</Text>
            ) : null}
          </KeyboardAvoidingView>
        ) : null}

        <View style={st.listWrap}>
          <View style={st.areaCard}>
            <MaterialCommunityIcons name="map-marker" size={20} color="#dc2626" style={{ marginTop: 2 }} />
            <View style={{ marginLeft: 8, flex: 1 }}>
              <Text style={st.areaName}>Your Current Location</Text>
              <Text style={st.areaAddr}>
                {userLocation
                  ? `${userLocation.latitude.toFixed(5)}°N, ${userLocation.longitude.toFixed(5)}°E`
                  : 'Verifying current location…'}
              </Text>
            </View>
          </View>

          {!requestStarted ? <View style={st.actionWrap}>
            <TouchableOpacity
              style={[st.actionBtn, !locationVerified && st.actionBtnDisabled]}
              activeOpacity={0.88}
              disabled={!locationVerified || routingRecommendation}
              onPress={() => {
                setFloodAlertNotificationId(null);
                beginRescueRequest().catch(() => {
                  setRequestStarted(true);
                });
              }}
            >
              <Text style={st.actionText}>
                {!locationVerified
                  ? 'Verifying Location...'
                  : routingRecommendation
                  ? Platform.OS === 'web' ? 'Finding a Route...' : 'Finding Road Route...'
                  : Platform.OS === 'web' ? 'Request Rescue' : 'Send Rescue Request'}
              </Text>
            </TouchableOpacity>
          </View> : null}

          {requestStarted ? (
            <>
              <Text style={st.areaSectionTitle}>{Platform.OS === 'web' ? 'Evacuation Center' : 'Nearest Evacuation Center'}</Text>
              <Text style={st.areaCountText}>{Platform.OS === 'web' ? 'We choose the closest available center with a usable road route.' : 'The shortest reachable route is assigned automatically and cannot be changed.'}</Text>

              {selectedArea ? (
                <View style={[st.areaCard, st.areaCardSelected]}>
                  <MaterialCommunityIcons name="home-city" size={20} color="#15803d" style={{ marginTop: 2 }} />
                  <View style={{ marginLeft: 8, flex: 1 }}>
                    <Text style={st.areaName}>{selectedArea.name}</Text>
                    <Text style={st.areaMetaLabel}>Barangay:</Text>
                    <Text style={st.areaAddr}>{selectedArea.barangay}</Text>
                    <Text style={st.areaMetaLabel}>{Platform.OS === 'web' ? 'Type of place:' : 'Place Type:'}</Text>
                    <Text style={st.areaAddr}>{selectedArea.placeType}</Text>
                    <Text style={st.areaMetaLabel}>{Platform.OS === 'web' ? 'Address:' : 'Exact Location:'}</Text>
                    <Text style={st.areaAddr}>{selectedArea.locationText}</Text>
                    <Text style={st.areaMetaLabel}>Capacity:</Text>
                    <Text style={st.areaAddr}>{selectedArea.capacity}</Text>
                    <Text style={st.areaMetaLabel}>People currently there:</Text>
                    <Text style={st.areaAddr}>{selectedArea.evacuees}</Text>
                    <Text style={st.areaMetaLabel}>Status:</Text>
                    <Text style={[st.areaStatus, isAreaFull(selectedArea) ? st.areaStatusFull : st.areaStatusAvailable]}>
                      {isAreaFull(selectedArea) ? 'Full' : 'Available'}
                    </Text>
                    <Text style={st.areaMetaLabel}>Travel distance to center:</Text>
                    <Text style={st.areaAddr}>{routeDistanceKm ? `${routeDistanceKm.toFixed(2)} km` : 'Calculating...'}</Text>
                    <Text style={st.areaMetaLabel}>Estimated travel time to center:</Text>
                    <Text style={st.areaAddr}>{routeEtaText || 'Calculating...'}</Text>
                    <Text style={st.areaMetaLabel}>{Platform.OS === 'web' ? 'Road route:' : 'Route Type:'}</Text>
                    <Text style={st.areaAddr}>{routeSource === 'osrm'
                      ? Platform.OS === 'web' ? 'Road route confirmed' : 'Verified driving route'
                      : Platform.OS === 'web' ? 'Checking the road route...' : 'Verifying road access...'}</Text>
                  </View>
                </View>
              ) : preliminaryArea ? (
                <View style={st.areaCard}>
                  <MaterialCommunityIcons name="home-search" size={20} color="#0d3558" style={{ marginTop: 2 }} />
                  <View style={{ marginLeft: 8, flex: 1 }}>
                    <Text style={st.areaName}>{preliminaryArea.name}</Text>
                    <Text style={st.areaAddr}>Preliminary center — verifying live capacity and road access</Text>
                    <Text style={st.areaMetaLabel}>Barangay:</Text>
                    <Text style={st.areaAddr}>{preliminaryArea.barangay}</Text>
                    <Text style={st.areaMetaLabel}>Place Type:</Text>
                    <Text style={st.areaAddr}>{preliminaryArea.placeType}</Text>
                    <Text style={st.areaMetaLabel}>Latest known occupancy:</Text>
                    <Text style={st.areaAddr}>{preliminaryArea.evacuees} of {preliminaryArea.capacity}</Text>
                  </View>
                </View>
              ) : (
                <View style={st.areaHintCard}>
                  <Text style={st.areaHintText}>
                    {routingRecommendation
                      ? Platform.OS === 'web' ? 'Checking your location, available space, and road routes...' : 'Validating GPS, barangay jurisdiction, live capacity, and reachable driving routes...'
                      : 'No road-reachable evacuation center is currently available.'}
                  </Text>
                </View>
              )}
            </>
          ) : null}

          <Text style={[st.areaSectionTitle, { marginTop: 10 }]}>Recent Rescue Requests</Text>
          {recentRescueRecords.length === 0 ? (
            <View style={st.areaHintCard}>
              <Text style={st.areaHintText}>No rescue request records yet.</Text>
            </View>
          ) : (
            recentRescueRecords.map((record) => (
              <TouchableOpacity
                key={record.id}
                style={st.areaCard}
                activeOpacity={0.88}
                onPress={() => navigation.navigate('Rescue Status', { reportId: record.id })}
              >
                <MaterialCommunityIcons name="clipboard-list-outline" size={20} color="#0d3558" style={{ marginTop: 2 }} />
                <View style={{ marginLeft: 8, flex: 1 }}>
                  <Text style={st.areaName}>{record.report_code || `RPT-${String(record.id).padStart(6, '0')}`}</Text>
                  <Text style={st.areaMetaLabel}>Status:</Text>
                  <Text style={st.areaAddr}>{statusLabel(record.status)}</Text>
                  <Text style={st.areaMetaLabel}>{Platform.OS === 'web' ? 'Requested on:' : 'Submitted:'}</Text>
                  <Text style={st.areaAddr}>{new Date(record.created_at).toLocaleString()}</Text>
                  {record.assigned_team ? (
                    <>
                      <Text style={st.areaMetaLabel}>{Platform.OS === 'web' ? 'Rescue team:' : 'Assigned Team:'}</Text>
                      <Text style={st.areaAddr}>{record.assigned_team}</Text>
                    </>
                  ) : null}
                  {record.status === 'Declined' && record.decline_explanation ? (
                    <>
                      <Text style={st.areaMetaLabel}>{Platform.OS === 'web' ? 'Why it could not be accepted:' : 'Decline Reason:'}</Text>
                      <Text style={st.areaAddr}>{record.decline_explanation}</Text>
                    </>
                  ) : null}
                  <Text style={st.areaBestTag}>{Platform.OS === 'web' ? 'Open request details and live updates' : 'Tap to open full status tracker'}</Text>
                </View>
              </TouchableOpacity>
            ))
          )}
        </View>
      </ScrollView>

      {requestStarted ? (
        <TouchableOpacity
          style={[st.floatingCancelBtn, {
            bottom: 64 * uiScale,
            paddingHorizontal: 18 * uiScale,
            height: 34 * uiScale,
          }]}
          activeOpacity={0.9}
          onPress={() => {
            recommendationAbortRef.current?.abort();
            recommendationGenerationRef.current += 1;
            setRoutingRecommendation(false);
            setPreliminaryArea(null);
            setRequestStarted(false);
            layerVisibilityRef.current = { ...layerVisibilityRef.current, route: false };
            setSelectedAreaId(null);
            setProofImageUri(null);
            setProofImageBase64(null);
            setRescueNotes('');
            setPeopleCount(1);
            setFloodAlertNotificationId(null);
            setRouteCoordinates([]);
            setRouteDistanceKm(null);
            setRouteEtaText(null);
            setRouteSource(null);
          }}
        >
          <MaterialCommunityIcons name="close-circle-outline" size={17} color="#fff" />
          <Text style={st.floatingCancelText}>Cancel Rescue Request</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, backgroundColor: editorial.background },
  loadingWrap: { flex: 1, backgroundColor: editorial.background, alignItems: 'center', justifyContent: 'center' },
  loadingText: { color: '#475569', marginTop: 10, fontSize: 13, fontWeight: '600' },

  scrollContent: { flexGrow: 1, width: '100%', maxWidth: 920, boxSizing: 'border-box', alignSelf: 'center', paddingTop: 16, paddingBottom: 110, backgroundColor: editorial.background },
  pageTitle: { color: editorial.ink, fontSize: 26, lineHeight: 31, fontWeight: '800', marginBottom: 6 },

  mapContainer: {
    marginTop: 10, borderRadius: 12, overflow: 'hidden',
    borderWidth: 1, borderColor: editorial.border, aspectRatio: 1.08, minHeight: 280, maxHeight: 420, backgroundColor: editorial.surface,
  },
  map: { flex: 1 },
  mapPlaceholder: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24, backgroundColor: '#f8fafc' },
  mapPlaceholderTitle: { marginTop: 10, color: editorial.ink, fontSize: 14, fontWeight: '800' },
  mapPlaceholderText: { marginTop: 4, color: '#64748b', fontSize: 11, lineHeight: 16, textAlign: 'center' },
  fsEnterBtn: {
    position: 'absolute', bottom: 10, right: 10,
    backgroundColor: 'rgba(15,23,42,0.82)', borderRadius: 8,
    padding: 7, zIndex: 999,
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.35, shadowRadius: 4, elevation: 6,
  },
  fsExitBtn: {
    position: 'absolute', bottom: 22, right: 16,
    backgroundColor: 'rgba(15,23,42,0.88)', borderRadius: 10,
    padding: 10, zIndex: 9999,
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.4, shadowRadius: 5, elevation: 8,
  },
  mapBottomActionsWrap: { width: '100%', marginTop: 8, alignSelf: 'center' },

  notesInput: {
    marginTop: 10,
    backgroundColor: '#ffffff',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: editorial.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    color: editorial.ink,
    minHeight: 72,
    lineHeight: 19,
  },

  listWrap: { marginTop: 12 },
  areaSectionTitle: { color: editorial.ink, fontSize: 18, fontWeight: '400', marginBottom: 8 },
  areaCountText: { color: '#475569', fontSize: 11, fontWeight: '600', marginBottom: 8 },
  areaCard: {
    backgroundColor: editorial.surface, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 14,
    marginBottom: 8, flexDirection: 'row', alignItems: 'flex-start',
    borderWidth: 1, borderColor: editorial.border,
  },
  areaCardSelected: { borderColor: '#86efac', backgroundColor: '#f0fdf4' },
  areaName: { color: '#181818', fontSize: 14, fontWeight: '700' },
  areaMetaLabel: { color: editorial.muted, fontSize: 11, marginTop: 5, fontWeight: '700', flexShrink: 1 },
  areaAddr: { color: '#585858', fontSize: 12, marginTop: 2 },
  areaStatus: { alignSelf: 'flex-start', borderRadius: 999, fontSize: 11, fontWeight: '800', marginTop: 3, overflow: 'hidden', paddingHorizontal: 8, paddingVertical: 3 },
  areaStatusAvailable: { backgroundColor: '#dcfce7', color: '#166534' },
  areaStatusFull: { backgroundColor: '#fee2e2', color: '#991b1b' },
  areaBestTag: { color: '#15803d', fontSize: 11, marginTop: 4, fontWeight: '700' },
  areaHintCard: {
    backgroundColor: editorial.surface,
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 10,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: editorial.border,
  },
  areaHintText: { color: editorial.muted, fontSize: 11, fontWeight: '600' },

  actionWrap: { paddingHorizontal: 14, marginTop: 2 },
  actionBtn: {
    backgroundColor: editorial.accent,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 13,
  },
  actionBtnDisabled: { opacity: 0.55 },
  actionText: { color: '#fff', fontSize: 18, fontWeight: '900' },
  floatingCancelBtn: {
    position: 'absolute',
    zIndex: 1200,
    elevation: 24,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 999,
    borderWidth: 2,
    borderColor: '#ffffff',
    backgroundColor: '#dc2626',
    shadowColor: '#000000',
    shadowOpacity: 0.28,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
  },
  floatingCancelText: { color: '#ffffff', fontSize: 12, fontWeight: '800' },

  bottomActionRow: { width: '100%', flexDirection: 'row', alignItems: 'stretch', justifyContent: 'center', marginTop: 10, gap: 8 },
  stackOnSmall: { flexDirection: 'column', alignItems: 'center' },
  fullWidthButton: { flex: 0, width: '100%' },
  uploadButtonContainer: { flex: 1, alignItems: 'stretch' },
  submitButtonContainer: { flex: 1, alignItems: 'stretch' },
  photoReminderRow: { width: '100%', flexDirection: 'row', gap: 8 },
  photoReminderSpacer: { flex: 1 },
  centeredSubmitContainer: { alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
  centeredSubmitButton: { alignSelf: 'center', maxWidth: 340, minHeight: 46 },
  peopleSelector: { marginTop: 10, borderWidth: 1, borderColor: editorial.border, borderRadius: 12, backgroundColor: '#fff', paddingHorizontal: 12, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 12 },
  peopleSelectorCopy: { flex: 1, minWidth: 0 },
  peopleSelectorLabel: { color: editorial.ink, fontSize: 13, fontWeight: '900' },
  peopleSelectorHint: { color: editorial.muted, fontSize: 10, marginTop: 2, lineHeight: 14 },
  peopleSelectorControls: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  peopleSelectorButton: { width: 34, height: 34, borderRadius: 9, backgroundColor: editorial.accent, alignItems: 'center', justifyContent: 'center' },
  peopleSelectorButtonDisabled: { backgroundColor: '#cbd5e1' },
  peopleSelectorButtonText: { color: '#fff', fontSize: 20, fontWeight: '900', lineHeight: 22 },
  peopleSelectorValue: { minWidth: 28, color: editorial.ink, fontSize: 18, fontWeight: '900', textAlign: 'center' },
  uploadBtn: {
    flex: 1,
    minHeight: 44,
    backgroundColor: editorial.accent,
    borderRadius: 10,
    flexDirection: 'row', alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    gap: 6,
  },
  uploadBtnText: { color: '#fff', fontSize: 14, fontWeight: '800' },
  photoReminder: { flex: 1, color: '#475569', fontSize: 11, fontWeight: '600', lineHeight: 15, marginTop: 5 },
  submitBtn: {
    width: '100%',
    minHeight: 44,
    backgroundColor: '#15803d',
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
  },
  submitBtnDisabled: { backgroundColor: '#94a3b8' },
  submitBtnText: { color: '#fff', fontSize: 14, fontWeight: '800' },
});
