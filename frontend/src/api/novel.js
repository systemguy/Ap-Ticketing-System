import { apiFetch } from './client';

// Sprint 5 novel features. Admin routes need an admin login.
const json = (method, body) => ({ method, body: JSON.stringify(body) });

// Preventive maintenance tasks
export const listTasks = () => apiFetch('/admin/maintenance').then((d) => d?.tasks || []);
export const createTask = (body) => apiFetch('/admin/maintenance', json('POST', body));
export const deleteTask = (id) => apiFetch(`/admin/maintenance/${id}`, { method: 'DELETE' });
export const restoreTask = (id) => apiFetch(`/admin/maintenance/${id}/restore`, { method: 'POST' });
export const runTask = (id) => apiFetch(`/admin/maintenance/${id}/run`, { method: 'POST' });

// Assets with QR codes
export const listAssets = () => apiFetch('/admin/assets').then((d) => d?.assets || []);
export const createAsset = (body) => apiFetch('/admin/assets', json('POST', body));
export const retireAsset = (id) => apiFetch(`/admin/assets/${id}`, { method: 'DELETE' });
export const restoreAsset = (id) => apiFetch(`/admin/assets/${id}/restore`, { method: 'POST' });
export const lookupAsset = (code) => apiFetch(`/assets/${encodeURIComponent(code)}`).then((d) => d.asset);
export const assetHistory = (code) => apiFetch(`/assets/${encodeURIComponent(code)}/history`);

// Closure confirmation results per technician
export const getQuality = () => apiFetch('/admin/quality');
