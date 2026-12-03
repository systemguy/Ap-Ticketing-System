// Sprint 5 novel features, end to end: closure confirmation and rating, preventive maintenance,
// and QR asset codes. Needs the backend running with HOUSEKEEPING_INTERVAL_MS=2000 (see README).
import { call, login, mongo, file, userIds, err, check, done, sleep } from './lib.mjs'

const emailOf = (name) => `${name.toLowerCase().replace(' ', '.')}@residence.test`

async function main() {
  mongo(`db.tickets.deleteMany({}); db.notifications.deleteMany({}); db.escalationpolicies.deleteMany({}); db.maintenanceschedules.deleteMany({}); db.assets.deleteMany({})`)
  const ids = userIds()
  const [admin, riley, morgan] = await Promise.all(['avery.admin@residence.test', 'riley.resident@residence.test', 'morgan.lee@residence.test'].map(login))
  check('setup: admin, resident and lead log in', admin && riley && morgan)

  // ================= Closure confirmation and rating =================
  const filed = (await file(riley, 'Kitchen AC rattles')).data
  const t = filed.ticket
  const holderName = filed.assignment.to?.name
  const holder = await login(emailOf(holderName))
  check('setup: the incident went to the on-call technician', holder, holderName)
  const confirm = (token, body = {}) => call('POST', `/tickets/${t._id}/confirm`, token, body)
  const reopen = (token, body = {}) => call('POST', `/tickets/${t._id}/reopen`, token, body)
  const move = async (to) => call('PUT', `/tickets/update/${t._id}`, holder, { status: to })

  check('can\'t confirm before it\'s resolved', (await confirm(riley)).status === 409)
  for (const s of ['Acknowledged', 'Investigating', 'Resolved']) await move(s)
  check('only the reporter can confirm', (await confirm(holder)).status === 403 && (await confirm(morgan)).status === 403)
  let r = await reopen(riley, { comment: 'Still rattling at night' })
  let tk = (await call('GET', `/tickets/${t._id}`, admin)).data.ticket
  check('the reporter reopens it: Open again, same technician, one severity higher', r.status === 200 && tk.status === 'Open' && tk.assignedTo?.name === holderName && tk.severity === 3 && tk.reopenCount === 1)
  check('...the timeline says why', tk.events.some((e) => e.type === 'reopened' && e.comment === 'Still rattling at night'))
  await sleep(1000)
  const notes = (await call('GET', '/notifications?limit=20', holder)).data.notifications.filter((n) => String(n.ticket) === t._id)
  check('...and the technician is told it came back', notes.some((n) => /^Reopened/.test(n.title)), notes.map((n) => n.title.slice(0, 20)).join(' | '))
  for (const s of ['Acknowledged', 'Investigating', 'Resolved']) await move(s)
  check('a rating must be 1 to 5', (await confirm(riley, { rating: 6 })).status === 400 && (await confirm(riley, { rating: 2.5 })).status === 400)
  r = await confirm(riley, { rating: 5 })
  tk = (await call('GET', `/tickets/${t._id}`, admin)).data.ticket
  check('the reporter confirms with a rating: Closed, rated, recorded', r.status === 200 && tk.status === 'Closed' && tk.rating === 5 && tk.confirmedAt && tk.events.some((e) => e.type === 'confirmed'))
  check('it can\'t be confirmed twice', (await confirm(riley, { rating: 1 })).status === 409)

  // 72 hours without an answer closes it; 71 hours doesn't
  const a = (await file(riley, 'Old resolved', 'pipe repairs', 1)).data.ticket
  const b = (await file(riley, 'Recent resolved', 'pipe repairs', 1)).data.ticket
  mongo(`db.tickets.updateOne({_id:ObjectId('${a._id}')},{$set:{status:'Resolved',resolved:true,resolvedAt:new Date(Date.now()-73*3600e3)}});
         db.tickets.updateOne({_id:ObjectId('${b._id}')},{$set:{status:'Resolved',resolved:true,resolvedAt:new Date(Date.now()-71*3600e3)}})`)
  await sleep(5000)
  const [ta, tb] = await Promise.all([a, b].map(async (x) => (await call('GET', `/tickets/${x._id}`, admin)).data.ticket))
  check('no answer for 72 hours: it closes itself', ta.status === 'Closed' && ta.events.some((e) => e.type === 'auto_closed'), ta.status)
  check('71 hours: still waiting for the reporter', tb.status === 'Resolved', tb.status)

  const q = (await call('GET', '/admin/quality', admin)).data
  const me = q.technicians.find((x) => x.name === holderName)
  check('quality numbers: the technician\'s reopen and 5-star rating show up', me && me.reopened === 1 && me.avgRating === 5 && q.reopenRate > 0, JSON.stringify(me))
  check('only admins see quality numbers', (await call('GET', '/admin/quality', morgan)).status === 403)

  // ================= Preventive maintenance =================
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date())
  const create = (body) => call('POST', '/admin/maintenance', admin, body)
  check('a task needs a title', (await create({ title: '', service: 'ac repair', everyDays: 90, firstDue: today })).status === 400)
  check('...a repeat of 1 to 730 days', (await create({ title: 'x', service: 'ac repair', everyDays: 0, firstDue: today })).status === 400)
  check('...and a service that still exists', (await create({ title: 'x', service: 'not a service', everyDays: 30, firstDue: today })).status === 400)
  check('only admins can add tasks', (await call('POST', '/admin/maintenance', morgan, { title: 'x', service: 'ac repair', everyDays: 30, firstDue: today })).status === 403)
  const filters = (await create({ title: 'Replace HVAC filters', service: 'ac repair', everyDays: 90, firstDue: '2030-01-01', location: 'Building A' })).data.task
  r = await call('POST', `/admin/maintenance/${filters._id}/run`, admin)
  const mt = r.data?.ticket
  const mtFull = mt && (await call('GET', `/tickets/${mt._id}`, admin)).data.ticket
  check('"File now" files an incident through the on-call rotation', r.status === 200 && mtFull?.title === 'Preventive maintenance: Replace HVAC filters' && mtFull.assignedTo && String(mtFull.scheduleId) === filters._id, err(r))
  const next = (await call('GET', '/admin/maintenance', admin)).data.tasks.find((x) => x._id === filters._id)
  const in90 = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(new Date(Date.now() + 90 * 864e5))
  check('...and the next one is due in 90 days', next.nextDueDay === in90, `${next.nextDueDay} vs ${in90}`)

  const smoke = (await create({ title: 'Test smoke detectors', service: 'wiring fixes', everyDays: 90, firstDue: '2030-01-01', safetyCritical: true })).data.task
  // Pretend it was due 200 days ago and nobody ran it since (server down): one incident, not three
  mongo(`db.maintenanceschedules.updateOne({_id:ObjectId('${smoke._id}')},{$set:{nextDue:new Date(Date.now()-200*864e5)}})`)
  await sleep(5000)
  const made = JSON.parse(mongo(`JSON.stringify(db.tickets.find({scheduleId:ObjectId('${smoke._id}')}).toArray().map(x=>({s:x.severity,t:x.title})))`))
  check('a due task is filed automatically, once', made.length === 1, `${made.length}`)
  check('...safety-critical tasks are filed as Critical', made[0]?.s === 4)
  await sleep(4000)
  check('...and the next run doesn\'t file it again', JSON.parse(mongo(`db.tickets.countDocuments({scheduleId:ObjectId('${smoke._id}')})`)) === 1)
  const later = (await call('GET', '/admin/maintenance', admin)).data.tasks.find((x) => x._id === smoke._id)
  check('...missed dates are skipped: next due is in the future', new Date(later.nextDue) > new Date())
  check('a task can be deleted (soft) and restored', (await call('DELETE', `/admin/maintenance/${smoke._id}`, admin)).status === 200
    && (await call('GET', '/admin/maintenance', admin)).data.tasks.find((x) => x._id === smoke._id).active === false
    && (await call('POST', `/admin/maintenance/${smoke._id}/restore`, admin)).status === 200)

  // ================= QR asset codes =================
  check('only admins can add assets', (await call('POST', '/admin/assets', morgan, { name: 'x', service: 'ac repair', location: 'x' })).status === 403)
  check('an asset needs a name and a location', (await call('POST', '/admin/assets', admin, { name: '', service: 'ac repair', location: '' })).status === 400)
  const asset = (await call('POST', '/admin/assets', admin, { name: 'Rooftop AC unit 3', service: 'ac repair', location: 'Roof, Building B' })).data.asset
  check('an asset gets a printable code', /^[A-Z0-9]{8}$/.test(asset?.code ?? ''), asset?.code)
  const look = await call('GET', `/assets/${asset.code}`, riley)
  check('scanning the code (logged in) shows what it is', look.status === 200 && look.data.asset.name === 'Rooftop AC unit 3' && look.data.asset.location === 'Roof, Building B')
  check('a code that doesn\'t exist is refused', (await call('GET', '/assets/NOTREAL1', riley)).status === 404)
  check('...and scanning needs a login', (await call('GET', `/assets/${asset.code}`, null)).status === 401)
  r = await call('POST', '/tickets/create', riley, { title: 'Roof unit is loud', description: 'loud', severity: 2, assetCode: asset.code, service: 'pipe repairs' })
  const qt = r.data?.ticket
  check('reporting from the code: the asset decides the service and location', r.status === 200 && qt.service === 'ac repair' && qt.unit === 'Roof, Building B' && String(qt.assetId) === asset._id, err(r))
  const hist = await call('GET', `/assets/${asset.code}/history`, morgan)
  check('the asset\'s team sees its repair history', hist.status === 200 && hist.data.incidents.some((x) => x._id === qt._id))
  check('...residents don\'t', (await call('GET', `/assets/${asset.code}/history`, riley)).status === 403)
  r = await call('DELETE', `/admin/assets/${asset._id}`, admin)
  check('an asset with open incidents can\'t be retired', r.status === 409, err(r))
  mongo(`db.tickets.updateMany({assetId:ObjectId('${asset._id}')},{$set:{status:'Closed'}})`)
  check('...after they\'re closed it can', (await call('DELETE', `/admin/assets/${asset._id}`, admin)).status === 200)
  check('a retired asset\'s code says so (410)', (await call('GET', `/assets/${asset.code}`, riley)).status === 410)
  r = await call('POST', '/tickets/create', riley, { title: 'x', description: 'x', severity: 1, assetCode: asset.code })
  check('...and can\'t get new incidents', r.status === 400 && /retired/.test(err(r)), err(r))
  check('...but its history stays', (await call('GET', `/assets/${asset.code}/history`, admin)).data.incidents.length === 1)

  mongo(`db.maintenanceschedules.deleteMany({}); db.assets.deleteMany({})`)
  done()
}
main().catch((e) => { console.error(e); process.exitCode = 2 })
