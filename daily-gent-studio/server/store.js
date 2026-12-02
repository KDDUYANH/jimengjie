import {DatabaseSync} from 'node:sqlite';
import {mkdirSync, chmodSync} from 'node:fs';
import {join} from 'node:path';
export function openStore(dir) {
  mkdirSync(dir,{recursive:true,mode:0o700}); chmodSync(dir,0o700);
  const db = new DatabaseSync(join(dir,'cache.sqlite'));
  chmodSync(join(dir,'cache.sqlite'),0o600);
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS kv(key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, data TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS outbox(id TEXT PRIMARY KEY, payload TEXT NOT NULL, status TEXT NOT NULL, result TEXT);
    CREATE TABLE IF NOT EXISTS assets(id TEXT PRIMARY KEY, data TEXT NOT NULL);`);
  return {
    get(key) { const r=db.prepare('SELECT value FROM kv WHERE key=?').get(key); return r?JSON.parse(r.value):null; },
    set(key,value) { db.prepare('INSERT OR REPLACE INTO kv VALUES(?,?)').run(key,JSON.stringify(value)); },
    session(id) { const r=db.prepare('SELECT data FROM sessions WHERE id=? AND expires>?').get(id,Date.now()); return r?JSON.parse(r.data):null; },
    saveSession(id,data,ttl=12*3600e3) { db.prepare('DELETE FROM sessions WHERE expires<?').run(Date.now()); db.prepare('INSERT OR REPLACE INTO sessions VALUES(?,?,?)').run(id,JSON.stringify(data),Date.now()+ttl); },
    deleteSession(id) { db.prepare('DELETE FROM sessions WHERE id=?').run(id); },
    operation(id) { const r=db.prepare('SELECT * FROM outbox WHERE id=?').get(id); return r?{...r,payload:JSON.parse(r.payload),result:r.result?JSON.parse(r.result):null}:null; },
    pending(id,payload) { db.prepare('INSERT OR IGNORE INTO outbox VALUES(?,?,?,NULL)').run(id,JSON.stringify(payload),'pending'); },
    done(id,result) { db.prepare('UPDATE outbox SET status=?,result=? WHERE id=?').run('done',JSON.stringify(result),id); },
    queue() { return db.prepare("SELECT id,status FROM outbox WHERE status!='done'").all(); },
    asset(id) { const r=db.prepare('SELECT data FROM assets WHERE id=?').get(id); return r?JSON.parse(r.data):null; },
    saveAsset(asset) { db.prepare('INSERT OR REPLACE INTO assets VALUES(?,?)').run(asset.id,JSON.stringify(asset)); },
    close() { db.close(); }
  };
}
