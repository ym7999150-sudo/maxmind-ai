import { h, clear, state, GET, POST, DEL, toast, errMsg, guard, pageHead, confirmDialog } from '../core.js';
import { t } from '../i18n.js';
import { icon } from '../icons.js';

/** Local AI: Qwen2.5-Coder on this computer, offline. Pick a size (the page recommends one for this device), watch it install, done. */
let timer = 0;
export function stopLocal() { clearTimeout(timer); }
export async function renderLocal(root) {
  stopLocal(); let s; try { s = await GET('/local'); } catch (e) { return clear(root).append(h('div', { class: 'page' }, h('p', null, errMsg(e)))); }
  const hw = s.hardware; const pct = (j) => j && j.total ? Math.min(100, Math.round(j.done / j.total * 100)) : 0;
  const ring = (p) => { const c = 2 * Math.PI * 26; const el = h('div', { class: 'ring' }); el.innerHTML = `<svg viewBox="0 0 60 60"><circle cx="30" cy="30" r="26" class="rb"/><circle cx="30" cy="30" r="26" class="rf" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - p / 100)}"/></svg><b>${p}%</b>`; return el; };
  const install = guard(async (size) => { await POST('/local/install', { size }); poll(); });
  const remove = guard(async (size) => { if (!(await confirmDialog(t('loc.removeQ', { s: size })))) return; await DEL('/local/' + encodeURIComponent(size)); await POST('/local/connect').catch(() => {}); renderLocal(root); });
  async function poll() { clearTimeout(timer); let n; try { n = await GET('/local'); } catch { return; } if (!root.isConnected) return;
    const j = n.installing; if (j && j.phase === 'ready' && !(s.installing && s.installing.phase === 'ready')) { try { await POST('/local/connect'); toast(t('loc.ready'), 'ok'); } catch (e) { toast(errMsg(e), 'err'); } }
    s = n; paint(); if (j && !j.error && j.phase !== 'ready') timer = setTimeout(poll, 800); }
  const STEPS = [['layers', 'loc.h1'], ['bolt', 'loc.h2'], ['route', 'loc.h3'], ['gauge', 'loc.h4'], ['clock', 'loc.h5'], ['monitor', 'loc.h6'], ['layers', 'loc.h7'], ['sparkles', 'loc.h8']];
  function paint() {
    const j = s.installing; const busy = j && !j.error && j.phase !== 'ready';
    const card = (m, i) => { const rec = m.size === hw.recommended; const tooBig = m.needGb > hw.totalGb * 0.9; const mine = busy && j.size === m.size;
      return h('div', { class: 'lm-card' + (rec ? ' rec' : '') + (m.installed ? ' on' : ''), style: { '--d': i * 70 + 'ms' } }, rec ? h('span', { class: 'lm-rec' }, t('loc.rec')) : null,
        h('div', { class: 'lm-size' }, m.name || m.size), m.newest ? h('span', { class: 'badge info' }, t('loc.newest')) : null, h('div', { class: 'lm-meta muted sm' }, `${m.gb} GB · ${t('loc.ram', { n: m.needGb })}`),
        h('div', { class: 'lm-bar' }, h('i', { style: { width: Math.min(100, m.needGb / Math.max(1, hw.totalGb) * 100) + '%' } })),
        mine ? h('div', { class: 'lm-prog' }, ring(pct(j)), h('span', { class: 'muted xs' }, t(j.phase === 'engine' ? 'loc.engine' : 'loc.model'))) :
        m.installed ? h('div', { class: 'row' }, h('span', { class: 'badge ok' }, icon('check', { size: 13 }), t('loc.installed')), h('button', { class: 'btn sm ghost danger', onclick: () => remove(m.size) }, t('common.delete')))
          : h('button', { class: 'btn ' + (rec ? 'primary' : ''), disabled: busy || !s.available, onclick: () => install(m.size) }, icon('download', { size: 15 }), t('loc.install')), tooBig && !m.installed ? h('p', { class: 'xs warn-text' }, t('loc.tooBig')) : null); };
    clear(root).append(h('div', { class: 'page local' }, pageHead(t('nav.local'), t('loc.sub'), null, 'cpu'),
      !s.available ? h('div', { class: 'callout warn' }, icon('alert', { size: 16 }), h('div', { class: 'c-body' }, t('loc.na.' + s.reason))) : null,
      h('div', { class: 'hw' }, [['monitor', t('loc.ramTotal'), hw.totalGb + ' GB'], ['activity', t('loc.ramFree'), hw.freeGb + ' GB'], ['cpu', t('loc.cores'), hw.cores], ['sparkles', t('loc.best'), (s.models.find((x) => x.size === hw.recommended) || {}).name || hw.recommended], ['bolt', t('loc.gpu'), hw.gpu ? hw.gpu.name + (hw.gpu.vramGb ? ` · ${hw.gpu.vramGb} GB` : '') : t('loc.noGpu')]].map(([ic, a, b], i) => h('div', { class: 'hw-tile', style: { '--d': i * 60 + 'ms' } }, icon(ic, { size: 18 }), h('span', { class: 'muted xs' }, a), h('b', null, String(b))))),
      j && j.error ? h('div', { class: 'callout bad' }, icon('alertCircle', { size: 16 }), h('div', { class: 'c-body' }, j.error, ' ', h('button', { class: 'btn xs', onclick: () => install(j.size) }, t('loc.resume')))) : null,
      h('div', { class: 'lm-grid' }, s.models.map(card)),
      s.running ? h('p', { class: 'muted sm' }, h('span', { class: 'dot-live' }), t('loc.running', { m: s.running.model, c: s.running.ctx }), s.running.draft ? ' · ' + t('loc.draft') : '', s.running.gpu ? ' · ' + t('loc.onGpu', { g: s.running.gpu }) : '') : null,
      h('section', { class: 'section' }, h('h3', null, t('loc.howTitle')), h('div', { class: 'how' }, STEPS.map(([ic, k], i) => h('div', { class: 'how-step', style: { '--d': i * 80 + 'ms' } }, h('span', { class: 'how-ico' }, icon(ic, { size: 18 })), h('div', null, h('b', null, t(k)), h('p', { class: 'muted sm' }, t(k + 'd'))))))),
      h('p', { class: 'xs muted' }, t('loc.credit'))));
  }
  paint(); if (s.installing && !s.installing.error && s.installing.phase !== 'ready') poll();
  if (s.available) GET('/local/engines').then(({ engines }) => { if (!engines.length || !root.isConnected) return; const page = root.querySelector('.page.local'); const grid = page && page.querySelector('.lm-grid'); if (!grid) return;
    const connect = guard(async (e, btn) => { btn.disabled = true; const r = await POST(`/local/engines/${e.id}/connect`); toast(t('loc.engOk', { n: r.models, e: e.name }), 'ok'); btn.replaceWith(h('span', { class: 'badge ok' }, icon('check', { size: 13 }), t('loc.engOn'))); });
    grid.after(h('section', { class: 'section' }, h('h3', null, t('loc.engTitle')), h('p', { class: 'muted sm' }, t('loc.engSub')), h('div', { class: 'lm-grid' }, engines.map((e, i) => { const b = h('button', { class: 'btn primary sm', onclick: () => connect(e, b) }, icon('plug', { size: 14 }), t('loc.engConnect'));
      return h('div', { class: 'lm-card on', style: { '--d': i * 70 + 'ms' } }, h('div', { class: 'lm-size' }, e.name), h('div', { class: 'lm-meta muted sm' }, t('loc.engModels', { n: e.models.length })), h('div', { class: 'muted xs mono' }, e.models.slice(0, 4).join(' · ')), e.connected ? h('span', { class: 'badge ok' }, icon('check', { size: 13 }), t('loc.engOn')) : b); }))));
  }).catch(() => {});
}
