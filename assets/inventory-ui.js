/* 在庫・特典・日報の画面 */
function stockClass(n) {
  if (n < 0) return 'neg';
  if (n === 0) return 'zero';
  if (n <= 2) return 'low';
  return '';
}

function typeBadge(type) {
  return '<span class="badge stock-type ' + type + '">' + (STOCK_TYPE_LABELS[type] || type) + '</span>';
}

function moveQtyText(m) {
  if (m.type === 'out') return '-' + m.qty;
  if (m.type === 'return') return String(m.qty);
  if (m.type === 'adjust') return (m.qty > 0 ? '+' : '') + m.qty;
  return '+' + m.qty;
}

function findReservation(id) {
  if (!view.calendar || !view.calendar.events) return null;
  return view.calendar.events.find(ev => ev.id === id) || null;
}

function reservationCustomerInfo(ev) {
  const linkedId = reservationLinkId(ev);
  const linked = linkedId ? getCustomer(linkedId) : null;
  const candidates = matchCustomerCandidates(ev.customerName, state.customers);
  if (linked) return { customer: linked, source: 'linked', candidates: candidates };
  const move = state.stockMoves.find(m => m.type === 'out' && m.reservationId && m.reservationId === ev.id && m.customerId);
  if (move && getCustomer(move.customerId)) {
    return { customer: getCustomer(move.customerId), source: 'move', candidates: candidates };
  }
  if (candidates.length) {
    const top = candidates[0];
    const same = candidates.filter(c => c.score === top.score).length;
    if (same === 1 && top.reason === 'exact') return { customer: top.customer, source: 'exact', candidates: candidates };
    if (same === 1 && (top.reason === 'prefix' || top.reason === 'fuzzy')) {
      return { customer: top.customer, source: 'candidate', candidates: candidates };
    }
  }
  return { customer: null, source: '', candidates: candidates };
}

function isReservationEntered(ev, date) {
  const name = customerNameClean(ev.customerName);
  const info = reservationCustomerInfo(ev);
  return state.stockMoves.some(m => {
    if (m.type !== 'out' || m.date !== date) return false;
    if (m.reservationId && m.reservationId === ev.id) return true;
    if (info.customer && m.customerId && m.customerId === info.customer.id) return true;
    return !m.reservationId && name && customerNameClean(m.customerName) === name;
  });
}

function isSurveyDone(ev, date) {
  const info = reservationCustomerInfo(ev);
  const key = nameMatchKey(ev.customerName);
  const customerKey = info.customer ? nameMatchKey(info.customer.name) : '';
  return state.submissions.some(s => {
    if (dateKey(new Date(s.date)) !== date) return false;
    if (info.customer && s.customerId === info.customer.id) return true;
    const name = nameMatchKey(s.customerName);
    return name && (name === key || (customerKey && name === customerKey));
  });
}

async function ensureCalendar(date, force) {
  if (!state.settings.sheetUrl) return;
  const target = date || todayKey();
  if (!force && view.calendar && view.calendar.date === target && view.calendar.fetchedAt &&
      Date.now() - view.calendar.fetchedAt < 60000) return;
  if (view.calendarLoading && view.calendarLoadingDate === target) return;
  view.calendarLoading = true;
  view.calendarLoadingDate = target;
  updateReservationPanel();
  const base = state.settings.sheetUrl;
  const url = base + (base.indexOf('?') >= 0 ? '&' : '?') +
    'action=calendar&token=' + encodeURIComponent(state.settings.token) + '&date=' + encodeURIComponent(target);
  try {
    const data = await jsonp(url, 20000);
    if (data && data.ok && Array.isArray(data.events)) {
      view.calendar = { date: target, events: data.events, fetchedAt: Date.now(), error: '', warning: data.warning || '', hint: data.hint || '' };
    } else if (data && Array.isArray(data.rows)) {
      view.calendar = { date: target, events: [], fetchedAt: 0, error: 'カレンダー連携にはCode.gsの更新と再デプロイが必要です', hint: '保存しただけでは反映されません。「デプロイを管理」→ 新しいバージョンで再デプロイしてください。' };
    } else {
      view.calendar = { date: target, events: [], fetchedAt: 0, error: (data && data.error) || '予約を取得できませんでした', hint: (data && data.hint) || '' };
    }
  } catch (err) {
    view.calendar = { date: target, events: [], fetchedAt: 0, error: err.message, hint: 'iPadのSafariで /exec?action=calendar&date=' + target + ' を直接開いて確認してください。' };
  }
  view.calendarLoading = false;
  view.calendarLoadingDate = '';
  updateReservationPanel();
}

function updateReservationPanel() {
  const el = document.getElementById('reservation-panel');
  if (!el) return;
  const mode = view.screen === 'provide' ? 'entry' : view.screen === 'picker' ? 'survey' : 'inventory';
  const date = view.screen === 'provide' && view.entry ? view.entry.date :
    (view.screen === 'picker' ? todayKey() : (view.reservationDate || todayKey()));
  el.outerHTML = reservationPanel(date, mode);
}

function reservationLinkRow(ev, info) {
  const linked = info.customer;
  let label = '顧客未紐付け';
  let cls = '';
  let action = '紐付け';
  if (linked) {
    label = (info.source === 'linked' ? '顧客' : '候補') + ': ' + linked.name;
    cls = info.source === 'linked' ? 'done' : 'candidate';
    action = info.source === 'linked' ? '変更' : '確認';
  } else if (info.candidates.length > 1) {
    label = '候補が' + info.candidates.length + '名';
    cls = 'candidate';
    action = '選ぶ';
  }
  return '<div class="res-link-row">' +
    '<span class="res-linked ' + cls + '">' + esc(label) + '</span>' +
    '<button class="link small" data-act="reservation-link" data-value="' + esc(ev.id) + '">' + action + '</button>' +
  '</div>';
}

