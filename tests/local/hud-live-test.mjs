import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import WebSocket from 'ws';

const recipientId = process.env.HKC_TEST_RECIPIENT_ID ?? '188605284';
const streamerId = process.env.HKC_TEST_STREAMER_ID ?? '188605284';
const channelId = process.env.HKC_TEST_CHANNEL_ID ?? '188605284';
const adminUrl = process.env.HKC_TEST_ADMIN_URL ?? 'http://127.0.0.1:3005';
const hudUrl = process.env.HKC_TEST_HUD_URL ?? 'ws://127.0.0.1:3004/hud';

function readAdminSecret() {
  const configured = process.env.GATEWAY_LOCAL_ADMIN_SECRET;
  if (configured) return configured;
  const envText = readFileSync('.env', 'utf8');
  const entries = [...envText.matchAll(/^\s*GATEWAY_LOCAL_ADMIN_SECRET\s*=\s*(.*?)\s*$/gm)];
  const secret = entries.at(-1)?.[1]?.replace(/^['"]|['"]$/g, '');
  if (!secret) throw new Error('GATEWAY_LOCAL_ADMIN_SECRET fehlt in .env');
  return secret;
}

function envelope(type, payload) {
  return { protocolVersion: 1, messageId: randomUUID(), type, sentAt: new Date().toISOString(), payload };
}

const secret = readAdminSecret();
const response = await fetch(`${adminUrl}/admin/ticket`, {
  method: 'POST',
  headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
  body: JSON.stringify({ recipientId, streamerId }),
  signal: AbortSignal.timeout(5000)
});
if (!response.ok) throw new Error(`Ticket-Anforderung fehlgeschlagen: HTTP ${response.status}`);
const ticketData = await response.json();
if (typeof ticketData.ticket !== 'string' || !ticketData.ticket) throw new Error('Ticket-Antwort ungueltig');
console.log('[HUD-Test] Frisches Ticket erhalten (Wert wird nicht ausgegeben).');

const ws = new WebSocket(hudUrl, { handshakeTimeout: 5000 });
let state = 'CONNECTING';
let received = 0;
let acknowledged = 0;
const timer = setTimeout(() => {
  console.log(`[HUD-Test] Testfenster abgelaufen. Empfangene Nachrichten: ${received}; ACK gesendet: ${acknowledged}`);
  ws.close(1000, 'Test completed');
}, 120_000);

function send(type, payload) {
  if (ws.readyState !== WebSocket.OPEN) throw new Error('WebSocket ist nicht offen');
  ws.send(JSON.stringify(envelope(type, payload)));
}

ws.on('open', () => {
  state = 'AUTHENTICATING';
  send('auth.authenticate', { ticket: ticketData.ticket });
  console.log('[HUD-Test] Verbunden; auth.authenticate gesendet.');
});
ws.on('message', (raw, binary) => {
  if (binary) { console.error('[HUD-Test] Unerwartete Binaernachricht'); ws.close(); return; }
  let msg;
  try { msg = JSON.parse(raw.toString('utf8')); }
  catch { console.error('[HUD-Test] Ungueltige JSON-Antwort'); ws.close(); return; }
  if (msg.type === 'error') { console.error('[HUD-Test] Gateway-Fehler:', msg.payload); return; }
  if (msg.type === 'auth.result' && state === 'AUTHENTICATING') {
    if (msg.payload?.authenticated !== true) { console.error('[HUD-Test] Authentifizierung abgelehnt'); ws.close(); return; }
    console.log('[HUD-Test] Authentifizierung bestaetigt.');
    state = 'HELLO';
    send('client.hello', { clientVersion: '0.1.0-test', gameVersion: '3.4', modVersion: '0.1.0-test' });
    return;
  }
  if (msg.type === 'connection.ready' && state === 'HELLO') {
    console.log('[HUD-Test] connection.ready erhalten.');
    state = 'SELECTING';
    send('channel.selection.set', { channelIds: [channelId] });
    return;
  }
  if (msg.type === 'channel.selection.updated') {
    const channels = msg.payload?.channelIds ?? [];
    if (!channels.includes(channelId)) { console.error('[HUD-Test] Kanal fehlt in Auswahl:', channels); ws.close(); return; }
    state = 'READY';
    console.log(`[HUD-Test] Kanal ${channelId} ausgewaehlt. Bitte jetzt eine NEUE Nachricht im Twitch-Chat senden.`);
    return;
  }
  if (msg.type === 'chat.message') {
    if (state !== 'READY') console.warn('[HUD-Test] Chat vor Auswahlbestaetigung empfangen.');
    received++;
    const author = msg.payload?.author?.login ?? msg.payload?.author?.displayName ?? msg.payload?.author?.id ?? 'unbekannt';
    const text = msg.payload?.text ?? '[kein text-Feld]';
    console.log(`[HUD-Test] CHAT #${received}: ${author}: ${text}`);
    if (typeof msg.messageId !== 'string') { console.error('[HUD-Test] messageId fehlt, ACK nicht moeglich'); return; }
    send('chat.ack', { messageId: msg.messageId });
    acknowledged++;
    console.log(`[HUD-Test] chat.ack gesendet (#${acknowledged}, ID: ${msg.messageId}).`);
    return;
  }
  console.log('[HUD-Test] Servernachricht:', msg.type);
});
ws.on('error', err => { console.error('[HUD-Test] WebSocket-Fehler:', err.message); process.exitCode = 1; });
ws.on('close', (code, reason) => {
  clearTimeout(timer);
  console.log(`[HUD-Test] Verbindung beendet (Code ${code}, Grund: ${reason.toString() || 'keiner'}).`);
  console.log(`[HUD-Test] Ergebnis: ${received} Chatnachricht(en), ${acknowledged} ACK(s) gesendet.`);
  if (code !== 1000 && code !== 1001) process.exitCode = 1;
});
process.on('SIGINT', () => { clearTimeout(timer); ws.close(1000, 'User stopped test'); });
