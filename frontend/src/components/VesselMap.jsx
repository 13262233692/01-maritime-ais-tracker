import React, { useEffect, useRef, useCallback } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useAISWebSocket } from '../hooks/useAISWebSocket.js';

const MAP_STYLE = import.meta.env.VITE_MAP_STYLE || 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';

const INITIAL_CENTER = [122.23, 31.23];
const INITIAL_ZOOM = 9;
const UPDATE_THROTTLE_MS = 50;
const STALE_COLOR = '#666666';
const ALERT_EXPIRE_MS = 120000;

const SHIP_TYPE_COLORS = {
  0: '#9fb3c8',
  30: '#ffb300',
  31: '#ffb300',
  32: '#ffb300',
  33: '#ffb300',
  34: '#ffb300',
  35: '#ffb300',
  36: '#ffb300',
  37: '#ffb300',
  60: '#00c853',
  61: '#00c853',
  62: '#00c853',
  63: '#00c853',
  64: '#00c853',
  65: '#00c853',
  66: '#00c853',
  67: '#00c853',
  68: '#00c853',
  69: '#00c853',
  70: '#1a73e8',
  71: '#1a73e8',
  72: '#1a73e8',
  73: '#1a73e8',
  74: '#1a73e8',
  75: '#1a73e8',
  76: '#1a73e8',
  77: '#1a73e8',
  78: '#1a73e8',
  79: '#1a73e8',
  80: '#e040fb',
  81: '#e040fb',
  82: '#e040fb',
  83: '#e040fb',
  84: '#e040fb',
  85: '#e040fb',
  86: '#e040fb',
  87: '#e040fb',
  88: '#e040fb',
  89: '#e040fb',
  90: '#ff6f00'
};

function getShipColor(shipType, isStale) {
  if (isStale) return STALE_COLOR;
  return SHIP_TYPE_COLORS[shipType] || '#9fb3c8';
}

function createCollisionIcon() {
  const canvas = document.createElement('canvas');
  canvas.width = 48;
  canvas.height = 48;
  const ctx = canvas.getContext('2d');

  ctx.clearRect(0, 0, 48, 48);
  ctx.save();
  ctx.translate(24, 24);

  ctx.strokeStyle = '#ff0000';
  ctx.lineWidth = 3;
  ctx.fillStyle = '#ff000080';

  ctx.beginPath();
  ctx.moveTo(0, -16);
  ctx.lineTo(14, 0);
  ctx.lineTo(0, 16);
  ctx.lineTo(-14, 0);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 14px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('!', 0, 1);

  ctx.restore();

  return { data: ctx.getImageData(0, 0, 48, 48), width: 48, height: 48 };
}