function reservationPanel(date, mode) {
  if (!state.settings.sheetUrl) return '';
  const cal = view.calendar && view.calendar.date === date ? view.calendar : null;
  const loading = view.calendarLoading && view.calendarLoadingDate === date;
  const events = cal ? cal.events : [];
  const isEntry = mode === 'entry';
  const isSurvey = mode === 'survey';
  const isDone = ev => isSurvey ? isSurveyDone(ev, date) : isReservationEntered(ev, date);
  const doneCount = events.filter(isDone).length;
  const selectedId = isEntry && view.entry ? view.entry.reservationId : '';
  const isToday = date === todayKey();
  const dateNav = isEntry || isSurvey ? '' :
    '<div class="date-nav res-date-nav">' +
      '<button class="btn small" data-act="res-shift" data-value="-1">‹ 前日</button>' +
      '<input class="input" type="date" data-input="res-date" value="' + esc(date) + '">' +
      '<button class="btn small" data-act="res-shift" data-value="1">翌日 ›</button>' +
      '<button class="btn small ghost" data-act="res-today">今日</button>' +
    '</div>';
  const notice = cal && (cal.warning || cal.hint)
    ? '<div class="cal-notice">' + (cal.warning ? '<p><strong>' + esc(cal.warning) + '</strong></p>' : '') +
      (cal.hint ? '<p class="muted small">' + esc(cal.hint) + '</p>' : '') + '</div>'
    : '';

  let body = '';
  if (loading && !cal) {
    body = '<p class="empty">予約を読み込んでいます…</p>';
  } else if (cal && cal.error) {
    body = '<div class="cal-error"><p>' + esc(cal.error) + '</p>' +
      '<p class="muted small">' + esc(cal.hint || 'Apps Script の Code.gs を最新版にして「デプロイを管理」→ 新しいバージョンで再デプロイしてください。') + '</p></div>';
  } else if (!events.length) {
    body = notice || '<p class="empty">' + (cal ? 'この日の予約はありません。' : '予約を読み込めませんでした。') + '</p>';
  } else {
    body = notice +
      '<div class="res-summary">' +
        (isSurvey
          ? '未実施 <strong>' + (events.length - doneCount) + '</strong>件 ・ アンケート済み <strong>' + doneCount + '</strong>件'
          : '未入力 <strong>' + (events.length - doneCount) + '</strong>件 ・ 入力済み <strong>' + doneCount + '</strong>件') +
      '</div>' +
      '<ul class="reservation-list">' + events.map(ev => {
        const entered = isDone(ev);
        const selected = selectedId && ev.id === selectedId;
        const action = isEntry ? 'pick-reservation' : isSurvey ? 'survey-reservation' : 'reservation-start';
        const info = reservationCustomerInfo(ev);
        return '<li class="reservation-item">' +
          '<button class="reservation-row' + (selected ? ' selected' : '') + '" data-act="' + action + '" data-value="' + esc(ev.id) + '">' +
            '<span class="res-time"><strong>' + esc(ev.start) + '</strong><span>' + esc(ev.end) + '</span></span>' +
            '<span class="res-main"><span class="res-name">' + esc(ev.customerName) + ' 様</span>' +
              '<span class="res-sub">' + (ev.room ? '<span class="badge ' + (ev.room === 'VIP' ? 'vip' : 'std') + '">' + esc(ev.room) + '</span> ' : '') + esc(ev.title) + '</span></span>' +
            '<span class="res-status ' + (entered ? 'done' : 'todo') + '">' +
              (isSurvey ? (entered ? 'アンケート済み' : '未実施') : (entered ? '入力済み' : '未入力')) +
            '</span>' +
          '</button>' +
          reservationLinkRow(ev, info) +
        '</li>';
      }).join('') + '</ul>';
  }

  return '<section class="panel reservation-panel" id="reservation-panel">' +
    '<div class="panel-head"><h2>' + (isEntry ? '予約から選ぶ' : isSurvey ? '本日の予約' : (isToday ? '本日の予約' : '予約')) + '</h2>' +
      '<div class="res-head-actions"><span class="muted small">' + esc(reportDateLabel(date)) + '</span>' +
      '<button class="link small" data-act="calendar-refresh">再読み込み</button></div></div>' +
    dateNav +
    body +
  '</section>';
}

function inventoryView() {
  const today = todayKey();
  const products = sortedProducts(true);
  const summary = dailyInventorySummary(today);
  const provided = summary.provides.reduce((s, x) => s + x.total, 0);
  const returned = summary.returns.reduce((s, x) => s + x.qty, 0);
  const inStock = products.filter(p => currentStock(p.id) > 0).length;
  const zero = products.filter(p => currentStock(p.id) <= 0).length;
  const groups = PRODUCT_CATEGORIES.map(category => ({
    category: category,
    items: products.filter(p => p.category === category)
  })).filter(g => g.items.length);
  const recent = summary.moves.slice().reverse().slice(0, 8);

  return '' +
    '<section class="inv-hero">' +
      '<div><p class="eyebrow">在庫・特典</p><h1>在庫管理</h1>' +
      '<p class="lead">野菜・コーヒー・備品の提供と回収を記録。日報はコピーまたはChatWorkへそのまま送れます。</p></div>' +
      '<div class="inv-hero-actions">' +
        '<button class="btn primary xl" data-act="inv-entry" data-value="out">＋ 提供を記録</button>' +
      '</div>' +
    '</section>' +

    '<section class="kpis">' +
      kpi('本日の提供', provided + '<span class="unit">点</span>') +
      kpi('本日の回収', returned + '<span class="unit">点</span>') +
      kpi('在庫あり', inStock + '<span class="unit">商品</span>') +
      kpi('在庫切れ', zero + '<span class="unit">商品</span>') +
    '</section>' +

    reservationPanel(view.reservationDate || today, 'inventory') +

    '<section class="inv-actions">' +
      '<button class="inv-action" data-act="inv-entry" data-value="return"><span class="inv-action-title">回収を記録</span><span class="inv-action-sub">在庫に加算（補充）</span></button>' +
      '<button class="inv-action" data-act="inv-report"><span class="inv-action-title">日報を作成</span><span class="inv-action-sub">コピー / ChatWorkへ</span></button>' +
      '<button class="inv-action" data-act="product-add"><span class="inv-action-title">商品登録</span><span class="inv-action-sub">野菜・コーヒー・備品</span></button>' +
      '<button class="inv-action" data-act="inv-history"><span class="inv-action-title">履歴</span><span class="inv-action-sub">提供・回収・初期在庫の記録</span></button>' +
    '</section>' +

    '<section class="panel">' +
      '<div class="panel-head"><h2>現在の在庫</h2><span class="muted small">' + products.length + '品目</span></div>' +
      (products.length
        ? groups.map(g =>
            '<div class="stock-group"><h3>' + esc(g.category) + '</h3>' + g.items.map(p => {
              const qty = currentStock(p.id);
              return '<div class="stock-row">' +
                '<div class="stock-main"><span class="stock-name">' + esc(p.name) + '</span>' +
                  '<span class="stock-cat">' + esc(p.category) + (p.active === false ? ' ・ 非表示' : '') + '</span></div>' +
                '<div class="stock-qty ' + stockClass(qty) + '"><strong>' + qty + '</strong><span>' + esc(p.unit) + '</span></div>' +
                '<button class="btn small" data-act="adjust-stock" data-value="' + esc(p.id) + '">調整</button>' +
              '</div>';
            }).join('') + '</div>').join('')
        : '<div class="empty-state"><p>商品が登録されていません。野菜・コーヒー・備品を登録してください。</p>' +
          '<button class="btn primary" data-act="product-add">商品を登録</button></div>') +
    '</section>' +

    '<section class="panel">' +
      '<div class="panel-head"><h2>本日の動き</h2><button class="link" data-act="inv-history">すべて見る</button></div>' +
      (recent.length
        ? '<ul class="move-list">' + recent.map(m => {
            const p = getProduct(m.productId);
            return '<li class="move-row">' + typeBadge(m.type) +
              '<span class="move-main">' + esc(p ? p.name : '（不明）') +
              ' <strong>' + moveQtyText(m) + '</strong>' + esc(p ? p.unit : '') + '</span>' +
              '<span class="move-meta">' + esc(m.customerName ? customerLabel(m.customerName) : '') +
              (m.memo ? (m.customerName ? ' ・ ' : '') + esc(m.memo) : '') + '</span>' +
              '<span class="move-time">' + esc(fmtTime(m.createdAt)) + '</span>' +
              '<span class="move-actions"><button class="btn small" data-act="move-edit" data-value="' + esc(m.id) + '">編集</button></span></li>';
          }).join('') + '</ul>'
        : '<p class="empty">本日の記録はまだありません。上の「提供を記録」から始めてください。</p>') +
    '</section>';
}

function fmtTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
}

