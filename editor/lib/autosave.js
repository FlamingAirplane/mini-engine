// Keeps a copy of the scene in the browser while you work, and the scene before it.

import { saveSlot, loadSlot, clearSlot } from './store.js';

const DELAY = 800;
const LOCK = 'mini-engine-autosave';

/**
 * getRecord() -> { data, baseUrl, unsaved }
 * onState(state, error): 'saving' | 'saved' | 'failed' | 'elsewhere' | 'idle'
 */
export function createAutosave({ getRecord, onState }) {
  let timer = 0;
  let dirty = false; // changes that are not in the browser copy yet
  let writing = null;
  let started = false;
  let owner = false; // only one tab may write, or two tabs would overwrite each other
  let failed = false;

  async function write() {
    clearTimeout(timer);
    timer = 0;
    if (!dirty || !owner) return;
    if (writing) { await writing; if (!dirty) return; }
    dirty = false;
    writing = saveSlot('current', { ...getRecord(), savedAt: Date.now() }).then(() => {
      failed = false;
      onState(dirty ? 'saving' : 'saved');
    }, (error) => {
      dirty = true;
      if (!failed) onState('failed', error);
      failed = true;
    }).finally(() => { writing = null; });
    await writing;
  }

  function schedule() {
    if (!started || !owner || timer) return;
    timer = setTimeout(write, DELAY);
  }

  return {
    current: () => loadSlot('current'),
    previous: () => loadSlot('previous'),
    touch() {
      dirty = true;
      if (owner && !failed) onState('saving');
      schedule();
    },
    flush: write,
    /** True while closing the page would lose changes. */
    pending: () => dirty || writing !== null,
    keepPrevious: () => saveSlot('previous', { ...getRecord(), savedAt: Date.now() }),
    /** Move an unreadable copy out of the way instead of overwriting it. */
    async setAside() {
      const record = await loadSlot('current');
      if (record) await saveSlot('unreadable', record);
      await clearSlot('current');
    },
    start() {
      started = true;
      const take = () => { owner = true; if (dirty) schedule(); };
      if (!navigator.locks) { take(); return; }
      const late = setTimeout(() => { if (!owner) onState('elsewhere'); }, 1500);
      navigator.locks.request(LOCK, () => {
        clearTimeout(late);
        const waited = !owner && started;
        take();
        if (waited) onState('idle');
        return new Promise(() => {}); // held until this tab closes
      }).catch(() => take());
    },
  };
}
