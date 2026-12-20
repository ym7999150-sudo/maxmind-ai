import { h, clear, GET, errMsg, fmt, stateBadge, skeleton, emptyState, pageHead, sectionHead, stat, seg, barChart } from '../core.js';
import { t } from '../i18n.js';
let timer = null;
export function stopMonitor() { clearInterval(timer); timer = null; }
export async function renderMonitor(root) {
  stopMonitor(); let days = 7;
  const draw = async (first) => {
    if (first) clear(root).append(skeleton(5)); let d; try { d = await GET('/monitor?days=' + days); } catch (e) { clear(root).append(emptyState(errMsg(e))); return; }
    const r = d.requests, c = d.modelCalls; const max = Math.max(1, ...d.daily.map((x) => x.t || 0));
    const css = getComputedStyle(document.documentElement);
    clear(root).append(h('div', { class: 'page' }, pageHead(t('mon.title'), t('mon.real'), seg([1, 7, 30, 90].map((x) => [x, t('mon.lastDays', { n: x })]), days, (v) => { days = v; draw(true); }, { sm: true, label: t('mon.window') }), 'activity'),
      h('div', { class: 'stats' }, stat(t('mon.requests'), fmt.num(r.total), { ico: 'chat' }), stat(t('mon.tokens'), fmt.compact(r.tokens.total), { ico: 'hash', sub: `${fmt.num(r.tokens.input)} in / ${fmt.num(r.tokens.output)} out` }), stat(t('mon.cost'), r.estimatedCost == null ? t('common.unknown') : fmt.cost(r.estimatedCost), { ico: 'dollar', sub: t('mon.costNote') }), stat(t('mon.cacheRate'), Math.round(r.cacheHitRate * 100) + '%', { ico: 'history', tone: 'info', sub: `${r.cacheHits} ${t('mon.hits')}` }), stat(t('mon.latency'), fmt.ms(r.avgLatencyMs), { ico: 'clock' }), stat(t('mon.calls'), fmt.num(c.total), { ico: 'activity', tone: 'ok', sub: `${c.ok} ok` }), stat(t('mon.failures'), fmt.num(c.failures), { ico: 'alertCircle', tone: c.failures ? 'bad' : '' }), stat(t('mon.rateLimits'), fmt.num(c.rateLimited), { ico: 'gauge', tone: c.rateLimited ? 'warn' : '' })),
      r.estimatedTokenRequests ? h('p', { class: 'muted sm' }, t('mon.estimatedNote', { n: r.estimatedTokenRequests })) : null,
      h('h3', null, t('mon.providers')), d.providers.length ? h('div', { class: 'tablewrap' }, h('table', null, h('thead', null, h('tr', null, ['mon.connection', 'mon.provider', 'models.health', 'prov.discovered', 'prov.healthy', 'prov.enabled', 'prov.lastChecked'].map((x) => h('th', null, t(x))))), h('tbody', null, d.providers.map((p) => h('tr', null, h('td', null, p.name), h('td', null, p.provider), h('td', null, stateBadge(p.status === 'VALID' ? p.health : p.status)), h('td', null, p.stats.discovered), h('td', null, p.stats.healthy), h('td', null, p.stats.enabled), h('td', null, fmt.time(p.lastHealthAt))))))) : emptyState(t('mon.noProviders')),
      h('h3', null, t('mon.modelHealth')), h('div', { class: 'row' }, Object.entries(d.modelHealth).map(([s, n]) => h('span', { class: 'row' }, stateBadge(s), h('b', null, n)))),
      h('h3', null, t('mon.agents')), h('div', { class: 'row' }, d.agents.map((a) => h('span', { class: 'row', title: a.detail }, stateBadge(a.state), t('agent.' + a.id)))),
      h('h3', null, t('mon.daily')), d.daily.length ? h('div', { class: 'card' }, barChart(d.daily.map((x) => ({ label: x.d.slice(5), t: x.t || 0 })), [{ key: 't', label: t('det.tokens'), color: css.getPropertyValue('--accent').trim() || '#6d8bff' }])) : emptyState(t('mon.noData')),
      h('h3', { style: { marginTop: '28px' } }, t('mon.perModel')), d.perModel.length ? h('div', { class: 'tablewrap' }, h('table', null, h('thead', null, h('tr', null, ['models.model', 'mon.calls', 'mon.success', 'mon.latency', 'mon.in', 'mon.out'].map((x) => h('th', null, t(x))))), h('tbody', null, d.perModel.map((m) => h('tr', null, h('td', null, m.label), h('td', null, m.calls), h('td', null, `${m.success}/${m.calls}`), h('td', null, fmt.ms(m.avgLatencyMs)), h('td', null, fmt.num(m.inputTokens)), h('td', null, fmt.num(m.outputTokens))))))) : emptyState(t('mon.noData')),
      h('h3', null, t('mon.errors')), d.errors.length ? h('div', { class: 'tablewrap' }, h('table', null, h('tbody', null, d.errors.map((e) => h('tr', null, h('td', null, fmt.time(e.at)), h('td', null, stateBadge(e.status === 'RATE_LIMITED' ? 'RATE_LIMITED' : e.status === 'AUTH_FAILED' ? 'AUTH_FAILED' : e.status === 'TIMEOUT' ? 'TIMEOUT' : 'UNAVAILABLE')), h('td', { class: 'mono' }, e.model || '—'), h('td', null, e.role), h('td', { class: 'sm' }, e.error || ''))))) ) : emptyState(t('mon.noErrors'))));
  };
  await draw(true); timer = setInterval(() => draw(false), 20000);
}
const k = (a, b, sub) => h('div', { class: 'card' }, h('span', { class: 'muted sm' }, a), h('b', null, b), sub ? h('span', { class: 'muted sm' }, sub) : null);
