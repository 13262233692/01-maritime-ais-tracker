import React from 'react';
import { useAISWebSocket } from '../hooks/useAISWebSocket.js';

function StatusBar() {
  const { isConnected, stats } = useAISWebSocket();

  return (
    <div className="status-bar">
      <div className="status-item">
        <span className="status-label">连接状态</span>
        <span className={`status-value ${isConnected ? 'connected' : 'disconnected'}`}>
          {isConnected ? '● 已连接' : '● 断开'}
        </span>
      </div>
      <div className="status-item">
        <span className="status-label">船舶数量</span>
        <span className="status-value">{stats.vesselCount}</span>
      </div>
      <div className="status-item">
        <span className="status-label">更新速率</span>
        <span className="status-value">{stats.updatesPerSecond}/s</span>
      </div>
    </div>
  );
}

export default StatusBar;
