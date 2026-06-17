import React, { useState } from 'react';
import VesselMap from './components/VesselMap.jsx';
import StatusBar from './components/StatusBar.jsx';
import VesselPanel from './components/VesselPanel.jsx';
import './App.css';

function App() {
  const [selectedVessel, setSelectedVessel] = useState(null);

  return (
    <div className="app-container">
      <header className="app-header">
        <div className="header-left">
          <div className="logo">🚢</div>
          <div>
            <h1>远洋航运船舶位置实时监控系统</h1>
            <p className="subtitle">Maritime AIS Vessel Tracking System</p>
          </div>
        </div>
        <div className="header-right">
          <StatusBar />
        </div>
      </header>

      <main className="app-main">
        <VesselMap onVesselSelect={setSelectedVessel} />
        {selectedVessel && (
          <VesselPanel vessel={selectedVessel} onClose={() => setSelectedVessel(null)} />
        )}
      </main>
    </div>
  );
}

export default App;
