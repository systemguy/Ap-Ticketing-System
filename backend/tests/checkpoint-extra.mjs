// Soft deletion and auditor edge cases. Run right after checkpoint.mjs (it sets up the accounts).
import { call, login, mongo, file, userIds, err, check, done } from './lib.mjs'

const PW = process.env.SEED_PASSWORD

async function main() {
  const ids = userIds()
  const [admin, riley, morgan, auditor] = await Promise.all(['avery.admin@residence.test', 'riley.resident@residence.test', 'morgan.lee@residence.test', 'audrey.auditor@checkpoint.test'].map(login))
  check('setup: admin, resident, lead and auditor log in', admin && riley && morgan && auditor)

  // ---------- a deleted account is locked out everywhere, at once ----------
  await call('POST', '/register', null, { name: 'Gina Gone', email: 'gina.gone@checkpoint.test', password: PW })
  const gina = await login('gina.gone@checkpoint.test')
  const gid = JSON.parse(mongo(`JSON.stringify(db.users.findOne({email:'gina.gone@checkpoint.test'})._id.toString())`))
  await call('PATCH', `/admin/users/${gid}/active`, admin, { active: false })
  check('a deleted person\'s open session stops working right away', (await call('GET', '/users/me', gina)).status === 401 && (await file(gina, 'should fail')).status === 401)
  check('re-registering the same email in other capitals is still refused', (await call('POST', '/register', null, { name: 'Gina', email: 'GINA.Gone@Checkpoint.test', password: PW })).status === 400)
  check('the database keeps the record, flagged with who and when', mongo(`const u=db.users.findOne({email:'gina.gone@checkpoint.test'}); print(u.active===false && !!u.deletedAt && u.deletedBy.toString()==='${ids['avery.admin']}')`) === 'true')
  await call('PATCH', `/admin/users/${gid}/active`, admin, { active: true })
  check('a restored account can log in again', Boolean(await login('gina.gone@checkpoint.test')))

  // ---------- a deleted staff member disappears from every picker ----------
  await call('PATCH', `/admin/users/${ids['ezra.escalation']}/active`, admin, { active: false })
  const esc = (await call('GET', '/escalation/HVAC', morgan)).data
  check('deleted person isn\'t offered in the escalation policy picker', esc?.candidates?.length > 0 && !esc.candidates.some((c) => String(c._id) === ids['ezra.escalation']))
  const times = { low: 30, moderate: 20, high: 10, critical: 5 }
  let r = await call('PUT', '/escalation/HVAC', morgan, { enabled: true, levels: [{ assignTo: 'person', person: ids['ezra.escalation'], after: times }], finalAfter: times })
  check('...and can\'t be named in a policy', r.status === 400, err(r))
  const hvacId = (await call('GET', '/teams', admin)).data.teams.find((t) => t.name === 'HVAC')._id
  check('...or made a team lead', (await call('PATCH', `/admin/teams/${hvacId}/lead`, admin, { lead: ids['ezra.escalation'] })).status === 400)
  const shift = JSON.parse(mongo(`JSON.stringify(db.shifts.find({team: db.teams.findOne({name:'HVAC'})._id, start:{$gt:new Date(Date.now()+3*864e5)}}).sort({start:1}).limit(1).toArray()[0]._id.toString())`))
  r = await call('PATCH', `/shifts/${shift}`, morgan, { secondaryId: ids['ezra.escalation'] })
  check('...or put on a shift', r.status === 400, err(r))
  check('...or shown in the staff list', !(await call('GET', '/users?role=staff', morgan)).data.staff.some((p) => p._id === ids['ezra.escalation']))
  await call('PATCH', `/admin/users/${ids['ezra.escalation']}/active`, admin, { active: true })

  // ---------- admins can't lock themselves out ----------
  check('an admin can\'t delete their own account', (await call('PATCH', `/admin/users/${ids['avery.admin']}/active`, admin, { active: false })).status === 400)
  check('...or remove their own admin role', (await call('PATCH', `/admin/users/${ids['avery.admin']}/role`, admin, { role: 'standard' })).status === 400)
  check('non-admins can\'t delete anything', (await call('DELETE', `/admin/services/${(await call('GET', '/admin/services', admin)).data.services[0]._id}`, morgan)).status === 403)

  // ---------- services: editing, moving, restoring ----------
  await call('POST', '/admin/services', admin, { name: 'elevator repair', team: 'Electrical' })
  const svc = Object.fromEntries((await call('GET', '/admin/services', admin)).data.services.map((s) => [s.name, s]))
  const old = (await file(riley, 'Elevator stuck', 'elevator repair', 3)).data.ticket
  mongo(`db.tickets.updateOne({_id: ObjectId('${old._id}')}, {$set: {status: 'Closed', closedAt: new Date(), resolved: true}})`)
  check('setup: elevator service deleted after its incident is closed', (await call('DELETE', `/admin/services/${svc['elevator repair']._id}`, admin)).status === 200)
  check('the reporter still sees their old incident for the deleted service', (await call('GET', '/users/me/tickets', riley)).data.tickets.some((t) => t._id === old._id))
  const keep = (await file(riley, 'Edit me', 'pipe repairs', 1)).data.ticket
  r = await call('PUT', `/tickets/edit/${keep._id}`, riley, { title: 'Edit me', description: 'x', unit: '1', severity: 1, service: 'elevator repair' })
  check('an incident can\'t be moved onto a deleted service', r.status === 400 && /no longer offered/.test(err(r)), err(r))
  mongo(`db.tickets.updateOne({_id: ObjectId('${keep._id}')}, {$set: {service: 'elevator repair'}})`)
  r = await call('PUT', `/tickets/edit/${keep._id}`, riley, { title: 'Edited title', description: 'x', unit: '1', severity: 1, service: 'elevator repair' })
  check('...but one already on it can still be edited', r.status === 200, err(r))
  mongo(`db.tickets.updateOne({_id: ObjectId('${keep._id}')}, {$set: {status: 'Closed'}})`)
  check('a deleted service can be restored', (await call('POST', `/admin/services/${svc['elevator repair']._id}/restore`, admin)).status === 200 && (await call('GET', '/services')).data.services.some((s) => s.name === 'elevator repair'))
  check('a service with no open incidents moves to another team', (await call('PATCH', `/admin/services/${svc['elevator repair']._id}`, admin, { team: 'Plumbing' })).status === 200)
  const moved = (await file(riley, 'Elevator again', 'elevator repair', 2)).data
  check('...and new incidents for it go to the new team', moved.assignment.team === 'Plumbing', moved.assignment.team)
  check('...but not while it has open incidents', (await call('PATCH', `/admin/services/${svc['elevator repair']._id}`, admin, { team: 'Electrical' })).status === 409)

  // ---------- deleted incidents don't count toward the 3-incident limit ----------
  mongo(`db.tickets.updateMany({service:'ac repair', status:{$in:['Open','Acknowledged','Investigating']}}, {$set:{status:'Closed'}})`)
  const three = []
  for (let i = 0; i < 3; i++) three.push((await file(riley, `Limit ${i}`)).data)
  const primary = three[0].assignment.to?.name
  check('setup: the HVAC primary has 3 open', three.every((t) => t.assignment.to?.name === primary), primary)
  await call('PUT', `/tickets/delete/${three[0].ticket._id}`, riley)
  const next = (await file(riley, 'After a delete')).data
  check('after one is deleted, the next incident goes back to the primary', next.assignment.to?.name === primary, next.assignment.to?.name)

  // ---------- auditor: everything, read-only, only the incident pages ----------
  const all = (await call('GET', '/tickets', auditor)).data.tickets
  check('auditor list with no filters = every incident in the database', all.length === Number(mongo('db.tickets.countDocuments({})')), `${all.length}`)
  // (their own reports are the exception: there they're the reporter)
  const views = await Promise.all(all.filter((t) => t.userPosted?.name !== 'Audrey Auditor').map((t) => call('GET', `/tickets/${t._id}`, auditor)))
  check('auditor opens every other incident\'s full timeline, read-only', views.every((v) => v.status === 200 && v.data.readOnly && v.data.ticket.events.length >= 1))
  const blocked = await Promise.all(['/shifts?team=HVAC', '/escalation/HVAC', '/metrics/summary', '/admin/overview', '/admin/analytics'].map((p) => call('GET', p, auditor)))
  check('auditor can\'t open schedules, escalation, performance, admin or analytics', blocked.every((b) => b.status === 403), blocked.map((b) => b.status).join(','))

  // ---------- auditor date ranges follow Central time ----------
  mongo(`db.tickets.insertMany([
    {title:'Oct 31 late', ticketId:'EDGE-1', userPosted:ObjectId('${ids['riley.resident']}'), type:'ac repair', description:'x', severity:1, service:'ac repair', status:'Closed', createdAt:new Date('2026-11-01T04:30:00Z'), unit:'1', events:[]},
    {title:'Nov 1 early', ticketId:'EDGE-2', userPosted:ObjectId('${ids['riley.resident']}'), type:'ac repair', description:'x', severity:1, service:'ac repair', status:'Closed', createdAt:new Date('2026-11-01T05:30:00Z'), unit:'1', events:[]},
    {title:'Last year', ticketId:'EDGE-3', userPosted:ObjectId('${ids['riley.resident']}'), type:'ac repair', description:'x', severity:1, service:'ac repair', status:'Closed', createdAt:new Date('2025-12-31T12:00:00Z'), unit:'1', events:[]}])`)
  const titles = async (q) => (await call('GET', `/tickets?${q}`, auditor)).data.tickets.map((t) => t.title)
  const oct = await titles('from=2026-10-01&to=2026-10-31')
  const nov = await titles('from=2026-11-01&to=2026-11-30')
  check('11:30 PM Central on Oct 31 counts as October', oct.includes('Oct 31 late') && !nov.includes('Oct 31 late'))
  check('12:30 AM Central on Nov 1 counts as November', nov.includes('Nov 1 early') && !oct.includes('Nov 1 early'))
  check('"this year" leaves out last year', !(await titles('from=2026-01-01&to=2026-12-31')).includes('Last year') && (await titles('')).includes('Last year'))
  check('a range that ends before it starts is refused', (await call('GET', '/tickets?from=2026-11-30&to=2026-11-01', auditor)).status === 400)
  mongo(`db.tickets.deleteMany({ticketId: /^EDGE-/})`)

  await call('PATCH', `/admin/users/${ids['audrey.auditor']}/active`, admin, { active: false })
  check('a deleted auditor can\'t log in', (await call('POST', '/login', null, { email: 'audrey.auditor@checkpoint.test', password: PW })).status === 403)
  await call('PATCH', `/admin/users/${ids['audrey.auditor']}/active`, admin, { active: true })

  mongo(`db.services.deleteMany({name:'elevator repair'}); db.escalationpolicies.deleteMany({})`)
  done()
}
main().catch((e) => { console.error(e); process.exitCode = 2 })
