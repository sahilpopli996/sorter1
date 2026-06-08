import React, { useState, useEffect, useRef } from "react";
import axios from "axios";
import { TabView, TabPanel } from "primereact/tabview";
import { InputText } from "primereact/inputtext";
import { InputNumber } from "primereact/inputnumber";
import { InputSwitch } from "primereact/inputswitch";
import { Button } from "primereact/button";
import { Toast } from "primereact/toast";
import { Card } from "primereact/card";
import { Divider } from "primereact/divider";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Dialog } from "primereact/dialog";
import { Dropdown } from "primereact/dropdown";
import RegexEditor from "../pages/RegexEditor";
import "../styles/SettingsPage.css";

const SettingsPage = () => {
  const [activeIndex, setActiveIndex] = useState(0);
  const toast = useRef(null);
  const [loading, setLoading] = useState(false);
  const [syncState, setSyncState] = useState("synced"); // "synced", "unsaved", "saving"
  const [users, setUsers] = useState([]);
  const [userDialog, setUserDialog] = useState(false);
  const [editingUser, setEditingUser] = useState(null);

  const [userForm, setUserForm] = useState({
    username: "",
    password: "",
    role: "Operator",
  });

  const roleOptions = [{ label: "Operator", value: "Operator" }];

  const [settings, setSettings] = useState({
    sorter_name: "",
    state: "",
    center_name: "",
    data_incoming: false,
    live_fetching: false,
    source: "",
    source_id: "",
    source_type: "",
    secondary_api_token: "",
    primary_api_token: "",
    weight_api_token: "",
    bag_seal_api_token: "",
    bagseal_bi: "",
    bagseal_bt: "",
    primary_api: false,
    secondary_api: false,
    bagseal_api: false,
    gi_api: false,
    weight_api: false,
    calibration_api: false,
    calibration_wbn: "",
    calibration_length: null,
    calibration_width: null,
    calibration_height: null,
    calibration_weight: null,
    calibration_real_volume: null,
    calibration_length_tolerance: null,
    calibration_width_tolerance: null,
    calibration_height_tolerance: null,
    calibration_weight_tolerance: null,
    calibration_real_volume_tolerance: null,
    calibration_threshold: null,
    box_length_min: null,
    box_length_max: null,
    box_width_min: null,
    box_width_max: null,
    box_height_min: null,
    box_height_max: null,
    box_weight_min: null,
    box_weight_max: null,
    cuttoff_volume: null
  });

  const [originalSettings, setOriginalSettings] = useState({});

  useEffect(() => {
    fetchSettings();
  }, []);

  const fetchSettings = async () => {
    try {
      const res = await axios.get("http://localhost:5001/api/settings/settings-get");
      setSettings(res.data);
      setOriginalSettings(res.data);
      setSyncState("synced");
    } catch (err) {
      toast.current.show({
        severity: "error",
        summary: "Fetch Failed",
        detail: "Unable to load settings from server.",
        life: 3000,
      });
    }
  };

  const handleChange = (key, value) => {
    setSettings((prev) => {
      const updated = { ...prev, [key]: value };

      // compare to original to show unsaved badge
      const changed = JSON.stringify(updated) !== JSON.stringify(originalSettings);
      setSyncState(changed ? "unsaved" : "synced");

      return updated;
    });
  };

  const handleSave = async () => {
    setLoading(true);
    setSyncState("saving");
    try {
      await axios.put("http://localhost:5001/api/settings/settings-update", settings);
      setOriginalSettings(settings);
      setSyncState("synced");
      toast.current.show({
        severity: "success",
        summary: "Saved",
        detail: "Settings updated successfully!",
        life: 2500,
      });
    } catch (err) {
      setSyncState("unsaved");
      toast.current.show({
        severity: "error",
        summary: "Save Failed",
        detail: "Failed to update settings.",
        life: 2500,
      });
    } finally {
      setLoading(false);
    }
  };

  const handlePush = async () => {
    setLoading(true);

    try {
      await axios.post("http://localhost:5001/api/settings/settings-push-nodered");

      toast.current.show({
        severity: "success",
        summary: "Pushed",
        detail: "Settings pushed to sorter (Node-RED) successfully!",
        life: 2500,
      });

    } catch (err) {
      console.error(err);
      toast.current.show({
        severity: "error",
        summary: "Push Failed",
        detail: "Failed to push settings to sorter.",
        life: 3000,
      });
    } finally {
      setLoading(false);
    }
  };

  const fetchUsers = async () => {
    try {
      const res = await axios.get("http://localhost:5001/api/operators");

      // ✅ force array
      const list = Array.isArray(res.data) ? res.data : [];
      setUsers(list);

    } catch (err) {
      console.error(err);
      setUsers([]); // prevent crash
    }
  };

  const openAddUser = () => {
    setEditingUser(null);
    setUserForm({ username: "", password: "", role: "Operator" });
    setUserDialog(true);
  };

  const openEditUser = (row) => {
    setEditingUser(row);
    setUserForm({ username: row.username, password: "", role: row.role });
    setUserDialog(true);
  };

  const saveUser = async () => {
    try {
      if (editingUser) {
        await axios.put(
          `http://localhost:5001/api/operators/${editingUser.id}`,
          userForm
        );
      } else {
        await axios.post("http://localhost:5001/api/operators", userForm);
      }

      setUserDialog(false);
      fetchUsers();

      toast.current.show({
        severity: "success",
        summary: "Success",
        detail: editingUser ? "User updated" : "User created",
        life: 2500,
      });
    } catch (err) {
      console.error(err);
      toast.current.show({
        severity: "error",
        summary: "Failed",
        detail: "Operation failed",
        life: 3000,
      });
    }
  };

  const deleteUser = async (row) => {
    try {
      await axios.delete(`http://localhost:5001/api/operators/${row.id}`);
      fetchUsers();
    } catch (err) {
      console.error(err);
    }
  };


  const getSyncBadge = () => {
    if (syncState === "synced")
      return <span className="sync-badge synced"><i className="pi pi-check-circle"></i> Synced</span>;
    if (syncState === "unsaved")
      return <span className="sync-badge unsaved"><i className="pi pi-exclamation-triangle"></i> Unsaved Changes</span>;
    if (syncState === "saving")
      return <span className="sync-badge saving"><i className="pi pi-spin pi-spinner"></i> Saving...</span>;
  };

  return (
    <div className="settings-container">
      <Toast ref={toast} />

      <div className="settings-header">
        <div className="settings-heading">
          <h2><i className="pi pi-cog header-icon"></i> System Settings</h2>
          <p>Configure sorter machine parameters and API integrations below.</p>
        </div>

        <div className="header-actions">
          {getSyncBadge()}
          <Button
            label="Save Changes"
            icon="pi pi-check-circle"
            className="save-btn-modern"
            onClick={handleSave}
            loading={loading}
          />
        </div>
        <div className="header-actions">
          <Button
            label="Push to Sorter"
            icon="pi pi-arrow-right"
            className="push-btn-modern"
            onClick={handlePush}
            loading={loading}
          />
        </div>
      </div>

      <Card className="settings-card">
        <TabView
          activeIndex={activeIndex}
          onTabChange={(e) => {
            setActiveIndex(e.index);
            if (e.index === 2) fetchUsers(); // Users tab index
          }}
          className="settings-tabs-modern"
        >
          {/* SORTER TAB */}
          <TabPanel header={<><i className="pi pi-box"></i> Sorter</>}>
            <Divider align="left">
              <span className="section-title"><i className="pi pi-cog"></i> Sorter Configuration</span>
            </Divider>

            <div className="form-grid">
              <div className="form-group">
                <label><i className="pi pi-tag label-icon"></i> Sorter Name</label>
                <InputText value={settings.sorter_name || ""} onChange={(e) => handleChange("sorter_name", e.target.value)} />
              </div>
              <div className="form-group">
                <label><i className="pi pi-map-marker label-icon"></i> State</label>
                <InputText value={settings.state || ""} onChange={(e) => handleChange("state", e.target.value)} />
              </div>
              <div className="form-group">
                <label><i className="pi pi-building label-icon"></i> Center Name</label>
                <InputText value={settings.center_name || ""} onChange={(e) => handleChange("center_name", e.target.value)} />
              </div>
              <div className="form-group switch-group">
                <label><i className="pi pi-bolt label-icon"></i> Data Incoming</label>
                <InputSwitch checked={settings.data_incoming} onChange={(e) => handleChange("data_incoming", e.value)} />
              </div>
              <div className="form-group switch-group">
                <label><i className="pi pi-bolt label-icon"></i> Live fetching</label>
                <InputSwitch checked={settings.live_fetching} onChange={(e) => handleChange("live_fetching", e.value)} />
              </div>
              <div className="form-group">
                <label><i className="pi pi-database label-icon"></i> Cut off Volume </label>
                <InputNumber value={settings.cuttoff_volume || null} onValueChange={(e) => handleChange("cuttoff_volume", e.value)} />
              </div>
            </div>
          </TabPanel>

          {/* API TAB */}
          <TabPanel header={<><i className="pi pi-server"></i> APIs</>}>
            <Divider align="left">
              <span className="section-title"><i className="pi pi-link"></i> API Configuration</span>
            </Divider>

            <div className="form-grid">
              <div className="form-group">
                <label><i className="pi pi-database label-icon"></i> Source</label>
                <InputText value={settings.source || ""} onChange={(e) => handleChange("source", e.target.value)} />
              </div>
              <div className="form-group">
                <label><i className="pi pi-id-card label-icon"></i> Source ID</label>
                <InputText value={settings.source_id || ""} onChange={(e) => handleChange("source_id", e.target.value)} />
              </div>
              <div className="form-group">
                <label><i className="pi pi-sliders-h label-icon"></i> Source Type</label>
                <InputText value={settings.source_type || ""} onChange={(e) => handleChange("source_type", e.target.value)} />
              </div>
              <div className="form-group">
                <label><i className="pi pi-key label-icon"></i> Secondary API Token</label>
                <InputText value={settings.secondary_api_token || ""} onChange={(e) => handleChange("secondary_api_token", e.target.value)} />
              </div>
              <div className="form-group">
                <label><i className="pi pi-key label-icon"></i> Primary API Token</label>
                <InputText value={settings.primary_api_token || ""} onChange={(e) => handleChange("primary_api_token", e.target.value)} />
              </div>
              <div className="form-group">
                <label><i className="pi pi-key label-icon"></i> weight API Token</label>
                <InputText value={settings.weight_api_token || ""} onChange={(e) => handleChange("weight_api_token", e.target.value)} />
              </div>
              <div className="form-group">
                <label><i className="pi pi-lock label-icon"></i> Bag Seal API Token</label>
                <InputText value={settings.bag_seal_api_token || ""} onChange={(e) => handleChange("bag_seal_api_token", e.target.value)} />
              </div>
              <div className="form-group switch-group">
                <label><i className="pi pi-bolt label-icon"></i> Primary Api</label>
                <InputSwitch checked={settings.primary_api} onChange={(e) => handleChange("primary_api", e.value)} />
              </div>
              <div className="form-group switch-group">
                <label><i className="pi pi-bolt label-icon"></i> Secondary Api</label>
                <InputSwitch checked={settings.secondary_api} onChange={(e) => handleChange("secondary_api", e.value)} />
              </div>
              <div className="form-group switch-group">
                <label><i className="pi pi-bolt label-icon"></i> Bag Seal Api</label>
                <InputSwitch checked={settings.bagseal_api} onChange={(e) => handleChange("bagseal_api", e.value)} />
              </div>
              <div className="form-group switch-group">
                <label><i className="pi pi-bolt label-icon"></i> Gi Api</label>
                <InputSwitch checked={settings.gi_api} onChange={(e) => handleChange("gi_api", e.value)} />
              </div>
              <div className="form-group switch-group">
                <label><i className="pi pi-bolt label-icon"></i> weight Api</label>
                <InputSwitch checked={settings.weight_api} onChange={(e) => handleChange("weight_api", e.value)} />
              </div>
              <div className="form-group switch-group">
                <label><i className="pi pi-bolt label-icon"></i> Calibration Api</label>
                <InputSwitch checked={settings.calibration_api} onChange={(e) => handleChange("calibration_api", e.value)} />
              </div>
            </div>
          </TabPanel>

          {/* USERS TAB */}
          <TabPanel header={<><i className="pi pi-users"></i> Users</>}>
            <div className="users-header">
              <Button
                label="+ Add"
                icon="pi pi-plus"
                className="p-button-sm p-button-success"
                onClick={openAddUser}
              />
            </div>

            <DataTable value={users || []} className="p-datatable-sm" stripedRows>
              <Column header="S.No" body={(_, opt) => opt.rowIndex + 1} />
              <Column field="username" header="Username" />
              <Column
                header="Actions"
                body={(row) => (
                  <div style={{ display: "flex", gap: "0.5rem" }}>
                    <Button
                      icon="pi pi-pencil"
                      className="p-button-sm p-button-info"
                      onClick={() => openEditUser(row)}
                    />
                    <Button
                      icon="pi pi-trash"
                      className="p-button-sm p-button-danger"
                      onClick={() => deleteUser(row)}
                    />
                  </div>
                )}
              />
            </DataTable>

            {/* ADD / EDIT USER DIALOG */}
            <Dialog
              header={editingUser ? "Edit User" : "Add User"}
              visible={userDialog}
              style={{ width: "350px" }}
              onHide={() => setUserDialog(false)}
            >
              <div className="p-fluid">
                <div className="field">
                  <label>Username</label>
                  <InputText
                    value={userForm.username}
                    onChange={(e) =>
                      setUserForm({ ...userForm, username: e.target.value })
                    }
                  />
                </div>

                <div className="field">
                  <label>Password</label>
                  <InputText
                    type="text"
                    value={userForm.password}
                    onChange={(e) =>
                      setUserForm({ ...userForm, password: e.target.value })
                    }
                  />
                </div>

                <div className="field">
                  <label>Role</label>
                  <Dropdown
                    value={userForm.role}
                    options={roleOptions}
                    onChange={(e) =>
                      setUserForm({ ...userForm, role: e.value })
                    }
                  />
                </div>

                <Button
                  label="Save"
                  className="p-button-sm p-button-primary"
                  onClick={saveUser}
                />
              </div>
            </Dialog>
          </TabPanel>

          {/* Calibration tab */}
          <TabPanel header={<><i className="pi pi-users"></i> Calibration</>}>
            <Divider align="left">
              <span className="section-title"><i className="pi pi-link"></i> CALIBRATION Configuration</span>
            </Divider>

            <div className="form-grid">
              <div className="form-group">
                <label><i className="pi pi-database label-icon"></i> Calibration WBN</label>
                <InputText
                  value={settings.calibration_wbn || ""}
                  onChange={(e) => handleChange("calibration_wbn", e.target.value)}
                />
              </div>
              <div className="form-group">
                <label><i className="pi pi-database label-icon"></i> Calibration Length </label>
                <InputNumber value={settings.calibration_length || null} onValueChange={(e) => handleChange("calibration_length", e.value)} mode="decimal"
  minFractionDigits={1}
  maxFractionDigits={2}
  step={0.1}/>
              </div>
              <div className="form-group">
                <label><i className="pi pi-database label-icon"></i> Calibration Length TOLERANCE</label>
                <InputNumber value={settings.calibration_length_tolerance || null} onValueChange={(e) => handleChange("calibration_length_tolerance", e.value)} />
              </div>

              <div className="form-group">
                <label><i className="pi pi-database label-icon"></i> Calibration Width </label>
                <InputNumber value={settings.calibration_width || null} onValueChange={(e) => handleChange("calibration_width", e.value)} mode="decimal"
  minFractionDigits={1}
  maxFractionDigits={2}
  step={0.1} />
              </div>
              <div className="form-group">
                <label><i className="pi pi-database label-icon"></i> Calibration Width TOLERANCE </label>
                <InputNumber value={settings.calibration_width_tolerance || null} onValueChange={(e) => handleChange("calibration_width_tolerance", e.value)} />
              </div>

              <div className="form-group">
                <label><i className="pi pi-database label-icon"></i> Calibration Height</label>
                <InputNumber value={settings.calibration_height || null} onValueChange={(e) => handleChange("calibration_height", e.value)} mode="decimal"
  minFractionDigits={1}
  maxFractionDigits={2}
  step={0.1} />
              </div>
              <div className="form-group">
                <label><i className="pi pi-database label-icon"></i> Calibration Height TOLERANCE</label>
                <InputNumber value={settings.calibration_height_tolerance || null} onValueChange={(e) => handleChange("calibration_height_tolerance", e.value)} />
              </div>

              <div className="form-group">
                <label><i className="pi pi-database label-icon"></i> Calibration Weight</label>
                <InputNumber value={settings.calibration_weight || null} onValueChange={(e) => handleChange("calibration_weight", e.value)} />
              </div>
              <div className="form-group">
                <label><i className="pi pi-database label-icon"></i> Calibration Weight TOLERANCE</label>
                <InputNumber value={settings.calibration_weight_tolerance || null} onValueChange={(e) => handleChange("calibration_weight_tolerance", e.value)} />
              </div>
              <div className="form-group">
                <label><i className="pi pi-database label-icon"></i> Calibration Real Volume</label>
                <InputNumber value={settings.calibration_real_volume || null} onValueChange={(e) => handleChange("calibration_real_volume", e.value)} />
              </div>
              <div className="form-group">
                <label><i className="pi pi-database label-icon"></i> Calibration Real Volume TOLERANCE</label>
                <InputNumber value={settings.calibration_real_volume_tolerance || null} onValueChange={(e) => handleChange("calibration_real_volume_tolerance", e.value)} />
              </div>
              <div className="form-group">
                <label><i className="pi pi-database label-icon"></i> Calibration Threshold</label>
                <InputNumber value={settings.calibration_threshold || null} onValueChange={(e) => handleChange("calibration_threshold", e.value)} />
              </div>

            </div>
          </TabPanel>
          {/* BOX LIMIT TAB */}
          <TabPanel header={<><i className="pi pi-users"></i> BOX LIMIT SETTING</>}>
            <Divider align="left">
              <span className="section-title">
                <i className="pi pi-link"></i> Box Limit Configuration
              </span>
            </Divider>

            <div className="form-grid">
              <div className="form-group">
                <label>Box Length Min</label>
                <InputNumber
                  value={settings.box_length_min ?? null}
                  onValueChange={(e) =>
                    handleChange("box_length_min", e.value)
                  }
                />
              </div>

              <div className="form-group">
                <label>Box Length Max</label>
                <InputNumber
                  value={settings.box_length_max ?? null}
                  onValueChange={(e) =>
                    handleChange("box_length_max", e.value)
                  }
                />
              </div>

              <div className="form-group">
                <label>Box Width Min</label>
                <InputNumber
                  value={settings.box_width_min ?? null}
                  onValueChange={(e) =>
                    handleChange("box_width_min", e.value)
                  }
                />
              </div>

              <div className="form-group">
                <label>Box Width Max</label>
                <InputNumber
                  value={settings.box_width_max ?? null}
                  onValueChange={(e) =>
                    handleChange("box_width_max", e.value)
                  }
                />
              </div>

              <div className="form-group">
                <label>Box Height Min</label>
                <InputNumber
                  value={settings.box_height_min ?? null}
                  onValueChange={(e) =>
                    handleChange("box_height_min", e.value)
                  }
                />
              </div>

              <div className="form-group">
                <label>Box Height Max</label>
                <InputNumber
                  value={settings.box_height_max ?? null}
                  onValueChange={(e) =>
                    handleChange("box_height_max", e.value)
                  }
                />
              </div>

              <div className="form-group">
                <label>Box Weight Min</label>
                <InputNumber
                  value={settings.box_weight_min ?? null}
                  onValueChange={(e) =>
                    handleChange("box_weight_min", e.value)
                  }
                />
              </div>

              <div className="form-group">
                <label>Box Weight Max</label>
                <InputNumber
                  value={settings.box_weight_max ?? null}
                  onValueChange={(e) =>
                    handleChange("box_weight_max", e.value)
                  }
                />
              </div>
            </div>
          </TabPanel>
          <TabPanel header={<><i className="pi pi-code"></i> Regex</>}>
            <Divider align="left">
              <span className="section-title">
                <i className="pi pi-filter"></i> Regex Configuration
              </span>
            </Divider>

            <div className="regex-grid">
              <RegexEditor
                title="Shipment / GI Barcode Regex"
                regexList={settings.barcode_regexes || []}
                onChange={(list) => handleChange("barcode_regexes", list)}
              />

              <RegexEditor
                title="Bag Seal Barcode Regex"
                regexList={settings.bagseal_regexes || []}
                onChange={(list) => handleChange("bagseal_regexes", list)}
              />
            </div>
          </TabPanel>
        </TabView>
      </Card>
    </div>
  );
};

export default SettingsPage;
