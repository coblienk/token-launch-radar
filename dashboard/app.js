// Pre-Token Radar dashboard. Static page, no network: everything renders from
// window.RADAR, the dataset main.ts writes to ../data.js from the sealed snapshot.
// State lives in the URL hash (#seg=watchlist&cat=Risk%20Curators&detail=<slug>),
// so any view a reader builds can be linked and re-opened exactly.

(function () {
  'use strict';
  var D = window.RADAR;
  var app = document.getElementById('app');
  if (!D) {
    app.innerHTML = '<p class="empty">No radar data: run <b>node main.ts</b> to write data.js first.</p>';
    return;
  }

  // ---- formatting ----------------------------------------------------------
  function money(n) {
    if (n >= 1e12) return '$' + trim(n / 1e12) + 'T';
    if (n >= 1e9) return '$' + trim(n / 1e9) + 'B';
    if (n >= 1e6) return '$' + trim(n / 1e6) + 'M';
    if (n >= 1e3) return '$' + trim(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function trim(n) { return (Math.round(n * 100) / 100).toString(); }
  function pct(n) {
    if (n === null || n === undefined) return '<span class="flat">—</span>';
    var cls = n > 0.05 ? 'up' : n < -0.05 ? 'down' : 'flat';
    var sign = n > 0 ? '+' : '';
    return '<span class="pill ' + cls + '">' + sign + n.toFixed(1) + '%</span>';
  }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function initials(name) {
    var words = name.replace(/[^A-Za-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
    return ((words[0] || '?')[0] + (words[1] ? words[1][0] : '')).toUpperCase();
  }

  // ---- state ---------------------------------------------------------------
  var state = { seg: 'all', cat: '', chain: '', q: '', sort: 'implied', detail: '', view: '' };
  function readHash() {
    state = { seg: 'all', cat: '', chain: '', q: '', sort: 'implied', detail: '', view: '' };
    var hash = location.hash.replace(/^#/, '');
    hash.split('&').forEach(function (pair) {
      var i = pair.indexOf('=');
      if (i > 0) state[pair.slice(0, i)] = decodeURIComponent(pair.slice(i + 1));
    });
  }
  function writeHash() {
    var parts = [];
    ['seg', 'cat', 'chain', 'q', 'sort', 'detail', 'view'].forEach(function (k) {
      if (state[k] && !(k === 'seg' && state[k] === 'all') && !(k === 'sort' && state[k] === 'implied')) {
        parts.push(k + '=' + encodeURIComponent(state[k]));
      }
    });
    history.replaceState(null, '', parts.length ? '#' + parts.join('&') : location.pathname);
  }
  readHash();
  document.body.className = state.view === 'detail' ? 'view-detail' : '';

  var categories = [];
  var chainCounts = {};
  D.rows.forEach(function (r) {
    if (r.category && categories.indexOf(r.category) < 0) categories.push(r.category);
    r.chains.forEach(function (c) { chainCounts[c] = (chainCounts[c] || 0) + 1; });
  });
  categories.sort();
  var chains = Object.keys(chainCounts).sort(function (a, b) { return chainCounts[b] - chainCounts[a]; }).slice(0, 18);

  function visibleRows() {
    var rows = D.rows.filter(function (r) {
      if (state.seg === 'watchlist' && !r.watchlist) return false;
      if (state.seg === 'early' && r.watchlist) return false;
      if (state.seg === 'signal' && r.signal < 70) return false;
      if (state.cat && r.category !== state.cat) return false;
      if (state.chain && r.chains.indexOf(state.chain) < 0) return false;
      if (state.q && (r.name + ' ' + r.slug + ' ' + (r.category || '')).toLowerCase().indexOf(state.q.toLowerCase()) < 0) return false;
      return true;
    });
    var key = { implied: 'implied_value_usd', signal: 'signal', tvl: 'tvl_usd', momentum: 'change_7d' }[state.sort] || 'implied_value_usd';
    rows.sort(function (a, b) { return ((b[key] === null ? -1e18 : b[key]) - (a[key] === null ? -1e18 : a[key])) || a.rank - b.rank; });
    return rows;
  }

  function selected(rows) {
    for (var i = 0; i < D.rows.length; i++) if (D.rows[i].slug === state.detail) return D.rows[i];
    return rows[0] || D.rows[0];
  }

  // ---- pieces --------------------------------------------------------------
  function header() {
    return '<header class="top">' +
      '<div class="mark"><svg viewBox="0 0 24 24" fill="none" stroke="#e6fffa" stroke-width="1.8"><circle cx="12" cy="12" r="9" opacity=".45"/><circle cx="12" cy="12" r="5" opacity=".7"/><circle cx="12" cy="12" r="1.4" fill="#e6fffa"/><path d="M12 12 L18.5 5.5" stroke-linecap="round"/><circle cx="16.8" cy="9.2" r="1.3" fill="#fbbf24" stroke="none"/></svg></div>' +
      '<div><h1>PRE-TOKEN <span class="thin">RADAR</span></h1>' +
      '<div class="tagline">Protocols with no token yet, ranked by what a launch would be worth — and how to farm each one.</div></div>' +
      '<div class="meta">snapshot <b>' + esc(D.as_of) + '</b> · DefiLlama sealed input<br>model <b>' + esc(D.model_version) + '</b> · comps-calibrated</div>' +
      '</header>';
  }

  function stats() {
    var top = D.rows[0];
    var cards = [
      ['Protocols scanned', D.protocols_scanned, 'every protocol in the snapshot'],
      ['Watchlist covered', D.watchlist_size + '<em>/' + D.watchlist_size + '</em>', 'large pre-token, floor ' + money(D.floor_usd) + ' TVL'],
      ['Board ranked', D.board_size, D.early_size + ' early finds below the floor'],
      ['Implied launch value', money(D.implied_total_usd), 'summed across the board'],
      ['Market multiple', D.global_multiple.toFixed(2) + 'x', 'median mcap/TVL, ' + D.live_comp_count + ' live tokens'],
    ];
    return '<section class="stats">' + cards.map(function (c) {
      return '<div class="stat"><div class="k">' + c[0] + '</div><div class="v">' + c[1] + '</div><div class="s">' + c[2] + '</div></div>';
    }).join('') + '</section>' +
    '<div class="model"><span class="formula">implied = TVL × category multiple × momentum × maturity × breadth</span>' +
    '<p>The multiple is not a guess: it is the <b>median mcap/TVL of live-token protocols in the same category</b>, ' +
    'shrunk toward the global median when a category has few comps. Top of the board today: <b>' + esc(top.name) + '</b> at <b>' + money(top.implied_value_usd) + '</b>.</p></div>';
  }

  function controls(count) {
    var segs = [['all', 'All'], ['watchlist', 'Watchlist'], ['early', 'Early finds'], ['signal', 'Signal ≥ 70']];
    var html = '<div class="controls"><div class="seg" role="tablist">' + segs.map(function (s) {
      return '<button data-seg="' + s[0] + '" class="' + (state.seg === s[0] ? 'on' : '') + '">' + s[1] + '</button>';
    }).join('') + '</div>';
    html += '<input type="search" id="q" placeholder="Search protocol…" value="' + esc(state.q) + '">';
    html += '<select id="cat"><option value="">All categories</option>' + categories.map(function (c) {
      return '<option' + (state.cat === c ? ' selected' : '') + '>' + esc(c) + '</option>';
    }).join('') + '</select>';
    html += '<select id="chain"><option value="">All chains</option>' + chains.map(function (c) {
      return '<option' + (state.chain === c ? ' selected' : '') + '>' + esc(c) + '</option>';
    }).join('') + '</select>';
    html += '<select id="sort">' +
      [['implied', 'Sort: implied value'], ['signal', 'Sort: signal'], ['tvl', 'Sort: TVL'], ['momentum', 'Sort: 7d momentum']].map(function (s) {
        return '<option value="' + s[0] + '"' + (state.sort === s[0] ? ' selected' : '') + '>' + s[1] + '</option>';
      }).join('') + '</select>';
    html += '<span class="count">' + count + ' of ' + D.board_size + ' shown</span></div>';
    return html;
  }

  function boardTable(rows, sel) {
    var maxImplied = D.rows[0].implied_value_usd;
    var body = rows.slice(0, 60).map(function (r) {
      return '<tr data-slug="' + esc(r.slug) + '" class="' + (r.rank <= 3 ? 'top3 ' : '') + (sel && r.slug === sel.slug ? 'sel' : '') + '">' +
        '<td class="rank">' + r.rank + '</td>' +
        '<td class="name"><div class="n">' + esc(r.name) +
          (r.watchlist ? '<span class="badge w">WATCHLIST</span>' : '<span class="badge e">EARLY</span>') + '</div>' +
          '<div class="c">' + esc(r.category || 'Uncategorised') + ' · ' + esc(r.chains.slice(0, 3).join(', ')) + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '') + '</div></td>' +
        '<td>' + money(r.tvl_usd) + '</td>' +
        '<td>' + pct(r.change_7d) + '</td>' +
        '<td>' + r.model.category_multiple.toFixed(2) + 'x</td>' +
        '<td class="implied">' + money(r.implied_value_usd) + '<div class="bar"><i style="width:' + Math.max(2, Math.round(100 * r.implied_value_usd / maxImplied)) + '%"></i></div></td>' +
        '<td><span class="sig"><span class="bar"><i style="width:' + r.signal + '%"></i></span><b>' + r.signal + '</b></span></td>' +
        '</tr>';
    }).join('');
    if (!rows.length) body = '<tr><td colspan="7" class="empty">No protocol matches these filters. Clear the search or pick another category.</td></tr>';
    return '<section class="panel"><h2>Launch board <span>ranked by implied value · click a row for its farm plan</span></h2>' +
      '<table><thead><tr><th>#</th><th>Protocol</th><th>TVL</th><th>7d</th><th>Multiple</th><th>Implied value</th><th>Signal</th></tr></thead>' +
      '<tbody>' + body + '</tbody></table></section>';
  }

  function flags(r) {
    var out = [];
    if (r.watchlist) out.push(['good', 'Watchlist: large and tokenless']);
    else out.push(['warn', 'Early: below the ' + money(D.floor_usd) + ' floor']);
    if (r.change_7d !== null && r.change_7d >= 5) out.push(['good', 'TVL momentum +' + r.change_7d.toFixed(1) + '% in 7d']);
    if (r.change_7d !== null && r.change_7d <= -10) out.push(['bad', 'TVL falling ' + r.change_7d.toFixed(1) + '% in 7d']);
    if (r.age_days !== null && r.age_days >= 365) out.push(['good', 'Running ' + Math.round(r.age_days / 30) + ' months tokenless']);
    if (r.age_days !== null && r.age_days < 90) out.push(['warn', 'Young: listed ' + r.age_days + ' days ago']);
    if (r.chains.length >= 4) out.push(['good', r.chains.length + ' chains of reach']);
    if (r.chains.length === 1) out.push(['warn', 'Single chain: ' + r.chains[0]]);
    if (r.model.comps < 3) out.push(['warn', 'Thin comps: multiple leans on the global median']);
    if (r.confidence === 'high') out.push(['good', 'High model confidence']);
    return out.map(function (f) { return '<span class="flag ' + f[0] + '">' + esc(f[1]) + '</span>'; }).join('');
  }

  function detail(r) {
    if (!r) return '';
    var m = r.model;
    var perFarmer = Math.round(r.scenarios.airdrop_pool_10pct_usd / 10000);
    return '<aside class="panel detail"><h2>Protocol detail <span>every board row has one</span></h2><div class="body">' +
      '<div class="dhead"><div class="avatar">' + esc(initials(r.name)) + '</div>' +
      '<div><div class="dname">' + esc(r.name) + '</div>' +
      '<div class="dsub">' + esc(r.category || 'Uncategorised') + ' · ' + esc(r.chains.join(', ') || 'chain unlisted') +
      (r.listed_at ? ' · tracked since ' + esc(r.listed_at) : '') + '</div></div>' +
      '<div class="drank"><div class="r">#' + r.rank + '</div><div class="k">of ' + D.board_size + '</div></div></div>' +
      '<div class="bigval"><span class="v">' + money(r.implied_value_usd) + '</span><span class="k">implied launch value<br>confidence: <b>' + esc(r.confidence) + '</b></span></div>' +
      '<div class="chips"><span class="chip">TVL <b>' + money(r.tvl_usd) + '</b></span>' +
      '<span class="chip">7d <b>' + (r.change_7d === null ? '—' : (r.change_7d > 0 ? '+' : '') + r.change_7d.toFixed(1) + '%') + '</b></span>' +
      '<span class="chip">age <b>' + (r.age_days === null ? 'unknown' : r.age_days + 'd') + '</b></span>' +
      '<span class="chip">token <b>none recorded</b></span></div>' +
      '<div class="dcols"><div><div class="sec"><h3>Signal ' + r.signal + ' / 100 — size, momentum, age, reach, comp depth</h3>' +
      '<div class="meter"><i style="width:' + r.signal + '%"></i></div></div>' +
      '<div class="sec"><h3>How the value is built</h3>' +
      '<div class="kv"><span>TVL</span><b>' + money(r.tvl_usd) + '</b></div>' +
      '<div class="kv"><span>× category multiple (' + m.comps + ' live comps)</span><b>' + m.category_multiple.toFixed(2) + 'x</b></div>' +
      '<div class="kv"><span>× momentum (7d TVL change)</span><b>' + m.momentum_multiplier.toFixed(2) + 'x</b></div>' +
      '<div class="kv"><span>× maturity (time tokenless)</span><b>' + m.maturity_multiplier.toFixed(2) + 'x</b></div>' +
      '<div class="kv"><span>× chain breadth</span><b>' + m.breadth_multiplier.toFixed(2) + 'x</b></div>' +
      '<div class="kv total"><span>Implied launch value</span><b>' + money(r.implied_value_usd) + '</b></div></div>' +
      '<div class="sec"><h3>If an airdrop allocates…</h3><div class="scen">' +
      [['5%', r.scenarios.airdrop_pool_5pct_usd], ['10%', r.scenarios.airdrop_pool_10pct_usd], ['15%', r.scenarios.airdrop_pool_15pct_usd]].map(function (s) {
        return '<div><div class="k">' + s[0] + ' pool</div><div class="v">' + money(s[1]) + '</div><div class="s">≈ ' + money(Math.round(s[1] / 10000)) + ' per farmer at 10k wallets</div></div>';
      }).join('') + '</div>' +
      '<p style="color:var(--muted);font-size:11.5px;margin-top:7px">Illustrative only: at a 10% allocation split across 10,000 qualifying wallets, about <b style="color:var(--text)">' + money(perFarmer) + '</b> each — before any points weighting.</p></div>' +
      '</div><div><div class="sec"><h3>Farm plan</h3><ol class="farm">' +
      r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol></div>' +
      '<div class="sec"><h3>Read</h3><div class="flags">' + flags(r) + '</div></div>' +
      '</div></div></div></aside>';
  }

  function bottom() {
    var mults = D.category_multiples.slice(0, 9);
    var max = mults.length ? mults[0].multiple : 1;
    var left = '<section class="panel"><h2>What the market pays <span>median mcap/TVL of live tokens, by category</span></h2><div class="mult">' +
      mults.map(function (c) {
        return '<div class="mrow"><span class="cat">' + esc(c.category) + '</span>' +
          '<span class="bar"><i style="width:' + Math.max(3, Math.round(100 * c.multiple / max)) + '%"></i></span>' +
          '<span class="val"><b>' + c.multiple.toFixed(2) + 'x</b> · ' + c.comps + ' comps</span></div>';
      }).join('') +
      '<p style="color:var(--muted);font-size:11.5px;margin-top:8px">Thin categories are shrunk toward the global median of ' + D.global_multiple.toFixed(2) + 'x so a single outlier cannot set a protocol\'s price.</p></div></section>';
    var right = '<section class="panel"><h2>Live-token comps <span>already trading — kept off the board, used to price it</span></h2>' +
      '<table class="live"><thead><tr><th>Protocol</th><th>TVL</th><th>Market cap</th><th>mcap/TVL</th></tr></thead><tbody>' +
      D.live.slice(0, 9).map(function (r) {
        return '<tr><td>' + esc(r.name) + (r.symbol ? '<span class="sym">' + esc(r.symbol) + '</span>' : '') + '</td>' +
          '<td>' + money(r.tvl_usd) + '</td><td>' + money(r.mcap_usd) + '</td><td>' + r.ratio.toFixed(2) + 'x</td></tr>';
      }).join('') + '</tbody></table></section>';
    return '<div class="bottom">' + left + right + '</div>';
  }

  function footer() {
    return '<footer><b>Method.</b> The board covers all ' + D.watchlist_size + ' watchlist protocols (TVL ≥ ' + money(D.floor_usd) +
      ', no token recorded, not a wrapped/staked/bridged product) plus the ' + D.early_size +
      ' strongest pre-token protocols below that floor. Wrapped, staked, bridged, exchange and versioned-pool products are excluded from the early finds. ' +
      'Implied value is a model output from the ' + esc(D.as_of) + ' snapshot, not a promise that a token will launch or be worth this much; ' +
      'farm plans are educational, sized small, and assume you verify every link on the protocol\'s own site and never pay to claim.</footer>';
  }

  // ---- render --------------------------------------------------------------
  function render() {
    var rows = visibleRows();
    var sel = selected(rows);
    app.innerHTML = header() + stats() + controls(rows.length) +
      '<div class="grid">' + boardTable(rows, sel) + detail(sel) + '</div>' + bottom() + footer();
    app.setAttribute('aria-busy', 'false');
    bind(rows);
  }

  function bind() {
    Array.prototype.forEach.call(app.querySelectorAll('[data-seg]'), function (b) {
      b.addEventListener('click', function () { state.seg = b.getAttribute('data-seg'); writeHash(); render(); });
    });
    var q = document.getElementById('q');
    q.addEventListener('input', function () {
      state.q = q.value; writeHash();
      var pos = q.selectionStart; render();
      var next = document.getElementById('q'); next.focus(); next.setSelectionRange(pos, pos);
    });
    [['cat', 'cat'], ['chain', 'chain'], ['sort', 'sort']].forEach(function (pair) {
      document.getElementById(pair[0]).addEventListener('change', function (e) {
        state[pair[1]] = e.target.value; writeHash(); render();
      });
    });
    Array.prototype.forEach.call(app.querySelectorAll('tbody tr[data-slug]'), function (tr) {
      tr.addEventListener('click', function () {
        state.detail = tr.getAttribute('data-slug'); writeHash(); render();
      });
    });
  }

  window.addEventListener('hashchange', function () {
    readHash();
    document.body.className = state.view === 'detail' ? 'view-detail' : '';
    render();
  });
  render();
})();