function startEntry(kind, date) {
  view.entry = {
    kind: kind,
    date: date || todayKey(),
    customerId: '',
    customerName: '',
    reservationId: '',
    reservationName: '',
    reservationTitle: '',
    reservationTime: '',
    matchSource: '',
    memo: '',
    qty: {},
    saving: false
  };
  const screen = kind === 'out' ? 'provide' : 'collect';
  setScreen(screen);
}

function applyReservationToEntry(ev, date) {
  if (!view.entry || !ev) return;
  const info = reservationCustomerInfo(ev);
  if (date) view.entry.date = date;
  view.entry.reservationId = ev.id;
  view.entry.reservationName = ev.customerName;
  view.entry.reservationTitle = ev.title;
  view.entry.reservationTime = ev.start + '〜' + ev.end;
  view.entry.customerId = info.customer ? info.customer.id : '';
  view.entry.customerName = info.customer ? info.customer.name : ev.customerName;
  view.entry.matchSource = info.customer ? info.source : '';
}

function entryView(screen) {
  const kind = screen === 'provide' ? 'out' : 'return';
  const e = view.entry;
  if (!e || e.kind !== kind) {
    return '<div class="empty-state"><p>入力画面を開き直してください。</p>' +
      '<button class="btn primary" data-act="inv-entry" data-value="' + kind + '">開始する</button></div>';
  }
  const products = sortedProducts(false);
  const total = products.reduce((s, p) => s + (Number(e.qty[p.id]) || 0), 0);
  const isOut = kind === 'out';
  const customerNames = Array.from(new Set(state.customers.map(c => c.name))).sort((a, b) => a.localeCompare(b, 'ja'));
  const linkedCustomer = e.customerId ? getCustomer(e.customerId) : null;

  return '' +
    (isOut ? reservationPanel(e.date, 'entry') : '') +
    '<section class="panel entry-meta">' +
      (isOut
        ? (e.reservationId ? '<div class="res-selected"><span>予約: ' + esc(e.reservationTime || '') + ' ' + esc(e.reservationName || e.customerName) + ' 様</span>' +
            (linkedCustomer ? '<span class="res-linked-inline">' + (e.matchSource === 'candidate' ? '候補' : '顧客') + ': ' + esc(linkedCustomer.name) + '</span>' : '') +
            '<button class="btn small ghost" data-act="reservation-link" data-value="' + esc(e.reservationId) + '">顧客を変更</button>' +
            '<button class="btn small ghost" data-act="clear-reservation">予約を解除</button></div>' : '') +
          '<label class="field"><span>お客様名' + (e.reservationId ? '（予約から入力）' : '') + '</span>' +
          '<input id="entry-customer" class="input" type="text" list="customer-names" autocomplete="off" data-input="entry-customer" value="' + esc(e.customerName) + '" placeholder="お名前を入力または選択">' +
          '<datalist id="customer-names">' + customerNames.map(n => '<option value="' + esc(n) + '"></option>').join('') + '</datalist>' +
          '<span class="muted small">登録済みの名前を選ぶか、新しく入力してください（自動で顧客登録されます）。予約名のひらがな・カタカナは自動照合します。</span></label>'
        : '') +
      '<label class="field"><span>日付（過去の日付も選べます）</span>' +
        '<input class="input" type="date" data-input="entry-date" value="' + esc(e.date) + '"></label>' +
      '<label class="field"><span>' + 'メモ（任意）' + '</span>' +
        '<input class="input" type="text" data-input="entry-memo" value="' + esc(e.memo) + '" placeholder="例）補充分"></label>' +
      (kind === 'return'
        ? '<p class="inv-note">回収した分は在庫に加算されます（在庫補充）。</p>'
        : '') +
    '</section>' +

    '<section class="panel entry-products">' +
      '<div class="panel-head"><h2>' + (isOut ? '提供する商品' : '回収した商品') + '</h2>' +
      '<span class="muted small">数量を入力（＋ / −）</span></div>' +
      (products.length ? '<div class="entry-list">' + products.map(p => {
        const qty = Number(e.qty[p.id]) || 0;
        const stock = stockQty(p.id, e.date);
        const short = isOut && qty > stock;
        return '<div class="entry-row">' +
          '<div class="entry-info"><span class="entry-name">' + esc(p.name) + '</span>' +
            '<span class="entry-sub">在庫 ' + stock + esc(p.unit) + ' ・ ' + esc(p.category) + '</span>' +
            (short ? '<span class="entry-short">在庫が不足します</span>' : '') +
          '</div>' +
          '<div class="stepper">' +
            '<button class="step-btn" data-act="qty-dec" data-value="' + esc(p.id) + '" aria-label="減らす">−</button>' +
            '<input class="step-input" type="number" inputmode="numeric" min="0" step="1" value="' + qty + '" data-input="entry-qty" data-id="' + esc(p.id) + '">' +
            '<button class="step-btn" data-act="qty-inc" data-value="' + esc(p.id) + '" aria-label="増やす">＋</button>' +
            '<span class="step-unit">' + esc(p.unit) + '</span>' +
          '</div>' +
        '</div>';
      }).join('') + '</div>'
        : '<div class="empty-state"><p>商品がありません。先に商品を登録してください。</p>' +
          '<button class="btn" data-act="product-add">商品登録へ</button></div>') +
    '</section>' +

    '<div class="entry-footer">' +
      '<div class="entry-total">合計 <strong>' + total + '</strong> 点</div>' +
      '<button class="btn primary lg" data-act="entry-save">' +
        (isOut ? '提供を保存' : '回収を保存') + '</button>' +
    '</div>';
}

function saveEntry() {
  const e = view.entry;
  if (!e || e.saving) return;
  const items = sortedProducts(false)
    .map(p => ({ product: p, qty: Number(e.qty[p.id]) || 0 }))
    .filter(x => x.qty > 0);
  if (!items.length) { toast('数量を入力してください'); return; }

  if (e.kind === 'out') {
    const name = customerNameClean(e.customerName);
    if (!name) { toast('お客様名を入力してください'); return; }
    const short = items.filter(x => x.qty > stockQty(x.product.id, e.date));
    if (short.length) {
      const list = short.map(x => x.product.name + '（在庫' + stockQty(x.product.id, e.date) + '）').join('、');
      confirmDialog('在庫が不足します', list + ' の在庫が足りません。このまま記録しますか？', 'このまま保存', 'primary')
        .then(ok => { if (ok) commitEntry(items, name); });
      return;
    }
    commitEntry(items, name);
  } else {
    commitEntry(items, '');
  }
}

function commitEntry(items, customerName) {
  const e = view.entry;
  if (!e) return;
  e.saving = true;
  let customer = null;
  if (e.kind === 'out') {
    customer = e.customerId ? getCustomer(e.customerId) : null;
    if (!customer) customer = findCustomerByName(customerName);
    if (!customer) customer = bestCustomerForName(customerName, state.customers, true);
    if (!customer) customer = createCustomer(customerName, 'std');
  }
  items.forEach(x => {
    addStockMove({
      date: e.date,
      type: e.kind,
      productId: x.product.id,
      qty: x.qty,
      customerId: customer ? customer.id : '',
      customerName: customer ? customer.name : '',
      reservationId: e.reservationId || '',
      reservationTitle: e.reservationTitle || '',
      memo: e.memo
    });
  });
  if (customer && e.reservationId) {
    linkReservation({ id: e.reservationId, customerName: e.reservationName || customerName }, customer.id, e.date);
    view.reservationDate = e.date;
  }
  view.entry = null;
  view.calendar = null;
  toast(items.length + '件記録しました');
  setScreen('inventory');
}

