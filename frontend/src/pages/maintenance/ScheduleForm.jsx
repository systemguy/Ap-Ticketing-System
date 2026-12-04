import { useMemo, useState } from 'react';
import { serviceLabel } from '../../data/services';
import { useServices } from '../../data/useServices';
import { SEVERITIES } from '../../data/severity';
import { centralToday, everyText, longDate, previewDates } from '../../utils/recurrence';

const PRESETS = [
  { label: 'Monthly', every: 1, unit: 'months' },
  { label: 'Every 90 days', every: 90, unit: 'days' },
  { label: 'Every 6 months', every: 6, unit: 'months' },
  { label: 'Yearly', every: 1, unit: 'years' },
];

// Add or edit a preventive maintenance schedule. services limits the choices for team leads
// (null = every service). assets is the equipment list it can be tied to.
export default function ScheduleForm({ initial = null, services: allowed = null, assets = [], dueHour = 7, onSubmit, onCancel, submitLabel }) {
  const { byTeam } = useServices();
  const options = Object.entries(byTeam)
    .map(([team, list]) => [team, list.filter((s) => !allowed || allowed.includes(s))])
    .filter(([, list]) => list.length);
  const [f, setF] = useState({
    title: initial?.title || '',
    description: initial?.description || '',
    assetId: initial?.asset?._id || '',
    service: initial?.service || options[0]?.[1][0] || '',
    location: initial?.location || '',
    every: initial?.every ?? 90,
    unit: initial?.unit || 'days',
    startDate: initial?.startDate || centralToday(),
    severity: initial?.severity ?? 2,
    safetyCritical: Boolean(initial?.safetyCritical),
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = (key, value) => setF((x) => ({ ...x, [key]: value }));
  const usable = assets.filter((a) => a.active && (!allowed || allowed.includes(a.service)));

  function pickAsset(id) {
    const a = usable.find((x) => x._id === id);
    setF((x) => (a ? { ...x, assetId: id, service: a.service, location: a.location } : { ...x, assetId: '' }));
  }

  const preview = useMemo(() => previewDates(f.startDate, Number(f.every), f.unit, 4), [f.startDate, f.every, f.unit]);

  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await onSubmit({
        ...f,
        title: f.title.trim(),
        description: f.description.trim(),
        location: f.location.trim(),
        every: Number(f.every),
        severity: Number(f.severity),
        assetId: f.assetId || null,
      });
    } catch (err) {
      setError(err.message || 'Not saved. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="schedule-form">
      <div className="form-group">
        <label htmlFor="pm-title">Task</label>
        <input id="pm-title" value={f.title} onChange={(e) => set('title', e.target.value)} placeholder="e.g. Replace HVAC filters" maxLength={120} required />
      </div>
      <div className="form-group">
        <label htmlFor="pm-desc">Instructions for the technician</label>
        <textarea id="pm-desc" rows={3} value={f.description} onChange={(e) => set('description', e.target.value)} placeholder="What to do, what to check, parts to bring" maxLength={1000} required />
      </div>

      <div className="form-row">
        <div className="form-group">
          <label htmlFor="pm-asset">Equipment (optional)</label>
          <select id="pm-asset" value={f.assetId} onChange={(e) => pickAsset(e.target.value)}>
            <option value="">Not tied to one piece of equipment</option>
            {usable.map((a) => <option key={a._id} value={a._id}>{a.name} – {a.location}</option>)}
          </select>
          <p className="field-hint">The work then shows in that equipment's history.</p>
        </div>
        <div className="form-group">
          <label htmlFor="pm-service">Service</label>
          <select id="pm-service" value={f.service} onChange={(e) => set('service', e.target.value)} required>
            {options.map(([team, list]) => (
              <optgroup key={team} label={team}>
                {list.map((s) => <option key={s} value={s}>{serviceLabel(s)}</option>)}
              </optgroup>
            ))}
          </select>
          <p className="field-hint">The team that owns this service gets the work, through its on-call rotation.</p>
        </div>
      </div>

      <div className="form-group">
        <label htmlFor="pm-location">Location</label>
        <input id="pm-location" value={f.location} onChange={(e) => set('location', e.target.value)} placeholder="e.g. Building A, all air handlers" maxLength={80} required />
      </div>

      <fieldset className="pm-repeat">
        <legend>Repeats</legend>
        <div className="pm-presets" role="group" aria-label="Common intervals">
          {PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              className={`btn btn-small ${Number(f.every) === p.every && f.unit === p.unit ? '' : 'btn-outline'}`}
              onClick={() => setF((x) => ({ ...x, every: p.every, unit: p.unit }))}
            >
              {p.label}
            </button>
          ))}
        </div>
        <div className="form-row">
          <div className="form-group pm-every">
            <label htmlFor="pm-every">Every</label>
            <div className="pm-every-row">
              <input id="pm-every" type="number" min={1} max={3650} step={1} value={f.every} onChange={(e) => set('every', e.target.value)} required />
              <select aria-label="Unit" value={f.unit} onChange={(e) => set('unit', e.target.value)}>
                <option value="days">days</option>
                <option value="months">months</option>
                <option value="years">years</option>
              </select>
            </div>
          </div>
          <div className="form-group">
            <label htmlFor="pm-start">First due date</label>
            <input id="pm-start" type="date" value={f.startDate} onChange={(e) => set('startDate', e.target.value)} required />
          </div>
        </div>
        {preview.length > 0 && (
          <p className="pm-preview">
            {everyText(Number(f.every), f.unit)}, due at {dueHour} AM: <b>{preview.map(longDate).join(' · ')}</b>
            {f.unit !== 'days' && Number(f.startDate.slice(8)) > 28 && <span className="field-hint"> Shorter months use their last day.</span>}
          </p>
        )}
      </fieldset>

      <div className="form-row">
        <div className="form-group">
          <label htmlFor="pm-sev">Severity</label>
          <select id="pm-sev" value={f.severity} onChange={(e) => set('severity', e.target.value)}>
            {SEVERITIES.map((s) => <option key={s.value} value={s.value}>{s.value} · {s.label}</option>)}
          </select>
        </div>
        <div className="form-group">
          <span className="pm-label">Safety</span>
          <label className="checkbox">
            <input type="checkbox" checked={f.safetyCritical} onChange={(e) => set('safetyCritical', e.target.checked)} />
            <span>Safety-critical (smoke detectors, fire extinguishers, elevators…)</span>
          </label>
          <p className="field-hint">Safety-critical tasks escalate like any incident if nobody acknowledges them. Other tasks are assigned but don't escalate.</p>
        </div>
      </div>

      {error && <p className="field-error" role="alert">{error}</p>}
      <div className="form-actions">
        <button type="submit" className="btn" disabled={saving || !f.service}>{saving ? 'Saving…' : submitLabel || 'Save'}</button>
        {onCancel && <button type="button" className="btn btn-outline" onClick={onCancel} disabled={saving}>Cancel</button>}
      </div>
    </form>
  );
}
