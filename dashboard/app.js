// Token Launch Radar dashboard. Data comes from board.json written beside
// this page by main.ts (../board.json when served from the output root).
// Hash state: #p=<slug> detail, #q=..&category=..&chain=..&verdict=.. filters.
'use strict';

const $ = (id) => document.getElementById(id);
let BOARD = null;
let ROWS = [];
let state = { q: '', category: '', chain: '', verdict: '', sort: 'rank', dir: 1, detail: '' };

function fmtUsd(v) {
  if (v >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
  if (v >= 1e6) return '$' + (v / 1e6).toFixed(1) + 'M';
  if (v >= 1e3) return '$' + Math.round(v / 1e3) + 'K';
  return '$' + Math.round(v);
}
function fmtChange(c) {
  if (c === null || c === undefined) return 'not reported';
  return (c > 0 ? '+' : c < 0 ? '-' : '') + Math.abs(c).toFixed(1) + '%';
}
function chipClass(v) { return v === 'worth_farming' ? 'chip-worth' : v === 'marginal' ? 'chip-marginal' : 'chip-skip'; }
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function parseHash() {
  const params = new URLSearchParams(location.hash.replace(/^#/, ''));
  state = {
    q: params.get('q') || '',
    category: params.get('category') || '',
    chain: params.get('chain') || '',
    verdict: params.get('verdict') || '',
    sort: state.sort || 'rank',
    dir: state.dir || 1,
    detail: params.get('p') || '',
  };
}
function writeHash(replaceOnly) {
  const p = new URLSearchParams();
  if (state.detail) p.set('p', state.detail);
  if (state.q) p.set('q', state.q);
  if (state.category) p.set('category', state.category);
  if (state.chain) p.set('chain', state.chain);
  if (state.verdict) p.set('verdict', state.verdict);
  const text = p.toString() ? '#' + p.toString() : location.pathname + location.search;
  if (replaceOnly) history.replaceState(null, '', text); else location.hash = p.toString();
}

function fillSelect(id, values, current) {
  const el = $(id);
  const first = el.options[0].cloneNode(true);
  el.innerHTML = '';
  el.appendChild(first);
  for (const v of values) {
    const opt = document.createElement('option');
    opt.value = v; opt.textContent = v;
    el.appendChild(opt);
  }
  el.value = current || '';
}

function renderSummary() {
  const fit = BOARD.model.peer_fit;
  const watchTotal = BOARD.watchlist_total || ROWS.filter((r) => r.on_watchlist).length;
  const covered = ROWS.filter((r) => r.on_watchlist).length;
  const sortedImplied = ROWS.map((r) => r.implied_value_usd).sort((a, b) => a - b);
  const medianImplied = sortedImplied[Math.floor(sortedImplied.length / 2)];
  const total = ROWS.reduce((s, r) => s + r.implied_value_usd, 0);
  const catCounts = {};
  for (const r of ROWS) catCounts[r.category] = (catCounts[r.category] || 0) + 1;
  const topCat = Object.entries(catCounts).sort((a, b) => b[1] - a[1])[0];
  const cards = [
    [`${covered}/${watchTotal}`, 'watchlist covered'],
    [fmtUsd(total), 'total implied value'],
    [fmtUsd(medianImplied), 'median implied'],
    [`${fit.peers_after_mad_filter} peers · R² ${fit.r2.toFixed(2)}`, 'peer fit (MAD-filtered)'],
    [topCat ? `${topCat[0]} · ${topCat[1]}` : '—', 'largest category'],
  ];
  $('summary').innerHTML = cards.map(([b, s]) => `<div class="card"><span>${esc(s)}</span><b>${esc(b)}</b></div>`).join('');
  $('asof').textContent = `Snapshot as of ${BOARD.as_of}.`;
}

function filteredRows() {
  const q = state.q.trim().toLowerCase();
  let out = ROWS.filter((r) => {
    if (state.category && r.category !== state.category) return false;
    if (state.chain && !r.chains.includes(state.chain)) return false;
    if (state.verdict && r.verdict !== state.verdict) return false;
    if (q) {
      const hay = `${r.name} ${r.slug} ${r.category} ${r.chains.join(' ')}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  const key = state.sort;
  out = [...out].sort((a, b) => {
    let cmp = 0;
    if (key === 'name' || key === 'category' || key === 'verdict') cmp = String(a[key]).localeCompare(String(b[key]));
    else cmp = (a[key] || 0) - (b[key] || 0);
    return cmp * state.dir || a.rank - b.rank;
  });
  return out;
}

function renderTable() {
  const rows = filteredRows();
  $('shown').textContent = `${rows.length} of ${ROWS.length} protocols`;
  $('empty').hidden = rows.length > 0;
  $('rows').innerHTML = rows.map((r) => `<tr data-slug="${esc(r.slug)}">
    <td class="num">${r.rank}</td>
    <td><a href="#p=${encodeURIComponent(r.slug)}">${esc(r.name)}</a><span class="slug">${esc(r.slug)}${r.on_watchlist ? ' · <span class="watchflag">watchlist</span>' : ''}${r.records_no_token ? '' : ' · records a token'}</span></td>
    <td>${esc(r.category)}</td>
    <td>${esc(r.chains.join(', '))}</td>
    <td class="num">${fmtUsd(r.tvl_usd)}</td>
    <td class="num"><strong>${fmtUsd(r.implied_value_usd)}</strong></td>
    <td class="num">${fmtUsd(r.implied_low_usd)} – ${fmtUsd(r.implied_high_usd)}</td>
    <td><span class="chip ${chipClass(r.verdict)}">${esc(r.verdict_label)}</span></td>
  </tr>`).join('');
}

function bandPosition(value, low, high) {
  const lo = Math.log10(Math.max(1, low));
  const hi = Math.log10(Math.max(lo + 1, high));
  const x = (Math.log10(Math.max(1, value)) - lo) / (hi - lo);
  return Math.min(98, Math.max(1, Math.round(x * 100)));
}

function renderDetail() {
  const r = ROWS.find((x) => x.slug === state.detail);
  const detail = $('detail');
  const main = document.querySelector('main');
  if (!r) {
    detail.hidden = true;
    main.classList.remove('split');
    return;
  }
  detail.hidden = false;
  main.classList.add('split');
  const recomputed = Math.round(Math.sqrt(r.fit_estimate_usd * r.multiple_estimate_usd));
  const diffPct = recomputed ? Math.abs(recomputed - r.implied_value_usd) / r.implied_value_usd * 100 : 0;
  const verdictWhy = r.verdict === 'worth_farming'
    ? 'implied ≥ $25M and TVL ≥ $25M'
    : r.verdict === 'marginal' ? 'implied ≥ $5M, below the worth-farming bar' : 'implied below $5M';
  $('detailbody').innerHTML = `
    <span class="chip ${chipClass(r.verdict)}">${esc(r.verdict_label)}</span>
    <h2>#${r.rank} ${esc(r.name)}</h2>
    <p class="meta">${esc(r.slug)} · ${esc(r.category)} · ${esc(r.chains.join(', '))}${r.on_watchlist ? ' · on the watchlist' : ''}</p>
    <div class="bandbar" title="low / implied / high"><div class="mark" style="left:${bandPosition(r.implied_value_usd, r.implied_low_usd, r.implied_high_usd)}%"></div></div>
    <div class="bandlabels"><span>low ${fmtUsd(r.implied_low_usd)}</span><span>implied <strong>${fmtUsd(r.implied_value_usd)}</strong></span><span>high ${fmtUsd(r.implied_high_usd)}</span></div>
    <dl class="kv">
      <dt>TVL</dt><dd>${fmtUsd(r.tvl_usd)} (${fmtChange(r.change_7d)} / 7d)</dd>
      <dt>Tracked since</dt><dd>${esc(r.listed_at || 'unknown')}</dd>
      <dt>Fit estimate</dt><dd>${fmtUsd(r.fit_estimate_usd)}</dd>
      <dt>Multiple used</dt><dd>${r.multiple_used}× TVL = ${fmtUsd(r.multiple_estimate_usd)}</dd>
      <dt>Verdict rule</dt><dd>${esc(verdictWhy)}</dd>
    </dl>
    <p class="checkline">Browser recompute: √(fit × multiple-estimate) = ${fmtUsd(recomputed)} vs board ${fmtUsd(r.implied_value_usd)} (Δ ${diffPct.toFixed(1)}%${diffPct < 2 ? ', matches within rounding' : ''}).</p>
    <h3>Farm plan</h3>
    <ol>${r.farm_steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>`;
  detail.scrollTop = 0;
}

function render() {
  $('q').value = state.q;
  $('category').value = state.category;
  $('chain').value = state.chain;
  $('verdict').value = state.verdict;
  renderTable();
  renderDetail();
}

function bind() {
  $('q').addEventListener('input', (e) => { state.q = e.target.value; writeHash(true); renderTable(); });
  for (const id of ['category', 'chain', 'verdict']) {
    $(id).addEventListener('change', (e) => { state[id] = e.target.value; writeHash(true); renderTable(); });
  }
  $('reset').addEventListener('click', () => {
    state.q = state.category = state.chain = state.verdict = ''; state.detail = '';
    writeHash(true); render();
  });
  $('closer').addEventListener('click', () => { state.detail = ''; writeHash(true); renderDetail(); });
  document.querySelectorAll('th[data-sort]').forEach((th) => {
    th.addEventListener('click', () => {
      const key = th.dataset.sort;
      if (state.sort === key) state.dir = -state.dir; else { state.sort = key; state.dir = 1; }
      renderTable();
    });
  });
  $('rows').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-slug]');
    if (tr) { state.detail = tr.dataset.slug; writeHash(false); }
  });
  window.addEventListener('hashchange', () => { parseHash(); render(); });
}

async function load() {
  const candidates = ['../board.json', 'board.json'];
  let data = window.BOARD_DATA || null;
  if (!data) {
    for (const url of candidates) {
      try {
        const res = await fetch(url);
        if (res.ok) { data = await res.json(); break; }
      } catch (err) { /* try the next location */ }
    }
  }
  if (!data) {
    $('rows').innerHTML = '<tr><td colspan="8">Could not load board.json — serve the output folder over http.</td></tr>';
    return;
  }
  BOARD = data;
  ROWS = Array.isArray(data) ? data : data.rows;
  parseHash();
  fillSelect('category', [...new Set(ROWS.map((r) => r.category))].sort(), state.category);
  fillSelect('chain', [...new Set(ROWS.flatMap((r) => r.chains))].sort(), state.chain);
  renderSummary();
  bind();
  render();
}

load();