function startSurveyFromReservation(id) {
  const ev = findReservation(id);
  if (!ev) return;
  const info = reservationCustomerInfo(ev);
  if (!info.customer && info.candidates.length > 1) {
    openReservationLink(id);
    toast('候補が複数あります。顧客を選んでから、もう一度予約をタップしてください');
    return;
  }
  const customer = info.customer || {
    id: uid('cus'),
    name: ev.customerName,
    room: 'std',
    visits: 0,
    lastVisitAt: null,
    lastAnswers: {}
  };
  const room = ev.room === 'VIP' ? 'vip' : ev.room === '一般' ? 'std' : '';
  if (room) startDraftForCustomer(customer, room);
  else roomChooser(customer);
}

function openReservationLink(id) {
  const ev = findReservation(id);
  if (!ev) return;
  view.linkReservationId = id;
  const info = reservationCustomerInfo(ev);
  const linked = reservationLinkId(ev) ? info.customer : null;
  const candidates = info.candidates.slice(0, 5);
  const customers = state.customers.slice().sort((a, b) => a.name.localeCompare(b.name, 'ja'));
  const reasonLabel = { exact: '一致', prefix: '名字が一致', fuzzy: '表記ゆれ' };
  $('#modal-root').innerHTML =
    '<div class="modal-backdrop" data-act="modal-close" data-value="0">' +
      '<div class="modal link-modal">' +
        '<h2>予約の顧客を紐付け</h2>' +
        '<p class="muted">予約名: <strong>' + esc(ev.customerName) + ' 様</strong>' +
          (linked ? '<br>現在: <strong>' + esc(linked.name) + '</strong>' : '') + '</p>' +
        (candidates.length
          ? '<div class="link-candidates"><span class="muted small">候補</span>' +
              candidates.map(c => '<button class="link-candidate" data-act="link-pick" data-value="' + esc(c.customer.id) + '">' +
                '<strong>' + esc(c.customer.name) + '</strong><span>' + esc(reasonLabel[c.reason] || '') + '</span></button>').join('') +
            '</div>'
          : '') +
        '<label class="field"><span>顧客を検索</span>' +
          '<input id="link-search" class="input" type="text" data-input="link-search" autocomplete="off" placeholder="名前の一部を入力"></label>' +
        (customers.length
          ? '<ul class="link-list" id="link-customer-list">' + customers.map(c =>
              '<li data-name="' + esc(nameMatchKey(c.name)) + '"><button data-act="link-pick" data-value="' + esc(c.id) + '">' +
                '<span class="link-name">' + esc(c.name) + '</span>' +
                '<span class="link-meta">' + (c.room === 'vip' ? 'VIP' : '一般') + ' ・ ' + (c.visits || 0) + '回</span>' +
              '</button></li>').join('') + '</ul>'
          : '<p class="empty">まだ顧客がいません。提供画面で名前を入力すると登録されます。</p>') +
        '<div class="modal-actions">' +
          (linked ? '<button class="btn ghost danger-text" data-act="link-clear" data-value="' + esc(id) + '">紐付けを解除</button>' : '') +
          '<button class="btn ghost" data-act="modal-close" data-value="0">キャンセル</button>' +
        '</div>' +
      '</div>' +
    '</div>';
  setTimeout(() => { const el = $('#link-search'); if (el) el.focus(); }, 50);
}

function pickReservationLink(customerId) {
  const ev = findReservation(view.linkReservationId);
  const customer = getCustomer(customerId);
  if (!ev || !customer) return;
  const date = view.calendar ? view.calendar.date : todayKey();
  linkReservation(ev, customer.id, date);
  if (view.entry && view.entry.reservationId === ev.id) {
    view.entry.customerId = customer.id;
    view.entry.customerName = customer.name;
    view.entry.matchSource = 'linked';
  }
  $('#modal-root').innerHTML = '';
  toast(customer.name + ' 様に紐付けました');
  render();
}

function clearReservationLink(id) {
  const ev = findReservation(id);
  if (!ev) return;
  unlinkReservation(ev);
  if (view.entry && view.entry.reservationId === ev.id) {
    view.entry.customerId = '';
    view.entry.customerName = ev.customerName;
    view.entry.matchSource = '';
  }
  $('#modal-root').innerHTML = '';
  toast('紐付けを解除しました');
  render();
}


function productHistoryView() {
  const p = getProduct(view.productHistoryId);
  if (!p) {
    return '<div class="empty-state"><p>商品が見つかりません。</p><button class="btn" data-act="nav" data-value="inventory">在庫へ戻る</button></div>';
  }
  const data = productLedger(p.id);
  const month = todayKey().slice(0, 7);
  const thisMonth = data.byMonth.find(x => x.month === month) || { consumed: 0, replenished: 0, adjusted: 0, end: data.current };
  const monthly = data.byMonth.length
    ? '<div class="ledger-table-wrap"><table class="ledger-table"><thead><tr><th>月</th><th>消費</th><th>回収</th><th>調整</th><th>月末在庫</th></tr></thead><tbody>' +
      data.byMonth.map(x => '<tr><td>' + esc(x.month) + '</td><td>' + x.consumed + esc(p.unit) + '</td><td>' + x.replenished + esc(p.unit) + '</td><td>' + (x.adjusted > 0 ? '+' : '') + x.adjusted + '</td><td>' + x.end + esc(p.unit) + '</td></tr>').join('') +
      '</tbody></table></div>'
    : '<p class="empty">まだ記録がありません。</p>';
  const ledger = data.rows.length
    ? '<ul class="move-list">' + data.rows.map(row => {
        const m = row.move;
        return '<li class="move-row">' + typeBadge(m.type) +
          '<span class="move-main">' + esc(reportDateLabel(m.date)) + ' <strong>' + moveQtyText(m) + '</strong>' + esc(p.unit) + '</span>' +
          '<span class="move-meta">' + esc(m.customerName ? customerLabel(m.customerName) : '') +
            (m.memo ? (m.customerName ? ' ・ ' : '') + esc(m.memo) : '') + '</span>' +
          '<span class="move-balance">残高 ' + row.balance + esc(p.unit) + '</span>' +
          '<span class="move-actions"><button class="btn small" data-act="move-edit" data-value="' + esc(m.id) + '">編集</button></span>' +
        '</li>';
      }).join('') + '</ul>'
    : '<p class="empty">まだ記録がありません。</p>';

  return '' +
    '<div class="panel-head"><h2>' + esc(p.name) + ' の消費履歴</h2>' +
      '<button class="btn small" data-act="product-edit" data-value="' + esc(p.id) + '">商品を編集</button></div>' +
    '<section class="kpis">' +
      kpi('現在の在庫', data.current + '<span class="unit">' + esc(p.unit) + '</span>') +
      kpi('今月の消費', thisMonth.consumed + '<span class="unit">' + esc(p.unit) + '</span>') +
      kpi('全期間の消費', data.consumed + '<span class="unit">' + esc(p.unit) + '</span>') +
      kpi('最終消費', data.lastConsumed ? esc(reportDateLabel(data.lastConsumed)) : '—') +
    '</section>' +
    (p.category === '備品' ? '<p class="inv-note">備品の消費は日報に記載されません。</p>' : '') +
    '<section class="panel"><div class="panel-head"><h2>月別</h2><span class="muted small">消費は提供の合計</span></div>' + monthly + '</section>' +
    '<section class="panel"><div class="panel-head"><h2>履歴</h2><span class="muted small">残高は記録ごとの在庫</span></div>' + ledger + '</section>';
}

