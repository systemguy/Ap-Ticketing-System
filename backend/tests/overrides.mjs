// Admin and team lead overrides, and the analytics tab checked against a hand-built data set.
// Run after checkpoint.mjs (it creates the auditor account).
import { call, login, mongo, file, userIds, err, check, done } from './lib.mjs'

const get = async (id, token) => (await call('GET', `/tickets/${id}`, token)).data.ticket
const overrideEvents = (t) => t.events.filter((e) => e.type === 'override')

async function main() {
  mongo(`db.tickets.deleteMany({}); db.notifications.deleteMany({}); db.escalationpolicies.deleteMany({})`)
  const ids = userIds()
  const [admin, morgan, jordan, tim, riley, auditor, hank] = await Promise.all(
    ['avery.admin@residence.test', 'morgan.lee@residence.test', 'jordan.price@residence.test', 'tim.walker@residence.test', 'riley.resident@residence.test', 'audrey.auditor@checkpoint.test', 'hank.hill@residence.test'].map(login))
  check('setup: admin, two leads, solvers, resident and auditor log in', admin && morgan && jordan && tim && riley && auditor && hank)

  // ================= OVERRIDES =================
  const t = (await file(riley, 'AC broken in 204')).data.ticket
  const override = (token, body, id = t._id) => call('POST', `/tickets/${id}/override`, token, body)

  check('an override without a reason is refused', (await override(morgan, { status: 'Closed' })).status === 400)
  check('...and so is a reason of only spaces', (await override(morgan, { status: 'Closed', reason: '   ' })).status === 400)
  check('...and one over 500 characters', (await override(morgan, { status: 'Closed', reason: 'x'.repeat(501) })).status === 400)
  for (const [who, token] of [['a solver', tim], ['the reporter', riley], ['an auditor', auditor]]) {
    check(`${who} can't override`, (await override(token, { status: 'Closed', reason: 'test' })).status === 403)
  }
  const other = await override(jordan, { status: 'Closed', reason: 'not my team' })
  check('a lead can\'t override another team\'s incident', other.status === 403, err(other))
  check('an unknown status is refused', (await override(morgan, { status: 'Done', reason: 'x' })).status === 400)
  check('an override that changes nothing is refused', (await override(morgan, { status: 'Open', reason: 'x' })).status === 400)

  let r = await override(morgan, { status: 'Closed', reason: 'Duplicate of the building-wide outage' })
  let tk = await get(t._id, admin)
  check('the lead closes an Open incident (normally illegal)', r.status === 200 && tk.status === 'Closed' && tk.resolved === true && tk.closedAt)
  let ev = overrideEvents(tk).at(-1)
  check('...the timeline records who, from, to and the reason', ev && ev.actor?.name === 'Morgan Lee' && ev.from === 'Open' && ev.to === 'Closed' && ev.comment === 'Duplicate of the building-wide outage' && ev.fields.includes('status'))
  r = await call('PUT', `/tickets/update/${t._id}`, morgan, { status: 'Resolved' })
  check('normal rules still hold for everyone else (Closed → Resolved refused)', r.status === 409, err(r))
  r = await override(admin, { status: 'Investigating', reason: 'Closed by mistake' })
  check('an admin forces Closed → Investigating (normally illegal)', r.status === 200 && (await get(t._id, admin)).status === 'Investigating')

  // Give it to whichever of Hank or Tim doesn't hold it now (who's on call depends on the hour)
  const holder = String((await get(t._id, admin)).assignedTo?._id ?? '')
  const [toKey, toName, toToken] = holder === String(ids['hank.hill']) ? ['tim.walker', 'Tim Walker', tim] : ['hank.hill', 'Hank Hill', hank]
  r = await override(admin, { assignTo: ids[toKey], reason: 'Knows this unit' })
  tk = await get(t._id, admin)
  ev = overrideEvents(tk).at(-1)
  check('an admin reassigns to anyone on the team', r.status === 200 && tk.assignedTo?.name === toName && ev.fields.includes('assignee') && ev.to === toName && ev.comment === 'Knows this unit', err(r))
  check('...and the new holder is notified', (await call('GET', '/notifications?limit=20', toToken)).data.notifications.some((n) => String(n.ticket) === t._id))
  r = await override(morgan, { assignTo: ids['jane.foster'], reason: 'x' })
  check('can\'t give it to someone from another team', r.status === 400, err(r))
  check('...or to an auditor', (await override(admin, { assignTo: ids['audrey.auditor'], reason: 'x' })).status === 400)
  check('...but an admin can take it themselves', (await override(admin, { assignTo: ids['avery.admin'], reason: 'I\'ll take it' })).status === 200)
  r = await override(morgan, { assignTo: null, reason: 'Back to the pool' })
  check('an override can unassign it', r.status === 200 && !(await get(t._id, admin)).assignedTo)
  r = await override(morgan, { status: 'Open', assignTo: ids['tim.walker'], reason: 'Start over with Tim' })
  tk = await get(t._id, admin)
  check('status and assignee in one override → two timeline entries', r.status === 200 && tk.status === 'Open' && tk.assignedTo?.name === 'Tim Walker' && overrideEvents(tk).slice(-2).every((e) => e.comment === 'Start over with Tim'))
  check('...and moving back to Open restarts escalation', tk.escalationLevel === 0 && new Date(tk.escalationClockAt) > new Date(Date.now() - 60e3))
  check('every override so far is on the timeline', overrideEvents(tk).length === 7, `${overrideEvents(tk).length}`)

  const oit = (await file(riley, 'Wi-Fi down', 'network setup', 3)).data.ticket
  check('the OIT lead overrides an OIT incident', (await override(jordan, { status: 'Resolved', reason: 'Fixed remotely' }, oit._id)).status === 200)
  const opts = (await call('GET', `/tickets/${t._id}/override`, morgan)).data
  check('override options for the lead: other statuses and who can take it', opts.canOverride && opts.statuses.length === 4 && opts.people.some((p) => p.name === 'Hank Hill') && opts.people.some((p) => p.admin) && !opts.people.some((p) => p.name === 'Audrey Auditor') && !opts.people.some((p) => p.name === 'Jane Foster'))
  check('...and none for a solver', (await call('GET', `/tickets/${t._id}/override`, tim)).data.canOverride === false)
  const oc = (await call('GET', '/shifts/on-call?team=HVAC', morgan)).data
  const onCall = [oc.responder?._id, oc.secondary?._id].map(String)
  const offCall = ['hank.hill', 'quinn.diaz', 'tim.walker', 'owen.brooks'].find((k) => !onCall.includes(ids[k]))
  r = await call('PUT', `/tickets/${t._id}/assign`, morgan, { responderId: ids[offCall] })
  check('the normal reassign button still only allows whoever is on call', r.status === 409, `${offCall}: ${err(r)}`)
  const gone = (await file(riley, 'Delete me', 'pipe repairs', 1)).data.ticket
  await call('PUT', `/tickets/delete/${gone._id}`, riley)
  check('a deleted incident can\'t be overridden', (await override(admin, { status: 'Closed', reason: 'x' }, gone._id)).status === 404)

  // ================= ANALYTICS (Madison's /admin/analytics) =================
  check('only admins can see analytics', (await call('GET', '/admin/analytics', morgan)).status === 403 && (await call('GET', '/admin/analytics', auditor)).status === 403)
  mongo(`db.tickets.deleteMany({}); db.services.updateOne({name:'old service'},{$set:{name:'old service',active:false,deletedAt:new Date()}},{upsert:true})`)
  const month = (await call('GET', '/admin/analytics', admin)).data.month
  const start = new Date(month.start)
  const base = new Date(Math.max(+start + 3600e3, Date.now() - 6 * 3600e3))
  const at = (min, from = base) => `new Date(${+from + min * 60e3})`
  const u = (k) => `ObjectId('${ids[k]}')`
  const ev2 = (type, min, extra = '') => `{type:'${type}', createdAt:${at(min)}${extra}}`
  const lastMonth = new Date(+start - 2 * 864e5)
  // Nine incidents. Every expected number below is worked out by hand from them.
  mongo(`const R=${u('riley.resident')};
  const mk=(title,service,severity,createdAt,events,extra={})=>({title,service,type:service,severity,description:title,unit:'1',status:'Open',userPosted:R,createdAt,events,...extra});
  db.tickets.insertMany([
    mk('A','ac repair',4,${at(0)},[${ev2('status_change', 10, `,to:'Acknowledged',from:'Open',actor:${u('tim.walker')}`)},${ev2('status_change', 70, `,to:'Resolved',from:'Investigating',actor:${u('tim.walker')}`)},${ev2('escalated', 5, ',level:1')}]),
    mk('B','ac repair',4,${at(0)},[${ev2('escalated', 3, ',level:1')},${ev2('escalated', 6, ',level:2')},${ev2('final_escalation', 9, ',level:2')},${ev2('status_change', 30, `,to:'Acknowledged',from:'Open',actor:${u('hank.hill')}`)},${ev2('status_change', 90, `,to:'Resolved',from:'Investigating',actor:${u('hank.hill')}`)}]),
    mk('C','pipe repairs',2,${at(0)},[${ev2('status_change', 20, `,to:'Acknowledged',from:'Open',actor:${u('jane.foster')}`)}]),
    mk('D','network setup',1,${at(0, lastMonth)},[{type:'status_change',to:'Acknowledged',actor:${u('nina.shah')},createdAt:${at(60, lastMonth)}},{type:'status_change',to:'Resolved',actor:${u('nina.shah')},createdAt:${at(120, lastMonth)}},{type:'escalated',level:1,skipped:true,createdAt:${at(5, lastMonth)}}]),
    mk('E','wiring fixes',3,${at(0)},[{type:'override',fields:['status'],from:'Open',to:'Closed',comment:'dup',actor:${u('avery.admin')},createdAt:${at(15)}}]),
    mk('F','pipe repairs',2,${at(0)},[],{active:false,deletedAt:new Date()}),
    mk('G','old service',1,${at(0)},[]),
    mk('H','hardware fix',1,new Date(${+start - 60e3}),[]),
    mk('I','hardware fix',1,new Date(${+start + 60e3}),[]),
  ])`)
  const a = (await call('GET', '/admin/analytics', admin)).data
  const users = Number(mongo('db.users.countDocuments({})'))
  check('all-time users count every account, deleted ones too', a.users.total === users, `${a.users.total}`)
  check('all-time incidents = 9 (deleted ones count)', a.incidents.allTime === 9, `${a.incidents.allTime}`)
  check('this month = 7: calendar month in Central time (1 minute before the 1st is last month)', a.incidents.thisMonth === 7, `${a.incidents.thisMonth}`)
  const r1 = (x) => Math.round(x * 10) / 10
  check('mean time to acknowledge, all time = (10+30+20+60)/4 = 30 min', r1(a.timing.allTime.acknowledge.meanMinutes) === 30 && a.timing.allTime.acknowledge.count === 4, JSON.stringify(a.timing.allTime.acknowledge))
  check('mean time to acknowledge, this month = (10+30+20)/3 = 20 min', r1(a.timing.thisMonth.acknowledge.meanMinutes) === 20, JSON.stringify(a.timing.thisMonth.acknowledge))
  check('mean time to resolve, all time = (70+90+120)/3 = 93.3 min', r1(a.timing.allTime.resolve.meanMinutes) === 93.3, JSON.stringify(a.timing.allTime.resolve))
  check('mean time to resolve, this month = (70+90)/2 = 80 min; the forced close is left out', r1(a.timing.thisMonth.resolve.meanMinutes) === 80 && a.timing.thisMonth.resolve.count === 2, JSON.stringify(a.timing.thisMonth.resolve))
  const top = a.topServices.map((s) => `${s.name}:${s.count}`).join(', ')
  check('top 3 services this month: ac repair 2, pipe repairs 2, hardware fix 1', top === 'ac repair:2, pipe repairs:2, hardware fix:1', top)
  const resp = a.topResponders.map((x) => `${x.name}:${x.resolved}`).sort().join(', ')
  check('top responders this month: Hank 1, Tim 1 (Nina resolved hers last month)', resp === 'Hank Hill:1, Tim Walker:1', resp)
  check('severity this month: Low 2, Moderate 2, High 1, Critical 2', a.severityThisMonth.map((s) => s.count).join(',') === '2,2,1,2', a.severityThisMonth.map((s) => s.count).join(','))
  const tier = (k) => a.escalations.tiers.find((x) => x.tier === k) ?? {}
  check('escalations all time: 5 (tier 1: 3, tier 2: 1, final: 1), 1 skipped', a.escalations.allTime === 5 && tier('1').allTime === 3 && tier('2').allTime === 1 && tier('final').allTime === 1 && a.escalations.skippedCatchUp === 1, JSON.stringify(a.escalations))
  check('escalations this month: 4 (tier 1: 2, tier 2: 1, final: 1)', a.escalations.thisMonth === 4 && tier('1').thisMonth === 2)
  const ov = a.overrides
  check('overrides are counted on their own: 1, a forced close, this month too', ov?.allTime?.total === 1 && ov.allTime.forcedCloses === 1 && ov.allTime.statusChanges === 1 && ov.allTime.incidents === 1 && ov.thisMonth.total === 1, JSON.stringify(ov ?? 'missing'))
  // An override straight to Resolved sets resolvedAt, but it must not count as real work
  mongo(`db.tickets.insertOne({title:'J',service:'ac repair',type:'ac repair',severity:2,description:'J',unit:'1',status:'Resolved',resolved:true,userPosted:ObjectId('${ids['riley.resident']}'),createdAt:${at(0)},resolvedAt:${at(5)},events:[{type:'override',fields:['status'],from:'Open',to:'Resolved',comment:'forced',actor:ObjectId('${ids['avery.admin']}'),createdAt:${at(5)}}]})`)
  const a2 = (await call('GET', '/admin/analytics', admin)).data
  check('an override straight to Resolved stays out of the time to resolve', a2.timing.allTime.resolve.count === 3 && Math.round(a2.timing.allTime.resolve.meanMinutes * 10) / 10 === 93.3 && a2.overrides.allTime.total === 2, JSON.stringify(a2.timing.allTime.resolve))

  mongo(`db.tickets.deleteMany({}); db.services.deleteMany({name:'old service'})`)
  done()
}
main().catch((e) => { console.error(e); process.exitCode = 2 })
