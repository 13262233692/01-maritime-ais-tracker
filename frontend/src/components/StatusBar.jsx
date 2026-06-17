import React from 'react';
import { useAISWebSocket } from '../hooks/useAISWebSocket.js';

const STATUS_LABELS = {
  connected: { text: '已连接', class: 'connected' },
  connecting: { text: '连接中', class: 'connecting' },
  reconnecting: { text: '重连中', class: 'reconnecting' },
  disconnected: { text: '已断开', class: 'disconnected' },
  error: { text: '连接错误', class: 'error' }
};

function StatusBar() {
  const { isConnected, connectionStatus, stats } = useAISWebSocket();

  const statusInfo = STATUS_LABELS[connectionStatus] || STATUS_LABELS.disconnected;

  return (
    <div className="status-bar">
      <div className="status-item">
        <span className="status-label">连接状态</span>
        <span className={`status-value ${statusInfo.class}`}>
          ● {statusInfo.text}
        </span>
      </div>
      <div className="status-item">
        <span className="status-label">活动船舶</span>
        <span className="status-value">{stats.vesselCount}</span>
      </div>
      <div className="status-item">
        <span className="status-label">信号丢失</span>
        <span className={`status-value ${stats.staleVesselCount > 0 ? 'warning' : ''}`}>
          {stats.staleVesselCount}
        </span>
      </div>
      <div className="status-item">
        <span className="status-label">碰撞告警</span>
        <span className={`status-value ${stats.activeAlerts > 0 ? 'alert' : ''}`}>
          {stats.activeAlerts}
        </span>
      </div>
      <div className="status-item">
        <span className="status-label">更新速率</span>
        <span className="status-value">{stats.updatesPerSecond}/s</span>
      </div>
      {stats.latency != null && (
        <div className="status-item">
          <span className="status-label">延迟</span>
          <span className="status-value">{stats.latency}ms</span>
        </div>
      )}
    </div>
  );
}

export default StatusBar;
