// Prints the current 6-digit TOTP code of a dev account (hr1 or admin1), like an authenticator app.
//
//   node scripts/demo/totp.mjs hr1
//   node scripts/demo/totp.mjs admin1
//
// The secrets are the dev-only ones identity loads on profile "local" (DevSeed). They mean nothing
// outside a developer machine.
import { createHmac } from 'node:crypto'

const SECRETS = { admin1: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', hr1: 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ' }
const user = process.argv[2]
if (!SECRETS[user]) {
  console.error('usage: node scripts/demo/totp.mjs hr1|admin1')
  process.exit(2)
}

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
let bits = ''
for (const ch of SECRETS[user]) bits += alphabet.indexOf(ch).toString(2).padStart(5, '0')
const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)))

const now = Math.floor(Date.now() / 1000)
const counter = Buffer.alloc(8)
counter.writeBigUInt64BE(BigInt(Math.floor(now / 30)))
const hash = createHmac('sha1', key).update(counter).digest()
const offset = hash[19] & 15
const code = ((hash.readUInt32BE(offset) & 0x7fffffff) % 1e6).toString().padStart(6, '0')
console.log(`${user}  ${code}  (con ${30 - (now % 30)} giay)`)
