// Sprint 4 feedback fixes: secondary on call, the 3-incident limit, no back-to-back on-call,
// owner-only status changes after acknowledgement, and re-notifying on escalation (in app and by
// email through Mailpit on localhost:8025). Takes about 90 seconds (it waits for escalation).
import { call, login, mongo, file, userIds, err, check, done, sleep } from './lib.mjs'

async function main() {
  mongo(`db.tickets.deleteMany({}); db.escalationpolicies.deleteMany({}); db.notifications.deleteMany({})`)
  const ids = userIds()
  const [morgan, tim, hank, riley] = await Promise.all(['morgan.lee', 'tim.walker', 'hank.hill', 'riley.resident'].map((u) => login(`${u}@residence.test`)))
  check('setup: lead, two solvers and a resident log in', morgan && tim && hank && riley)

  // ---------- schedule rules ----------
  const day = new Date(Date.now() + 3 * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })
  const shiftsOn = JSON.parse(mongo(`JSON.stringify(db.shifts.find({date:'${day}', team: db.teams.findOne({name:'HVAC'})._id}).sort({start:1}).toArray().map(s=>({id:s._id.toString(), slot:s.slot})))`))
  const [m, e, o] = ['morning', 'evening', 'overnight'].map((sl) => shiftsOn.find((s) => s.slot === sl))
  check('setup: HVAC has 3 shifts on a future day', m && e && o, day)
  const patch = (shift, body) => call('PATCH', `/shifts/${shift.id}`, morgan, body)
  // The shifts around the test shifts go to Quinn, so only the rules being tested can trigger
  mongo(`const q=ObjectId('${ids['quinn.diaz']}'); db.shifts.updateMany({_id:{$in:[ObjectId('${e.id}'),ObjectId('${o.id}')]}},{$set:{responder:q},$unset:{secondary:1}}); const ms=db.shifts.findOne({_id:ObjectId('${m.id}')}); db.shifts.updateMany({team:ms.team,end:ms.start},{$set:{responder:q},$unset:{secondary:1}}); db.shifts.updateOne({_id:ms._id},{$unset:{secondary:1}})`)
  check('a shift gets a primary and a secondary', (await patch(m, { employeeId: ids['tim.walker'], secondaryId: ids['hank.hill'] })).status === 200)
  let r = await patch(e, { employeeId: ids['hank.hill'], secondaryId: ids['hank.hill'] })
  check('the same person can\'t be primary and secondary', r.status === 400, err(r))
  r = await patch(e, { employeeId: ids['tim.walker'], secondaryId: ids['owen.brooks'] })
  check('nobody is primary on back-to-back shifts', r.status === 400 && /back-to-back/.test(err(r)), err(r))
  r = await patch(e, { employeeId: ids['owen.brooks'], secondaryId: ids['tim.walker'] })
  check('nobody is secondary right after being on call either (no back to back to back)', r.status === 400 && /back-to-back/.test(err(r)), err(r))
  r = await patch(e, { employeeId: ids['owen.brooks'], secondaryId: ids['morgan.lee'] })
  check('two rested people can take the next shift', r.status === 200, err(r))
  check('removing a shift that leaves a gap is still blocked', (await call('DELETE', `/shifts/${e.id}`, morgan)).status === 400)
  r = await call('POST', '/shifts', morgan, { shifts: [{ team: 'HVAC', employeeId: ids['tim.walker'], date: new Date(Date.now() + 40 * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' }), shift: 'morning' }] })
  check('a new shift without a secondary is rejected', r.status === 400 && /secondary/.test(err(r)), err(r))

  // ---------- 3-incident limit + secondary on call (current shift) ----------
  const cur = JSON.parse(mongo(`JSON.stringify((s=>({id:s._id.toString()}))(db.shifts.findOne({team: db.teams.findOne({name:'HVAC'})._id, start:{$lte:new Date()}, end:{$gt:new Date()}})))`))
  mongo(`const t=db.teams.findOne({name:'HVAC'})._id; const c=db.shifts.findOne({_id:ObjectId('${cur.id}')}); db.shifts.updateMany({team:t, $or:[{end:c.start},{start:c.end}]},{$set:{responder:ObjectId('${ids['morgan.lee']}')}, $unset:{secondary:1}})`)
  r = await call('PATCH', `/shifts/${cur.id}`, morgan, { employeeId: ids['tim.walker'], secondaryId: ids['hank.hill'] })
  check('setup: current HVAC shift = Tim primary, Hank secondary', r.status === 200, err(r))
  const got = []
  for (let i = 1; i <= 7; i++) got.push((await file(riley, `Load test ${i}`)).data)
  const to = got.map((g) => g.assignment?.to?.name ?? 'nobody')
  check('the first 3 new incidents go to the primary (Tim)', to.slice(0, 3).every((n) => n === 'Tim Walker'), to.join(', '))
  check('the 4th–6th go to the secondary (Hank) once Tim has 3', to.slice(3, 6).every((n) => n === 'Hank Hill'))
  check('the 7th waits unassigned when both have 3', to[6] === 'nobody' && /3 open incidents/.test(got[6].assignment?.reason || ''), got[6].assignment?.reason)
  const t4 = (await call('GET', `/tickets/${got[3].ticket._id}`, morgan)).data.ticket
  check('the timeline says why the secondary got it', /secondary on call/.test(t4.events.find((x) => x.type === 'auto_assigned')?.comment || ''))
  const oc = (await call('GET', '/shifts/on-call?team=HVAC', morgan)).data
  check('the on-call endpoint shows primary, secondary and their loads', oc.responder?.load === 3 && oc.secondary?.load === 3 && oc.next === null)
  check('the lead can\'t assign to on-call people who are full', (await call('PUT', `/tickets/${got[6].ticket._id}/assign`, morgan, {})).status === 409)

  // ---------- only the holder (or lead/admin) moves an acknowledged incident ----------
  const a = got[0].ticket._id // Tim's
  check('another team member can acknowledge an Open incident', (await call('PUT', `/tickets/update/${got[1].ticket._id}`, hank, { status: 'Acknowledged' })).status === 200)
  check('the holder (Tim) acknowledges his incident', (await call('PUT', `/tickets/update/${a}`, tim, { status: 'Acknowledged' })).status === 200)
  r = await call('PUT', `/tickets/update/${a}`, hank, { status: 'Investigating' })
  check('someone else can\'t move an acknowledged incident', r.status === 403, err(r))
  check('...and sees no status buttons', (await call('GET', `/tickets/${a}`, hank)).data.nextStatuses.length === 0)
  check('the team lead can still move it', (await call('PUT', `/tickets/update/${a}`, morgan, { status: 'Investigating' })).status === 200)
  check('the holder can move it', (await call('PUT', `/tickets/update/${a}`, tim, { status: 'Resolved' })).status === 200)

  // ---------- escalation to the person who already has it still notifies ----------
  for (const g of got.slice(0, 3)) {
    const t = (await call('GET', `/tickets/${g.ticket._id}`, morgan)).data.ticket
    for (const st of ['Acknowledged', 'Investigating', 'Resolved']) if (t.status !== 'Resolved') await call('PUT', `/tickets/update/${g.ticket._id}`, morgan, { status: st })
  }
  const one = { low: 4, moderate: 3, high: 2, critical: 1 }
  await call('PUT', '/escalation/HVAC', morgan, { enabled: true, levels: [{ assignTo: 'on-call', after: one }, { assignTo: 'lead', after: one }], finalAfter: one })
  mongo(`db.escalationpolicies.updateMany({},{$set:{enabledAt:new Date(Date.now()-3600e3)}})`)
  const c = (await file(riley, 'Re-escalation test', 'ac repair', 4)).data
  check('a Critical incident goes to the on-call primary (Tim)', c.assignment?.to?.name === 'Tim Walker', c.assignment?.to?.name)
  console.log('… waiting about 70 s for level 1 (on call = Tim again)')
  let tc
  for (let i = 0; i < 18; i++) { await sleep(5000); tc = (await call('GET', `/tickets/${c.ticket._id}`, morgan)).data.ticket; if (tc.escalationLevel >= 1) break }
  check('level 1 points at Tim, who already had it', /already had it/.test(tc.events.find((x) => x.type === 'escalated' && x.level === 1)?.comment || ''))
  await sleep(1500)
  const tn = (await call('GET', '/notifications?limit=50', tim)).data.notifications.filter((n) => String(n.ticket) === c.ticket._id)
  check('Tim is notified again in the app', tn.length === 2 && tn.some((n) => /^Escalated/.test(n.title)))
  const mail = await (await fetch('http://localhost:8025/api/v1/search?query=' + encodeURIComponent('to:tim.walker@residence.test Escalated'))).json()
  check('...and by email', mail.messages_count >= 1, `${mail.messages_count} escalation email(s)`)
  done()
}
main().catch((e) => { console.error(e); process.exitCode = 2 })
