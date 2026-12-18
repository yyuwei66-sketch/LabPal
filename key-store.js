'use strict';

// Only for a visitor's own browser. A non-exportable key protects against
// plaintext storage, not malicious scripts running on the same origin.
const LabDeviceKey = (() => {
  const name = 'labpal-device-v1';
  const available = () => {
    try { return !!(window.isSecureContext && crypto.subtle && window.indexedDB); }
    catch { return false; }
  };
  async function run(mode, action) {
    const db = await new Promise((resolve,reject) => {
      const open = indexedDB.open(name,1);
      open.onupgradeneeded = () => open.result.createObjectStore('keys');
      open.onerror = open.onblocked = () => reject(Error('Browser storage unavailable'));
      open.onsuccess = () => resolve(open.result);
    });
    try {
      return await new Promise((resolve,reject) => {
        const tx = db.transaction('keys',mode);
        const req = action(tx.objectStore('keys'));
        tx.oncomplete = () => resolve(req.result);
        tx.onabort = () => reject(Error('Could not update saved key'));
      });
    } finally { db.close(); }
  }
  async function save(value) {
    if (!value?.trim()) throw Error('Missing key');
    const key = await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encrypted = await crypto.subtle.encrypt({name:'AES-GCM',iv},key,new TextEncoder().encode(value));
    await run('readwrite',s=>s.put({key,iv,encrypted},'gemini'));
  }
  async function read() {
    const saved = await run('readonly',s=>s.get('gemini'));
    if (!saved) throw Error('No saved key');
    const data = await crypto.subtle.decrypt({name:'AES-GCM',iv:saved.iv},saved.key,saved.encrypted);
    return new TextDecoder().decode(data);
  }
  return {available,save,read,has:()=>run('readonly',s=>s.count('gemini')).then(Boolean),
    forget:()=>run('readwrite',s=>s.delete('gemini'))};
})();
