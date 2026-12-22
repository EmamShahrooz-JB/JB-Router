"use client";

import { useState, useEffect } from "react";
import PropTypes from "prop-types";
import { Card, Button, Input, Modal, CardSkeleton, Toggle, ConfirmModal } from "@/shared/components";
import { useCopyToClipboard } from "@/shared/hooks/useCopyToClipboard";
import useSettingsStore from "@/store/settingsStore";
import EndpointRow from "./components/EndpointRow";
import { KEY_ACCESS_UNRESTRICTED } from "@/shared/constants/keyAccess.js";
import KeyAccessControls, { KeyAccessSummary } from "./components/KeyAccessControls";
import { keyEditPatch } from "./components/keyAccessDraft";
import styles from "./components/KeyEditor.module.css";
import KeyLimitFields, { limitFormFromKey, limitFormError, limitPayloadFromForm } from "./components/KeyLimitFields";
import { KeyLimitBadge, KeyLimitMeter } from "./components/KeyLimitStatus";
import { API_KEY_NAME_MAX_LENGTH, API_KEY_NOTE_MAX_LENGTH } from "@/shared/constants/apiKeys.js";
export default function APIPageClient({ machineId }) {
  const [keys, setKeys] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showAddModal, setShowAddModal] = useState(false);
  const [newKeyName, setNewKeyName] = useState("");
  const [newKeyLimits, setNewKeyLimits] = useState(() => limitFormFromKey(null));
  const [createError, setCreateError] = useState("");
  const [createdKey, setCreatedKey] = useState(null);
  const [savingKey, setSavingKey] = useState(false);
  const [editAccess, setEditAccess] = useState(KEY_ACCESS_UNRESTRICTED);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [confirmState, setConfirmState] = useState(null);
  const [editKey, setEditKey] = useState(null);
  const [editName, setEditName] = useState("");
  const [editNote, setEditNote] = useState("");
  const [editError, setEditError] = useState("");
  const [editLimits, setEditLimits] = useState(() => limitFormFromKey(null));

  const [requireApiKey, setRequireApiKey] = useState(false);
  // API key visibility toggle state
  const [visibleKeys, setVisibleKeys] = useState(new Set());

  const { copied, copy } = useCopyToClipboard();

  useEffect(() => {
    fetchData({ provisionDefault: true });
    loadSettings();
  }, []);

  const loadSettings = async () => {
    try {
      const settingsData = await useSettingsStore.getState().fetchSettings();
      if (settingsData) setRequireApiKey(settingsData.requireApiKey || false);
    } catch (error) {
      console.log("Error loading settings:", error);
    }
  };

  const handleRequireApiKey = async (value) => {
    try {
      const updated = await useSettingsStore.getState().patchSettings({ requireApiKey: value });
      if (updated) setRequireApiKey(value);
    } catch (error) {
      console.log("Error updating requireApiKey:", error);
    }
  };

  const fetchData = async ({ provisionDefault = false } = {}) => {
    try {
      const fetchKeys = async () => {
        const res = await fetch("/api/keys");
        if (!res.ok) throw new Error("Failed to load API keys");
        const data = await res.json();
        if (!Array.isArray(data.keys)) throw new Error("Invalid API key list");
        return data.keys;
      };

      let existing = await fetchKeys();
      // Auto-provision a default key for first-time users so the endpoint works out of the box.
      if (provisionDefault && existing.length === 0) {
        try {
          const createRes = await fetch("/api/keys", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: "Default Key" }),
          });
          if (createRes.ok) existing = await fetchKeys();
        } catch { /* fall through to empty render */ }
      }
      setKeys(existing);
    } catch (error) {
      console.log("Error fetching data:", error);
    } finally {
      setLoading(false);
    }
  };

  const closeAddModal = () => {
    setShowAddModal(false);
    setNewKeyName("");
    setNewKeyLimits(limitFormFromKey(null));
    setCreateError("");
  };

  const handleCreateKey = async () => {
    if (savingKey || !newKeyName.trim()) return;
    const invalid = limitFormError(newKeyLimits);
    if (invalid) return setCreateError(invalid);

    setSavingKey(true);
    try {
      const res = await fetch("/api/keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newKeyName.trim(), ...limitPayloadFromForm(newKeyLimits) }),
      });
      const data = await res.json().catch(() => ({}));

      if (res.ok) {
        await fetchData();
        closeAddModal();
        setCreatedKey(data.key);
      } else {
        setCreateError(data.error || "Failed to create key");
      }
    } catch (error) {
      console.log("Error creating key:", error);
      setCreateError("Failed to create key");
    } finally {
      setSavingKey(false);
    }
  };

  const handleDeleteKey = async (id) => {
    setConfirmState({
      title: "Delete API Key",
      message: "Delete this API key?",
      onConfirm: async () => {
        setConfirmState(null);
        try {
          const res = await fetch(`/api/keys/${id}`, { method: "DELETE" });
          if (res.ok) {
            setKeys(keys.filter((k) => k.id !== id));
            setVisibleKeys(prev => {
              const next = new Set(prev);
              next.delete(id);
              return next;
            });
          }
        } catch (error) {
          console.log("Error deleting key:", error);
        }
      }
    });
  };

  const handleToggleKey = async (id, isActive) => {
    try {
      const res = await fetch(`/api/keys/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive }),
      });
      if (res.ok) {
        setKeys(prev => prev.map(k => k.id === id ? { ...k, isActive } : k));
      }
    } catch (error) {
      console.log("Error toggling key:", error);
    }
  };

  const handleEditKey = (key) => {
    setEditKey(key);
    setEditName(key.name || "");
    setEditNote(key.note || "");
    setEditLimits(limitFormFromKey(key));
    setEditAccess(key.access || KEY_ACCESS_UNRESTRICTED);
    setEditError("");
  };

  // Save metadata, limits and any access changes in the same request.
  const handleSaveKeyEdit = async () => {
    if (savingKey || !editKey || !editName.trim()) return;
    const invalid = limitFormError(editLimits);
    if (invalid) return setEditError(invalid);
    const patch = keyEditPatch(editKey, {
      name: editName,
      note: editNote,
      access: editAccess,
      ...limitPayloadFromForm(editLimits),
    });
    if (!Object.keys(patch).length) return setEditKey(null);

    setSavingKey(true);
    try {
      const res = await fetch(`/api/keys/${editKey.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.key) {
        // Keep the saved value even if the meter refresh fails. The PUT
        // response does not contain usage for a changed period.
        const limitsChanged = "limit" in patch || "expiresAt" in patch;
        setKeys(prev => prev.map(k => k.id === editKey.id
          ? { ...k, ...data.key, limitStatus: limitsChanged ? null : k.limitStatus }
          : k));
        await fetchData();
        setEditKey(null);
        setEditError("");
      } else {
        setEditError(data.error || "Failed to save key");
      }
    } catch (error) {
      console.log("Error updating key:", error);
      setEditError("Failed to save key");
    } finally {
      setSavingKey(false);
    }
  };

  const maskKey = (fullKey) => {
    if (!fullKey || fullKey.length <= 10) return fullKey || "";
    return fullKey.slice(0, 6) + "•".repeat(fullKey.length - 10) + fullKey.slice(-4);
  };

  const toggleKeyVisibility = (keyId) => {
    setVisibleKeys(prev => {
      const next = new Set(prev);
      if (next.has(keyId)) next.delete(keyId);
      else next.add(keyId);
      return next;
    });
  };

  const [baseUrl, setBaseUrl] = useState("/v1");

  // Hydration fix: Only access window on client side
  useEffect(() => {
    if (typeof window !== "undefined") {
      setBaseUrl(`${window.location.origin}/v1`);
    }
  }, []);

  if (loading) {
    return (
      <div className="flex flex-col gap-8">
        <CardSkeleton />
        <CardSkeleton />
      </div>
    );
  }

  const currentEndpoint = baseUrl;

  return (
    <div className="flex flex-col gap-8">
      {/* Endpoint Card */}
      <Card className="lg-pane">
        <h2 className="text-lg font-semibold mb-4 flex items-center gap-2">
          <span className="material-symbols-outlined text-primary">api</span>
          API Endpoint
        </h2>

        <div className="flex flex-col gap-2.5">
          <EndpointRow label="OpenAI" url={currentEndpoint} copyId="endpoint_openai" copied={copied} onCopy={copy} />
          <EndpointRow label="Anthropic" url={currentEndpoint.replace(/\/v1$/, "")} copyId="endpoint_anthropic" copied={copied} onCopy={copy} />
          <EndpointRow label="Gemini" url={currentEndpoint.replace(/\/v1$/, "/v1beta")} copyId="endpoint_gemini" copied={copied} onCopy={copy} />
        </div>

        <p className="mt-3 flex items-start gap-2 text-xs text-text-muted">
          <span aria-hidden="true" className="material-symbols-outlined text-[15px] text-primary">public</span>
          <span>
            This address is served by Cloudflare and is reachable from anywhere, so no tunnel is needed. Use the OpenAI
            address for most tools; Anthropic SDKs add <code className="font-mono">/v1/messages</code> themselves.
            {machineId ? <> Deployment ID: <code className="font-mono">{machineId}</code>.</> : null}
          </span>
        </p>

        {!requireApiKey && (
          <div role="alert" className="mt-3 flex items-start gap-2 rounded-[12px] border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-400">
            <span aria-hidden="true" className="material-symbols-outlined text-[16px]">warning</span>
            <span>
              API keys are not required right now. Anyone who knows this address can use your providers.
              Turn on <b>Require API key</b> below.
            </span>
          </div>
        )}
      </Card>

      {/* API Keys */}
      <Card id="require-api-key" className="lg-pane">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <span className="material-symbols-outlined text-primary">vpn_key</span>
            API Keys
          </h2>
          {keys.length > 0 && (
            <Button icon="add" onClick={() => setShowAddModal(true)}>
              Create Key
            </Button>
          )}
        </div>

        <div className="flex items-center justify-between pb-4 mb-4 border-b border-border">
          <div>
            <p className="font-medium">Require API key</p>
            <p className="text-sm text-text-muted">
              Requests without a valid key will be rejected
            </p>
          </div>
          <Toggle
            checked={requireApiKey}
            onChange={() => handleRequireApiKey(!requireApiKey)}
          />
        </div>


        {keys.length === 0 ? (
          <div className="text-center py-12">
            <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-primary/10 text-primary mb-4">
              <span className="material-symbols-outlined text-[32px]">vpn_key</span>
            </div>
            <p className="text-text-main font-medium mb-1">No API keys yet</p>
            <p className="text-sm text-text-muted mb-4">Create your first API key to get started</p>
            <Button icon="add" onClick={() => setShowAddModal(true)}>
              Create Key
            </Button>
          </div>
        ) : (
          <div className="flex flex-col">
            {keys.map((key) => (
              <div
                key={key.id}
                className={`group grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-2 py-3.5 border-b border-black/[0.03] dark:border-white/[0.03] last:border-b-0 ${key.isActive === false ? "opacity-60" : ""}`}
              >
                <div className="min-w-0">
                  <div className="flex min-w-0 items-center gap-2">
                    <p className="truncate text-sm font-medium">{key.name}</p>
                    {key.isActive === false && (
                      <span className="rounded-full bg-orange-500/10 px-2 py-0.5 text-[10px] font-medium text-orange-600 dark:text-orange-400">Paused</span>
                    )}
                    <KeyLimitBadge status={key.limitStatus} />
                  </div>
                  <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5">
                    <code className="min-w-0 break-all font-mono text-xs text-text-muted">
                      {visibleKeys.has(key.id) ? key.key : maskKey(key.key)}
                    </code>
                    <div className="flex shrink-0 items-center">
                      <button
                        type="button"
                        aria-label={visibleKeys.has(key.id) ? "Hide key" : "Show key"}
                        onClick={() => toggleKeyVisibility(key.id)}
                        className="flex size-7 items-center justify-center rounded-full text-text-muted transition-colors hover:bg-black/5 hover:text-primary dark:hover:bg-white/5"
                        title={visibleKeys.has(key.id) ? "Hide key" : "Show key"}
                      >
                        <span className="material-symbols-outlined text-[16px]">
                          {visibleKeys.has(key.id) ? "visibility_off" : "visibility"}
                        </span>
                      </button>
                      <button
                        type="button"
                        aria-label="Copy API key"
                        onClick={() => copy(key.key, key.id)}
                        className="flex size-7 items-center justify-center rounded-full text-text-muted transition-colors hover:bg-black/5 hover:text-primary dark:hover:bg-white/5"
                      >
                        <span className="material-symbols-outlined text-[16px]">
                          {copied === key.id ? "check" : "content_copy"}
                        </span>
                      </button>
                    </div>
                  </div>
                  {key.note && (
                    <p className="mt-1.5 truncate text-xs text-text-muted" title={key.note}>{key.note}</p>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-label={`Edit API key ${key.name}`}
                    onClick={() => handleEditKey(key)}
                    title="Edit key"
                    className="flex size-8 items-center justify-center rounded-full text-text-muted opacity-100 transition-all hover:bg-black/5 hover:text-primary sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 dark:hover:bg-white/5"
                  >
                    <span className="material-symbols-outlined text-[18px]">edit</span>
                  </button>
                  <Toggle
                    size="sm"
                    checked={key.isActive ?? true}
                    onChange={(checked) => {
                      if (key.isActive && !checked) {
                        setConfirmState({
                          title: "Pause API Key",
                          message: `Pause API key "${key.name}"?\n\nThis key will stop working immediately but can be resumed later.`,
                          onConfirm: async () => {
                            setConfirmState(null);
                            handleToggleKey(key.id, checked);
                          }
                        });
                      } else {
                        handleToggleKey(key.id, checked);
                      }
                    }}
                    title={key.isActive ? "Pause key" : "Resume key"}
                  />
                  <button
                    type="button"
                    aria-label={`Delete API key ${key.name}`}
                    onClick={() => handleDeleteKey(key.id)}
                    className="flex size-8 items-center justify-center rounded-full text-red-500 opacity-100 transition-all hover:bg-red-500/10 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100"
                  >
                    <span className="material-symbols-outlined text-[18px]">delete</span>
                  </button>
                </div>
                <div className="col-span-2 flex flex-wrap items-center gap-x-4 gap-y-1.5">
                  <span className="text-xs text-text-muted">
                    Created {new Date(key.createdAt).toLocaleDateString()}
                  </span>
                  <KeyAccessSummary access={key.access} onEdit={() => handleEditKey(key)} />
                  <KeyLimitMeter status={key.limitStatus} />
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Add Key Modal */}
      <Modal
        isOpen={showAddModal}
        title="Create API Key"
        size="xl"
        className={styles.editor}
        onClose={() => !savingKey && closeAddModal()}
        footer={
          <>
            <Button onClick={closeAddModal} variant="ghost" disabled={savingKey}>Cancel</Button>
            <Button onClick={handleCreateKey} loading={savingKey} disabled={!newKeyName.trim()}>Create</Button>
          </>
        }
      >
        <fieldset disabled={savingKey} className={styles.content}>
          <Input
            label="Key Name"
            maxLength={API_KEY_NAME_MAX_LENGTH}
            value={newKeyName}
            onChange={(e) => setNewKeyName(e.target.value)}
            placeholder="Production Key"
          />
          <KeyLimitFields idPrefix="new-key" value={newKeyLimits} onChange={(v) => { setNewKeyLimits(v); setCreateError(""); }} />
          <p className="text-xs text-text-muted">
            New keys allow all models. To limit access, edit the key before sharing it.
          </p>
          {createError && <p role="alert" className="text-sm text-danger">{createError}</p>}
        </fieldset>
      </Modal>

      {/* Edit Key Modal */}
      <Modal
        isOpen={!!editKey}
        title="Edit API Key"
        size="xl"
        className={styles.editor}
        inert={pickerOpen}
        onClose={() => !savingKey && setEditKey(null)}
        footer={
          <div className="flex w-full flex-col gap-2">
            {editError && <p role="alert" className="text-sm text-danger">{editError}</p>}
            <div className="flex justify-end gap-2">
              <Button onClick={() => setEditKey(null)} variant="ghost" disabled={savingKey}>Cancel</Button>
              <Button onClick={handleSaveKeyEdit} loading={savingKey} disabled={!editName.trim()}>Save</Button>
            </div>
          </div>
        }
      >
        <fieldset disabled={savingKey} className={styles.content}>
          <Input
            label="Key Name"
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
            placeholder="Production Key"
            maxLength={API_KEY_NAME_MAX_LENGTH}
            required
          />
          <KeyLimitFields idPrefix="edit-key" value={editLimits} onChange={(v) => { setEditLimits(v); setEditError(""); }} />
          <KeyAccessControls
            access={editAccess}
            onChange={(access) => { setEditAccess(access); setEditError(""); }}
            pickerOpen={pickerOpen}
            setPickerOpen={setPickerOpen}
          />
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="key-note" className="text-sm font-medium text-text-main">Note</label>
              <span className="text-xs text-text-muted">{editNote.length}/{API_KEY_NOTE_MAX_LENGTH}</span>
            </div>
            <textarea
              id="key-note"
              rows={2}
              value={editNote}
              onChange={(e) => setEditNote(e.target.value)}
              placeholder="What is this key used for?"
              maxLength={API_KEY_NOTE_MAX_LENGTH}
              className="w-full resize-y rounded-[14px] lg-inset px-3.5 py-2.5 text-base text-text-main placeholder-text-muted/70 sm:text-sm"
            />
          </div>
        </fieldset>
      </Modal>

      {/* Created Key Modal */}
      <Modal
        isOpen={!!createdKey}
        title="API Key Created"
        onClose={() => setCreatedKey(null)}
      >
        <div className="flex flex-col gap-4">
          <div className="bg-yellow-50 dark:bg-yellow-900/20 border border-yellow-200 dark:border-yellow-800 rounded-lg p-4">
            <p className="text-sm text-yellow-800 dark:text-yellow-200 mb-2 font-medium">
              Save this key now!
            </p>
            <p className="text-sm text-yellow-600 dark:text-yellow-300">
              Store this key securely. You can view or copy it later from the API Keys list.
            </p>
          </div>
          <div className="flex gap-2">
            <Input
              value={createdKey || ""}
              readOnly
              className="flex-1 font-mono text-sm"
            />
            <Button
              variant="secondary"
              icon={copied === "created_key" ? "check" : "content_copy"}
              onClick={() => copy(createdKey, "created_key")}
            >
              {copied === "created_key" ? "Copied!" : "Copy"}
            </Button>
          </div>
          <Button onClick={() => setCreatedKey(null)} fullWidth>
            Done
          </Button>
        </div>
      </Modal>

      {/* Confirm Modal */}
      <ConfirmModal
        isOpen={!!confirmState}
        onClose={() => setConfirmState(null)}
        onConfirm={confirmState?.onConfirm}
        title={confirmState?.title || "Confirm"}
        message={confirmState?.message}
        variant="danger"
      />
    </div>
  );
}


APIPageClient.propTypes = {
  machineId: PropTypes.string.isRequired,
};
