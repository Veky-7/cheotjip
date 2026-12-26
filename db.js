// 기기 안 저장소(IndexedDB) — 서버에 집 사진을 올리지 않는다
const NAME = "cheotjip", VER = 1;
let _db;
function open() {
  if (_db) return Promise.resolve(_db);
  return new Promise((res, rej) => {
    const r = indexedDB.open(NAME, VER);
    r.onupgradeneeded = () => { const d = r.result; d.createObjectStore("items", { keyPath: "id" }); d.createObjectStore("photos"); d.createObjectStore("meta"); };
    r.onsuccess = () => { _db = r.result; res(_db); }; r.onerror = () => rej(r.error);
  });
}
async function tx(store, mode, fn) {
  const d = await open();
  return new Promise((res, rej) => { const t = d.transaction(store, mode); const s = t.objectStore(store); const out = fn(s); t.oncomplete = () => res(out instanceof IDBRequest ? out.result : out); t.onerror = t.onabort = () => rej(t.error); });
}
// 사진은 Blob 대신 바이트로 담는다 — 아이폰 사파리는 개인정보 보호 창 등에서 Blob 저장이 실패한다(12/26 사파리 엔진 시험에서 확인)
const pack = async b => ({ t: b.type || "image/jpeg", b: await b.arrayBuffer() });
const unpack = v => !v || v instanceof Blob ? v : new Blob([v.b], { type: v.t });
export const DB = {
  all: () => tx("items", "readonly", s => s.getAll()),
  put: (it) => tx("items", "readwrite", s => s.put(it)),
  del: (id) => tx("items", "readwrite", s => s.delete(id)),
  photo: async (k) => unpack(await tx("photos", "readonly", s => s.get(k))),
  putPhoto: async (k, blob) => { const v = await pack(blob); return tx("photos", "readwrite", s => s.put(v, k)); },
  delPhoto: (k) => tx("photos", "readwrite", s => s.delete(k)),
  meta: (k) => tx("meta", "readonly", s => s.get(k)),
  setMeta: (k, v) => tx("meta", "readwrite", s => s.put(v, k)),
  // 사진들과 기록을 한 번에 저장·삭제(중간에 끊겨도 반쪽만 남지 않게)
  async saveItem(it, photos = {}) {
    const d = await open(), ready = await Promise.all(Object.entries(photos).map(async ([k, b]) => [k, await pack(b)]));
    return new Promise((res, rej) => { const t = d.transaction(["items", "photos"], "readwrite");
      for (const [k, b] of ready) t.objectStore("photos").put(b, k);
      t.objectStore("items").put(it); t.oncomplete = () => res(); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); });
  },
  async deleteItem(it) {
    const d = await open();
    return new Promise((res, rej) => { const t = d.transaction(["items", "photos"], "readwrite");
      for (const k of Object.values(it.photos || {})) t.objectStore("photos").delete(k);
      t.objectStore("items").delete(it.id); t.oncomplete = () => res(); t.onerror = () => rej(t.error); });
  },
  async clear() { for (const st of ["items", "photos"]) await tx(st, "readwrite", s => s.clear()); }
};
export async function persist() { try { return await navigator.storage?.persist?.(); } catch { return false; } }
export async function usage() { try { const e = await navigator.storage.estimate(); return e; } catch { return null; } }