function productsView() {
  const products = state.products.slice().sort((a, b) => (a.sort || 0) - (b.sort || 0));
  return '' +
    '<div class="panel-head"><h2>商品一覧</h2><button class="btn primary" data-act="product-add">＋ 商品を追加</button></div>' +
    (products.length
      ? '<ul class="product-list">' + products.map(p => {
          const qty = currentStock(p.id);
          const consumed = consumedQty(p.id);
          return '<li class="product-row ' + (p.active === false ? 'inactive' : '') + '">' +
            '<div class="product-main"><span class="product-name">' + esc(p.name) + '</span>' +
              '<span class="product-sub">' + esc(p.category) + ' ・ ' + esc(p.unit) + ' ・ 累計消費 ' + consumed + esc(p.unit) + (p.active === false ? ' ・ 非表示' : '') + '</span></div>' +
            '<div class="stock-qty ' + stockClass(qty) + '"><strong>' + qty + '</strong><span>' + esc(p.unit) + '</span></div>' +
            '<button class="btn small" data-act="product-history" data-value="' + esc(p.id) + '">履歴</button>' +
            '<button class="btn small" data-act="product-edit" data-value="' + esc(p.id) + '">編集</button>' +
          '</li>';
        }).join('') + '</ul>'
      : '<div class="empty-state"><p>まだ商品がありません。</p><button class="btn primary" data-act="product-add">商品を登録</button></div>') +
    '<p class="muted small">商品の種類・単位を登録します。在庫の修正は「在庫」画面の「調整」から行えます。</p>';
}

function productModal(id) {
  const p = id ? getProduct(id) : null;
  const isEdit = !!p;
  const qty = p ? currentStock(p.id) : 0;
  const category = p ? normalizeCategory(p.category) : '野菜';
  const fixedUnit = CATEGORY_FIXED_UNITS[category] || '';
  const unit = p ? p.unit : (fixedUnit || '個');
  const unitOptions = EQUIPMENT_UNITS.map(u => '<option value="' + esc(u) + '"></option>').join('');
  $('#modal-root').innerHTML =
    '<div class="modal-backdrop" data-act="modal-close" data-value="0">' +
      '<div class="modal">' +
        '<h2>' + (isEdit ? '商品を編集' : '商品を追加') + '</h2>' +
        '<label class="field"><span>商品名</span>' +
          '<input id="product-name" class="input" type="text" autocomplete="off" value="' + esc(p ? p.name : '') + '" placeholder="例）ミックス、アラビカ、ペーパー"></label>' +
        '<label class="field"><span>種類</span>' +
          '<select id="product-category" class="input" data-input="product-category">' +
            PRODUCT_CATEGORIES.map(c => '<option value="' + esc(c) + '"' + (category === c ? ' selected' : '') + '>' + esc(c) + '</option>').join('') +
          '</select></label>' +
        '<label class="field"><span>単位</span>' +
          '<input id="product-unit" class="input" type="text" list="unit-options" autocomplete="off" data-input="product-unit" value="' + esc(unit) + '"' + (fixedUnit ? ' readonly' : '') + ' placeholder="例）個 / 枚 / 本 / 箱">' +
          '<datalist id="unit-options">' + unitOptions + '</datalist>' +
          '<span class="muted small" id="product-unit-note">' + (fixedUnit ? 'この種類は「' + esc(fixedUnit) + '」固定です' : '備品は自由に単位を選べます') + '</span></label>' +
        (isEdit
          ? '<p class="muted small">現在の在庫：' + qty + esc(p.unit) + '（変更は「在庫」→「調整」から）</p>' +
            '<label class="check"><input id="product-active" type="checkbox"' + (p.active === false ? '' : ' checked') + '> 提供画面に表示する</label>'
          : '<label class="field"><span>初期在庫</span>' +
            '<div class="stepper"><button class="step-btn" data-act="draft-step" data-value="-1" aria-label="減らす">−</button>' +
            '<input id="product-initial" class="step-input" type="number" inputmode="numeric" min="0" step="1" value="0">' +
            '<button class="step-btn" data-act="draft-step" data-value="1" aria-label="増やす">＋</button></div></label>') +
        '<div class="modal-actions">' +
          (isEdit ? '<button class="btn ghost" data-act="product-history" data-value="' + esc(p.id) + '">消費履歴</button>' : '') +
          (isEdit ? '<button class="btn ghost danger-text" data-act="product-delete" data-value="' + esc(p.id) + '">削除</button>' : '') +
          '<button class="btn ghost" data-act="modal-close" data-value="0">キャンセル</button>' +
          '<button class="btn primary" data-act="product-save" data-value="' + esc(p ? p.id : '') + '">保存</button>' +
        '</div>' +
      '</div>' +
    '</div>';
  setTimeout(() => { const el = $('#product-name'); if (el) el.focus(); }, 50);
}

function saveProduct(id) {
  const name = normName($('#product-name') ? $('#product-name').value : '');
  const category = $('#product-category') ? $('#product-category').value : '野菜';
  const unit = unitForCategory(category, $('#product-unit') ? $('#product-unit').value : '');
  if (!name) { toast('商品名を入力してください'); return; }
  const duplicate = state.products.find(p => p.id !== id && normName(p.name) === name);
  if (duplicate) { toast('同じ名前の商品が登録されています'); return; }

  if (id) {
    const active = $('#product-active') ? $('#product-active').checked : true;
    updateProduct(id, { name: name, category: category, unit: unit, active: active });
    toast('商品を更新しました');
  } else {
    const initial = Number($('#product-initial') ? $('#product-initial').value : 0) || 0;
    addProduct({ name: name, category: category, unit: unit, initial: initial });
    toast('商品を登録しました（初期在庫 ' + initial + '）');
  }
  $('#modal-root').innerHTML = '';
  render();
}

function deleteProductFromModal(id) {
  const p = getProduct(id);
  if (!p) return;
  confirmDialog('商品を削除', p.name + ' を削除します。履歴がある場合は削除できません。', '削除する')
    .then(ok => {
      if (!ok) return;
      const res = deleteProduct(id);
      if (!res.ok) { toast(res.reason); return; }
      $('#modal-root').innerHTML = '';
      toast('削除しました');
      render();
    });
}

function adjustStockModal(id) {
  const p = getProduct(id);
  if (!p) return;
  const qty = currentStock(id);
  $('#modal-root').innerHTML =
    '<div class="modal-backdrop" data-act="modal-close" data-value="0">' +
      '<div class="modal">' +
        '<h2>在庫を調整</h2>' +
        '<p class="muted">' + esc(p.name) + ' の現在の在庫：' + qty + esc(p.unit) + '</p>' +
        '<label class="field"><span>新しい在庫数</span>' +
          '<input id="adjust-value" class="input" type="number" inputmode="numeric" min="0" step="1" value="' + Math.max(0, qty) + '"></label>' +
        '<label class="field"><span>理由（任意）</span>' +
          '<input id="adjust-reason" class="input" type="text" value="在庫調整" placeholder="例）棚卸し"></label>' +
        '<div class="modal-actions">' +
          '<button class="btn ghost" data-act="modal-close" data-value="0">キャンセル</button>' +
          '<button class="btn primary" data-act="adjust-save" data-value="' + esc(id) + '">保存</button>' +
        '</div>' +
      '</div>' +
    '</div>';
  setTimeout(() => { const el = $('#adjust-value'); if (el) el.select(); }, 50);
}

