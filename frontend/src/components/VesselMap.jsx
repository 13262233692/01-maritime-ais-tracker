import React, { useEffect, useRef, useCallback } from 'react';
import mapboxgl from 'mapbox-gl';
import { useAISWebSocket } from '../hooks/useAISWebSocket.js';

mapboxgl.accessToken = import.meta.env.VITE_MAPBOX_TOKEN || 'pk.eyJ1IjoiZGVtbyIsImEiOiJ0ZXN0In0.test';

const INITIAL_CENTER = [122.23, 31.23];
const INITIAL_ZOOM = 9;
const UPDATE_THROTTLE_MS = 50;
const STALE_COLOR = '#666666';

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

function VesselMap({ onVesselSelect }) {
  const mapContainerRef = useRef(null);
  const mapRef = useRef(null);
  const sourceRef = useRef(null);
  const { vessels, isConnected, connectionStatus } = useAISWebSocket();
  const lastUpdateRef = useRef(0);
  const pendingVesselsRef = useRef(new Map());
  const animationFrameRef = useRef(null);
  const popupRef = useRef(null);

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

    const map = new mapboxgl.Map({
      container: mapContainerRef.current,
      style: 'mapbox://styles/mapbox/dark-v11',
      center: INITIAL_CENTER,
      zoom: INITIAL_ZOOM,
      attributionControl: false,
      renderWorldCopies: false,
      maxZoom: 18,
      minZoom: 2
    });

    mapRef.current = map;

    map.addControl(new mapboxgl.NavigationControl(), 'bottom-right');
    map.addControl(new mapboxgl.ScaleControl({ unit: 'nautical' }), 'bottom-left');

    map.on('load', () => {
      const activeIcon = createVesselIcon('#1a73e8', false);
      const staleIcon = createVesselIcon(STALE_COLOR, true);
      map.addImage('vessel-icon-active', activeIcon.data, { sdf: false });
      map.addImage('vessel-icon-stale', staleIcon.data, { sdf: false });

      map.addSource('vessels', {
        type: 'geojson',
        data: {
          type: 'FeatureCollection',
          features: []
        },
        buffer: 256,
        tolerance: 0.375
      });

      sourceRef.current = map.getSource('vessels');

      map.addLayer({
        id: 'vessels-glow',
        type: 'circle',
        source: 'vessels',
        paint: {
          'circle-radius': [
            'interpolate',
            ['linear'],
            ['zoom'],
            4, 3,
            8, 5,
            12, 8
          ],
          'circle-color': ['get', 'color'],
          'circle-blur': 1.5,
          'circle-opacity': [
            'case',
            ['get', 'stale'],
            0.15,
            0.3
          ]
        }
      });

      map.addLayer({
        id: 'vessels-symbol',
        type: 'symbol',
        source: 'vessels',
        layout: {
          'icon-image': [
            'case',
            ['get', 'stale'],
            'vessel-icon-stale',
            'vessel-icon-active'
          ],
          'icon-size': [
            'interpolate',
            ['linear'],
            ['zoom'],
            4, 0.5,
            8, 0.8,
            12, 1.2,
            16, 1.8
          ],
          'icon-rotate': ['get', 'cog'],
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          'icon-rotation-alignment': 'map',
          'symbol-sort-key': ['get', 'sog']
        },
        paint: {
          'icon-opacity': [
            'case',
            ['get', 'stale'],
            0.5,
            0.95
          ]
        }
      });

      animationFrameRef.current = requestAnimationFrame(updateMapData);
    });

    map.on('click', 'vessels-symbol', (e) => {
      if (e.features && e.features.length > 0) {
        const feature = e.features[0];
        const props = feature.properties;

        if (popupRef.current) {
          popupRef.current.remove();
        }

        const staleText = props.stale ? '<span style="color:#ff6f00;"> (信号丢失)</span>' : '';

        const popup = new mapboxgl.Popup({
          closeButton: true,
          closeOnClick: false,
          offset: 15
        })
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

        popupRef.current = popup;

        if (onVesselSelect) {
          onVesselSelect(props);
        }
      }
    });

    map.on('mouseenter', 'vessels-symbol', () => {
      map.getCanvas().style.cursor = 'pointer';
    });

    map.on('mouseleave', 'vessels-symbol', () => {
      map.getCanvas().style.cursor = '';
    });

    return () => {
      if (animationFrameRef.current) {
        cancelAnimationFrame(animationFrameRef.current);
      }
      if (popupRef.current) {
        popupRef.current.remove();
      }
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
