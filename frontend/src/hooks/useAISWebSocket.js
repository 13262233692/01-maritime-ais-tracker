import { useState, useEffect, useRef, useCallback } from 'react';

const WS_URL = import.meta.env.VITE_WS_URL || 'ws://localhost:9000';
const RECONNECT_DELAY = 3000;
const MAX_RECONNECT_DELAY = 30000;
const HEARTBEAT_INTERVAL = 10000;
const CONNECTION_TIMEOUT = 30000;
const VESSEL_STALE_THRESHOLD = 30000;
const VESSEL_EXPIRE_THRESHOLD = 120000;

export function useAISWebSocket() {
  const [vessels, setVessels] = useState(new Map());
  const [trajectoryPredictions, setTrajectoryPredictions] = useState([]);
  const [collisionAlerts, setCollisionAlerts] = useState([]);
  const [isConnected, setIsConnected] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState('disconnected');
  const [stats, setStats] = useState({
    vesselCount: 0,
    staleVesselCount: 0,
    updatesPerSecond: 0,
    lastUpdate: null,
    latency: null,
    activeAlerts: 0
  });

  const wsRef = useRef(null);
  const vesselMapRef = useRef(new Map());
  const reconnectDelayRef = useRef(RECONNECT_DELAY);
  const updateCountRef = useRef(0);
  const lastStatsTimeRef = useRef(Date.now());
  const lastServerMsgRef = useRef(0);
  const heartbeatTimerRef = useRef(null);
  const connectionTimerRef = useRef(null);
  const staleCheckTimerRef = useRef(null);
  const reconnectingRef = useRef(false);
  const collisionAlertsRef = useRef([]);

  const connect = useCallback(() => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) return;
    if (reconnectingRef.current) return;

    reconnectingRef.current = true;
    setConnectionStatus('connecting');

    try {
      const ws = new WebSocket(WS_URL);
      wsRef.current = ws;

      ws.onopen = () => {
        console.log('[WS] Connected to AIS server');
        setIsConnected(true);
        setConnectionStatus('connected');
        reconnectDelayRef.current = RECONNECT_DELAY;
        reconnectingRef.current = false;
        lastServerMsgRef.current = Date.now();
        startHeartbeat();
        startStaleCheck();
        clearConnectionTimeout();
      };

      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          lastServerMsgRef.current = Date.now();
          handleMessage(data);
        } catch (err) {
          console.error('[WS] Failed to parse message:', err);
        }
      };

      ws.onclose = () => {
        console.log('[WS] Connection closed');
        setIsConnected(false);
        setConnectionStatus('disconnected');
        reconnectingRef.current = false;
        stopHeartbeat();
        stopStaleCheck();
        clearConnectionTimeout();
        scheduleReconnect();
      };

      ws.onerror = (err) => {
        console.error('[WS] WebSocket error:', err);
        setConnectionStatus('error');
      };

      setConnectionTimeout();

    } catch (err) {
      console.error('[WS] Failed to connect:', err);
      reconnectingRef.current = false;
      scheduleReconnect();
    }
  }, []);

  const setConnectionTimeout = useCallback(() => {
    clearConnectionTimeout();
    connectionTimerRef.current = setTimeout(() => {
      if (wsRef.current && wsRef.current.readyState === WebSocket.CONNECTING) {
        console.warn('[WS] Connection timeout');
        wsRef.current.close();
      }
    }, CONNECTION_TIMEOUT);
  }, []);

  const clearConnectionTimeout = useCallback(() => {
    if (connectionTimerRef.current) {
      clearTimeout(connectionTimerRef.current);
      connectionTimerRef.current = null;
    }
  }, []);

  const scheduleReconnect = useCallback(() => {
    const delay = reconnectDelayRef.current;
    reconnectDelayRef.current = Math.min(delay * 2, MAX_RECONNECT_DELAY);
    setConnectionStatus('reconnecting');
    setTimeout(connect, delay);
  }, [connect]);

  const startHeartbeat = useCallback(() => {
    stopHeartbeat();
    heartbeatTimerRef.current = setInterval(() => {
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        try {
          wsRef.current.send(JSON.stringify({ type: 'ping' }));
        } catch (e) {
          console.warn('[WS] Failed to send ping:', e.message);
        }
      }

      const now = Date.now();
      if (now - lastServerMsgRef.current > CONNECTION_TIMEOUT) {
        console.warn('[WS] Server timeout, closing connection');
        if (wsRef.current) {
          wsRef.current.close();
        }
      }
    }, HEARTBEAT_INTERVAL);
  }, []);

  const stopHeartbeat = useCallback(() => {
    if (heartbeatTimerRef.current) {
      clearInterval(heartbeatTimerRef.current);
      heartbeatTimerRef.current = null;
    }
  }, []);

  const startStaleCheck = useCallback(() => {
    stopStaleCheck();
    staleCheckTimerRef.current = setInterval(() => {
      checkStaleVessels();
    }, 5000);
  }, []);

  const stopStaleCheck = useCallback(() => {
    if (staleCheckTimerRef.current) {
      clearInterval(staleCheckTimerRef.current);
      staleCheckTimerRef.current = null;
    }
  }, []);

  const checkStaleVessels = useCallback(() => {
    const now = Date.now();
    const vesselMap = vesselMapRef.current;
    let staleCount = 0;
    let changed = false;

    for (const [mmsi, vessel] of vesselMap) {
      const lastUpdate = vessel._lastUpdate || 0;
      const age = now - lastUpdate;
      const isStale = age > VESSEL_STALE_THRESHOLD;
      const isExpired = age > VESSEL_EXPIRE_THRESHOLD;

      if (isExpired) {
        vesselMap.delete(mmsi);
        changed = true;
        continue;
      }

      if (isStale) {
        staleCount++;
        if (!vessel._stale) {
          vessel._stale = true;
          changed = true;
        }
      } else if (vessel._stale) {
        vessel._stale = false;
        changed = true;
      }
    }

    if (changed) {
      setVessels(new Map(vesselMap));
    }

    setStats(prev => ({
      ...prev,
      staleVesselCount: staleCount
    }));
  }, []);

  const handleMessage = useCallback((msg) => {
    updateCountRef.current++;

    if (msg.type === 'snapshot') {
      const newMap = new Map();
      const now = Date.now();
      for (const vessel of msg.vessels) {
        newMap.set(vessel.mmsi, { ...vessel, _lastUpdate: now, _stale: false });
      }
      vesselMapRef.current = newMap;
      setVessels(new Map(newMap));
    } else if (msg.type === 'updates') {
      const currentMap = vesselMapRef.current;
      const now = Date.now();
      for (const vessel of msg.vessels) {
        const existing = currentMap.get(vessel.mmsi);
        currentMap.set(vessel.mmsi, { ...existing, ...vessel, _lastUpdate: now, _stale: false });
      }
      setVessels(new Map(currentMap));
    } else if (msg.type === 'trajectory_predictions') {
      setTrajectoryPredictions(msg.predictions || []);
    } else if (msg.type === 'collision_alerts') {
      setCollisionAlerts(prev => {
        const existing = prev || [];
        const newAlerts = msg.alerts || [];
        const merged = [...newAlerts, ...existing].slice(0, 20);
        collisionAlertsRef.current = merged;
        return merged;
      });
    }

    const now = Date.now();
    if (now - lastStatsTimeRef.current >= 1000) {
      const elapsed = (now - lastStatsTimeRef.current) / 1000;
      const latency = msg.serverTime ? now - msg.serverTime : null;

      setStats(prev => ({
        ...prev,
        vesselCount: vesselMapRef.current.size,
        updatesPerSecond: Math.round(updateCountRef.current / elapsed),
        lastUpdate: now,
        latency: latency || prev.latency,
        activeAlerts: collisionAlertsRef.current.length
      }));

      updateCountRef.current = 0;
      lastStatsTimeRef.current = now;
    }
  }, []);

  const getVessel = useCallback((mmsi) => {
    return vesselMapRef.current.get(mmsi) || null;
  }, []);

  useEffect(() => {
    connect();

    return () => {
      stopHeartbeat();
      stopStaleCheck();
      clearConnectionTimeout();
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, [connect, stopHeartbeat, stopStaleCheck, clearConnectionTimeout]);

  return {
    vessels,
    trajectoryPredictions,
    collisionAlerts,
    isConnected,
    connectionStatus,
    stats,
    getVessel
  };
}
