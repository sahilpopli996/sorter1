// src/pages/BagManagement.jsx
import React, { useEffect, useState, useCallback, useMemo } from "react";
import axios from "axios";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { Dropdown } from "primereact/dropdown";
import { MultiSelect } from "primereact/multiselect";
import { InputText } from "primereact/inputtext";
import { SelectButton } from "primereact/selectbutton";
import { Toast } from "primereact/toast";
import { ConfirmDialog, confirmDialog } from "primereact/confirmdialog";
import Swal from "sweetalert2";


import "../styles/BagManagement.css";

const API_BASE = "http://localhost:5001/api";
const isAdmin = () => localStorage.getItem("username") === "admin";


const BagManagement = () => {
  // Table states
  const [data, setData] = useState([]);
  const [totalRecords, setTotalRecords] = useState(0);
  const [loading, setLoading] = useState(false);

  const [page, setPage] = useState(0);     // 0-index
  const [first, setFirst] = useState(0);
  const [limit, setLimit] = useState(100);

  // Filters
  const [filterBagCode, setFilterBagCode] = useState("");
  const [filterRejCode, setFilterRejCode] = useState("");

  // Summary counts
  const regularCount = data.filter(r => r.type === "REGULAR").length;
  const rejectedCount = data.filter(r => r.type === "REJECTED").length;

  // Dialog states
  const [dialogVisible, setDialogVisible] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editingRow, setEditingRow] = useState(null);

  const [formType, setFormType] = useState("REGULAR");
  const [bagCode, setBagCode] = useState(null);
  const [ptlId, setPtlId] = useState("");
  const [rejectionCodes, setRejectionCodes] = useState([]);

  const toastRef = React.useRef(null);

