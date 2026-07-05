let allTrades = [];

function formatDate(ts) {
  return new Date(ts).toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit'
  });
}

function formatDateShort(ts) {
  return new Date(ts).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function calcDuration(entryTime, exitTime) {
  if (!entryTime || !exitTime) return null;
  const ms = exitTime - entryTime;
  const hrs = Math.floor(ms / 3600000);
  const mins = Math.floor((ms % 3600000) / 60000);
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}m`;
}

function getStats(trades) {
  const total = trades.length;
  const winners = trades.filter(t => t.result === 'hit_tp').length;
  const losers = trades.filter(t => t.result === 'hit_sl').length;
  const pending = trades.filter(t => t.result === 'pending').length;
  const manual = trades.filter(t => t.result === 'manual_close').length;
  const closed = winners + losers + manual;
  const winRate = closed > 0 ? ((winners / (winners + losers)) * 100).toFixed(1) : 0;

  let totalPnl = 0, winningPnl = 0, losingPnl = 0;
  trades.forEach(t => {
    if (t.pnl != null) {
      totalPnl += t.pnl;
      if (t.pnl > 0) winningPnl += t.pnl;
      else if (t.pnl < 0) losingPnl += t.pnl;
    }
  });

  let currentStreak = 0, bestStreak = 0, currentType = null;
  const closedTrades = trades.filter(t => t.result !== 'pending').reverse();
  for (const t of closedTrades) {
    const isWin = t.result === 'hit_tp' || (t.result === 'manual_close' && t.pnl > 0);
    const isLoss = t.result === 'hit_sl' || (t.result === 'manual_close' && t.pnl < 0);
    if (!isWin && !isLoss) continue;
    const tradeType = isWin ? 'win' : 'loss';
    if (tradeType === currentType) currentStreak++;
    else { currentStreak = 1; currentType = tradeType; }
    bestStreak = Math.max(bestStreak, currentStreak);
  }

  const avgWin = winners > 0 ? winningPnl / winners : 0;
  const avgLoss = losers > 0 ? losingPnl / losers : 0;
  const profitFactor = avgLoss !== 0 ? Math.abs(avgWin / avgLoss) : avgWin > 0 ? Infinity : 0;

  return { total, winners, losers, pending, manual, winRate: winRate || 0, totalPnl, profitFactor, streaks: { current: currentStreak || 0, best: bestStreak, type: currentType } };
}

function renderStats(trades) {
  const s = getStats(trades);
  const row = document.getElementById('statsRow');
  row.innerHTML = `
    <div class="stat-card neutral"><div class="stat-label">Total</div><div class="stat-value">${s.total}</div></div>
    <div class="stat-card green"><div class="stat-label">Wins</div><div class="stat-value">${s.winners}</div></div>
    <div class="stat-card red"><div class="stat-label">Losses</div><div class="stat-value">${s.losers}</div></div>
    <div class="stat-card neutral"><div class="stat-label">Win Rate</div><div class="stat-value">${s.winRate}%</div></div>
    <div class="stat-card ${s.totalPnl >= 0 ? 'green' : 'red'}">
      <div class="stat-label">P&L</div>
      <div class="stat-value ${s.totalPnl >= 0 ? 'pnl-positive' : 'pnl-negative'}">${s.totalPnl >= 0 ? '+' : ''}$${s.totalPnl.toFixed(2)}</div>
    </div>
    <div class="stat-card neutral"><div class="stat-label">Profit Factor</div><div class="stat-value">${s.profitFactor === Infinity ? '∞' : s.profitFactor.toFixed(2)}</div></div>`;
}

function renderStreak(trades) {
  const container = document.getElementById('streakContainer');
  const closed = trades.filter(t => t.result !== 'pending');
  if (closed.length === 0) { container.innerHTML = ''; return; }

  const s = getStats(trades);
  const recent = closed.slice(-40).reverse();
  let html = `<div class="streak-box"><div class="streak-info">`;
  html += `<span>Streak: <strong style="color:${s.streaks.type === 'win' ? '#4ade80' : '#f87171'}">${s.streaks.current}${s.streaks.type === 'win' ? ' 🔥' : ''}</strong></span>`;
  html += `<span>Best: <strong>${s.streaks.best}</strong></span>`;
  html += `</div><div class="streak-bar">`;
  for (const t of recent) {
    const isWin = t.result === 'hit_tp' || (t.result === 'manual_close' && t.pnl > 0);
    const isLoss = t.result === 'hit_sl' || (t.result === 'manual_close' && t.pnl < 0);
    const cls = isWin ? 'win' : isLoss ? 'loss' : 'pending';
    html += `<div class="streak-dot ${cls}" title="${t.pair || '?'}: ${formatDateShort(t.timestamp)}"></div>`;
  }
  html += '</div></div>';
  container.innerHTML = html;
}

function renderTrades(trades) {
  const container = document.getElementById('tradesList');
  if (trades.length === 0) {
    container.innerHTML = `<div class="empty-state"><div class="emoji">📭</div><h3>No trades found</h3><p>Tell your coach "I took a trade" to start logging</p></div>`;
    return;
  }

  let html = '';
  for (const t of trades) {
    const isWin = t.result === 'hit_tp';
    const isLoss = t.result === 'hit_sl';
    const isPending = t.result === 'pending';
    const rClass = isWin ? 'win' : isLoss ? 'loss' : 'pending';
    const rLabel = isWin ? '✅ Win' : isLoss ? '❌ Loss' : isPending ? '⏳ Pending' : '⏹ Closed';

    html += `<div class="trade-card">
      <div class="trade-header" onclick="this.parentElement.classList.toggle('open')">
        <div class="trade-header-left">
          <span class="chevron">▶</span>
          <div>
            <div class="trade-pair">${t.pair || 'Unknown'}</div>
            <div class="trade-time">${formatDate(t.timestamp)}</div>
          </div>
        </div>
        <div class="trade-header-right">
          ${t.pnl != null ? `<span class="${t.pnl >= 0 ? 'pnl-positive' : 'pnl-negative'} pnl-badge">${t.pnl >= 0 ? '+' : ''}$${t.pnl.toFixed(2)}</span>` : ''}
          <span class="trade-result ${rClass}">${rLabel}</span>
        </div>
      </div>
      <div class="trade-body">
        <div class="trade-body-inner">
          <div class="trade-detail-grid">
            <div class="detail-card">
              <div class="detail-label">Entry</div>
              <div class="detail-value">${t.entryPrice || '—'}</div>
            </div>
            <div class="detail-card">
              <div class="detail-label">Exit</div>
              <div class="detail-value">${t.exitPrice || '—'}</div>
            </div>
            <div class="detail-card ${isLoss ? 'red' : ''}">
              <div class="detail-label">Stop Loss</div>
              <div class="detail-value">${t.slPrice || '—'}</div>
              ${t.slAmount ? `<div class="detail-amount">$${t.slAmount}</div>` : ''}
            </div>
            <div class="detail-card ${isWin ? 'green' : ''}">
              <div class="detail-label">Take Profit</div>
              <div class="detail-value">${t.tpPrice || '—'}</div>
              ${t.tpAmount ? `<div class="detail-amount">$${t.tpAmount}</div>` : ''}
            </div>
            <div class="detail-card">
              <div class="detail-label">Duration</div>
              <div class="detail-value">${calcDuration(t.timestamp, t.exitTime) || '—'}</div>
            </div>
            <div class="detail-card">
              <div class="detail-label">P&L %</div>
              <div class="detail-value ${t.pnlPercent != null ? (t.pnlPercent >= 0 ? 'pnl-positive' : 'pnl-negative') : ''}">${t.pnlPercent != null ? (t.pnlPercent >= 0 ? '+' : '') + t.pnlPercent.toFixed(2) + '%' : '—'}</div>
            </div>
          </div>

          <div class="trade-section">
            <div class="section-title">📝 Reason for Entry</div>
            <div class="section-content">${t.reason || 'Not recorded'}</div>
          </div>

          ${t.exitNotes ? `<div class="trade-section"><div class="section-title">📌 Exit Notes</div><div class="section-content">${t.exitNotes}</div></div>` : ''}

          <div class="trade-section">
            <div class="section-title">📸 Screenshot</div>
            ${t.screenshot ? `<img src="${t.screenshot}" class="trade-screenshot" onclick="window.open(this.src)">` : '<div class="section-content" style="color:#666">No screenshot saved</div>'}
          </div>
        </div>
      </div>
    </div>`;
  });

  container.innerHTML = html;
}

function filterTrades() {
  const search = document.getElementById('searchInput').value.toLowerCase();
  const resultFilter = document.getElementById('resultFilter').value;
  const dateFrom = document.getElementById('dateFrom').value;
  const dateTo = document.getElementById('dateTo').value;

  const filtered = allTrades.filter(t => {
    if (search && !(t.pair || '').toLowerCase().includes(search)) return false;
    if (resultFilter !== 'all' && t.result !== resultFilter) return false;
    if (dateFrom && t.timestamp < new Date(dateFrom).getTime()) return false;
    if (dateTo && t.timestamp > new Date(dateTo + 'T23:59:59').getTime()) return false;
    return true;
  });

  renderStats(filtered);
  renderStreak(filtered);
  renderTrades(filtered);
}

async function init() {
  allTrades = await TradingDB.getAllTrades();
  filterTrades();

  document.getElementById('searchInput').oninput = filterTrades;
  document.getElementById('resultFilter').onchange = filterTrades;
  document.getElementById('dateFrom').onchange = filterTrades;
  document.getElementById('dateTo').onchange = filterTrades;
}

document.addEventListener('DOMContentLoaded', init);
