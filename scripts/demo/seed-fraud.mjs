// Sends two entry events for one employee, at Binh Duong then Long An ten minutes apart, so the
// "impossible travel" alert appears on the supervisor page. Used in the recorded demo.
//
//   node scripts/demo/seed-fraud.mjs
//
// The events go to exchange tmc.events through the RabbitMQ management API, in the exact shape
// attendance publishes (AttendanceConfirmed). Needs the demo stack (start-demo.sh / start-demo.ps1).
import { randomUUID } from 'node:crypto'

const auth = 'Basic ' + Buffer.from('tmc:tmc').toString('base64')
const employee = '0192a1c0-0000-7000-8000-000000000005'
const start = Date.now() - 25 * 60_000

for (const [factory, at] of [['BD', start], ['LA', start + 10 * 60_000]]) {
  const scannedAt = new Date(at).toISOString()
  const envelope = {
    messageId: randomUUID(), eventType: 'AttendanceConfirmed', schemaVersion: 1,
    eventId: randomUUID(), aggregateVersion: 5, occurredAt: scannedAt, correlationId: 'demo',
    source: 'attendance-edge', factoryCode: factory, gateId: `${factory}-GATE-01`,
    payload: { employeeUuid: employee, direction: 'ENTRY', scannedAt },
  }
  const res = await fetch('http://localhost:15672/api/exchanges/%2F/tmc.events/publish', {
    signal: AbortSignal.timeout(10_000),
    method: 'POST',
    headers: { Authorization: auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      properties: { content_type: 'application/json' },
      routing_key: 'attendance.AttendanceConfirmed',
      payload: JSON.stringify(envelope),
      payload_encoding: 'string',
    }),
  }).catch(() => {
    console.error('Cannot reach RabbitMQ on localhost:15672: start the demo stack first (start-demo.sh).')
    process.exit(1)
  })
  if (!res.ok) throw new Error(`RabbitMQ answered ${res.status}: is the demo stack running?`)
  console.log(`${factory} ${scannedAt} routed=${(await res.json()).routed}`)
}
console.log('Sent. The alert shows on the supervisor page of the portal in a few seconds.')
