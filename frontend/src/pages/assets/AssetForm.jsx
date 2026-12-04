import { useState } from 'react';
import { serviceLabel } from '../../data/services';
import { useServices } from '../../data/useServices';

// Add or edit a piece of equipment. services limits the choices (team leads only see their
// teams' services); null means every service.
export default function AssetForm({ initial = null, kinds, services: allowed = null, onSubmit, onCancel, submitLabel }) {
  const { byTeam } = useServices();
  const options = Object.entries(byTeam)
    .map(([team, list]) => [team, list.filter((s) => !allowed || allowed.includes(s))])
    .filter(([, list]) => list.length);
  const first = options[0]?.[1][0] || '';
  const [f, setF] = useState({
    name: initial?.name || '',
    kind: initial?.kind || 'Other',
    service: initial?.service || first,
    location: initial?.location || '',
    installedOn: initial?.installedOn || '',
    notes: initial?.notes || '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = (key) => (e) => setF((x) => ({ ...x, [key]: e.target.value }));

  async function submit(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await onSubmit({ ...f, name: f.name.trim(), location: f.location.trim(), notes: f.notes.trim(), installedOn: f.installedOn || null });
    } catch (err) {
      setError(err.message || 'Not saved. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="asset-form">
      <div className="form-row">
        <div className="form-group">
          <label htmlFor="asset-name">Name</label>
          <input id="asset-name" value={f.name} onChange={set('name')} placeholder="e.g. Washer 3" maxLength={80} required />
        </div>
        <div className="form-group">
          <label htmlFor="asset-kind">Kind</label>
          <select id="asset-kind" value={f.kind} onChange={set('kind')}>
            {kinds.map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
        </div>
      </div>
      <div className="form-row">
        <div className="form-group">
          <label htmlFor="asset-location">Location</label>
          <input id="asset-location" value={f.location} onChange={set('location')} placeholder="e.g. Laundry room, Building B" maxLength={80} required />
          <p className="field-hint">Filled into the "Location" of every report made by scanning its code.</p>
        </div>
        <div className="form-group">
          <label htmlFor="asset-service">Service</label>
          <select id="asset-service" value={f.service} onChange={set('service')} required>
            {options.map(([team, list]) => (
              <optgroup key={team} label={team}>
                {list.map((s) => <option key={s} value={s}>{serviceLabel(s)}</option>)}
              </optgroup>
            ))}
          </select>
          <p className="field-hint">Reports about it go to this service's team.</p>
        </div>
      </div>
      <div className="form-row">
        <div className="form-group">
          <label htmlFor="asset-installed">Installed on (optional)</label>
          <input id="asset-installed" type="date" value={f.installedOn} onChange={set('installedOn')} />
        </div>
        <div className="form-group">
          <label htmlFor="asset-notes">Notes (optional)</label>
          <input id="asset-notes" value={f.notes} onChange={set('notes')} placeholder="Model, serial number, warranty…" maxLength={500} />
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
