import React from 'react';

const NAV_STATUS_MAP = {
  0: '航行中',
  1: '锚泊',
  2: '失控',
  3: '操纵受限',
  4: '吃水受限',
  5: '靠泊',
  6: '搁浅',
  7: '捕捞作业',
  8: '航行中'
};

function VesselPanel({ vessel, onClose }) {
  const formatSpeed = (sog) => {
    if (sog == null || sog === 102.3) return 'N/A';
    return `${sog.toFixed(1)} 节`;
  };

  const formatHeading = (deg) => {
    if (deg == null || deg >= 511) return 'N/A';
    return `${deg}°`;
  };

  const getNavStatus = (status) => {
    return NAV_STATUS_MAP[status] || `未知 (${status})`;
  };

  return (
    <div className="vessel-panel">
      <div className="vessel-panel-header">
        <span className="vessel-panel-title">船舶详情</span>
        <button className="vessel-panel-close" onClick={onClose}>×</button>
      </div>
      
      <div className="vessel-info-row">
        <span className="vessel-info-label">船名</span>
        <span className="vessel-info-value">{vessel.name || '未知'}</span>
      </div>
      <div className="vessel-info-row">
        <span className="vessel-info-label">MMSI</span>
        <span className="vessel-info-value">{vessel.mmsi}</span>
      </div>
      <div className="vessel-info-row">
        <span className="vessel-info-label">航速 (SOG)</span>
        <span className="vessel-info-value">{formatSpeed(vessel.sog)}</span>
      </div>
      <div className="vessel-info-row">
        <span className="vessel-info-label">航向 (COG)</span>
        <span className="vessel-info-value">{formatHeading(vessel.cog)}</span>
      </div>
      <div className="vessel-info-row">
        <span className="vessel-info-label">船首向 (HDG)</span>
        <span className="vessel-info-value">{formatHeading(vessel.heading)}</span>
      </div>
      <div className="vessel-info-row">
        <span className="vessel-info-label">航行状态</span>
        <span className="vessel-info-value">{getNavStatus(vessel.navStatus)}</span>
      </div>
      <div className="vessel-info-row">
        <span className="vessel-info-label">纬度</span>
        <span className="vessel-info-value">{vessel.latitude?.toFixed(5) || 'N/A'}</span>
      </div>
      <div className="vessel-info-row">
        <span className="vessel-info-label">经度</span>
        <span className="vessel-info-value">{vessel.longitude?.toFixed(5) || 'N/A'}</span>
      </div>
    </div>
  );
}

export default VesselPanel;