function saveAdjust(id) {
  const val = Number($('#adjust-value') ? $('#adjust-value').value : NaN);
  if (isNaN(val) || val < 0) { toast('0以上の数字を入力してください'); return; }
  const delta = val - currentStock(id);
  if (!delta) { $('#modal-root').innerHTML = ''; return; }
  const reason = normName($('#adjust-reason') ? $('#adjust-reason').value : '') || '在庫調整';
  addStockMove({ date: todayKey(), type: 'adjust', productId: id, qty: delta, memo: reason });
  $('#modal-root').innerHTML = '';
  toast('在庫を調整しました');
  render();
}

function moveEditModal(id) {
  const m = state.stockMoves.find(x => x.id === id);
  if (!m) return;
  const p = getProduct(m.productId);
  const products = sortedProducts(true);
  const isOut = m.type === 'out';
  const isAdjust = m.type === 'adjust';
  const customerNames = Array.from(new Set(state.customers.map(c => c.name))).sort((a, b) => a.localeCompare(b, 'ja'));
  const available = stockQtyExcluding(m.productId, m.date, m.id);
  const options = products.map(x => '<option value="' + esc(x.id) + '"' + (x.id === m.productId ? ' selected' : '') + '>' +
    esc(x.name) + '（' + esc(x.unit) + '）</option>').join('') +
    (!p ? '<option value="' + esc(m.productId) + '" selected>（不明な商品）</option>' : '');
  $('#modal-root').innerHTML =
    '<div class="modal-backdrop" data-act="modal-close" data-value="0">' +
      '<div class="modal move-modal">' +
        '<h2>' + esc(STOCK_TYPE_LABELS[m.type] || '在庫') + 'の記録を編集</h2>' +
        '<p class="muted">保存すると在庫と日報が再計算されます。</p>' +
        '<label class="field"><span>日付</span><input id="move-date" class="input" type="date" value="' + esc(m.date) + '"></label>' +
        (isOut
          ? '<label class="field"><span>お客様名</span><input id="move-customer" class="input" type="text" list="move-customers" value="' + esc(m.customerName) + '" autocomplete="off">' +
            '<datalist id="move-customers">' + customerNames.map(n => '<option value="' + esc(n) + '"></option>').join('') + '</datalist></label>'
          : '') +
        '<label class="field"><span>商品</span><select id="move-product" class="input">' + options + '</select></label>' +
        '<label class="field"><span>数量（' + esc(p ? p.unit : '') + '）</span>' +
          '<input id="move-qty" class="input" type="number" step="1" min="' + (isAdjust ? -9999 : 1) + '" value="' + m.qty + '"></label>' +
        (isOut ? '<p class="muted small">この記録を除く、' + esc(m.date) + ' 時点の在庫: ' + available + esc(p ? p.unit : '') + '</p>' : '') +
        '<label class="field"><span>メモ</span><input id="move-memo" class="input" type="text" value="' + esc(m.memo || '') + '"></label>' +
        '<div class="modal-actions">' +
          '<button class="btn ghost danger-text" data-act="move-delete" data-value="' + esc(m.id) + '">削除</button>' +
          '<button class="btn ghost" data-act="modal-close" data-value="0">キャンセル</button>' +
          '<button class="btn primary" data-act="move-save" data-value="' + esc(m.id) + '">保存</button>' +
        '</div>' +
      '</div>' +
    '</div>';
}

function applyMoveEdit(id, values) {
  const m = state.stockMoves.find(x => x.id === id);
  if (!m) return;
  let customerId = '';
  let customerName = '';
  if (m.type === 'out') {
    let customer = findCustomerByName(values.customerName);
    if (!customer) customer = bestCustomerForName(values.customerName, state.customers, true);
    if (!customer) customer = createCustomer(values.customerName, 'std');
    customerId = customer.id;
    customerName = customer.name;
  }
  updateStockMove(id, {
    date: values.date,
    productId: values.productId,
    qty: values.qty,
    customerId: customerId,
    customerName: customerName,
    memo: values.memo
  });
  view.invHistoryDate = values.date;
  view.calendar = null;
  $('#modal-root').innerHTML = '';
  toast('記録を更新しました');
  render();
}

function saveMoveEdit(id) {
  const m = state.stockMoves.find(x => x.id === id);
  if (!m) return;
  const date = $('#move-date') ? $('#move-date').value : '';
  const productId = $('#move-product') ? $('#move-product').value : '';
  const qty = Number($('#move-qty') ? $('#move-qty').value : NaN);
  const memo = $('#move-memo') ? $('#move-memo').value : '';
  const customerName = $('#move-customer') ? customerNameClean($('#move-customer').value) : '';
  if (!date) { toast('日付を入力してください'); return; }
  if (!productId || !getProduct(productId)) { toast('商品を選択してください'); return; }
  if (!qty || isNaN(qty)) { toast('数量を入力してください'); return; }
  if (m.type !== 'adjust' && qty <= 0) { toast('数量は1以上で入力してください'); return; }
  if (m.type === 'out' && !customerName) { toast('お客様名を入力してください'); return; }
  const values = { date: date, productId: productId, qty: qty, memo: memo, customerName: customerName };
  if (m.type === 'out') {
    const available = stockQtyExcluding(productId, date, id);
    if (qty > available) {
      const p = getProduct(productId);
      confirmDialog('在庫が不足します', (p ? p.name : '商品') + ' は ' + date + ' 時点で在庫 ' + available + ' です。このまま保存しますか？', 'このまま保存', 'primary')
        .then(ok => { if (ok) applyMoveEdit(id, values); });
      return;
    }
  }
  applyMoveEdit(id, values);
}

function reportView() {
  const date = view.reportDate || todayKey();
  const text = buildDailyReport(date, view.reportIncludeDate);
  const summary = dailyInventorySummary(date);
  const provided = summary.provides.filter(x => x.product.category !== '備品').reduce((s, x) => s + x.total, 0);
  const returned = summary.returns.filter(x => x.product.category !== '備品').reduce((s, x) => s + x.qty, 0);
  const rows = Math.max(14, Math.min(40, text.split('\n').length + 2));
  return '' +
    '<div class="date-nav">' +
      '<button class="btn small" data-act="report-shift" data-value="-1">‹ 前日</button>' +
      '<input class="input" type="date" data-input="report-date" value="' + esc(date) + '">' +
      '<button class="btn small" data-act="report-shift" data-value="1">翌日 ›</button>' +
      '<button class="btn small ghost" data-act="report-today">今日</button>' +
    '</div>' +
    '<label class="check"><input type="checkbox" data-input="report-include-date"' + (view.reportIncludeDate ? ' checked' : '') + '> 日付を先頭に入れる</label>' +
    '<p class="muted small">' + esc(reportDateLabel(date)) + ' の提供：' + provided + '点 ／ 回収：' + returned + '点</p>' +
    '<textarea id="report-text" class="report-text" readonly rows="' + rows + '" spellcheck="false">' + esc(text) + '</textarea>' +
    '<div class="row-buttons">' +
      '<button class="btn primary lg" data-act="report-copy">日報をコピー</button>' +
      '<button class="btn lg" data-act="report-chatwork">ChatWorkに送信</button>' +
      '<button class="btn" data-act="report-shift" data-value="-1">前日を見る</button>' +
      '<button class="btn" data-act="report-shift" data-value="1">翌日を見る</button>' +
    '</div>' +
    '<p class="muted small">チャットにそのまま貼り付けるか、ChatWorkへ直接送信できます。過去の日付も上の日付から選べます。備品は日報に含まれません。</p>';
}

