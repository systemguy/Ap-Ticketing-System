// Sprint 5 checkpoint: soft deletion and the auditor role.
import { execFileSync } from 'node:child_process'
import { BACKEND, call, login, mongo, file, userIds, err, probs, check, done } from './lib.mjs'

const times = { low: 30, moderate: 20, high: 10, critical: 5 }

async function main() {
  // ---------- clean start ----------
  mongo(`db.tickets.deleteMany({}); db.notifications.deleteMany({}); db.escalationpolicies.deleteMany({});
    db.users.deleteMany({email: /@checkpoint\\.test$/}); db.teams.deleteMany({name: 'Wi-Fi'}); db.services.deleteMany({name: 'wifi'});
    for (const c of ['users','teams','services']) db[c].updateMany({}, {$set: {active: true}, $unset: {deletedAt: 1, deletedBy: 1, deletionLog: 1}})`)
  execFileSync('node', ['--env-file=.env', 'scripts/seed-shifts.js', '--apply', '--end-date=2027-12-31'], { cwd: BACKEND, stdio: 'ignore' })
  for (const [name, email] of [['Audrey Auditor', 'audrey.auditor'], ['Ezra Escalation', 'ezra.escalation'], ['Fiona Free', 'fiona.free']]) {
    await call('POST', '/register', null, { name, email: `${email}@checkpoint.test`, password: process.env.SEED_PASSWORD })
  }
  const ids = userIds()
  const admin = await login('avery.admin@residence.test')
  const [riley, morgan] = await Promise.all([login('riley.resident@residence.test'), login('morgan.lee@residence.test')])
  check('setup: admin, resident and lead can log in', admin && riley && morgan)

  // ---------- roles ----------
  let r = await call('PATCH', `/admin/users/${ids['audrey.auditor']}/role`, admin, { role: 'auditor' })
  check('admin makes an account an auditor', r.status === 200 && r.data.user.role === 'auditor')
  r = await call('PATCH', `/admin/users/${ids['tim.walker']}/role`, admin, { role: 'auditor' })
  check('staff on a team can\'t become auditors', r.status === 400, err(r))
  for (const p of ['ezra.escalation', 'fiona.free']) await call('PATCH', `/admin/users/${ids[p]}/team`, admin, { team: 'HVAC' })
  check('admin moves new accounts onto HVAC (they become solvers)', mongo(`db.users.countDocuments({email:/checkpoint/, team:'HVAC', role:'solver'})`) === '2')
  const auditor = await login('audrey.auditor@checkpoint.test')

  // ---------- deleting people: refuse until reassigned ----------
  r = await call('PATCH', `/admin/users/${ids['tim.walker']}/active`, admin, { active: false })
  check('solver with future shifts can\'t be deleted', r.status === 409 && /on-call shift/.test(probs(r)), err(r))
  r = await call('PATCH', `/admin/users/${ids['morgan.lee']}/active`, admin, { active: false })
  check('the team\'s lead can\'t be deleted', r.status === 409 && /leads HVAC/.test(probs(r)))
  r = await call('PUT', '/escalation/HVAC', morgan, { enabled: true, levels: [{ assignTo: 'person', person: ids['ezra.escalation'], after: times }, { assignTo: 'lead', after: times }], finalAfter: times })
  check('setup: Ezra is named in level 1 of HVAC\'s policy', r.status === 200, err(r))
  r = await call('PATCH', `/admin/users/${ids['ezra.escalation']}/active`, admin, { active: false })
  check('person named in an escalation level can\'t be deleted', r.status === 409 && r.data.problems.length === 1 && /level 1 of HVAC's escalation policy/.test(probs(r)), probs(r))
  await call('PUT', '/escalation/HVAC', morgan, { enabled: true, levels: [{ assignTo: 'on-call', after: times }, { assignTo: 'lead', after: times }], finalAfter: times })
  r = await call('PATCH', `/admin/users/${ids['ezra.escalation']}/active`, admin, { active: false })
  check('after the level is changed, Ezra can be deleted (who and when recorded)', r.status === 200 && r.data.user.deletedBy?._id === ids['avery.admin'] && r.data.user.deletedAt)
  r = await call('POST', '/login', null, { email: 'ezra.escalation@checkpoint.test', password: process.env.SEED_PASSWORD })
  check('deleted account can\'t log in', r.status === 403, err(r))
  r = await call('POST', '/register', null, { name: 'Ezra Again', email: 'ezra.escalation@checkpoint.test', password: process.env.SEED_PASSWORD })
  check('deleted account\'s email can\'t register again', r.status === 400 && /already exists/.test(err(r)), err(r))
  const staff = (await call('GET', '/users?role=staff', morgan)).data.staff
  check('deleted person is gone from the staff pickers', staff.length > 0 && !staff.some((p) => p._id === ids['ezra.escalation']))
  const listed = (await call('GET', '/admin/users', admin)).data.users.find((u) => u._id === ids['ezra.escalation'])
  check('admin list still shows them, marked deleted, with who and when', listed && !listed.active && listed.deletedBy?.name === 'Avery Admin' && listed.deletedAt)
  r = await call('PATCH', `/admin/users/${ids['ezra.escalation']}/active`, admin, { active: true })
  check('admin can restore the account (log keeps both)', r.status === 200 && mongo(`db.users.findOne({email:'ezra.escalation@checkpoint.test'}).deletionLog.map(x=>x.action).join(',')`) === 'deleted,restored')

  // open incidents assigned to someone also block deleting or moving them
  const t1 = (await file(riley, 'Fiona\'s ticket')).data.ticket
  mongo(`db.tickets.updateOne({_id: ObjectId('${t1._id}')}, {$set: {assignedTo: ObjectId('${ids['fiona.free']}')}})`)
  r = await call('PATCH', `/admin/users/${ids['fiona.free']}/active`, admin, { active: false })
  check('person with open incidents assigned can\'t be deleted', r.status === 409 && r.data.problems.length === 1 && /1 open incident/.test(probs(r)), probs(r))
  r = await call('PATCH', `/admin/users/${ids['fiona.free']}/team`, admin, { team: 'Plumbing' })
  check('...or moved off their team', r.status === 409 && /can't leave HVAC yet/.test(err(r)), err(r))
  mongo(`db.tickets.updateOne({_id: ObjectId('${t1._id}')}, {$set: {status: 'Resolved', resolvedAt: new Date(), resolved: true}})`)
  r = await call('PATCH', `/admin/users/${ids['fiona.free']}/team`, admin, { team: 'Plumbing' })
  check('once it\'s resolved, Fiona moves to Plumbing', r.status === 200 && r.data.user.team === 'Plumbing')
  const fiona = await login('fiona.free@checkpoint.test')
  const fionaList = (await call('GET', '/tickets', fiona)).data.tickets
  check('moved person only sees their new team\'s incidents', !fionaList.some((t) => t.service === 'ac repair'))
  check('...but keeps their past resolved work', mongo(`db.tickets.findOne({_id: ObjectId('${t1._id}')}).assignedTo.toString()`) === ids['fiona.free'])
  const t2 = (await file(riley, 'HVAC ticket after the move')).data.ticket
  r = await call('PUT', `/tickets/update/${t2._id}`, fiona, { status: 'Acknowledged' })
  check('...and can\'t work their old team\'s incidents', r.status === 403, err(r))

  // ---------- services and teams ----------
  const svc = Object.fromEntries((await call('GET', '/admin/services', admin)).data.services.map((s) => [s.name, s]))
  r = await call('DELETE', `/admin/services/${svc['ac repair']._id}`, admin)
  check('service with open incidents can\'t be deleted', r.status === 409 && /open incident/.test(probs(r)), err(r))
  r = await call('DELETE', `/admin/teams/${(await call('GET', '/teams', admin)).data.teams.find((t) => t.name === 'HVAC')._id}`, admin)
  check('team that owns services (and has members and shifts) can\'t be deleted', r.status === 409 && /owns 1 service/.test(probs(r)) && /member/.test(probs(r)) && /shift/.test(probs(r)))
  const wifiTeam = (await call('POST', '/admin/teams', admin, { name: 'Wi-Fi' })).data.team
  const wifi = (await call('POST', '/admin/services', admin, { name: 'wifi', team: 'Wi-Fi' })).data.service
  check('admin creates a Wi-Fi team and service', wifiTeam && wifi && (await call('GET', '/services')).data.services.some((s) => s.name === 'wifi'))
  const tw = (await file(riley, 'Wi-Fi keeps dropping', 'wifi', 3)).data
  check('resident files a Wi-Fi incident', tw?.ticket?._id, tw?.assignment?.reason)
  check('Wi-Fi service with an open incident can\'t be deleted', (await call('DELETE', `/admin/services/${wifi._id}`, admin)).status === 409)
  mongo(`db.tickets.updateOne({_id: ObjectId('${tw.ticket._id}')}, {$set: {status: 'Closed', closedAt: new Date(), resolved: true}})`)
  r = await call('DELETE', `/admin/services/${wifi._id}`, admin)
  check('once it\'s closed, the service is deleted (who and when recorded)', r.status === 200 && r.data.service.deletedBy?.name === 'Avery Admin')
  check('deleted service is gone from the service list', !(await call('GET', '/services')).data.services.some((s) => s.name === 'wifi'))
  r = await file(riley, 'Wi-Fi again', 'wifi')
  check('nobody can file against a deleted service', r.status === 400 && /no longer offered/.test(err(r)), err(r))
  r = await call('DELETE', `/admin/teams/${wifiTeam._id}`, admin)
  check('team with no services, members or shifts is deleted', r.status === 200 && r.data.team.deletedBy?.name === 'Avery Admin')
  check('deleted team is gone from the team list', !(await call('GET', '/teams', admin)).data.teams.some((t) => t.name === 'Wi-Fi'))
  r = await call('POST', '/admin/teams', admin, { name: 'wi-fi' })
  check('a deleted team\'s name can\'t be reused (restore instead)', r.status === 400 && /Restore it/.test(err(r)), err(r))
  r = await call('POST', `/admin/services/${wifi._id}/restore`, admin)
  check('a service can\'t come back while its team is deleted', r.status === 409 && /Restore that team first/.test(err(r)), err(r))
  r = await call('GET', '/tickets?team=Wi-Fi', auditor)
  check('the deleted Wi-Fi team\'s incident is still in history', r.data.tickets?.length === 1 && r.data.tickets[0].title === 'Wi-Fi keeps dropping')

  // ---------- deleting an incident ----------
  const td = (await file(riley, 'Filed by mistake', 'pipe repairs', 1)).data.ticket
  check('reporter deletes their incident', (await call('PUT', `/tickets/delete/${td._id}`, riley)).status === 200)
  check('it\'s gone from the reporter\'s list', !(await call('GET', '/tickets', riley)).data.tickets.some((t) => t._id === td._id))
  check('...and from the team\'s queue', !(await call('GET', '/tickets', morgan)).data.tickets.some((t) => t._id === td._id))
  check('...and opening it says not found', (await call('GET', `/tickets/${td._id}`, riley)).status === 404)
  check('admins see it when they ask for deleted ones', !(await call('GET', '/tickets', admin)).data.tickets.some((t) => t._id === td._id)
    && (await call('GET', '/tickets?includeDeleted=1', admin)).data.tickets.some((t) => t._id === td._id && t.active === false))
  const deletedView = (await call('GET', `/tickets/${td._id}`, auditor)).data
  check('auditor still sees it, with "deleted" on the timeline', deletedView?.ticket?.active === false && deletedView.ticket.events.some((e) => e.type === 'deleted') && deletedView.ticket.deletedBy?.name === 'Riley Resident')
  check('nobody can work a deleted incident', (await call('PUT', `/tickets/update/${td._id}`, morgan, { status: 'Acknowledged' })).status === 404)

  // ---------- auditor: read-only, everything, filters ----------
  const all = (await call('GET', '/tickets', auditor)).data.tickets
  check('auditor sees every incident, all teams, deleted ones too', all.length === Number(mongo('db.tickets.countDocuments({})')), `${all.length}`)
  for (let i = 0; i < 6; i++) await file(riley, `Filter test ${i}`, ['ac repair', 'network setup', 'pipe repairs'][i % 3], 1 + (i % 4))
  const sev = (await call('GET', '/tickets?severity=3,4', auditor)).data.tickets
  check('filter by severity', sev.length > 0 && sev.every((t) => t.severity >= 3) && sev.length === Number(mongo('db.tickets.countDocuments({severity:{$in:[3,4]}})')))
  const hv = (await call('GET', '/tickets?team=HVAC', auditor)).data.tickets
  check('filter by team', hv.length > 0 && hv.every((t) => t.service === 'ac repair'))
  const noOit = (await call('GET', '/tickets?excludeTeam=OIT', auditor)).data.tickets
  check('everything except one team', noOit.length > 0 && !noOit.some((t) => ['network setup', 'hardware fix'].includes(t.service)))
  const noAc = (await call('GET', '/tickets?excludeService=ac repair', auditor)).data.tickets
  check('everything except one service', noAc.length > 0 && !noAc.some((t) => t.service === 'ac repair'))
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })
  const all2 = (await call('GET', '/tickets', auditor)).data.tickets
  check('date range: today includes everything filed today', (await call('GET', `/tickets?from=${today}&to=${today}`, auditor)).data.tickets.length === all2.length)
  check('date range: an old month is empty', (await call('GET', '/tickets?from=2020-01-01&to=2020-01-31', auditor)).data.tickets.length === 0)
  check('bad filters are refused', (await call('GET', '/tickets?severity=9', auditor)).status === 400 && (await call('GET', '/tickets?from=someday', auditor)).status === 400)
  const target = all2.find((t) => t.status === 'Open' && t.active !== false)
  const view = (await call('GET', `/tickets/${target._id}`, auditor)).data
  check('auditor opens any incident with its whole timeline', view.role === 'auditor' && view.readOnly === true && view.nextStatuses.length === 0 && view.ticket.events.length >= 2)
  const tries = await Promise.all([
    call('PUT', `/tickets/update/${target._id}`, auditor, { status: 'Acknowledged' }),
    call('POST', `/tickets/${target._id}/comments`, auditor, { text: 'just looking' }),
    call('PUT', `/tickets/${target._id}/assign`, auditor, {}),
    call('PUT', `/tickets/edit/${target._id}`, auditor, { title: 'x', description: 'x', unit: '1', severity: 1, service: 'ac repair' }),
    call('PUT', `/tickets/delete/${target._id}`, auditor),
    call('POST', `/tickets/${target._id}/override`, auditor, { status: 'Closed', reason: 'x' }),
  ])
  check('auditor can\'t change status, add notes, reassign, edit, delete or override', tries.every((x) => x.status === 403), tries.map((x) => x.status).join(','))
  check('auditor can\'t open the admin portal', (await call('GET', '/admin/overview', auditor)).status === 403)
  r = await file(auditor, 'Auditor reports a broken light', 'lighting repairs', 2)
  check('auditor can still report an incident', r.status === 200 && r.data.ticket?._id)

  mongo(`db.teams.deleteMany({name: 'Wi-Fi'}); db.services.deleteMany({name: 'wifi'}); db.escalationpolicies.deleteMany({})`)
  done()
}
main().catch((e) => { console.error(e); process.exitCode = 2 })
