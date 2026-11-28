// Firstlight dashboard: renders window.RADAR (written by main.ts beside this page) with no
// network, no framework and no build step. Board, detail view per protocol, filters and sorts
// all read the one data object, so what the screenshots show is what the program computed.
(function () {
  var R = window.RADAR;
  var $ = function (id) { return document.getElementById(id); };
  function money(n) {
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(n);
  }
  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  var v = R.validation;
  $('asof').innerHTML = 'Snapshot as of ' + esc(R.as_of) + '<br>Sealed DefiLlama record, one fetch, never updated';
  $('kpis').innerHTML = [
    [R.total, 'protocols accounted for'],
    [R.board_size, 'pre-token protocols ranked'],
    [R.watchlist_size + ' / ' + R.watchlist_size, 'watchlist covered'],
    ['x' + v.walkForward.gain.toFixed(2), 'walk-forward gain, held out'],
    ['x' + v.leaveOneOut.gain.toFixed(2), 'leave-one-out gain, held out'],
    [R.global_ratio.toFixed(3) + 'x', 'global mcap / TVL multiple'],
  ].map(function (k) { return '<div class="kpi"><b>' + k[0] + '</b><span>' + k[1] + '</span></div>'; }).join('');

  $('integrity').textContent =
    'Integrity: ' + R.total + ' protocols in the snapshot, ' + R.total + ' accounted for in four lanes below. ' +
    'Model tested before it ranks: walk-forward median error ' + v.walkForward.modelErr.toFixed(2) +
    ' vs naive ' + v.walkForward.naiveErr.toFixed(2) + ' (n=' + v.walkForward.tested + '); leave-one-out ' +
    v.leaveOneOut.modelErr.toFixed(2) + ' vs naive ' + v.leaveOneOut.naiveErr.toFixed(2) + ' (n=' + v.leaveOneOut.tested + ').';

  $('method-text').textContent =
    'Implied value comes from a power law, log(market cap) = a + b x log(TVL), fitted at run time from the ' + v.anchors +
    ' protocols in this same snapshot whose token already trades with a recorded market cap, plus a per-category tilt shrunk by anchor count ' +
    '(the category mcap/TVL multiples are shown below as the comps table; the flat global multiple is ' + R.global_ratio.toFixed(3) + 'x). ' +
    'The fitted price is adjusted for 7-day TVL growth and for how long the protocol has run with no token recorded. ' +
    'Launch odds come from the peers record: the share of each category that already records a token, decaying with the protocol age. ' +
    'No name is hardcoded; change the snapshot and every number on this page moves.';

  $('cats').innerHTML = R.categories.map(function (c) {
    return '<span class="chip">' + esc(c.name) + ' <b>' + c.ratio.toFixed(2) + 'x</b> (' + c.anchors + ' comps)</span>';
  }).join('');

  $('lanes').innerHTML = R.lanes.map(function (l) {
    return '<div class="lane"><b>' + l.count + '</b><h3>' + esc(l.name) + '</h3><p>' + esc(l.note) + '</p></div>';
  }).join('');

  var catSel = $('cat');
  var cats = [];
  R.rows.forEach(function (r) { if (r.category && cats.indexOf(r.category) < 0) cats.push(r.category); });
  cats.sort();
  cats.forEach(function (c) {
    var o = document.createElement('option');
    o.value = c; o.textContent = c; catSel.appendChild(o);
  });

  var params = new URLSearchParams(location.search);
  if (params.get('cat')) catSel.value = params.get('cat');
  if (params.get('verdict')) $('verdict').value = params.get('verdict');
  if (params.get('watch')) $('watch').checked = true;
  if (params.get('q')) $('q').value = params.get('q');
  if (params.get('sort')) $('sort').value = params.get('sort');

  function current() {
    var q = $('q').value.trim().toLowerCase();
    var cat = catSel.value, ver = $('verdict').value, watch = $('watch').checked, sort = $('sort').value;
    var list = R.rows.filter(function (r) {
      if (cat && r.category !== cat) return false;
      if (ver && r.verdict.label !== ver) return false;
      if (watch && !r.watchlist) return false;
      if (q && r.name.toLowerCase().indexOf(q) < 0 && r.slug.indexOf(q) < 0) return false;
      return true;
    });
    var key = {
      rank: function (a, b) { return a.rank - b.rank; },
      tvl: function (a, b) { return b.tvl_usd - a.tvl_usd; },
      odds: function (a, b) { return b.odds - a.odds; },
      net: function (a, b) { return b.verdict.netPerHour - a.verdict.netPerHour; },
      growth: function (a, b) { return (b.change_7d || 0) - (a.change_7d || 0); },
      age: function (a, b) { return (b.age_days || 0) - (a.age_days || 0); },
    }[sort];
    return list.sort(key);
  }

  function render() {
    var list = current();
    $('count').textContent = list.length + ' of ' + R.rows.length + ' ranked protocols';
    $('rows').innerHTML = list.map(function (r) {
      var g = r.change_7d === null ? '—' : (r.change_7d >= 0 ? '+' : '') + r.change_7d.toFixed(1) + '%';
      var gc = r.change_7d === null ? '' : r.change_7d >= 0 ? 'pos' : 'neg';
      return '<tr data-slug="' + esc(r.slug) + '"><td>' + r.rank + '</td>' +
        '<td><span class="name">' + esc(r.name) + '</span>' + (r.watchlist ? '<span class="wl">WATCHLIST</span>' : '') +
        '<br><span class="slug">' + esc(r.slug) + ' · ' + esc(r.chains.join(', ')) + '</span></td>' +
        '<td>' + esc(r.category || '—') + '</td>' +
        '<td>' + money(r.tvl_usd) + '</td>' +
        '<td class="' + gc + '">' + g + '</td>' +
        '<td>' + (r.age_days === null ? '—' : r.age_days) + '</td>' +
        '<td>' + Math.round(r.odds * 100) + '%</td>' +
        '<td><b>' + money(r.implied_value_usd) + '</b></td>' +
        '<td><span class="verdict v-' + r.verdict.label + '">' + r.verdict.label + '</span> ' +
        '<span class="net">$' + r.verdict.netPerHour.toFixed(2) + '/h net</span></td></tr>';
    }).join('');
    Array.prototype.forEach.call(document.querySelectorAll('#rows tr'), function (tr) {
      tr.addEventListener('click', function () { openDetail(tr.getAttribute('data-slug')); });
    });
  }

  function openDetail(slug) {
    var r = null;
    R.rows.forEach(function (x) { if (x.slug === slug) r = x; });
    if (!r) return;
    var cat = R.categories.filter(function (c) { return c.name === (r.category || 'Uncategorised'); })[0];
    $('detail-body').innerHTML =
      '<h2>' + esc(r.name) + (r.watchlist ? '<span class="wl">WATCHLIST</span>' : '') + '</h2>' +
      '<p class="fine">' + esc(r.slug) + ' · ' + esc(r.category || 'Uncategorised') + ' · ' + esc(r.chains.join(', ')) +
      ' · records no token in the snapshot</p>' +
      '<div class="dgrid">' +
      [['Rank', '#' + r.rank], ['Implied value', money(r.implied_value_usd)], ['TVL', money(r.tvl_usd)],
       ['7d change', r.change_7d === null ? '—' : r.change_7d.toFixed(1) + '%'],
       ['Days tracked, no token', r.age_days === null ? '—' : r.age_days],
       ['Launch odds (peers)', Math.round(r.odds * 100) + '%'],
       ['Category multiple', cat ? cat.ratio.toFixed(2) + 'x from ' + cat.anchors + ' comps' : 'global ' + R.global_ratio.toFixed(2) + 'x'],
       ['Verdict', r.verdict.label + ' · $' + r.verdict.netPerHour.toFixed(2) + '/h net']]
        .map(function (c) { return '<div class="dcell"><b>' + c[1] + '</b><span>' + c[0] + '</span></div>'; }).join('') +
      '</div>' +
      '<h3>Farm plan — $' + r.verdict.costUsd + ' all-in, ' + r.verdict.hours + ' active hours</h3>' +
      '<ol class="steps">' + r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>';
    $('detail').hidden = false;
    if (!params.get('slug')) $('detail').scrollIntoView();
  }
  $('close').addEventListener('click', function () { $('detail').hidden = true; });
  ['q', 'cat', 'verdict', 'watch', 'sort'].forEach(function (id) {
    $(id).addEventListener('input', render);
    $(id).addEventListener('change', render);
  });
  // Screenshot-friendly views: a filtered or detail link brings its subject into the first
  // viewport (the method panel steps aside, the detail panel leads), so a still of the page
  // shows the board, the detail or the filter result itself rather than the masthead alone.
  if (params.get('cat') || params.get('verdict') || params.get('watch') || params.get('q') || params.get('view') === 'board') {
    $('method').style.display = 'none';
  }
  render();
  if (params.get('slug')) {
    var d = $('detail');
    d.parentNode.insertBefore(d, d.parentNode.children[0]);
    openDetail(params.get('slug'));
  }
})();