function copyReport() {
  const ta = $('#report-text');
  if (!ta) return;
  const text = ta.value;
  const done = () => toast('日報をコピーしました');
  const fallback = () => {
    ta.focus();
    ta.select();
    try { document.execCommand('copy'); done(); }
    catch (e) { toast('長押しでコピーしてください'); }
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(fallback);
  } else {
    fallback();
  }
}

async function sendDailyReportToChatWork() {
  if (chatworkSending) return;
  const date = view.reportDate || todayKey();
  const text = buildDailyReport(date, view.reportIncludeDate);
  const ok = await confirmDialog('ChatWorkに送信', reportDateLabel(date) + ' の日報をChatWorkのグループへ送信します。', '送信する', 'primary');
  if (!ok) return;
  chatworkSending = true;
  toast('ChatWorkに送信しています…');
  try {
    await sendChatWorkMessage(text);
    toast('日報をChatWorkに送信しました');
  } catch (err) {
    toast('ChatWorkに送信できませんでした：' + chatworkErrorMessage(err));
  } finally {
    chatworkSending = false;
  }
}

function historyMoveList(moves, showDate) {
  return '<ul class="move-list history-list">' + moves.map(m => {
    const p = getProduct(m.productId);
    return '<li class="move-row">' + typeBadge(m.type) +
      '<span class="move-main">' + (showDate ? esc(reportDateLabel(m.date)) + ' ' : '') +
      esc(p ? p.name : '（不明）') +
      ' <strong>' + moveQtyText(m) + '</strong>' + esc(p ? p.unit : '') + '</span>' +
      '<span class="move-meta">' + esc(m.customerName ? customerLabel(m.customerName) : '') +
      (m.memo ? (m.customerName ? ' ・ ' : '') + esc(m.memo) : '') + '</span>' +
      '<span class="move-time">' + esc(fmtTime(m.createdAt)) + '</span>' +
      '<span class="move-actions">' +
        '<button class="btn small" data-act="move-edit" data-value="' + esc(m.id) + '">編集</button>' +
        '<button class="btn small ghost danger-text" data-act="move-delete" data-value="' + esc(m.id) + '">削除</button>' +
      '</span>' +
    '</li>';
  }).join('') + '</ul>';
}

function historySummaryTable(rows) {
  if (!rows.length) return '<p class="empty">この期間の在庫変動はありません。</p>';
  return '<div class="ledger-table-wrap"><table class="ledger-table">' +
    '<thead><tr><th>商品</th><th>期初</th><th>回収</th><th>提供</th><th>調整</th><th>期末</th></tr></thead><tbody>' +
    rows.map(r => {
      const p = r.product;
      const replenished = r.returned + r.initial;
      const initialNote = r.initial ? '<span class="muted small"> 初期+' + r.initial + '</span>' : '';
      return '<tr><td>' + esc(p.name) + initialNote + '</td>' +
        '<td>' + r.start + esc(p.unit) + '</td>' +
        '<td>' + replenished + esc(p.unit) + '</td>' +
        '<td>' + r.out + esc(p.unit) + '</td>' +
        '<td>' + (r.adjust > 0 ? '+' : '') + r.adjust + '</td>' +
        '<td>' + r.end + esc(p.unit) + '</td></tr>';
    }).join('') + '</tbody></table></div>' +
    '<p class="muted small">期初＋回収（初期在庫を含む）−提供＋調整＝期末</p>';
}

function invHistoryView() {
  const date = view.invHistoryDate || todayKey();
  const period = view.invHistoryPeriod || 'day';
  const range = historyPeriodRange(period, date);
  const moves = period === 'day'
    ? movesOnDate(date).slice().reverse()
    : movesInPeriod(range.from, range.to).slice().reverse();
  const prevLabel = period === 'day' ? '前日' : period === 'week' ? '前週' : '前月';
  const nextLabel = period === 'day' ? '翌日' : period === 'week' ? '翌週' : '翌月';
  const todayLabel = period === 'day' ? '今日' : period === 'week' ? '今週' : '今月';
  const segmented = '<div class="filter-row"><div class="segmented history-period">' +
    [['day', '日'], ['week', '週'], ['month', '月']].map(pair =>
      '<button class="' + (period === pair[0] ? 'on' : '') + '" data-act="history-period" data-value="' + pair[0] + '">' + pair[1] + '</button>').join('') +
    '</div></div>';
  const summary = period === 'day' ? '' :
    '<section class="panel"><div class="panel-head"><h2>' + (period === 'week' ? '週間の在庫変動' : '月間の在庫変動') + '</h2>' +
      '<span class="muted small">動きのあった商品</span></div>' +
      historySummaryTable(inventoryPeriodSummary(range.from, range.to)) + '</section>';
  const detail = period === 'day'
    ? (moves.length ? historyMoveList(moves, false) : '<div class="empty-state"><p>この日の記録はありません。</p></div>')
    : (moves.length
      ? '<section class="panel"><details class="guide"><summary>期間内の記録をすべて見る（' + moves.length + '件）</summary>' +
        historyMoveList(moves, true) + '</details></section>'
      : '');
  return segmented +
    '<div class="date-nav">' +
      '<button class="btn small" data-act="history-shift" data-value="-1">‹ ' + prevLabel + '</button>' +
      '<span class="date-label">' + esc(range.label) + '</span>' +
      '<button class="btn small" data-act="history-shift" data-value="1">' + nextLabel + ' ›</button>' +
      '<button class="btn small ghost" data-act="history-today">' + todayLabel + '</button>' +
    '</div>' +
    '<div class="stats-actions">' +
      '<button class="btn" data-act="history-csv">CSV出力</button>' +
      '<button class="btn" data-act="history-print">PDF / 印刷</button>' +
    '</div>' +
    summary + detail +
    '<p class="muted small">記録を削除すると在庫も再計算されます。備品も履歴には含まれます。</p>';
}

function exportInventoryHistoryCsv() {
  const period = view.invHistoryPeriod || 'day';
  const date = view.invHistoryDate || todayKey();
  const data = inventoryHistoryCsv(period, date);
  if (!data.count) { toast('この期間の記録がありません'); return; }
  downloadFile(data.filename, data.csv);
  toast('在庫履歴のCSVを出力しました（' + data.count + '件）');
}

function printInventoryHistory() {
  const details = document.querySelector('#main details');
  if (details) details.open = true;
  setTimeout(() => window.print(), 50);
}

