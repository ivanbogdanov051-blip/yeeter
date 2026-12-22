// PeerJS transport. Host is authoritative; clients send inputs and receive snapshots (binary) + events (JSON).
const PREFIX = 'yeeter-v1-';
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
// the public online rooms: fixed codes, so everyone finds the same one. The first player to arrive hosts it
export const PUBLIC_CODES = ['FFA01', 'FFA02', 'FFA03', 'FFA04'];
export const makeCode = () => Array.from({ length: 5 }, () => ALPHA[Math.floor(Math.random() * ALPHA.length)]).join('');

function asBuffer(d, cb) {
  if (typeof d === 'string') { try { cb(JSON.parse(d)); } catch (e) { } return; }
  if (d instanceof ArrayBuffer) return cb(d);
  if (ArrayBuffer.isView(d)) return cb(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength));
  if (typeof Blob !== 'undefined' && d instanceof Blob) d.arrayBuffer().then(cb);
}

export class HostNet {
  // server: Server instance (join/leave/onMessage). fixed: use exactly server.code, and call onTaken if someone has it
  constructor(server, onOpen, onError, { fixed = false, onTaken = null } = {}) {
    if (!window.Peer) { onError('Networking library failed to load (are you offline?)'); return; }
    this.server = server;
    const tryOpen = (attempt) => {
      const code = server.code;
      this.peer = new Peer(PREFIX + code, { debug: 0 });
      this.peer.on('open', () => onOpen(code));
      this.peer.on('connection', (conn) => this.onConn(conn));
      this.peer.on('error', (e) => {
        if (e.type === 'unavailable-id' && fixed) { this.peer.destroy(); onTaken?.(); }
        else if (e.type === 'unavailable-id' && attempt < 4) { this.peer.destroy(); server.code = makeCode(); tryOpen(attempt + 1); }
        else if (e.type === 'peer-unavailable') { /* a joiner vanished */ }
        else onError('Network error: ' + (e.type || e.message));
      });
      this.peer.on('disconnected', () => { try { this.peer.reconnect(); } catch (e) { } });
    };
    tryOpen(0);
  }
  onConn(conn) {
    let id = -1;
    const send = (m) => { if (!conn.open) return; try { conn.send(m instanceof ArrayBuffer ? m : JSON.stringify(m)); } catch (e) { } };
    conn.on('data', (d) => asBuffer(d, (m) => {
      if (m instanceof ArrayBuffer) return;
      if (id < 0) { if (m.t === 'hello') { id = this.server.join(m, send, true); if (id < 0) setTimeout(() => conn.close(), 500); } return; }
      this.server.onMessage(id, m);
    }));
    const bye = () => { if (id >= 0) { this.server.leave(id); id = -1; } };
    conn.on('close', bye); conn.on('error', bye);
  }
  destroy() { try { this.peer?.destroy(); } catch (e) { } }
}

export class ClientNet {
  constructor(code, hello, onMsg, onClose, onError) {
    if (!window.Peer) { onError('Networking library failed to load (are you offline?)'); return; }
    this.peer = new Peer({ debug: 0 });
    let opened = false;
    const timer = setTimeout(() => { if (!opened) onError('Could not reach that room. Check the code and try again.', 'timeout'); }, 15000);
    this.peer.on('open', () => {
      const conn = this.peer.connect(PREFIX + code.toUpperCase(), { serialization: 'raw', reliable: true });
      this.conn = conn;
      conn.on('open', () => { opened = true; clearTimeout(timer); conn.send(JSON.stringify(hello)); });
      conn.on('data', (d) => asBuffer(d, onMsg));
      conn.on('close', () => onClose('Disconnected from host.'));
      conn.on('error', () => onClose('Connection error.'));
    });
    this.peer.on('error', (e) => { clearTimeout(timer); if (!opened) onError(e.type === 'peer-unavailable' ? 'No room with that code.' : 'Network error: ' + (e.type || e.message), e.type); });
  }
  send(m) { if (this.conn && this.conn.open) { try { this.conn.send(JSON.stringify(m)); } catch (e) { } } }
  destroy() { try { this.peer?.destroy(); } catch (e) { } }
}