function VesselMap({ onVesselSelect }) {
  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const sourceRef = useRef(null);
  const trajectorySourceRef = useRef(null);
  const collisionSourceRef = useRef(null);
  const { vessels, trajectoryPredictions, collisionAlerts, isConnected, connectionStatus } = useAISWebSocket();
  const lastUpdateRef = useRef(0);
  const pendingVesselsRef = useRef(new Map());
  const animationFrameRef = useRef(null);
  const popupRef = useRef(null);
  const blinkStateRef = useRef(true);
  const blinkIntervalRef = useRef(null);

  const updateMapData = useCallback(() => {
    if (!mapRef.current || !sourceRef.current) {
      animationFrameRef.current = requestAnimationFrame(updateMapData);
      return;
    }

    const now = Date.now();
    if (now - lastUpdateRef.current < UPDATE_THROTTLE_MS) {
      animationFrameRef.current = requestAnimationFrame(updateMapData);
      return;
    }

    const pending = pendingVesselsRef.current;
    if (pending.size === 0) {
      animationFrameRef.current = requestAnimationFrame(updateMapData);
      return;
    }

    const features = [];
    for (const [mmsi, vessel] of pending) {
      if (vessel.longitude != null && vessel.latitude != null) {
        const isStale = vessel._stale === true;
        features.push({
          type: 'Feature',
          id: mmsi,
          geometry: {
            type: 'Point',
            coordinates: [vessel.longitude, vessel.latitude]
          },
          properties: {
            mmsi: vessel.mmsi,
            name: vessel.name || 'Unknown',
            cog: vessel.cog != null ? vessel.cog : 0,
            sog: vessel.sog != null ? vessel.sog : 0,
            heading: vessel.heading != null ? vessel.heading : 0,
            navStatus: vessel.navStatus != null ? vessel.navStatus : 0,
            shipType: vessel.shipType != null ? vessel.shipType : 0,
            color: getShipColor(vessel.shipType, isStale),
            stale: isStale
          }
        });
      }
    }

    const geojson = {
      type: 'FeatureCollection',
      features
    };

    sourceRef.current.setData(geojson);
    lastUpdateRef.current = now;
    pendingVesselsRef.current = new Map();

    animationFrameRef.current = requestAnimationFrame(updateMapData);
  }, []);

  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: MAP_STYLE,
      center: INITIAL_CENTER,
      zoom: INITIAL_ZOOM,
      attributionControl: false,
      renderWorldCopies: false,
      maxZoom: 18,
      minZoom: 2
    });

    mapRef.current = map;

    map.addControl(new maplibregl.NavigationControl(), 'bottom-right');
    map.addControl(new maplibregl.ScaleControl({ unit: 'nautical' }), 'bottom-left');

    map.on('load', () => {
      const activeIcon = createVesselIcon('#1a73e8', false);
      const staleIcon = createVesselIcon(STALE_COLOR, true);
      const collisionIcon = createCollisionIcon();
      map.addImage('vessel-icon-active', activeIcon.data, { sdf: false });
      map.addImage('vessel-icon-stale', staleIcon.data, { sdf: false });
      map.addImage('collision-icon', collisionIcon.data, { sdf: false });

      map.addSource('vessels', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
        buffer: 256,
        tolerance: 0.375
      });
      sourceRef.current = map.getSource('vessels');

      map.addSource('trajectories', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] }
      });
      trajectorySourceRef.current = map.getSource('trajectories');

      map.addSource('collision-points', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] }
      });
      collisionSourceRef.current = map.getSource('collision-points');

      map.addLayer({
        id: 'vessels-glow',
        type: 'circle',
        source: 'vessels',
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 3, 8, 5, 12, 8],
          'circle-color': ['get', 'color'],
          'circle-blur': 1.5,
          'circle-opacity': ['case', ['get', 'stale'], 0.15, 0.3]
        }
      });

      map.addLayer({
        id: 'vessels-symbol',
        type: 'symbol',
        source: 'vessels',
        layout: {
          'icon-image': ['case', ['get', 'stale'], 'vessel-icon-stale', 'vessel-icon-active'],
          'icon-size': ['interpolate', ['linear'], ['zoom'], 4, 0.5, 8, 0.8, 12, 1.2, 16, 1.8],
          'icon-rotate': ['get', 'cog'],
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          'icon-rotation-alignment': 'map',
          'symbol-sort-key': ['get', 'sog']
        },
        paint: {
          'icon-opacity': ['case', ['get', 'stale'], 0.5, 0.95]
        }
      });

      map.addLayer({
        id: 'trajectory-lines',
        type: 'line',
        source: 'trajectories',
        layout: {
          'line-cap': 'round',
          'line-join': 'round'
        },
        paint: {
          'line-color': ['get', 'color'],
          'line-width': 2,
          'line-opacity': 0.7,
          'line-dasharray': [3, 2]
        }
      });

      map.addLayer({
        id: 'collision-markers',
        type: 'symbol',
        source: 'collision-points',
        layout: {
          'icon-image': 'collision-icon',
          'icon-size': ['interpolate', ['linear'], ['zoom'], 4, 0.6, 8, 0.8, 12, 1.0],
          'icon-allow-overlap': true,
          'icon-ignore-placement': true
        },
        paint: {
          'icon-opacity': 1.0
        }
      });

      map.addLayer({
        id: 'collision-glow',
        type: 'circle',
        source: 'collision-points',
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 4, 8, 8, 15, 12, 25],
          'circle-color': '#ff0000',
          'circle-blur': 1,
          'circle-opacity': 0.3
        }
      });

      animationFrameRef.current = requestAnimationFrame(updateMapData);

      blinkIntervalRef.current = setInterval(() => {
        if (map.getLayer('collision-markers')) {
          blinkStateRef.current = !blinkStateRef.current;
          map.setPaintProperty('collision-markers', 'icon-opacity', blinkStateRef.current ? 1.0 : 0.2);
          map.setPaintProperty('collision-glow', 'circle-opacity', blinkStateRef.current ? 0.5 : 0.1);
        }
      }, 500);
    });

    map.on('click', 'vessels-symbol', (e) => {
      if (e.features && e.features.length > 0) {
        const feature = e.features[0];
        const props = feature.properties;

        if (popupRef.current) popupRef.current.remove();

        const staleText = props.stale ? '<span style="color:#ff6f00;"> (信号丢失)</span>' : '';

        new maplibregl.Popup({ closeButton: true, closeOnClick: false, offset: 15 })
          .setLngLat(feature.geometry.coordinates)
          .setHTML(`
            <div class="popup-content">
              <div class="popup-vessel-name">${props.name}${staleText}</div>
              <div class="popup-vessel-detail">MMSI: ${props.mmsi}</div>
              <div class="popup-vessel-detail">航速: ${props.sog.toFixed(1)} kn</div>
              <div class="popup-vessel-detail">航向: ${props.cog.toFixed(0)}°</div>
              <div class="popup-vessel-detail">船首向: ${props.heading}°</div>
            </div>
          `)
          .addTo(map);
      }
    });

    map.on('click', 'collision-markers', (e) => {
      if (e.features && e.features.length > 0) {
        const feature = e.features[0];
        const props = feature.properties;

        if (popupRef.current) popupRef.current.remove();

        new maplibregl.Popup({ closeButton: true, closeOnClick: false, offset: 15 })
          .setLngLat(feature.geometry.coordinates)
          .setHTML(`
            <div class="popup-content">
              <div class="popup-vessel-name" style="color:#ff0000;">⚠ 碰撞警告</div>
              <div class="popup-vessel-detail">${props.vessel1Name} ↔ ${props.vessel2Name}</div>
              <div class="popup-vessel-detail">时间差: ${props.timeDiff}</div>
              <div class="popup-vessel-detail">距离: ${props.distance}</div>
              <div class="popup-vessel-detail">严重性: ${props.severity}</div>
            </div>
          `)
          .addTo(map);
      }
    });

    map.on('mouseenter', 'vessels-symbol', () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', 'vessels-symbol', () => { map.getCanvas().style.cursor = ''; });

    return () => {
      if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
      if (blinkIntervalRef.current) clearInterval(blinkIntervalRef.current);
      if (popupRef.current) popupRef.current.remove();
      map.remove();
      mapRef.current = null;
    };
  }, [updateMapData, onVesselSelect]);

  useEffect(() => {
    const pending = pendingVesselsRef.current;
    for (const [mmsi, vessel] of vessels) {
      pending.set(mmsi, vessel);
    }
  }, [vessels]);

  useEffect(() => {
    if (!mapRef.current || !trajectorySourceRef.current) return;

    const features = [];

    for (const pred of trajectoryPredictions) {
      if (!pred.trajectory || pred.trajectory.length < 2) continue;

      const coordinates = pred.trajectory.map(p => [p.lon, p.lat]);

      features.push({
        type: 'Feature',
        properties: {
          mmsi: pred.mmsi,
          name: pred.name || 'Unknown',
          model: pred.model,
          color: '#ff4444'
        },
        geometry: {
          type: 'LineString',
          coordinates
        }
      });
    }

    trajectorySourceRef.current.setData({
      type: 'FeatureCollection',
      features
    });
  }, [trajectoryPredictions]);

  useEffect(() => {
    if (!mapRef.current || !collisionSourceRef.current) return;

    const now = Date.now();
    const features = [];

    for (const alert of collisionAlerts) {
      if (now - alert.timestamp > ALERT_EXPIRE_MS) continue;

      const cp = alert.crossingPoint;
      if (!cp) continue;

      const severityColors = {
        critical: '#ff0000',
        high: '#ff4400',
        medium: '#ff8800',
        low: '#ffaa00'
      };

      features.push({
        type: 'Feature',
        properties: {
          alertId: alert.id,
          vessel1Name: alert.vessel1.name || alert.vessel1.mmsi,
          vessel2Name: alert.vessel2.name || alert.vessel2.mmsi,
          timeDiff: `${(alert.timeDiff / 60).toFixed(1)} 分钟`,
          distance: `${alert.distance.toFixed(2)} nm`,
          severity: alert.severity,
          color: severityColors[alert.severity] || '#ff0000'
        },
        geometry: {
          type: 'Point',
          coordinates: [cp.lon, cp.lat]
        }
      });
    }

    collisionSourceRef.current.setData({
      type: 'FeatureCollection',
      features
    });
  }, [collisionAlerts]);

  return (
    <div ref={mapContainerRef} className="map-container" />
  );
}

function createVesselIcon(color, isStale) {
  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = 32;
  const ctx = canvas.getContext('2d');

  ctx.clearRect(0, 0, 32, 32);
  ctx.save();
  ctx.translate(16, 16);

  ctx.fillStyle = color;
  ctx.strokeStyle = isStale ? '#888888' : '#ffffff';
  ctx.lineWidth = 1.5;

  ctx.beginPath();
  ctx.moveTo(0, -12);
  ctx.lineTo(6, 8);
  ctx.lineTo(3, 10);
  ctx.lineTo(-3, 10);
  ctx.lineTo(-6, 8);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, -6);
  ctx.lineTo(2, 2);
  ctx.lineTo(-2, 2);
  ctx.closePath();
  ctx.fill();

  ctx.restore();

  return { data: ctx.getImageData(0, 0, 32, 32), width: 32, height: 32 };
}

export default VesselMap;
