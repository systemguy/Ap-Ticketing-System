// Sprint 5: Preventive Maintenance Scheduler (backend/app/controllers/maintenanceControllers.js)
import { apiFetch } from './client';

// { dueHour, canManage, manageableServices, schedules: [...] }
export const listSchedules = (includeDeleted = false) => apiFetch(`/maintenance${includeDeleted ? '?includeDeleted=1' : ''}`);
export const createSchedule = (fields) => apiFetch('/maintenance', { method: 'POST', body: JSON.stringify(fields) });
export const updateSchedule = (id, fields) => apiFetch(`/maintenance/${id}`, { method: 'PATCH', body: JSON.stringify(fields) });
export const deleteSchedule = (id) => apiFetch(`/maintenance/${id}`, { method: 'DELETE' });
export const restoreSchedule = (id) => apiFetch(`/maintenance/${id}/restore`, { method: 'POST' });
