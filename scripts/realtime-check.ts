/**
 * End-to-end check of real-time billing against a running backend.
 *
 *   npx tsx scripts/realtime-check.ts <baseUrl> <userId>
 *
 * Connects as the user, waits for the next per-minute debit (up to 90s),
 * and confirms the same debit appears in GET /transactions.
 * NOTE: this really debits that user's wallet by one minute's rate.
 */
import { io } from 'socket.io-client';

const [baseUrl = 'http://localhost:3009', userId] = process.argv.slice(2);
if (!userId) {
  console.error('usage: tsx scripts/realtime-check.ts <baseUrl> <userId>');
  process.exit(1);
}
const base = baseUrl.replace(/\/$/, '');
const headers = { 'x-user-id': userId };
const get = async (path: string) => {
  const res = await fetch(base + path, { headers });
  if (!res.ok) throw new Error(`${path} -> ${res.status} ${await res.text()}`);
  return res.json();
};

async function main() {
  console.log('health:', await get('/health'));
  const me = await get('/me');
  console.log(`user: ${me.name}, balance ${me.balanceKobo} kobo, rate ${me.billingConfig?.rateKobo ?? 100}`);

  const socket = io(base, { auth: { userId }, transports: ['websocket'] });
  const started = Date.now();
  const stamp = () => `+${((Date.now() - started) / 1000).toFixed(1)}s`;

  const debit = await new Promise<any>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('no balance:update within 90s (is billing enabled / balance sufficient / in window?)')),
      90_000,
    );
    socket.on('connect', () => console.log(stamp(), 'socket connected'));
    socket.on('connected', (d) => console.log(stamp(), 'handshake ok', d));
    socket.on('auth:error', (d) => reject(new Error('auth error ' + JSON.stringify(d))));
    socket.on('connect_error', (e) => reject(e));
    socket.on('wallet:locked', (d) => console.log(stamp(), 'wallet:locked', d));
    socket.on('balance:update', (d) => {
      console.log(stamp(), 'balance:update', d);
      clearTimeout(timer);
      resolve(d);
    });
  });
  socket.disconnect();

  const { items } = await get('/transactions?limit=5');
  const match = items.find((t: any) => t.id === debit.transaction.id);
  console.log(match ? 'PASS: debit pushed live AND present in ledger' : 'FAIL: pushed debit not found in ledger');
  process.exit(match ? 0 : 1);
}

main().catch((e) => {
  console.error('FAIL:', e.message);
  process.exit(1);
});
