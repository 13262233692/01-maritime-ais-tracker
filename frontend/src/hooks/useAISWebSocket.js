import { useState, useEffect, useRef, useCallback } from 'react';

const WS_URL = import.meta.env.VITE_WS_URL || 'ws://localhost:9000';
const RECONNECT_DELAY = 3000;
const MAX_RECONNECT_DELAY = 30000;

export function useAISWebSocket() {
  const [vessels, setVessels] = useState(new Map());
  const [isConnected, setIsConnected] = useState(false);
  const [stats, setStats] = useState({
    vesselCount: 0,
    updatesPerSecond: 0,
    lastUpdate: null
  });

  const wsRef = useRef(null);
  const vesselMapRef = useRef(new Map());
  const reconnectDelayRef = useRef(RECONNECT_DELAY);
  const updateCountRef = useRef(0);
  const lastStatsTimeRef = useRef(Date.now());

  const connect = useCallback(() => {
    try {
      const ws = new WebSocket(WS_URL);
      wsRef.current = ws;

      ws.onopen = () => {
        console.log('[WS] Connected to AIS server');
        setIsConnected(true);
        reconnectDelayRef.current = RECONNECT_DELAY;
      };

      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          handleMessage(data);
        } catch (err) {
          console.error('[WS] Failed to parse message:', err);
        }
      };

      ws.onclose = () => {
        console.log('[WS] Connection closed');
        setIsConnected(false);
        scheduleReconnect();
      };

      ws.onerror = (err) => {
        console.error('[WS] WebSocket error:', err);
      };
    } catch (err) {
      console.error('[WS] Failed to connect:', err);
      scheduleReconnect();
    }
  }, []);

  const scheduleReconnect = useCallback(() => {
    const delay = reconnectDelayRef.current;
    reconnectDelayRef.current = Math.min(delay * 2, MAX_RECONNECT_DELAY);
    setTimeout(connect, delay);
  }, [connect]);

  const handleMessage = useCallback((msg) => {
    updateCountRef.current++;

    if (msg.type === 'snapshot') {
      const newMap = new Map();
      for (const vessel of msg.vessels) {
        newMap.set(vessel.mmsi, { ...vessel });
      }
      vesselMapRef.current = newMap;
      setVessels(new Map(newMap));
    } else if (msg.type === 'updates') {
      const currentMap = vesselMapRef.current;
      for (const vessel of msg.vessels) {
        const existing = currentMap.get(vessel.mmsi);
        currentMap.set(vessel.mmsi, { ...existing, ...vessel });
      }
      setVessels(new Map(currentMap));
    }

    const now = Date.now();
    if (now - lastStatsTimeRef.current >= 1000) {
      const elapsed = (now - lastStatsTimeRef.current) / 1000;
      setStats({
        vesselCount: vesselMapRef.current.size,
        updatesPerSecond: Math.round(updateCountRef.current / elapsed),
        lastUpdate: now
      });
      updateCountRef.current = 0;
      lastStatsTimeRef.current = now;
    }
  }, []);

  useEffect(() => {
    connect();

    return () => {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [connect]);

  const getVessel = useCallback((mmsi) => {
    return vesselMapRef.current.get(mmsi) || null;
  }, []);

  return {
    vessels,
    isConnected,
    stats,
    getVessel
  };
}
