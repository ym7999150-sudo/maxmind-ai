import { h, clear, GET, errMsg, fmt, skeleton, emptyState, pageHead, sectionHead, stat, seg, barChart } from '../core.js';
import { t } from '../i18n.js';
import { icon } from '../icons.js';

/** Token Saver: what the token engine saved, from recorded requests (estimates are labelled as such). */
export async function renderSavings(root) {
  let days = 30;
  const draw = async () => {
    clear(root).append(skeleton(4)); let d;
    try { d = await GET('/savings?days=' + days); } catch (e) { clear(root).append(h('div', { class: 'page' }, pageHead(t('sav.title'), t('sav.sub'), null, 'leaf'), emptyState(errMsg(e), null, { ico: 'alert' }))); return; }
    const tt = d.totals; const page = h('div', { class: 'page' });
    const range = seg([[7, t('common.days', { n: 7 })], [30, t('common.days', { n: 30 })], [90, t('common.days', { n: 90 })]], days, (v) => { days = v; draw(); }, { sm: true, label: t('mon.window') });
    page.append(pageHead(t('sav.title'), t('sav.sub'), null, 'leaf'));
    if (!tt.requests) { page.append(emptyState(t('sav.empty'), h('a', { class: 'btn primary', href: '#/chat' }, icon('chat', { size: 16 }), t('nav.chat')), { ico: 'leaf' })); clear(root).append(page); return; }
    page.append(h('div', { class: 'hero' }, h('div', { class: 'row', style: { justifyContent: 'space-between', alignItems: 'flex-start' } }, h('div', null, h('div', { class: 'h-label' }, t('sav.hero')), h('div', { class: 'h-value' }, fmt.num(tt.savedTokens)),
      h('div', { class: 'h-sub' }, t('sav.heroSub', { pct: tt.savedPct + '%', n: fmt.num(tt.requests), d: days }))), range)));
    page.append(h('div', { class: 'stats', style: { marginTop: '16px' } },
      stat(t('sav.savedPct'), fmt.pct(tt.savedPct), { ico: 'trendDown', tone: 'ok', progress: tt.savedPct, sub: `${fmt.compact(tt.sentTokens)} / ${fmt.compact(tt.originalTokens)} ${t('det.tokens')}` }),
      stat(t('sav.cached'), fmt.compact(tt.cachedInputTokens), { ico: 'database', tone: 'info', sub: t('sav.cachedSub') }),
      stat(t('sav.hits'), fmt.num(tt.cacheHits), { ico: 'history', sub: t('sav.hitsSub') }),
      stat(t('sav.money'), tt.estSavedCost == null ? t('sav.moneyUnknown') : fmt.cost(tt.estSavedCost), { ico: 'dollar', tone: 'ok', sub: tt.estSavedCost == null ? t('common.pricingUnknown') : t('sav.moneySub') })));
    const css = getComputedStyle(document.documentElement); const col = (v, f) => (css.getPropertyValue(v).trim() || f);
    if (d.daily.length) page.append(h('section', { class: 'section' }, sectionHead(t('sav.daily'), null, null, 'chart'), h('div', { class: 'card' },
      barChart(d.daily.map((r) => ({ label: r.d.slice(5), sent: r.sent, saved: r.saved, cached: r.cached })), [{ key: 'sent', label: t('sav.sent'), color: col('--accent', '#6d8bff') }, { key: 'saved', label: t('sav.savedS'), color: col('--ok', '#34d399') }, { key: 'cached', label: t('sav.cachedS'), color: col('--info', '#60a5fa') }]))));
    if (d.techniques && d.techniques.length) {
      const max = Math.max(...d.techniques.map((x) => x.savedTokens), 1);
      page.append(h('section', { class: 'section' }, sectionHead(t('sav.techniques'), null, null, 'layers'), h('div', { class: 'card' }, d.techniques.map((x) => h('div', { class: 'tech-row' }, h('span', null, t('sav.t.' + x.key)), h('span', { class: 'progress' }, h('i', { style: { width: (x.savedTokens / max) * 100 + '%' } })), h('b', null, fmt.compact(x.savedTokens)))))));
    }
    const tip = (ico, a, b, href) => h('div', { class: 'tip-card' }, h('span', { class: 't-ico' }, icon(ico, { size: 16 })), h('div', null, h('b', null, a), h('p', null, b), href ? h('a', { class: 'btn sm', href }, t('sav.openSettings')) : null));
    page.append(h('section', { class: 'section' }, sectionHead(t('sav.tips'), null, null, 'lightbulb'), h('div', { class: 'tips' }, tip('database', t('sav.tip1'), t('sav.tip1d'), '#/settings'), tip('gauge', t('sav.tip2'), t('sav.tip2d'), '#/team'), tip('penSquare', t('sav.tip3'), t('sav.tip3d')), tip('file', t('sav.tip4'), t('sav.tip4d')))),
      h('p', { class: 'muted sm', style: { marginTop: '18px' } }, icon('info', { size: 14 }), ' ', t('sav.estimated')));
    clear(root).append(page);
  };
  await draw();
}