function handleInventoryClick(e) {
  const target = e.target.closest('[data-act]');
  if (!target) return;
  const act = target.dataset.act;
  const value = target.dataset.value;
  switch (act) {
    case 'inv-entry': startEntry(value); break;
    case 'pick-reservation': {
      const ev = findReservation(value);
      if (ev && view.entry) {
        applyReservationToEntry(ev);
        render();
      }
      break;
    }
    case 'reservation-start': {
      const ev = findReservation(value);
      if (ev) {
        const date = view.reservationDate || todayKey();
        startEntry('out', date);
        applyReservationToEntry(ev, date);
        render();
      }
      break;
    }
    case 'survey-reservation': startSurveyFromReservation(value); break;
    case 'reservation-link':
      openReservationLink(value);
      break;
    case 'link-pick':
      pickReservationLink(value);
      break;
    case 'link-clear':
      clearReservationLink(value);
      break;
    case 'res-shift': {
      const base = view.reservationDate || todayKey();
      view.reservationDate = shiftDateKey(base, Number(value) || 0);
      ensureCalendar(view.reservationDate);
      render();
      break;
    }
    case 'res-today':
      view.reservationDate = todayKey();
      ensureCalendar(view.reservationDate);
      render();
      break;
    case 'clear-reservation':
      if (view.entry) {
        view.entry.reservationId = '';
        view.entry.reservationName = '';
        view.entry.reservationTitle = '';
        view.entry.reservationTime = '';
      }
      render();
      break;
    case 'calendar-refresh': {
      const d = view.screen === 'provide' && view.entry ? view.entry.date : (view.reservationDate || todayKey());
      ensureCalendar(d, true);
      break;
    }
    case 'inv-report':
      view.reportDate = todayKey();
      setScreen('report');
      break;
    case 'inv-history':
      view.invHistoryDate = todayKey();
      view.invHistoryPeriod = 'day';
      setScreen('invhistory');
      break;
    case 'qty-inc':
    case 'qty-dec': {
      if (!view.entry) break;
      const id = value;
      const cur = Number(view.entry.qty[id]) || 0;
      view.entry.qty[id] = Math.max(0, Math.min(9999, cur + (act === 'qty-inc' ? 1 : -1)));
      render();
      break;
    }
    case 'entry-save': saveEntry(); break;
    case 'product-add': productModal(null); break;
    case 'product-edit': productModal(value); break;
    case 'product-history':
      view.productHistoryId = value;
      setScreen('producthistory');
      break;
    case 'product-save': saveProduct(value); break;
    case 'product-delete': deleteProductFromModal(value); break;
    case 'adjust-stock': adjustStockModal(value); break;
    case 'adjust-save': saveAdjust(value); break;
    case 'move-edit': moveEditModal(value); break;
    case 'move-save': saveMoveEdit(value); break;
    case 'draft-step': {
      const input = $('#product-initial');
      if (input) input.value = Math.max(0, (Number(input.value) || 0) + Number(value));
      break;
    }
    case 'report-shift':
      view.reportDate = shiftDateKey(view.reportDate || todayKey(), Number(value));
      render();
      break;
    case 'report-today':
      view.reportDate = todayKey();
      render();
      break;
    case 'report-copy': copyReport(); break;
    case 'report-chatwork': sendDailyReportToChatWork(); break;
    case 'history-shift':
      view.invHistoryDate = shiftHistoryPeriod(view.invHistoryPeriod || 'day', view.invHistoryDate || todayKey(), Number(value));
      render();
      break;
    case 'history-period':
      view.invHistoryPeriod = value;
      render();
      break;
    case 'history-csv': exportInventoryHistoryCsv(); break;
    case 'history-print': printInventoryHistory(); break;
    case 'history-today':
      view.invHistoryDate = todayKey();
      render();
      break;
    case 'move-delete': {
      const move = state.stockMoves.find(m => m.id === value);
      if (!move) break;
      const p = getProduct(move.productId);
      confirmDialog('記録を削除', (p ? p.name : '') + ' ' + moveQtyText(move) + ' の記録を削除します。在庫も再計算されます。', '削除する')
        .then(ok => {
          if (!ok) return;
          deleteStockMove(value);
          view.calendar = null;
          $('#modal-root').innerHTML = '';
          toast('削除しました');
          render();
        });
      break;
    }
    default: break;
  }
}

function handleInventoryInput(e) {
  const t = e.target;
  if (!t || !t.dataset || !t.dataset.input) return;
  const key = t.dataset.input;
  if (key === 'entry-date') {
    if (view.entry) view.entry.date = t.value || todayKey();
    render();
    if (view.entry) ensureCalendar(view.entry.date);
    return;
  }
  if (key === "entry-memo") {
    if (view.entry) view.entry.memo = t.value;
    return;
  }
  if (key === 'entry-customer') {
    if (view.entry) {
      view.entry.customerName = t.value;
      view.entry.customerId = '';
      view.entry.matchSource = '';
    }
    return;
  }
  if (key === 'res-date') {
    if (!t.value) return;
    view.reservationDate = t.value;
    ensureCalendar(view.reservationDate);
    render();
    return;
  }
  if (key === 'link-search') {
    const q = nameMatchKey(t.value);
    document.querySelectorAll('#link-customer-list [data-name]').forEach(li => {
      li.hidden = !!q && li.dataset.name.indexOf(q) < 0;
    });
    return;
  }
  if (key === 'product-category') {
    const category = normalizeCategory(t.value);
    const unitInput = $('#product-unit');
    const note = $('#product-unit-note');
    const fixed = CATEGORY_FIXED_UNITS[category];
    if (unitInput) {
      if (fixed) {
        unitInput.value = fixed;
        unitInput.readOnly = true;
      } else {
        unitInput.readOnly = false;
        if (!unitInput.value || Object.keys(CATEGORY_FIXED_UNITS).some(k => CATEGORY_FIXED_UNITS[k] === unitInput.value)) unitInput.value = '個';
      }
    }
    if (note) note.textContent = fixed ? 'この種類は「' + fixed + '」固定です' : '備品は自由に単位を選べます';
    return;
  }
  if (key === 'product-unit') return;
  if (key === 'entry-qty') {
    if (!view.entry) return;
    const id = t.dataset.id;
    const v = Math.max(0, Math.min(9999, parseInt(t.value || '0', 10) || 0));
    view.entry.qty[id] = v;
    const totalEl = $('.entry-total strong');
    if (totalEl) {
      const total = Object.keys(view.entry.qty).reduce((s, k) => s + (Number(view.entry.qty[k]) || 0), 0);
      totalEl.textContent = total;
    }
    return;
  }
  if (key === 'report-date') {
    if (!t.value) return;
    view.reportDate = t.value;
    render();
    return;
  }
  if (key === 'report-include-date') {
    view.reportIncludeDate = t.checked;
    render();
    return;
  }
}

document.addEventListener('click', handleInventoryClick);
document.addEventListener('input', handleInventoryInput);
document.addEventListener('change', e => {
  const t = e.target;
  if (t && t.dataset && (t.dataset.input === 'entry-date' || t.dataset.input === 'report-date' || t.dataset.input === 'res-date' || t.dataset.input === 'product-category')) {
    handleInventoryInput(e);
  }
  if (t && t.dataset && t.dataset.input === 'report-include-date') {
    view.reportIncludeDate = t.checked;
    render();
  }
  if (t && t.dataset && t.dataset.input === 'entry-qty') {
    if (t.value === '' && view.entry) { view.entry.qty[t.dataset.id] = 0; t.value = '0'; }
  }
});
