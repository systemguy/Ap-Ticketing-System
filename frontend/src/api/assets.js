// Sprint 5: QR codes for assets (backend/app/controllers/assetControllers.js)
import { apiFetch } from './client';

// { kinds, canManage, manageableServices, assets: [{ _id, code, name, kind, service, location, active, incidents, openIncidents, canManage }] }
export const listAssets = (includeRetired = false) => apiFetch(`/assets${includeRetired ? '?includeRetired=1' : ''}`);

// What scanning a code opens: { asset, service }. 404 unknown code, 410 retired.
export const scanAsset = (code) => apiFetch(`/assets/scan/${encodeURIComponent(code)}`);

// { asset, canManage, stats, schedules, history }
export const getAsset = (id) => apiFetch(`/assets/${id}`);

export const createAsset = (fields) => apiFetch('/assets', { method: 'POST', body: JSON.stringify(fields) });
export const updateAsset = (id, fields) => apiFetch(`/assets/${id}`, { method: 'PATCH', body: JSON.stringify(fields) });
export const retireAsset = (id) => apiFetch(`/assets/${id}`, { method: 'DELETE' });
export const restoreAsset = (id) => apiFetch(`/assets/${id}/restore`, { method: 'POST' });

// The link a QR label holds. Scanning it opens /scan/<code> on this site.
export const scanUrl = (code) => `${window.location.origin}/scan/${code}`;