// Dropdown Bag Codes (D001–D100 + R001–R010)
const bagCodeOptions = useMemo(() => {
  const list = [];

  // Regular bags (D001–D100)
  for (let i = 1; i <= 100; i++) {
    const code = `D${String(i).padStart(3, "0")}`;
    list.push({ label: code, value: code });
  }

  // Rejected bags (R001–R010)
  for (let i = 1; i <= 10; i++) {
    const code = `R${String(i).padStart(3, "0")}`;
    list.push({ label: code, value: code });
  }

  return list;
}, []);

  // Rejection master list
  const rejectionOptions = [
    "DBO", "IBO", "MSE", "NDIM_UD", "NDIM_OD", "UK", "MR", "DNF", "UNX", "HV", "REJ", "NSZ", "AR", "LMM", "DUP"
  ].map(v => ({ label: v, value: v }));

  // ------------------- Fetch Page -------------------
  const fetchPage = useCallback(async (p = page, l = limit) => {
    try {
      setLoading(true);

      const params = {
        page: p + 1,
        limit: l,
        bag_code: filterBagCode || undefined,
        rejection_code: filterRejCode || undefined,
      };

      const res = await axios.get(`${API_BASE}/bag-mappings`, { params });

      if (res.data.success) {
        setData(res.data.rows);
        setTotalRecords(res.data.total);
      }

    } catch (err) {
      console.error(err);
      toastRef.current?.show({
        severity: "error",
        summary: "Error",
        detail: "Failed to load bag mappings.",
      });
    } finally {
      setLoading(false);
    }
  }, [page, limit, filterBagCode, filterRejCode]);

  useEffect(() => {
    fetchPage();
  }, []);

  // ------------------- Search + Refresh -------------------
  const handleRefresh = () => {
    setPage(0);
    setFirst(0);
    fetchPage(0, limit);
  };

  // ------------------- Open Dialogs -------------------
  const resetForm = () => {
    setFormType("REGULAR");
    setBagCode(null);
    setPtlId("");
    setRejectionCodes([]);
    setEditingRow(null);
  };

  const openNew = () => {
    resetForm();
    setDialogVisible(true);
  };

  const openEdit = (row) => {
    setEditingRow(row);
    setFormType(row.type);
    setBagCode(row.bag_code);
    setPtlId(row.ptl_id || "");
    setRejectionCodes(row.rejection_codes || []);
    setDialogVisible(true);
  };

  // ------------------- Save Mapping -------------------
  const handleSave = async () => {

    if (!bagCode) {
      toastRef.current.show({ severity: "warn", summary: "Missing", detail: "Bag code required" });
      return;
    }

    if (formType === "REGULAR") {
      if (!ptlId.trim()) {
        toastRef.current.show({ severity: "warn", summary: "PTL required", detail: "Enter PTL ID" });
        return;
      }
    }

    const payload = {
      bag_code: bagCode,
      type: formType,
      ptl_id: formType === "REGULAR" ? ptlId.trim() : null,
      rejection_codes: formType === "REJECTED" ? rejectionCodes : []
    };

    try {
      setSaving(true);

      if (editingRow) {
        await axios.put(`${API_BASE}/bag-mappings/${editingRow.id}`, payload);
      } else {
        await axios.post(`${API_BASE}/bag-mappings`, payload);
      }

      setDialogVisible(false);
      handleRefresh();

    } catch (err) {
      console.error(err);
      Swal.fire({
        icon: "warning",
        title: "Action Blocked",
        text: err.response?.data?.error || "Operation not allowed",
        confirmButtonText: "OK"
      });
    } finally {
      setSaving(false);
    }
  };

  // ------------------- Delete -------------------
  const deleteRow = (row) => {
    confirmDialog({
      header: "Delete Mapping",
      message: `Delete bag ${row.bag_code}?`,
      acceptClassName: "p-button-danger",
      accept: async () => {
        try {
          await axios.delete(`${API_BASE}/bag-mappings/${row.id}`);
          handleRefresh();
        } catch (err) {
          Swal.fire({
            icon: "warning",
            title: "Action Blocked",
            text: err.response?.data?.error || "Operation not allowed",
            confirmButtonText: "OK"
          });
        }
      }
    });
  };

  const triggerNodeRedClearAll = async () => {
  try {
    await axios.post("http://localhost:1880/clear-all-bags", {
      payload: true,
    });
  } catch (err) {
    console.error("Node-RED trigger failed", err);
    // optional: show warning but don't block main action
    toastRef.current?.show({
      severity: "warn",
      summary: "Node-RED",
      detail: "Failed to notify Node-RED",
    });
  }
};

  const handleClearAllBags = () => {
  if (!isAdmin()) {
    Swal.fire("Permission Denied", "Only admin can perform this action", "error");
    return;
  }

  Swal.fire({
    title: "⚠️ Clear ALL Bags?",
    html: `
      <b>This will remove ALL parcels from ALL bags.</b><br/>
      This action cannot be undone.
    `,
    icon: "warning",
    showCancelButton: true,
    confirmButtonText: "Yes, Clear All",
    cancelButtonText: "Cancel",
    confirmButtonColor: "#d33",
  }).then(async (result) => {
    if (!result.isConfirmed) return;

    try {
      await axios.post(`${API_BASE}/bag-mappings/clear-all-wbns`);

      toastRef.current?.show({
        severity: "success",
        summary: "Cleared",
        detail: "All bags have been cleared successfully",
      });

      handleRefresh();
    } catch (err) {
      Swal.fire(
        "Failed",
        err.response?.data?.error || "Clear operation failed",
        "error"
      );
    }
  });
};

  const clearBagWbns = (row) => {
  if (!isAdmin()) {
    Swal.fire({
      icon: "error",
      title: "Permission Denied",
      text: "Only admin can clear WBNs from a bag",
    });
    return;
  }

  confirmDialog({
    header: "Clear Bag WBNs",
    message: `This will remove ALL parcels from bag ${row.bag_code}. Continue?`,
    icon: "pi pi-exclamation-triangle",
    acceptClassName: "p-button-danger",
    accept: async () => {
      try {
  // 1. Clear bags in backend
  await axios.post(`${API_BASE}/bag-mappings/clear-all-wbns`);

  // 2. Notify Node-RED (TRUE)
  await triggerNodeRedClearAll();

  toastRef.current?.show({
    severity: "success",
    summary: "Cleared",
    detail: "All bags cleared & Node-RED notified",
  });

  handleRefresh();
} catch (err) {
  Swal.fire(
    "Failed",
    err.response?.data?.error || "Clear operation failed",
    "error"
  );
}
    },
  });
};

  // ------------------- Table Templates -------------------
  const typeTemplate = (row) =>
    <span className={`bm-type-tag bm-type-${row.type.toLowerCase()}`}>{row.type}</span>;

  const rejTemplate = (row) =>
    row.rejection_codes?.length ? row.rejection_codes.join(", ") : <span className="bm-muted">—</span>;

  const updatedAtTemplate = (row) =>
    row.updated_at ? new Date(row.updated_at).toLocaleString() : "—";

  const actionsTemplate = (row) => (
    <div className="bm-actions">
      <Button icon="pi pi-pencil" className="p-button-text bm-btn-edit" onClick={() => openEdit(row)} />
      <Button icon="pi pi-trash" className="p-button-text p-button-danger bm-btn-delete" onClick={() => deleteRow(row)} />
       <Button icon="pi pi-times-circle" className="p-button-text p-button-warning bm-btn-clear" tooltip="Clear all WBNs" tooltipOptions={{ position: "top" }} onClick={() => clearBagWbns(row)} disabled={!isAdmin()}/>
    </div>
  );

  // ------------------- UI -------------------
  return (
    <div className="bm-page">
      <Toast ref={toastRef} />
      <ConfirmDialog />

      {/* Header */}
      <div className="bm-header">
        <div>
          <h1 className="bm-title">Bag Manager</h1>
          <p className="bm-subtitle">Manage Regular & Rejected bags and mappings</p>
        </div>

        <div className="bm-header-actions">
          <InputText
            value={filterBagCode}
            onChange={(e) => setFilterBagCode(e.target.value)}
            placeholder="Search Bag Code"
            style={{ width: "150px" }}
          />

          <InputText
            value={filterRejCode}
            onChange={(e) => setFilterRejCode(e.target.value)}
            placeholder="Search Rejection Code"
            style={{ width: "170px" }}
          />

          <Button label="Refresh" icon="pi pi-refresh" onClick={handleRefresh} className="p-button-text bm-btn-refresh" />
          {isAdmin() && (
  <Button
    label="Clear All Bags"
    icon="pi pi-trash"
    className="p-button-danger bm-btn-clear-all"
    onClick={handleClearAllBags}
  />
)}

          <Button label="New Bag" icon="pi pi-plus" className="bm-btn-new" onClick={openNew} />
        </div>
      </div>

      {/* Highlight Summary */}
      <div style={{ display: "flex", gap: "1rem" }}>
        <div className="bm-table-card" style={{ padding: "0.75rem 1rem" }}>
          <strong>Total Bags: </strong>{totalRecords}
        </div>
        <div className="bm-table-card" style={{ padding: "0.75rem 1rem" }}>
          <strong>Regular: </strong>{regularCount}
        </div>
        <div className="bm-table-card" style={{ padding: "0.75rem 1rem" }}>
          <strong>Rejected: </strong>{rejectedCount}
        </div>
      </div>

      {/* Table */}
      <div className="bm-table-card">
        <DataTable
          value={data}
          lazy
          paginator
          first={first}
          rows={limit}
          totalRecords={totalRecords}
          loading={loading}
          rowsPerPageOptions={[20, 50, 100]}
          onPage={(e) => {
            setFirst(e.first);
            setLimit(e.rows);
            setPage(e.page);
            fetchPage(e.page, e.rows);
          }}
          className="bm-table"
          scrollable
          scrollHeight="65vh"
        >
          <Column field="bag_code" header="Bag Code" style={{ width: "120px" }} />
          <Column field="type" header="Type" body={typeTemplate} style={{ width: "140px" }} />
          <Column field="ptl_id" header="PTL ID" style={{ width: "120px" }} />
          <Column field="rejection_codes" header="Rejection Codes" body={rejTemplate} />
          <Column field="updated_at" header="Updated At" body={updatedAtTemplate} style={{ width: "200px" }} />
          <Column header="Actions" body={actionsTemplate} style={{ width: "120px" }} />
        </DataTable>
      </div>

      {/* Dialog */}
      <Dialog
        visible={dialogVisible}
        header={editingRow ? "Edit Bag Mapping" : "New Bag Mapping"}
        onHide={() => setDialogVisible(false)}
        className="bm-dialog"
        modal
        footer={
          <div className="bm-dialog-footer">
            <Button label="Cancel" className="p-button-text" onClick={() => setDialogVisible(false)} />
            <Button label={saving ? "Saving..." : "Save"} icon="pi pi-check" onClick={handleSave} disabled={saving} />
          </div>
        }
      >
        <div className="bm-dialog-body">

          <label className="bm-label">Bag Type</label>
          <SelectButton
            value={formType}
            onChange={(e) => setFormType(e.value)}
            options={[
              { label: "Regular", value: "REGULAR" },
              { label: "Rejected", value: "REJECTED" },
            ]}
            disabled={!!editingRow}
          />

          <label className="bm-label">Bag Code</label>
          <Dropdown
            value={bagCode}
            options={bagCodeOptions}
            onChange={(e) => setBagCode(e.value)}
            placeholder="Select Bag Code"
            disabled={!!editingRow}
            className="bm-dropdown"
          />

          {formType === "REGULAR" && (
            <>
              <label className="bm-label">PTL ID</label>
              <InputText
                value={ptlId}
                onChange={(e) => setPtlId(e.target.value)}
                className="bm-input"
              />
            </>
          )}

          {formType === "REJECTED" && (
            <>
              <label className="bm-label">Rejection Codes</label>
              <MultiSelect
                value={rejectionCodes}
                options={rejectionOptions}
                onChange={(e) => setRejectionCodes(e.value)}
                display="chip"
                className="bm-multiselect"
              />
            </>
          )}

        </div>
      </Dialog>
    </div>
  );
};

export default BagManagement;
