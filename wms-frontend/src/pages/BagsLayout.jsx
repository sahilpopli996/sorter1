// src/pages/BagsLayout.jsx
import React, { useEffect, useState, useMemo } from "react";
import axios from "axios";
import { Dialog } from "primereact/dialog";
import { ProgressSpinner } from "primereact/progressspinner";
import { Toast } from "primereact/toast";
import { BAG_LAYOUT } from "../utils/bagLayoutMap";
import "../styles/BagsLayout.css";

const API_BASE = "http://localhost:5001/api";

const BagsLayout = () => {
  const [bags, setBags] = useState([]);
  const [loading, setLoading] = useState(true);

  const [dialogVisible, setDialogVisible] = useState(false);
  const [selectedBag, setSelectedBag] = useState(null);
  const [bagWbns, setBagWbns] = useState([]);
  const [loadingWbns, setLoadingWbns] = useState(false);

  const toastRef = React.useRef(null);

  useEffect(() => {
    const fetch = async () => {
      try {
        const res = await axios.get(`${API_BASE}/bags/summary`);
        setBags(res.data.bags || []);
      } catch {
        toastRef.current?.show({ severity:"error", summary:"Error", detail:"Failed to load bags" });
      } finally {
        setLoading(false);
      }
    };
    fetch();
    const i = setInterval(fetch, 5000);
    return () => clearInterval(i);
  }, []);

  const bagMap = useMemo(() => {
    const m = {};
    bags.forEach(b => m[b.bag_code] = b.count);
    return m;
  }, [bags]);

  const openBag = async (code) => {
    setSelectedBag(code);
    setDialogVisible(true);
    setLoadingWbns(true);
    try {
      const res = await axios.get(`${API_BASE}/bags/${code}/wbns`);
      setBagWbns(res.data.wbns || []);
    } finally {
      setLoadingWbns(false);
    }
  };

  const renderBag = (code) => {
    const count = bagMap[code] || 0;
    return (
      <div
        key={code}
        className={`bag-tile ${count > 0 ? "active" : ""}`}
        onClick={() => openBag(code)}
      >
        <div className="bag-code">{code}</div>
        <div className="bag-count">{count}</div>
      </div>
    );
  };

  const renderBlock = (rows) => (
    <div className="bags-block">
      {rows.map((row, i) => (
        <div key={i} className="bags-row">
          {row.map(renderBag)}
        </div>
      ))}
    </div>
  );

  return (
    <div className="bags-page">
      <Toast ref={toastRef} />
      

      {loading ? (
        <div className="bags-loading"><ProgressSpinner /></div>
      ) : (
        <div className="bags-layout">

          {/* TOP */}
          <div className="bags-section">
            {renderBlock(BAG_LAYOUT.top.left)}
            {renderBlock(BAG_LAYOUT.top.middle)}
            {renderBlock(BAG_LAYOUT.top.right)}
          </div>

          <div className="trolley">T R O L L E Y</div>

          {/* BOTTOM */}
          <div className="bags-section">
            {renderBlock(BAG_LAYOUT.bottom.left)}
            <div className="bags-spacer" />
            {renderBlock(BAG_LAYOUT.bottom.right)}
          </div>
        </div>
      )}

      <Dialog
        header={`Bag ${selectedBag}`}
        visible={dialogVisible}
        style={{ width: 380 }}
        onHide={() => setDialogVisible(false)}
        modal
      >
        {loadingWbns ? <ProgressSpinner /> :
          bagWbns.length === 0
            ? <div className="empty-text">No parcels</div>
            : <ul className="wbn-list">{bagWbns.map(w => <li key={w}>{w}</li>)}</ul>
        }
      </Dialog>
    </div>
  );
};

export default BagsLayout;
