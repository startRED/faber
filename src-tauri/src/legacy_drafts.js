/* Runs only in the isolated WebView2 reader of the old local draft stores. */
(async () => {
  const all = Object.keys(localStorage);
  const keys = [...new Set(all.flatMap((key) => {
    for (const prefix of ['faber.unsent.', 'faber.unsent-attachments.']) {
      if (key.startsWith(prefix)) return [key.slice(prefix.length)];
    }
    return [];
  }))].sort().filter((key) => !legacyCompleted.has(key));
  const drafts = [];
  const place = localStorage.getItem('faber.place');
  const limit = 24 * 1024 * 1024;
  let remaining = limit;
  let incomplete = false;
  let more = false;
  let db;
  const pack = async (item) => {
    const bytes = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(reader.error);
      reader.onload = () => resolve(String(reader.result).split(',', 2)[1]);
      reader.readAsDataURL(item.bytes);
    });
    return { name: item.name, mediaType: item.mediaType, type: item.bytes.type, bytes };
  };
  try {
    for (const key of keys) {
      if (drafts.length >= 256) { more = true; break; }
      try {
        if (localStorage.getItem('faber.tauri-drafts-imported.' + key) === 'pending') throw new Error('Legacy draft import was interrupted');
        const marker = localStorage.getItem('faber.unsent-attachments.' + key);
        if (marker === 'forget') continue;
        const text = localStorage.getItem('faber.unsent.' + key);
        let size = 4 * (key.length + (text?.length ?? 0));
        let record;
        if (marker === '1') {
          db ??= await new Promise((resolve, reject) => {
            const opening = indexedDB.open('faber.unsent', 1);
            opening.onupgradeneeded = () => opening.transaction.abort();
            opening.onerror = () => reject(opening.error);
            opening.onsuccess = () => resolve(opening.result);
          });
          record = await new Promise((resolve, reject) => {
            const request = db.transaction('attachments').objectStore('attachments').get(key);
            request.onerror = () => reject(request.error);
            request.onsuccess = () => resolve(request.result);
          });
          if (!record) throw new Error('A saved attachment record is missing');
          size += 4 * JSON.stringify(record.inlined).length;
          for (const item of [...record.images, ...record.files]) {
            size += item.bytes.size + 4 * ((item.name?.length ?? 0) + item.bytes.type.length);
          }
        }
        if (size > limit) throw new Error('An individual draft exceeds the import limit');
        if (size > remaining) { more = true; break; }
        const attachments = record ? {
          images: await Promise.all(record.images.map(pack)),
          files: await Promise.all(record.files.map(pack)),
          inlined: record.inlined,
        } : undefined;
        remaining -= size;
        drafts.push({ key, text, attachments });
      } catch {
        incomplete = true;
      }
    }
  } finally {
    db?.close();
  }
  window.chrome.webview.postMessage({ drafts, place: place?.length <= 4096 ? place : null, incomplete, more });
})().catch(() => window.chrome.webview.postMessage({ error: true }));
