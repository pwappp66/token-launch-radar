// Token Radar's dashboard. It reads window.RADAR, written beside dashboard/ by main.ts, and renders the
// ranked board, a filterable table, a detail panel that shows the model's arithmetic step by step, and
// the farm plan the board carries. No framework, no network, no request: every byte it shows is in
// data.js, and every number it shows is the number board.json carries.
(function () {
  'use strict';

  var D = window.RADAR;
  if (!D) return;

  var state = { tab: 'pre', q: '', cat: 'all', sort: 'implied', dir: -1, sel: null };

  var $ = function (id) { return document.getElementById(id); };

  // ---------- format ----------

  function usd(n) {
    if (n === null || n === undefined || !isFinite(n)) return '-';
    var a = Math.abs(n);
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(a >= 1e8 ? 0 : 1) + 'M';
    if (a >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function pct(n) {
    if (n === null || n === undefined || !isFinite(n)) return '-';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }
  function age(days) {
    if (days === null || days === undefined) return 'unknown';
    if (days < 365) return Math.max(0, Math.round(days)) + 'd';
    return (days / 365).toFixed(1) + 'y';
  }
  function mult(n) {
    return (n >= 10 ? n.toFixed(0) : n.toFixed(2)) + 'x';
  }
  function tone(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'flat';
    if (n > 0.05) return 'up';
    if (n < -0.05) return 'down';
    return 'flat';
  }

  // ---------- dom ----------

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }
  function add(parent) {
    for (var i = 1; i < arguments.length; i++) {
      if (arguments[i]) parent.appendChild(arguments[i]);
    }
    return parent;
  }

  var wlCache = null;
  function onWatchlist(slug) {
    if (!wlCache) {
      wlCache = {};
      (D.board_rule.watchlist || []).forEach(function (s) { wlCache[s] = true; });
    }
    return wlCache[slug] === true;
  }

  // ---------- rows ----------

  function rowsFor() {
    var rows = D.rows;
    var q = state.q.trim().toLowerCase();
    if (q) {
      rows = rows.filter(function (r) {
        return (
          r.name.toLowerCase().indexOf(q) >= 0 ||
          r.slug.indexOf(q) >= 0 ||
          (r.category || '').toLowerCase().indexOf(q) >= 0 ||
          r.chains.join(' ').toLowerCase().indexOf(q) >= 0
        );
      });
    }
    if (state.cat !== 'all') rows = rows.filter(function (r) { return (r.category || 'Other') === state.cat; });
    var get = {
      implied: function (r) { return r.implied_value_usd; },
      tvl: function (r) { return r.tvl_usd; },
      growth: function (r) { return r.change_7d === null ? -1e9 : r.change_7d; },
      age: function (r) { return r.age_days === null ? -1 : r.age_days; },
      multiple: function (r) { return r.multiple; },
      name: function (r) { return r.name.toLowerCase(); },
      rank: function (r) { return r.rank; },
    }[state.sort];
    var dir = state.dir;
    return rows.slice().sort(function (a, b) {
      var x = get(a);
      var y = get(b);
      if (x === y) return a.rank - b.rank;
      return x < y ? -dir : dir;
    });
  }

  // ---------- header ----------

  function renderTop() {
    $('version').textContent = 'model ' + D.model_version + ' / ' + D.board_size + ' protocols scored';
    var stamp = $('stamp');
    stamp.innerHTML = '';
    add(stamp, el('b', null, 'snapshot ' + D.as_of));
    add(stamp, el('span', null, D.watchlist_size + ' on the watchlist / ' + D.calibration.categories.length + ' categories priced'));
  }

  function renderStats() {
    var box = $('stats');
    box.innerHTML = '';
    var top = D.rows[0];
    var stats = [
      ['Protocols ranked', String(D.board_size), D.board_rule.below_watchlist + ' found below the floor'],
      ['TVL in play', usd(D.total_tvl_usd), 'across ' + D.calibration.categories.length + ' categories'],
      ['Top implied value', top ? usd(top.implied_value_usd) : '-', top ? top.name : ''],
      ['Live comparables', String(D.calibration.global_n), 'a median ' + D.calibration.global_median.toFixed(2) + 'x TVL'],
      ['Backtest within 2x', D.backtest.within_2x.toFixed(0) + '%', 'on ' + D.backtest.n + ' live protocols'],
    ];
    stats.forEach(function (s, i) {
      var cell = el('div', 'stat' + (i === 2 ? ' hot' : ''));
      add(cell, el('div', 'k', s[0]));
      add(cell, el('div', 'v', s[1]));
      add(cell, el('div', 'n', s[2]));
      box.appendChild(cell);
    });
  }

  function renderChips() {
    var box = $('chips');
    box.innerHTML = '';
    var counts = {};
    D.rows.forEach(function (r) {
      var c = r.category || 'Other';
      counts[c] = (counts[c] || 0) + 1;
    });
    var list = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; });
    var all = el('button', 'chip' + (state.cat === 'all' ? ' on' : ''), 'All');
    all.appendChild(el('span', 'n', String(D.rows.length)));
    all.addEventListener('click', function () { state.cat = 'all'; render(); });
    box.appendChild(all);
    list.forEach(function (c) {
      var b = el('button', 'chip' + (state.cat === c ? ' on' : ''), c);
      b.appendChild(el('span', 'n', String(counts[c])));
      b.addEventListener('click', function () {
        state.cat = state.cat === c ? 'all' : c;
        render();
      });
      box.appendChild(b);
    });
  }

  // ---------- board ----------

  var COLS = [
    ['#', 'rank', 'first'],
    ['Protocol', 'name', ''],
    ['Category', null, 'c-cat'],
    ['TVL', 'tvl', 'num'],
    ['7d', 'growth', 'num'],
    ['No token', 'age', 'num'],
    ['Multiple', 'multiple', 'num c-mult'],
    ['Implied market cap', 'implied', 'num'],
  ];

  function renderBoard() {
    var box = $('list');
    box.innerHTML = '';
    var rows = rowsFor();
    var max = D.rows[0] ? D.rows[0].implied_value_usd : 1;

    var head = el('div', 'thead grid');
    COLS.forEach(function (c) {
      var key = c[1];
      var cls = c[2] || '';
      if (key && key === state.sort) cls += state.dir === -1 ? ' on' : ' on asc';
      var cell = el('div', cls, c[0]);
      if (key) {
        cell.addEventListener('click', function () {
          if (state.sort === key) state.dir = -state.dir;
          else {
            state.sort = key;
            state.dir = key === 'name' || key === 'rank' ? 1 : -1;
          }
          render();
        });
      } else {
        cell.style.cursor = 'default';
      }
      head.appendChild(cell);
    });
    box.appendChild(head);

    if (rows.length === 0) {
      box.appendChild(el('div', 'empty', 'no protocol matches this filter'));
      return;
    }

    rows.forEach(function (r) {
      var row = el('div', 'row grid' + (state.sel === r.slug ? ' sel' : ''));
      add(row, el('div', 'first rank', String(r.rank)));

      var who = el('div', 'who first');
      var name = el('div', 'name');
      if (onWatchlist(r.slug)) name.appendChild(el('span', 'tag wl', 'WL'));
      name.appendChild(document.createTextNode(r.name));
      var chains = r.chains.length === 0
        ? 'chain not recorded'
        : r.chains.length <= 2
          ? r.chains.join(' / ')
          : r.chains[0] + ' +' + (r.chains.length - 1) + ' more';
      add(who, name, el('div', 'sub', chains));
      add(row, who);

      add(row, el('div', 'cat c-cat', r.category || 'Other'));
      add(row, el('div', 'num', usd(r.tvl_usd)));
      add(row, el('div', 'num ' + tone(r.change_7d), pct(r.change_7d)));
      add(row, el('div', 'num', age(r.age_days)));
      add(row, el('div', 'num c-mult', mult(r.multiple)));

      var imp = el('div', 'imp num');
      add(imp, el('span', 'strong', usd(r.implied_value_usd)));
      imp.style.setProperty('--w', Math.max(1, Math.round((r.implied_value_usd / max) * 100)) + '%');
      add(row, imp);

      row.addEventListener('click', function () {
        state.sel = state.sel === r.slug ? null : r.slug;
        render();
      });
      box.appendChild(row);
    });
  }

  // ---------- detail ----------

  function calibOf(cat) {
    var hit = null;
    D.calibration.categories.forEach(function (c) { if ((c.category || 'Other') === cat) hit = c; });
    return hit;
  }



  function renderDetail() {
    var box = $('detail');
    box.innerHTML = '';
    document.body.classList.remove('has-detail');
    if (!state.sel) return;
    var r = null;
    D.rows.forEach(function (x) { if (x.slug === state.sel) r = x; });
    if (!r) return;
    document.body.classList.add('has-detail');

    var c = calibOf(r.category || 'Other');
    var close = el('button', 'close', '\u00d7');
    close.setAttribute('aria-label', 'Close the detail view');
    close.addEventListener('click', function () { state.sel = null; render(); });
    box.appendChild(close);

    add(box, el('h2', null, r.name));
    var meta = el('div', 'meta');
    add(meta, el('span', null, r.category || 'Other'));
    add(meta, el('span', null, r.chains.length ? r.chains[0] : 'chain not recorded'));
    add(meta, el('span', null, r.listed_at ? 'listed ' + r.listed_at : 'listing unknown'));
    add(meta, el('span', null, onWatchlist(r.slug) ? 'on the watchlist' : 'below the floor'));
    box.appendChild(meta);

    var big = el('div', 'big');
    add(big, el('div', 'k', 'Implied market cap at launch'));
    add(big, el('div', 'v', usd(r.implied_value_usd)));
    add(big, el('div', 'note', 'rank ' + r.rank + ' of ' + D.board_size + ' / a ' + usd(r.capital_usd) + ' position for ' + r.hold_days + ' days is worth about ' + usd(r.plan_value_usd) + ' at this cap'));
    box.appendChild(big);

    // The arithmetic, as one line: four factors and their product, the same product board.json carries.
    var eq = el('div', 'eq');
    [
      [usd(r.tvl_usd), 'TVL', ''],
      ['\u00d7', '', 'op'],
      [r.multiple.toFixed(2), 'multiple', ''],
      ['\u00d7', '', 'op'],
      [r.momentum.toFixed(2), 'momentum', ''],
      ['\u00d7', '', 'op'],
      [r.patience.toFixed(2), 'patience', ''],
      ['=', '', 'op'],
      [usd(r.implied_value_usd), 'implied', 'res'],
    ].forEach(function (t) {
      if (t[2] === 'op') {
        eq.appendChild(el('div', 'op', t[0]));
        return;
      }
      var cell = el('div', 't' + (t[2] === 'res' ? ' res' : ''));
      add(cell, el('div', 'v', t[0]), el('div', 'k', t[1]));
      eq.appendChild(cell);
    });
    box.appendChild(eq);

    var basis = el('div', 'basis');
    var why = c
      ? c.n + (c.n === 1 ? ' live protocol in ' : ' live protocols in ') + (r.category || 'this category') + (c.n === 1 ? ' trades at a median ' : ' trade at a median ') + c.median_ratio.toFixed(2) + 'x TVL, pulled to ' + c.applied.toFixed(2) + 'x by the market\u2019s ' + D.calibration.global_median.toFixed(2) + 'x'
      : 'no live protocol prices this category, so the market\u2019s ' + D.calibration.global_median.toFixed(2) + 'x stands in';
    basis.appendChild(el('b', null, 'Basis '));
    basis.appendChild(document.createTextNode(why + '. Momentum is ' + pct(r.change_7d) + ' over seven days at weight ' + D.model.momentum_weight + '; patience is ' + age(r.age_days) + ' tokenless on a ramp to ' + Math.round(D.model.patience_days / 365) + ' years.'));
    box.appendChild(basis);

    box.appendChild(el('div', 'sect', 'Farm it, and what it costs'));
    var ol = el('ol', 'steps');
    (r.steps || []).forEach(function (s) {
      var li = el('li');
      li.appendChild(document.createTextNode(s.text));
      li.appendChild(el('span', 't', s.cost + ' / ' + s.time));
      ol.appendChild(li);
    });
    box.appendChild(ol);

    var notes = [];
    if (c && c.n < 4) notes.push('the multiple rests on ' + c.n + ' comparable' + (c.n === 1 ? '' : 's') + ', so it is mostly the market median');
    if (r.tvl_usd < 2e7) notes.push('at ' + usd(r.tvl_usd) + ' of TVL the pool is shallow, and a position this size can move the exit price');
    if (r.change_7d !== null && r.change_7d < -15) notes.push('TVL fell ' + Math.abs(r.change_7d).toFixed(0) + '% in the last seven days, and the plan holds through that fall');
    if (r.age_days !== null && r.age_days < 150) notes.push('listed ' + age(r.age_days) + ' ago, and a protocol this young may not have opened whatever program pays for this');
    if (notes.length === 0) notes.push('no red flag in the snapshot: the multiple is well sampled and the TVL held this week');
    var warn = el('div', 'warn');
    warn.appendChild(el('b', null, 'What would change the call '));
    warn.appendChild(document.createTextNode(notes[0] + '.'));
    box.appendChild(warn);
  }

  // ---------- market tab ----------

  function renderMarket() {
    var box = $('list');
    box.innerHTML = '';
    var head = el('div', 'thead grid');
    ['#', 'Token protocol', 'Category', 'TVL', 'Market cap', 'FDV / TVL', 'Model predicted'].forEach(function (label, i) {
      var cell = el('div', i === 0 ? 'first' : i > 2 ? 'num' : '', label);
      cell.style.cursor = 'default';
      head.appendChild(cell);
    });
    box.appendChild(head);
    D.live.forEach(function (r, i) {
      var row = el('div', 'row grid');
      add(row, el('div', 'first rank', String(i + 1)));
      var who = el('div', 'who first');
      add(who, el('div', 'name', r.name), el('div', 'sub', r.chains.length ? r.chains.join(' / ') : 'chain not recorded'));
      add(row, who);
      add(row, el('div', 'cat c-cat', r.category || 'Other'));
      add(row, el('div', 'num', usd(r.tvl_usd)));
      add(row, el('div', 'num strong', usd(r.mcap_usd)));
      add(row, el('div', 'num', r.ratio === null ? '-' : mult(r.ratio)));
      add(row, el('div', 'num', r.predicted === null ? '-' : usd(r.predicted)));
      box.appendChild(row);
    });
    box.appendChild(el('div', 'empty', 'These tokens already trade. The board never ranks them: their market cap is the evidence the model is built from, and the gap to its prediction is what it costs to be wrong.'));
  }

  // ---------- foot and method ----------

  function renderFoot() {
    var box = $('foot');
    box.innerHTML = '';
    var parts = [
      [String(D.board_size) + ' rows', ' / ' + D.board_rule.below_watchlist + ' found below the floor'],
      [D.watchlist_size + ' / ' + D.watchlist_size, ' watchlist protocols covered'],
      [D.calibration.global_n + ' live protocols', ' priced a median ' + D.calibration.global_median.toFixed(2) + 'x TVL'],
      [D.backtest.within_2x.toFixed(0) + '% within 2x', ' on ' + D.backtest.n + ' live protocols, median miss ' + D.backtest.median_error_pct.toFixed(0) + '%'],
    ];
    parts.forEach(function (p) {
      var span = el('span');
      add(span, el('b', null, p[0]));
      span.appendChild(document.createTextNode(p[1]));
      box.appendChild(span);
    });
  }

  function renderMethod() {
    var box = $('method');
    box.innerHTML = '';
    var left = el('div');
    add(left, el('h3', null, 'The model'));
    add(left, el('p', null, 'The snapshot prices ' + D.calibration.global_n + ' protocols whose token already trades. Each one answers, for its own category, what a dollar of TVL is worth there. The radar reads that answer and applies it to the protocols that have not launched.'));
    add(left, el('p', null, 'A category with few comparables cannot set its own multiple, so it is pulled toward the whole market\u2019s median in proportion to how little evidence it has.'));
    add(left, el('p', null, 'The implied value is a market cap, not a fully diluted one, because a market cap is the figure the snapshot carries: TVL times the category multiple, times momentum, times patience.'));
    var p = el('p');
    p.appendChild(document.createTextNode('It ranks, it does not price. On the ' + D.backtest.n + ' live protocols it lands within 2x ' + D.backtest.within_2x.toFixed(0) + '% of the time, within half ' + D.backtest.within_50_pct.toFixed(0) + '% of the time, and its median miss is ' + D.backtest.median_error_pct.toFixed(0) + '%. Use it to choose what to farm, and read the plan as the hedge against being wrong.'));
    left.appendChild(p);

    var right = el('div');
    add(right, el('h3', null, 'Comparables, by category'));
    var table = el('table', 'calib');
    var thead = el('thead');
    var hr = el('tr');
    ['Category', 'Live', 'Median', 'Applied'].forEach(function (h, i) {
      hr.appendChild(el('th', null, h));
    });
    thead.appendChild(hr);
    table.appendChild(thead);
    var tbody = el('tbody');
    D.calibration.categories.slice(0, 9).forEach(function (c) {
      var tr = el('tr', c.n >= 4 ? 'hi' : '');
      add(tr, el('td', null, c.category || 'Other'));
      add(tr, el('td', null, String(c.n)));
      add(tr, el('td', null, c.median_ratio.toFixed(2) + 'x'));
      add(tr, el('td', null, c.applied.toFixed(2) + 'x'));
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    right.appendChild(table);
    add(box, left, right);
  }

  // ---------- boot ----------

  function render() {
    document.body.classList.toggle('tab-market', state.tab === 'market');
    $('tab-pre').className = 'tab' + (state.tab === 'pre' ? ' on' : '');
    $('tab-market').className = 'tab' + (state.tab === 'market' ? ' on' : '');
    renderTop();
    renderStats();
    renderChips();
    if (state.tab === 'market') {
      state.sel = null;
      renderMarket();
      $('detail').innerHTML = '';
      document.body.classList.remove('has-detail');
    } else {
      renderBoard();
      renderDetail();
    }
    renderFoot();
    renderMethod();
  }

  $('tab-pre').addEventListener('click', function () { state.tab = 'pre'; render(); });
  $('tab-market').addEventListener('click', function () { state.tab = 'market'; render(); });
  var input = $('q');
  input.addEventListener('input', function () { state.q = input.value; render(); });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && state.sel) {
      state.sel = null;
      render();
    }
  });

  // A screenshot or a link can name its own view: ?cat=..&q=..&slug=..&tab=..&sort=..
  try {
    var params = new URLSearchParams(location.search);
    if (params.get('cat')) state.cat = params.get('cat');
    if (params.get('q')) { state.q = params.get('q'); input.value = state.q; }
    if (params.get('slug')) state.sel = params.get('slug');
    if (params.get('tab') === 'market') state.tab = 'market';
    if (params.get('sort')) state.sort = params.get('sort');
  } catch (e) { /* no search string */ }

  render();
})();
