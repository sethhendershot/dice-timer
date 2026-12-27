(() => {
  'use strict';

  const CATAN_VALUES = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  const HOT_NUMBERS = new Set([6, 8]);
  const DICE_WAYS = {
    2: [[1, 1]],
    3: [[1, 2]],
    4: [[1, 3], [2, 2]],
    5: [[1, 4], [2, 3]],
    6: [[1, 5], [2, 4], [3, 3]],
    7: [[1, 6], [2, 5], [3, 4]],
    8: [[2, 6], [3, 5], [4, 4]],
    9: [[3, 6], [4, 5]],
    10: [[4, 6], [5, 5]],
    11: [[5, 6]],
    12: [[6, 6]],
  };
  const PIP_LAYOUTS = {
    1: [[50, 50]],
    2: [[28, 28], [72, 72]],
    3: [[28, 28], [50, 50], [72, 72]],
    4: [[28, 28], [72, 28], [28, 72], [72, 72]],
    5: [[28, 28], [72, 28], [50, 50], [28, 72], [72, 72]],
    6: [[28, 24], [72, 24], [28, 50], [72, 50], [28, 76], [72, 76]],
  };

  let players = [];
  let rolls = [];
  let winners = [];
  let games = [];
  let rules = [];
  let constitutionTab = 'active';
  const DEFAULT_POINT_GOAL = 21;

  let currentGameId = null;
  let draftTurnOrder = [];
  let draftPointGoal = DEFAULT_POINT_GOAL;
  let gameClockInterval = null;
  let selectedPastGameId = null;
  let editingPastGameWinnerId = null;
  let editingRollId = null;

  const STARTING_SETTLEMENTS = 2;
  // House rules allow extra pieces, so there are no piece-count limits.
  const MAX_GAME_COUNT = 999;
  const AWARDS = [
    { key: 'longestRoad', field: 'longestRoadPlayerId', label: 'Longest Road', short: 'LR', points: 2 },
    { key: 'largestArmy', field: 'largestArmyPlayerId', label: 'Largest Army', short: 'LA', points: 2 },
    { key: 'coastToCoast', field: 'coastToCoastPlayerId', label: 'Coast to Coast', short: 'C2C', points: 1 },
  ];
  let rollChart = null;

  // --- Timer state ---
  let timerInterval = null;
  let timerRemainingMs = 0;
  let timerRunning = false;

  const $ = (id) => document.getElementById(id);

  // --- API helpers ---

  async function api(url, options = {}) {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json' },
      ...options,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  // --- Toast ---

  let toastTimer = null;
  function showToast(message, type = 'success') {
    const el = $('toast');
    el.textContent = message;
    el.className = `toast ${type}`;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2800);
  }

  // --- Timer ---

  function getTimerDurationMs() {
    const mins = Math.max(0, parseInt($('timerMinutes').value, 10) || 0);
    const secs = Math.max(0, Math.min(59, parseInt($('timerSeconds').value, 10) || 0));
    return (mins * 60 + secs) * 1000;
  }

  function formatTime(ms) {
    const totalSec = Math.max(0, Math.ceil(ms / 1000));
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function updateTimerDisplay() {
    const display = $('timerDisplay');
    display.textContent = formatTime(timerRemainingMs);
    display.classList.remove('warning', 'expired');
    if (timerRemainingMs <= 0 && !timerRunning) {
      display.classList.add('expired');
    } else if (timerRemainingMs <= 10000) {
      display.classList.add('warning');
    }
  }

  function setTimerStatus(text) {
    const el = $('timerStatus');
    el.textContent = text;
    el.classList.toggle('running', text === 'Running');
  }

  function setTimerExpired(expired) {
    const panel = $('timerPanel');
    const overlay = $('timerExpiredOverlay');
    panel.classList.toggle('expired', expired);
    overlay.setAttribute('aria-hidden', expired ? 'false' : 'true');
  }

  // --- Timer-done sound ---

  const TIMER_SOUND_DEFAULT = '/sounds/timer-done.wav';
  let timerSound = null;
  let timerSoundUnlocked = false;

  function getTimerSound() {
    if (!timerSound) {
      timerSound = new Audio(TIMER_SOUND_DEFAULT);
      timerSound.preload = 'auto';
    }
    return timerSound;
  }

  function unlockTimerSound() {
    if (timerSoundUnlocked) return;
    timerSoundUnlocked = true;
    const audio = getTimerSound();
    audio.muted = true;
    const p = audio.play();
    const done = () => { audio.pause(); audio.currentTime = 0; audio.muted = false; };
    if (p && typeof p.then === 'function') {
      p.then(done).catch(() => { audio.muted = false; timerSoundUnlocked = false; });
    } else {
      done();
    }
  }

  function playTimerSound() {
    try {
      const audio = getTimerSound();
      audio.muted = false;
      audio.currentTime = 0;
      const p = audio.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch (err) {
      // Audio unavailable; the visual alert still shows.
    }
  }

  function stopTimerInterval() {
    if (timerInterval) {
      clearInterval(timerInterval);
      timerInterval = null;
    }
    timerRunning = false;
  }

  function playTimer() {
    if (timerRunning) return;
    if (timerRemainingMs <= 0) {
      timerRemainingMs = getTimerDurationMs();
    }
    setTimerExpired(false);
    timerRunning = true;
    setTimerStatus('Running');
    updateTimerDisplay();
    timerInterval = setInterval(() => {
      timerRemainingMs -= 100;
      if (timerRemainingMs <= 0) {
        timerRemainingMs = 0;
        stopTimerInterval();
        setTimerExpired(true);
        playTimerSound();
        setTimerStatus("Time's up!");
        updateTimerDisplay();
      } else {
        updateTimerDisplay();
      }
    }, 100);
  }

  function pauseTimer() {
    stopTimerInterval();
    setTimerStatus('Paused');
  }

  function resetTimer() {
    stopTimerInterval();
    setTimerExpired(false);
    timerRemainingMs = getTimerDurationMs();
    setTimerStatus('Ready');
    updateTimerDisplay();
  }

  // --- Data loading ---

  async function loadPlayers() {
    const data = await api('/api/players');
    players = data.players;
    renderPlayers();
    populatePlayerSelects();
    renderTurnOrder();
  }

  async function loadRolls() {
    const data = await api('/api/rolls');
    rolls = data.rolls;
    renderScoreboard();
    renderPlayerBreakdown();
    renderGameRollHistory();
    renderChartGameOptions();
    updateChart();
  }

  async function loadWinners() {
    const data = await api('/api/winners');
    winners = data.winners;
    renderWinnerHistory();
    renderChartGameOptions();
  }

  // --- Constitution / House Rules ---

  async function loadRules() {
    const data = await api('/api/rules');
    rules = Array.isArray(data.rules) ? data.rules : [];
    updateConstitutionBadge();
    renderConstitution();
  }

  function isRuleEligible(rule) {
    return Date.now() >= Date.parse(rule.eligibleAt);
  }

  function formatShortDate(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function formatTimeRemaining(eligibleAt) {
    const ms = Date.parse(eligibleAt) - Date.now();
    if (ms <= 0) return 'Ready now';
    const totalMinutes = Math.ceil(ms / 60000);
    const days = Math.floor(totalMinutes / 1440);
    const hours = Math.floor((totalMinutes % 1440) / 60);
    const mins = totalMinutes % 60;
    if (days > 0) return `${days}d ${hours}h`;
    if (hours > 0) return `${hours}h ${mins}m`;
    return `${mins}m`;
  }

  function summarizeRuleVotes(rule) {
    const votesObj = rule.votes && typeof rule.votes === 'object' ? rule.votes : {};
    const yesNames = [];
    const noNames = [];
    Object.values(votesObj).forEach((entry) => {
      if (!entry) return;
      if (entry.vote === 'yes') yesNames.push(entry.playerName || 'Player');
      else if (entry.vote === 'no') noNames.push(entry.playerName || 'Player');
    });
    const pendingCount = players.filter((p) => !votesObj[p.id]).length;
    return { yes: yesNames.length, no: noNames.length, yesNames, noNames, pendingCount };
  }

  function formatVoteSummaryHtml(rule, showPending) {
    const s = summarizeRuleVotes(rule);
    const parts = [
      `<span class="vote-tally-yes">${s.yes} Yes</span>`,
      `<span class="vote-tally-no">${s.no} No</span>`,
    ];
    if (showPending && players.length > 0) {
      parts.push(`<span class="vote-tally-pending">${s.pendingCount} Pending</span>`);
    }
    const detailParts = [];
    if (s.yesNames.length) detailParts.push(`Yes: ${escapeHtml(s.yesNames.join(', '))}`);
    if (s.noNames.length) detailParts.push(`No: ${escapeHtml(s.noNames.join(', '))}`);
    const details = detailParts.length
      ? `<span class="vote-tally-names">(${detailParts.join(' · ')})</span>`
      : '';
    return `<span class="vote-tally">${parts.join(' · ')} ${details}</span>`;
  }

  function updateConstitutionBadge() {
    const badge = $('constitutionBadge');
    if (!badge) return;
    const readyCount = rules.filter((r) => r.status === 'proposed' && isRuleEligible(r)).length;
    badge.textContent = String(readyCount);
    badge.hidden = readyCount === 0;
  }

  function setConstitutionTab(tab) {
    constitutionTab = tab;
    const tabs = [
      { key: 'active', btn: 'constitutionTabActive', panel: 'constitutionActivePanel' },
      { key: 'proposed', btn: 'constitutionTabProposed', panel: 'constitutionProposedPanel' },
      { key: 'archive', btn: 'constitutionTabArchive', panel: 'constitutionArchivePanel' },
    ];
    tabs.forEach(({ key, btn, panel }) => {
      const isSelected = key === tab;
      const btnEl = $(btn);
      const panelEl = $(panel);
      if (btnEl) {
        btnEl.classList.toggle('active', isSelected);
        btnEl.setAttribute('aria-selected', isSelected ? 'true' : 'false');
      }
      if (panelEl) panelEl.hidden = !isSelected;
    });
  }

  function openConstitutionModal() {
    setConstitutionTab(constitutionTab);
    renderConstitution();
    $('constitutionModal').hidden = false;
  }

  function closeConstitutionModal() {
    $('constitutionModal').hidden = true;
  }

  function renderConstitution() {
    const activeListEl = $('activeRulesList');
    const proposedListEl = $('proposedRulesList');
    const archiveListEl = $('archiveRulesList');
    if (!activeListEl || !proposedListEl || !archiveListEl) return;

    const active = rules
      .filter((r) => r.status === 'approved')
      .sort((a, b) => (a.articleNumber || 0) - (b.articleNumber || 0));
    const proposed = rules
      .filter((r) => r.status === 'proposed')
      .sort((a, b) => Date.parse(b.proposedAt) - Date.parse(a.proposedAt));
    const archived = rules
      .filter((r) => r.status === 'rejected' || r.status === 'repealed')
      .sort((a, b) => Date.parse(b.repealedAt || b.decidedAt || b.proposedAt) - Date.parse(a.repealedAt || a.decidedAt || a.proposedAt));

    $('countActiveRules').textContent = String(active.length);
    $('countProposedRules').textContent = String(proposed.length);
    $('countArchiveRules').textContent = String(archived.length);

    // 1. Active Constitution
    if (active.length === 0) {
      activeListEl.innerHTML = '<p class="empty-state constitution-empty">No approved articles yet. Propose a rule in the Proposed tab to get started.</p>';
    } else {
      activeListEl.innerHTML = active.map((rule) => {
        const proposerText = rule.proposedByName ? `Proposed by ${escapeHtml(rule.proposedByName)}` : 'House proposal';
        return `
          <article class="rule-card rule-card-active">
            <div class="rule-card-head">
              <div class="rule-card-title-row">
                <span class="article-badge">Article ${rule.articleNumber}</span>
                <h3 class="rule-title">${escapeHtml(rule.title)}</h3>
              </div>
              <button type="button" class="btn btn-sm btn-danger-ghost" data-rule-action="repeal" data-rule-id="${escapeAttr(rule.id)}">Repeal</button>
            </div>
            <p class="rule-body">${escapeHtml(rule.body)}</p>
            <div class="rule-meta">
              <span>${proposerText}</span>
              <span>Approved ${formatShortDate(rule.decidedAt)}</span>
              ${formatVoteSummaryHtml(rule, false)}
            </div>
          </article>
        `;
      }).join('');
    }

    // 2. Proposed Rules
    if (proposed.length === 0) {
      proposedListEl.innerHTML = '<p class="empty-state constitution-empty">No pending rule proposals. Use the form above to propose a house rule.</p>';
    } else {
      proposedListEl.innerHTML = proposed.map((rule) => {
        const eligible = isRuleEligible(rule);
        const statusPill = eligible
          ? '<span class="rule-status-pill rule-status-ready">Ready for decision</span>'
          : `<span class="rule-status-pill rule-status-locked">Unlocks in ${escapeHtml(formatTimeRemaining(rule.eligibleAt))} · ${formatShortDate(rule.eligibleAt)}</span>`;
        const proposerText = rule.proposedByName ? `Proposed by ${escapeHtml(rule.proposedByName)}` : 'House proposal';
        const waitText = rule.waitingDays === 0 ? 'No wait' : `${rule.waitingDays}-day wait`;
        const votesObj = rule.votes && typeof rule.votes === 'object' ? rule.votes : {};

        const playerRows = players.map((p) => {
          const current = votesObj[p.id]?.vote || null;
          return `
            <div class="vote-player-chip">
              <span class="vote-player-name">${escapeHtml(p.name)}</span>
              <div class="vote-btn-group">
                <button type="button" class="vote-btn vote-yes${current === 'yes' ? ' active' : ''}" data-rule-vote="yes" data-rule-id="${escapeAttr(rule.id)}" data-player-id="${escapeAttr(p.id)}" aria-pressed="${current === 'yes' ? 'true' : 'false'}">Yes</button>
                <button type="button" class="vote-btn vote-no${current === 'no' ? ' active' : ''}" data-rule-vote="no" data-rule-id="${escapeAttr(rule.id)}" data-player-id="${escapeAttr(p.id)}" aria-pressed="${current === 'no' ? 'true' : 'false'}">No</button>
              </div>
            </div>
          `;
        }).join('');

        const formerVoterChips = Object.entries(votesObj)
          .filter(([pid]) => !players.some((p) => p.id === pid))
          .map(([, v]) => `
            <div class="vote-player-chip vote-player-former">
              <span class="vote-player-name">${escapeHtml(v.playerName || 'Former player')}</span>
              <span class="vote-former-tag vote-former-${v.vote === 'yes' ? 'yes' : 'no'}">${v.vote === 'yes' ? 'Yes' : 'No'}</span>
            </div>
          `).join('');

        const approveAttr = eligible
          ? ''
          : ` disabled title="Available once the waiting period passes (${formatShortDate(rule.eligibleAt)})"`;

        return `
          <article class="rule-card rule-card-proposed">
            <div class="rule-card-head">
              <div class="rule-card-title-row">
                <h3 class="rule-title">${escapeHtml(rule.title)}</h3>
              </div>
              ${statusPill}
            </div>
            <p class="rule-body">${escapeHtml(rule.body)}</p>
            <div class="rule-meta">
              <span>${proposerText}</span>
              <span>Proposed ${formatShortDate(rule.proposedAt)}</span>
              <span>${waitText}</span>
            </div>
            <div class="rule-votes-section">
              <div class="rule-votes-header">
                <span class="rule-votes-label">Votes</span>
                ${formatVoteSummaryHtml(rule, true)}
              </div>
              ${players.length === 0 && !formerVoterChips
                ? '<p class="rule-votes-empty">Add players in Players to record votes.</p>'
                : `<div class="vote-grid">${playerRows}${formerVoterChips}</div>`}
            </div>
            <div class="rule-card-actions">
              <button type="button" class="btn btn-sm btn-success" data-rule-action="approve" data-rule-id="${escapeAttr(rule.id)}"${approveAttr}>Approve</button>
              <button type="button" class="btn btn-sm" data-rule-action="reject" data-rule-id="${escapeAttr(rule.id)}">Reject</button>
              <button type="button" class="btn btn-sm btn-danger-ghost rule-delete-btn" data-rule-action="delete" data-rule-id="${escapeAttr(rule.id)}">Delete</button>
            </div>
          </article>
        `;
      }).join('');
    }

    // 3. Archive
    if (archived.length === 0) {
      archiveListEl.innerHTML = '<p class="empty-state constitution-empty">No rejected or repealed rules.</p>';
    } else {
      archiveListEl.innerHTML = archived.map((rule) => {
        const isRepealed = rule.status === 'repealed';
        const statusBadge = isRepealed
          ? '<span class="rule-status-pill rule-status-repealed">Repealed</span>'
          : '<span class="rule-status-pill rule-status-rejected">Rejected</span>';
        const articleHtml = typeof rule.articleNumber === 'number'
          ? `<span class="article-badge article-badge-muted">Article ${rule.articleNumber}</span>`
          : '';
        const dateText = isRepealed
          ? `Repealed ${formatShortDate(rule.repealedAt)}`
          : `Rejected ${formatShortDate(rule.decidedAt)}`;
        const proposerText = rule.proposedByName ? `Proposed by ${escapeHtml(rule.proposedByName)}` : 'House proposal';
        return `
          <article class="rule-card rule-card-archive">
            <div class="rule-card-head">
              <div class="rule-card-title-row">
                ${articleHtml}
                <h3 class="rule-title">${escapeHtml(rule.title)}</h3>
              </div>
              ${statusBadge}
            </div>
            <p class="rule-body">${escapeHtml(rule.body)}</p>
            <div class="rule-meta">
              <span>${proposerText}</span>
              <span>${dateText}</span>
              ${formatVoteSummaryHtml(rule, false)}
            </div>
          </article>
        `;
      }).join('');
    }
  }

  async function handleProposeRule(e) {
    e.preventDefault();
    const title = $('ruleTitle').value.trim();
    const body = $('ruleBody').value.trim();
    const proposedById = $('ruleProposer').value || null;
    const waitingDaysRaw = $('ruleWaitingDays').value;
    const waitingDays = waitingDaysRaw === '' ? 7 : Number(waitingDaysRaw);

    if (!title || !body) {
      showToast('Enter both a title and rule wording', 'error');
      return;
    }
    try {
      await api('/api/rules', {
        method: 'POST',
        body: JSON.stringify({ title, body, proposedById, waitingDays }),
      });
      $('ruleTitle').value = '';
      $('ruleBody').value = '';
      $('ruleWaitingDays').value = '7';
      await loadRules();
      showToast('Rule proposed');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function handleConstitutionClick(e) {
    const voteBtn = e.target.closest('[data-rule-vote]');
    if (voteBtn) {
      const ruleId = voteBtn.dataset.ruleId;
      const playerId = voteBtn.dataset.playerId;
      const vote = voteBtn.dataset.ruleVote;
      try {
        await api(`/api/rules/${encodeURIComponent(ruleId)}/vote`, {
          method: 'PUT',
          body: JSON.stringify({ playerId, vote }),
        });
        await loadRules();
      } catch (err) {
        showToast(err.message, 'error');
      }
      return;
    }

    const actionBtn = e.target.closest('[data-rule-action]');
    if (!actionBtn || actionBtn.disabled) return;
    const action = actionBtn.dataset.ruleAction;
    const ruleId = actionBtn.dataset.ruleId;
    const rule = rules.find((r) => r.id === ruleId);
    if (!rule) return;

    try {
      if (action === 'approve') {
        const updated = await api(`/api/rules/${encodeURIComponent(ruleId)}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'approved' }),
        });
        await loadRules();
        showToast(`Approved as Article ${updated.articleNumber}`);
      } else if (action === 'reject') {
        await api(`/api/rules/${encodeURIComponent(ruleId)}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'rejected' }),
        });
        await loadRules();
        showToast('Proposal rejected');
      } else if (action === 'repeal') {
        if (!confirm(`Repeal Article ${rule.articleNumber}: "${rule.title}"?`)) return;
        await api(`/api/rules/${encodeURIComponent(ruleId)}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'repealed' }),
        });
        await loadRules();
        showToast(`Article ${rule.articleNumber} repealed`);
      } else if (action === 'delete') {
        if (!confirm(`Delete proposal "${rule.title}"?`)) return;
        await api(`/api/rules/${encodeURIComponent(ruleId)}`, {
          method: 'DELETE',
        });
        await loadRules();
        showToast('Proposal deleted');
      }
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function loadGames() {
    const data = await api('/api/games');
    games = data.games;
    currentGameId = data.currentGameId;
    if (!currentGameId) {
      const latest = getSortedGames().find((game) => Array.isArray(game.playerOrder) && game.playerOrder.length);
      draftTurnOrder = latest ? [...latest.playerOrder] : [];
      const latestGoal = getSortedGames().find((game) => Number.isInteger(Number(game.pointGoal)));
      draftPointGoal = latestGoal ? pointGoalOf(latestGoal) : DEFAULT_POINT_GOAL;
    }
    renderGameInfo(data);
    updateHeaderStatus();
    renderTurnOrder();
    renderChartGameOptions();
    renderScoreboard();
    renderPlayerBreakdown();
    renderGameRollHistory();
    updateChart();
  }

  // --- Rendering ---

  function renderPlayers() {
    const list = $('playerList');
    if (players.length === 0) {
      list.innerHTML = '<li class="empty-state">No players yet — add one below</li>';
      return;
    }
    list.innerHTML = players.map((p) => `
      <li>
        <span>${escapeHtml(p.name)}</span>
        <button class="delete-btn" data-id="${p.id}" title="Remove player">&times;</button>
      </li>
    `).join('');

    list.querySelectorAll('.delete-btn').forEach((btn) => {
      btn.addEventListener('click', () => deletePlayer(btn.dataset.id));
    });
  }

  function populatePlayerSelects() {
    const options = players.map((p) =>
      `<option value="${p.id}" data-name="${escapeAttr(p.name)}">${escapeHtml(p.name)}</option>`
    ).join('');

    $('rollPlayer').innerHTML = `<option value="">Select player…</option>${options}`;
    $('winnerPlayer').innerHTML = `<option value="">Select winner…</option>${options}`;
    const calledBy = $('rollCalledBy').value;
    $('rollCalledBy').innerHTML = `<option value="">Select who called it…</option>${options}`;
    if (players.some((p) => p.id === calledBy)) $('rollCalledBy').value = calledBy;
    const ruleProposerEl = $('ruleProposer');
    if (ruleProposerEl) {
      const prevProposer = ruleProposerEl.value;
      ruleProposerEl.innerHTML = `<option value="">Select player (optional)…</option>${options}`;
      if (players.some((p) => p.id === prevProposer)) ruleProposerEl.value = prevProposer;
    }
    renderConstitution();
  }

  function syncCalledByField(checkboxId, fieldId, selectId) {
    const checked = $(checkboxId).checked;
    $(fieldId).hidden = !checked;
    $(selectId).required = checked;
    if (!checked) $(selectId).value = '';
  }

  function chartScopeValue() {
    return $('chartScope')?.value || 'game';
  }

  function getChartScope() {
    const value = chartScopeValue();
    if (value === 'all' || value === 'game') return value;
    return 'past';
  }

  function getScopedRolls() {
    const scope = getChartScope();
    if (scope === 'all') return rolls;
    if (scope === 'past') {
      return rolls.filter((r) => r.gameId === chartScopeValue());
    }
    if (!currentGameId) return [];
    return rolls.filter((r) => r.gameId === currentGameId);
  }

  function getEditingTurnOrder() {
    if (currentGameId) {
      const game = games.find((g) => g.id === currentGameId);
      return [...(game?.playerOrder || [])];
    }
    return [...draftTurnOrder];
  }

  function getActiveTurnOrder() {
    if (!currentGameId) return [];
    return getEditingTurnOrder().filter((id) => players.some((player) => player.id === id));
  }

  function getRollsForGame(gameId) {
    return rolls
      .filter((r) => r.gameId === gameId)
      .sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
  }

  function getGameRolls() {
    if (!currentGameId) return [];
    return getRollsForGame(currentGameId);
  }

  function getWinnerForGame(gameId) {
    return winners.find((w) => w.gameId === gameId) || null;
  }

  function getSortedGames() {
    return [...games].sort((a, b) => new Date(b.startedAt) - new Date(a.startedAt));
  }

  function rollValueClass(value) {
    if (value === 7) return 'seven';
    if (HOT_NUMBERS.has(value)) return 'hot';
    return '';
  }

  function buildPlayerRollBreakdown(gameRolls) {
    const byPlayer = new Map();
    gameRolls.forEach((r) => {
      if (!byPlayer.has(r.playerId)) {
        byPlayer.set(r.playerId, {
          playerId: r.playerId,
          playerName: r.playerName,
          counts: buildRollCounts([]),
          total: 0,
        });
      }
      const entry = byPlayer.get(r.playerId);
      entry.counts[r.value]++;
      entry.total++;
    });
    return Array.from(byPlayer.values()).sort((a, b) => b.total - a.total);
  }

  // --- Builds, points and awards ---

  function buildCount(roll, field) {
    const count = Number(roll[field]);
    return Number.isInteger(count) && count > 0 ? count : 0;
  }

  function getGamePlayers(game, gameRolls) {
    const ids = [...(game?.playerOrder || [])];
    gameRolls.forEach((r) => {
      if (r.playerId && !ids.includes(r.playerId)) ids.push(r.playerId);
    });
    return ids.map((id) => {
      const player = players.find((p) => p.id === id);
      const roll = gameRolls.find((r) => r.playerId === id);
      return { id, name: player ? player.name : (roll ? roll.playerName : 'Unknown player') };
    });
  }

  // Game-level counts entered on Player Standings: game.builds[playerId] = { settlements, cities, victoryPoints }.
  function gameCount(game, playerId, field) {
    const entry = game && game.builds && game.builds[playerId];
    const count = entry ? Number(entry[field]) : 0;
    return Number.isInteger(count) && count > 0 ? count : 0;
  }

  function buildStandings(game) {
    const gameRolls = getRollsForGame(game.id);
    return getGamePlayers(game, gameRolls).map((player) => {
      // Older games stored builds on rolls; those still count, plus the game-level counts.
      let settlementsBuilt = 0;
      let citiesBuilt = 0;
      let cityWithoutSettlement = false;
      gameRolls.filter((r) => r.playerId === player.id).forEach((r) => {
        settlementsBuilt += buildCount(r, 'settlementsBuilt');
        citiesBuilt += buildCount(r, 'citiesBuilt');
        if (STARTING_SETTLEMENTS + settlementsBuilt - citiesBuilt < 0) cityWithoutSettlement = true;
      });
      const extraSettlements = gameCount(game, player.id, 'settlements');
      const extraCities = gameCount(game, player.id, 'cities');
      const victoryPoints = gameCount(game, player.id, 'victoryPoints');
      settlementsBuilt += extraSettlements;
      citiesBuilt += extraCities;
      const settlements = STARTING_SETTLEMENTS + settlementsBuilt - citiesBuilt;
      if (settlements < 0) cityWithoutSettlement = true;
      const cities = citiesBuilt;
      const awards = AWARDS.filter((award) => game[award.field] === player.id);
      const buildPoints = STARTING_SETTLEMENTS + settlementsBuilt + citiesBuilt;
      const awardPoints = awards.reduce((sum, award) => sum + award.points, 0);
      const points = buildPoints + awardPoints + victoryPoints;

      const warnings = [];
      if (cityWithoutSettlement) warnings.push('a city was built with no settlement to upgrade');

      return {
        ...player, settlements, cities, victoryPoints, points, awards, warnings,
        gameCounts: { settlements: extraSettlements, cities: extraCities, victoryPoints },
      };
    });
  }

  function renderStandingsTable(game, { editable = false } = {}) {
    const standings = buildStandings(game);
    if (standings.length === 0) {
      return '<p class="empty-state">Add players to the turn order to track points</p>';
    }
    const goal = pointGoalOf(game);
    const awardCell = (award, p) => {
      const holds = game[award.field] === p.id;
      if (!editable) {
        return `<td class="pb-award">${holds ? `<span class="award-badge" title="${award.label}">${award.short}</span>` : ''}</td>`;
      }
      return `<td class="pb-award">
        <button type="button" class="award-toggle${holds ? ' active' : ''}" data-field="${award.field}" data-player="${escapeAttr(p.id)}"
          aria-pressed="${holds}" title="${holds ? `Remove ${award.label} from ${escapeAttr(p.name)}` : `Give ${award.label} to ${escapeAttr(p.name)}`}">${award.short}</button>
      </td>`;
    };
    const countCell = (p, field, value, label) => {
      if (!editable) return `<td class="pb-count has-roll">${value}</td>`;
      const name = escapeAttr(p.name);
      return `<td class="pb-count has-roll">
        <span class="stepper">
          <button type="button" class="step-btn" data-field="${field}" data-player="${escapeAttr(p.id)}" data-step="-1"
            ${p.gameCounts[field] > 0 ? '' : 'disabled'} aria-label="One fewer ${label} for ${name}">&minus;</button>
          <span class="step-value">${value}</span>
          <button type="button" class="step-btn" data-field="${field}" data-player="${escapeAttr(p.id)}" data-step="1"
            aria-label="One more ${label} for ${name}">+</button>
        </span>
      </td>`;
    };
    const warnings = standings.filter((p) => p.warnings.length);
    const turnRoll = editable ? getCurrentTurnRoll() : null;
    const turnPlayerId = turnRoll ? turnRoll.playerId : null;
    return `
      <div class="player-breakdown-table-wrap">
        <table class="player-breakdown-table standings-table">
          <thead>
            <tr>
              <th>Player</th>
              <th title="Settlements, cities, victory point cards, and awards">Points</th>
              <th title="Settlements on the board">Settl.</th>
              <th>Cities</th>
              <th title="Victory point cards">VP</th>
              ${AWARDS.map((award) => `<th title="${award.label} (+${award.points})">${award.label}</th>`).join('')}
            </tr>
          </thead>
          <tbody>
            ${standings.map((p) => `
              <tr${p.id === turnPlayerId ? ' class="current-turn-row" title="Current turn"' : ''}>
                <td class="pb-player">${escapeHtml(p.name)}${p.warnings.length ? ' <span class="standings-warn-icon" title="Check builds">&#9888;</span>' : ''}</td>
                <td class="pb-total pb-points${p.points >= goal ? ' reached' : ''}">${p.points}</td>
                ${countCell(p, 'settlements', p.settlements, 'settlement')}
                ${countCell(p, 'cities', p.cities, 'city')}
                ${countCell(p, 'victoryPoints', p.victoryPoints, 'victory point')}
                ${AWARDS.map((award) => awardCell(award, p)).join('')}
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
      ${warnings.length ? `<ul class="standings-warnings">${warnings.map((p) =>
        `<li>&#9888; ${escapeHtml(p.name)}: ${p.warnings.map(escapeHtml).join('; ')}</li>`).join('')}</ul>` : ''}
    `;
  }

  // The current turn belongs to whoever's roll was recorded last in the active game:
  // they are the one entering builds, knights and so on.
  function getCurrentTurnRoll() {
    const gameRolls = getGameRolls();
    return gameRolls.length ? gameRolls[gameRolls.length - 1] : null;
  }

  function renderCurrentTurn() {
    const box = $('currentTurn');
    const nameEl = $('currentTurnName');
    const roll = currentGameId ? getCurrentTurnRoll() : null;
    box.classList.toggle('is-active', Boolean(roll));
    if (!currentGameId) {
      nameEl.textContent = 'No active game';
      box.title = 'Start a game to track turns';
      return;
    }
    if (!roll) {
      nameEl.textContent = 'No rolls yet';
      box.title = 'Record the first roll of this game';
      return;
    }
    const player = players.find((p) => p.id === roll.playerId);
    const name = player ? player.name : roll.playerName;
    nameEl.textContent = name;
    box.title = `${name} rolled ${roll.value} at ${formatRollTime(roll.timestamp)}`;
  }

  function renderPlayerStandings() {
    renderCurrentTurn();
    const el = $('playerStandings');
    const game = currentGame();
    if (!currentGameId || !game) {
      el.innerHTML = '<p class="empty-state">Start a game to track points</p>';
      return;
    }
    el.innerHTML = renderStandingsTable(game, { editable: true });
    el.querySelectorAll('.award-toggle').forEach((btn) => {
      btn.addEventListener('click', () => {
        toggleAward(game.id, btn.dataset.field, btn.dataset.player).catch((err) => showToast(err.message, 'error'));
      });
    });
    el.querySelectorAll('.step-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        adjustGameCount(game.id, btn.dataset.player, btn.dataset.field, Number(btn.dataset.step))
          .catch((err) => showToast(err.message, 'error'));
      });
    });
  }

  async function adjustGameCount(gameId, playerId, field, step) {
    const game = games.find((g) => g.id === gameId);
    if (!game) return;
    const current = gameCount(game, playerId, field);
    const next = Math.min(MAX_GAME_COUNT, Math.max(0, current + step));
    if (next === current) return;
    const updated = await api(`/api/games/${gameId}/builds`, {
      method: 'PATCH',
      body: JSON.stringify({ playerId, [field]: next }),
    });
    const index = games.findIndex((g) => g.id === gameId);
    if (index !== -1) games[index] = updated;
    renderPlayerStandings();
    if (!$('pastGamesModal').hidden && selectedPastGameId === gameId) {
      renderPastGameDetail(gameId);
    }
  }

  async function toggleAward(gameId, field, playerId) {
    const game = games.find((g) => g.id === gameId);
    if (!game) return;
    const nextHolder = game[field] === playerId ? null : playerId;
    const updated = await api(`/api/games/${gameId}/awards`, {
      method: 'PATCH',
      body: JSON.stringify({ [field]: nextHolder }),
    });
    const index = games.findIndex((g) => g.id === gameId);
    if (index !== -1) games[index] = updated;
    renderPlayerStandings();
    if (!$('pastGamesModal').hidden && selectedPastGameId === gameId) {
      renderPastGameDetail(gameId);
    }
    const award = AWARDS.find((a) => a.field === field);
    const holder = nextHolder ? getGamePlayers(updated, getRollsForGame(gameId)).find((p) => p.id === nextHolder) : null;
    showToast(holder ? `${award.label}: ${holder.name}` : `${award.label} cleared`);
  }

  function renderPlayerBreakdown() {
    renderPlayerStandings();
    const el = $('playerBreakdown');
    const gameRolls = getGameRolls();

    if (!currentGameId) {
      el.innerHTML = '<p class="empty-state">Start a game to see player breakdown</p>';
      return;
    }

    const breakdown = buildPlayerRollBreakdown(gameRolls);
    if (breakdown.length === 0) {
      el.innerHTML = '<p class="empty-state">No rolls recorded yet</p>';
      return;
    }

    el.innerHTML = `
      <div class="player-breakdown-table-wrap">
        <table class="player-breakdown-table">
          <thead>
            <tr>
              <th>Player</th>
              ${CATAN_VALUES.map((v) => `<th class="pb-num ${rollValueClass(v)}">${v}</th>`).join('')}
              <th>Total</th>
            </tr>
          </thead>
          <tbody>
            ${breakdown.map((p) => `
              <tr>
                <td class="pb-player">${escapeHtml(p.playerName)}</td>
                ${CATAN_VALUES.map((v) => {
                  const count = p.counts[v];
                  return `<td class="pb-count${count ? ' has-roll' : ''}">${count || 0}</td>`;
                }).join('')}
                <td class="pb-total">${p.total}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderScoreboard() {
    const el = $('scoreboard');
    const gameRolls = getGameRolls();
    const counts = buildRollCounts(gameRolls);

    if (!currentGameId) {
      el.innerHTML = '<p class="empty-state">Start a game to track rolls</p>';
      return;
    }

    el.innerHTML = CATAN_VALUES.map((v) => `
      <div class="scoreboard-cell ${rollValueClass(v)}">
        <span class="scoreboard-num">${v}</span>
        <span class="scoreboard-count">${counts[v]}</span>
      </div>
    `).join('');
  }

  function renderGameRollHistory() {
    renderGameRollHistoryInto($('gameRollHistory'), $('gameRollCount'));
    if (!$('gameRollsModal').hidden) {
      renderGameRollHistoryInto($('gameRollsModalBody'), $('gameRollsModalCount'));
    }
  }

  function openGameRollsModal() {
    $('gameRollsModal').hidden = false;
    document.body.style.overflow = 'hidden';
    renderGameRollHistory();
  }

  function closeGameRollsModal() {
    $('gameRollsModal').hidden = true;
    releaseModalScroll();
  }

  function renderGameRollHistoryInto(tbody, countEl) {
    const gameRolls = getGameRolls();

    if (!currentGameId) {
      countEl.textContent = 'No active game';
      tbody.innerHTML = '<tr class="empty-row"><td colspan="6">Start a game to begin recording rolls</td></tr>';
      return;
    }

    countEl.textContent = `${gameRolls.length} roll${gameRolls.length === 1 ? '' : 's'}`;

    if (gameRolls.length === 0) {
      tbody.innerHTML = '<tr class="empty-row"><td colspan="6">No rolls recorded for this game yet</td></tr>';
      return;
    }

    tbody.innerHTML = renderRollRows(gameRolls);
    bindRollDeleteButtons(tbody);
  }

  // gameRolls arrive oldest-first; number them in that order, then show newest first.
  function renderRollRows(gameRolls, compact = false) {
    return gameRolls.map((r, index) => ({ r, num: index + 1 })).reverse().map(({ r, num }) => `
      <tr>
        <td class="roll-num">${num}</td>
        <td class="roll-value ${rollValueClass(r.value)}">${r.value}</td>
        <td class="roll-player">${escapeHtml(r.playerName)}${r.knightPlayed === true ? ' <span class="knight-badge" title="Knight played" aria-label="Knight played">&#9822;</span>' : ''}${r.calledIt === true && r.calledByName ? ` <span class="called-badge" title="Called by ${escapeAttr(r.calledByName)}">&#127919; ${escapeHtml(r.calledByName)}</span>` : ''}</td>
        ${compact ? '' : `<td class="roll-date">${formatRollDate(r.timestamp)}</td>`}
        <td class="roll-time">${formatRollTime(r.timestamp)}</td>
        <td class="roll-actions">
          <button type="button" class="edit-roll-btn" data-id="${r.id}" title="Edit roll" aria-label="Edit roll of ${r.value} by ${escapeAttr(r.playerName)}">&#9998;</button>
          <button type="button" class="delete-roll-btn" data-id="${r.id}" aria-label="Delete roll of ${r.value} by ${escapeAttr(r.playerName)}">&times;</button>
        </td>
      </tr>
    `).join('');
  }

  function bindRollDeleteButtons(root) {
    root.querySelectorAll('.delete-roll-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        deleteRoll(btn.dataset.id).catch((err) => showToast(err.message, 'error'));
      });
    });
    root.querySelectorAll('.edit-roll-btn').forEach((btn) => {
      btn.addEventListener('click', () => openEditRollModal(btn.dataset.id));
    });
  }

  function renderPastGamesList() {
    const list = $('pastGamesList');
    const sorted = getSortedGames();

    if (sorted.length === 0) {
      list.innerHTML = '<li class="empty-state">No games recorded yet</li>';
      return;
    }

    list.innerHTML = sorted.map((game) => {
      const gameRolls = getRollsForGame(game.id);
      const winner = getWinnerForGame(game.id);
      const isActive = !game.endedAt && game.id === currentGameId;
      const isSelected = game.id === selectedPastGameId;

      return `
        <li>
          <button type="button" class="past-game-item${isSelected ? ' active' : ''}" data-id="${game.id}">
            <div class="game-date">${formatRollDate(game.startedAt)}</div>
            <div class="game-meta">${gameRolls.length} roll${gameRolls.length === 1 ? '' : 's'}${winner ? ` · ${escapeHtml(winner.playerName)} won` : ''}${renderBiasBadge(game)}</div>
            <span class="game-status ${isActive ? 'active' : 'completed'}">${isActive ? 'Active' : 'Completed'}</span>
          </button>
        </li>
      `;
    }).join('');

    list.querySelectorAll('.past-game-item').forEach((btn) => {
      btn.addEventListener('click', () => selectPastGame(btn.dataset.id));
    });
  }

  function renderPastGameWinnerSection(game, winner) {
    const isEditing = !winner || editingPastGameWinnerId === game.id;
    if (!isEditing) {
      return `
        <div class="past-game-winner-row">
          <div class="past-game-winner"><span class="trophy">&#9733;</span> Winner: <strong>${escapeHtml(winner.playerName)}</strong>${winner.winnerHadKnight === true ? ' <span class="knight-badge" title="Winner had played a knight">&#9822; Knight</span>' : ''}</div>
          <button type="button" class="btn btn-sm past-game-winner-change" id="changePastGameWinner">Change</button>
        </div>
      `;
    }

    const hasMissingPlayer = winner && !players.some((p) => p.id === winner.playerId);
    const options = [
      '<option value="">Select winner&hellip;</option>',
      ...(hasMissingPlayer
        ? [`<option value="${escapeHtml(winner.playerId)}" selected>${escapeHtml(winner.playerName)}</option>`]
        : []),
      ...players.map(
        (p) => `<option value="${escapeHtml(p.id)}"${winner && winner.playerId === p.id ? ' selected' : ''}>${escapeHtml(p.name)}</option>`
      ),
    ].join('');

    return `
      <div class="past-game-winner-editor">
        ${winner
          ? '<div class="past-game-winner-prompt">Update winner for this game</div>'
          : '<div class="past-game-winner-prompt">No winner recorded for this game</div>'}
        <form id="pastGameWinnerForm" class="past-game-winner-form">
          <select id="pastGameWinnerPlayer" aria-label="Select winner">${options}</select>
          <label class="checkbox-label past-game-winner-knight">
            <input type="checkbox" id="pastGameWinnerHadKnight"${winner && winner.winnerHadKnight === true ? ' checked' : ''} />
            <span>Winner had played a knight</span>
          </label>
          <div class="past-game-winner-actions">
            <button type="submit" class="btn btn-accent btn-sm" id="pastGameWinnerSubmit">${winner ? 'Save Winner' : 'Record Winner'}</button>
            ${winner ? '<button type="button" class="btn btn-sm" id="pastGameWinnerCancel">Cancel</button>' : ''}
          </div>
        </form>
      </div>
    `;
  }

  async function savePastGameWinner(gameId, playerId, playerName, winnerHadKnight) {
    const saved = await api(`/api/games/${gameId}/winner`, {
      method: 'PUT',
      body: JSON.stringify({ playerId, playerName, winnerHadKnight }),
    });
    const idx = winners.findIndex((w) => w.gameId === gameId);
    const hadWinner = idx !== -1;
    if (hadWinner) {
      winners[idx] = saved;
      for (let i = winners.length - 1; i > idx; i--) {
        if (winners[i].gameId === gameId) winners.splice(i, 1);
      }
    } else {
      winners.push(saved);
    }
    editingPastGameWinnerId = null;
    renderPastGamesList();
    renderPastGameDetail(gameId);
    renderWinnerHistory();
    renderChartGameOptions();
    showToast(hadWinner ? `Winner updated to ${saved.playerName}!` : `${saved.playerName} recorded as winner!`);
  }

  function renderPastGameDetail(gameId) {
    const detail = $('pastGameDetail');
    const game = games.find((g) => g.id === gameId);

    if (!game) {
      detail.innerHTML = '<p class="empty-state">Game not found</p>';
      return;
    }

    const gameRolls = getRollsForGame(game.id);
    const winner = getWinnerForGame(game.id);
    const endedText = game.endedAt
      ? `${formatRollDate(game.endedAt)} at ${formatRollTime(game.endedAt)}`
      : 'In progress';

    detail.innerHTML = `
      <div class="past-game-heading">
        <h3>${formatRollDate(game.startedAt)}${renderBiasBadge(game)}</h3>
        <button type="button" class="btn btn-danger" id="deletePastGame">Delete game</button>
      </div>
      <div class="past-game-stats">
        <span>Started: <strong>${formatRollTime(game.startedAt)}</strong></span>
        <span>Ended: <strong>${endedText}</strong></span>
        <span>Length: <strong id="pastGameDuration">${formatGameLength(game)}</strong></span>
        <span>To: <strong id="pastGamePoints">${pointGoalOf(game)}</strong></span>
        <span>Total rolls: <strong>${gameRolls.length}</strong></span>
      </div>
      <h4 class="past-game-subheading">Points</h4>
      ${renderStandingsTable(game)}
      ${renderPastGameWinnerSection(game, winner)}
      <div class="game-rolls-table-wrap">
        <table class="game-rolls-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Roll</th>
              <th>Player</th>
              <th>Date</th>
              <th>Time</th>
              <th class="roll-actions"><span class="sr-only">Delete</span></th>
            </tr>
          </thead>
          <tbody>
            ${gameRolls.length > 0
              ? renderRollRows(gameRolls)
              : '<tr class="empty-row"><td colspan="6">No rolls recorded for this game</td></tr>'}
          </tbody>
        </table>
      </div>
    `;

    detail.querySelector('#deletePastGame').addEventListener('click', () => {
      deleteGame(game.id).catch((err) => showToast(err.message, 'error'));
    });
    const changeWinnerBtn = detail.querySelector('#changePastGameWinner');
    if (changeWinnerBtn) {
      changeWinnerBtn.addEventListener('click', () => {
        editingPastGameWinnerId = game.id;
        renderPastGameDetail(game.id);
      });
    }
    const cancelWinnerBtn = detail.querySelector('#pastGameWinnerCancel');
    if (cancelWinnerBtn) {
      cancelWinnerBtn.addEventListener('click', () => {
        editingPastGameWinnerId = null;
        renderPastGameDetail(game.id);
      });
    }
    const pastWinnerForm = detail.querySelector('#pastGameWinnerForm');
    if (pastWinnerForm) {
      pastWinnerForm.addEventListener('submit', (e) => {
        e.preventDefault();
        const select = detail.querySelector('#pastGameWinnerPlayer');
        const playerId = select.value;
        if (!playerId) {
          showToast('Select a player first', 'error');
          return;
        }
        const playerName = select.options[select.selectedIndex].text;
        const winnerHadKnight = detail.querySelector('#pastGameWinnerHadKnight').checked;
        const submitBtn = detail.querySelector('#pastGameWinnerSubmit');
        if (submitBtn) submitBtn.disabled = true;
        savePastGameWinner(game.id, playerId, playerName, winnerHadKnight).catch((err) => {
          if (submitBtn) submitBtn.disabled = false;
          showToast(err.message, 'error');
        });
      });
    }
    bindRollDeleteButtons(detail);
  }

  function selectPastGame(gameId) {
    selectedPastGameId = gameId;
    editingPastGameWinnerId = null;
    renderPastGamesList();
    renderPastGameDetail(gameId);
  }

  function openPastGamesModal() {
    renderPastGamesList();
    if (selectedPastGameId) {
      renderPastGameDetail(selectedPastGameId);
    } else {
      const sorted = getSortedGames();
      if (sorted.length > 0) {
        selectPastGame(sorted[0].id);
      } else {
        $('pastGameDetail').innerHTML = '<p class="empty-state">No games recorded yet</p>';
      }
    }
    $('pastGamesModal').hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closePastGamesModal() {
    editingPastGameWinnerId = null;
    $('pastGamesModal').hidden = true;
    releaseModalScroll();
  }

  function openPlayersModal() {
    renderPlayers();
    $('playersModal').hidden = false;
    document.body.style.overflow = 'hidden';
    $('playerName').focus();
  }

  function closePlayersModal() {
    $('playersModal').hidden = true;
    releaseModalScroll();
  }

  function openGameModal() {
    renderTurnOrder();
    $('gameModal').hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeGameModal() {
    $('gameModal').hidden = true;
    releaseModalScroll();
  }

  function openEditRollModal(id) {
    const roll = rolls.find((entry) => entry.id === id);
    if (!roll) {
      showToast('Roll not found', 'error');
      return;
    }
    editingRollId = id;
    const known = players.some((p) => p.id === roll.playerId);
    const options = players.map((p) =>
      `<option value="${p.id}" data-name="${escapeAttr(p.name)}">${escapeHtml(p.name)}</option>`
    ).join('');
    const missing = known
      ? ''
      : `<option value="${escapeAttr(roll.playerId)}" data-name="${escapeAttr(roll.playerName)}">${escapeHtml(roll.playerName)}</option>`;
    $('editRollPlayer').innerHTML = missing + options;
    $('editRollPlayer').value = roll.playerId;
    $('editRollValue').value = roll.value;
    $('editRollKnight').checked = roll.knightPlayed === true;
    const calledKnown = !roll.calledById || players.some((p) => p.id === roll.calledById);
    const calledMissing = calledKnown
      ? ''
      : `<option value="${escapeAttr(roll.calledById)}" data-name="${escapeAttr(roll.calledByName || '')}">${escapeHtml(roll.calledByName || 'Unknown player')}</option>`;
    $('editRollCalledBy').innerHTML = `<option value="">Select who called it…</option>${calledMissing}${options}`;
    $('editRollCalledIt').checked = roll.calledIt === true;
    syncCalledByField('editRollCalledIt', 'editRollCalledByField', 'editRollCalledBy');
    if (roll.calledIt === true && roll.calledById) $('editRollCalledBy').value = roll.calledById;
    $('editRollMeta').textContent = `Recorded ${formatRollDate(roll.timestamp)} at ${formatRollTime(roll.timestamp)}`;
    $('editRollModal').hidden = false;
    document.body.style.overflow = 'hidden';
    $('editRollValue').focus();
  }

  function closeEditRollModal() {
    editingRollId = null;
    $('editRollModal').hidden = true;
    releaseModalScroll();
  }

  async function saveEditedRoll() {
    const id = editingRollId;
    if (!id) return;
    const player = getSelectedPlayer($('editRollPlayer'));
    const value = parseInt($('editRollValue').value, 10);
    if (!player) {
      showToast('Select a player', 'error');
      return;
    }
    if (!Number.isInteger(value) || value < 2 || value > 12) {
      showToast('Roll must be between 2 and 12', 'error');
      return;
    }
    const calledIt = $('editRollCalledIt').checked;
    const calledById = calledIt ? $('editRollCalledBy').value : null;
    if (calledIt && !calledById) {
      showToast('Choose who called it', 'error');
      return;
    }
    const updated = await api(`/api/rolls/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        playerId: player.id,
        playerName: player.name,
        value,
        knightPlayed: $('editRollKnight').checked,
        calledIt,
        calledById,
      }),
    });
    const index = rolls.findIndex((entry) => entry.id === id);
    if (index !== -1) rolls[index] = updated;
    closeEditRollModal();
    refreshAfterRollChange();
    showToast(`Roll updated: ${updated.playerName} rolled ${updated.value}`);
  }

  function releaseModalScroll() {
    const open = ['playersModal', 'pastGamesModal', 'gameModal', 'editRollModal', 'gameRollsModal'].some((id) => !$(id).hidden);
    if (!open) document.body.style.overflow = '';
  }

  function renderWinnerHistory() {
    const list = $('winnerHistory');
    const recent = [...winners].reverse().slice(0, 10);
    if (recent.length === 0) {
      list.innerHTML = '<li class="empty-state">No winners recorded yet</li>';
      return;
    }
    list.innerHTML = recent.map((w) => `
      <li>
        <span><span class="trophy">&#9733;</span>${escapeHtml(w.playerName)}${w.winnerHadKnight === true ? ' <span class="knight-badge" title="Winner had played a knight" aria-label="Winner had played a knight">&#9822;</span>' : ''}</span>
        <span class="roll-time">${formatTimestamp(w.timestamp)}</span>
      </li>
    `).join('');
  }

  function renderGameInfo(gamesData) {
    const info = $('gameInfo');
    const endBtn = $('endGame');
    const deleteBtn = $('deleteCurrentGame');
    const winnerSelect = $('winnerPlayer');
    const winnerBtn = $('recordWinnerBtn');

    $('openGame').classList.toggle('game-active', Boolean(currentGameId));

    if (currentGameId) {
      const game = gamesData.games.find((g) => g.id === currentGameId);
      const started = game ? `${formatRollDate(game.startedAt)} at ${formatRollTime(game.startedAt)}` : 'unknown';
      info.textContent = `Active game — started ${started}`;
      endBtn.disabled = false;
      deleteBtn.disabled = false;
      winnerSelect.disabled = false;
      winnerBtn.disabled = false;
      $('winnerHadKnight').disabled = false;
    } else {
      info.textContent = 'No active game — start one to group rolls';
      endBtn.disabled = true;
      deleteBtn.disabled = true;
      winnerSelect.disabled = true;
      winnerBtn.disabled = true;
      $('winnerHadKnight').disabled = true;
    }
  }

  function renderChartGameOptions() {
    const select = $('chartScope');
    if (!select) return;
    const previous = select.value || 'game';
    const pastGames = getSortedGames().filter((game) => game.id !== currentGameId);
    const pastOptions = pastGames.map((game) => {
      const count = getRollsForGame(game.id).length;
      const winner = getWinnerForGame(game.id);
      const winnerText = winner ? ` · ${winner.playerName}` : '';
      const label = `${formatRollDate(game.startedAt)} · ${count} roll${count === 1 ? '' : 's'}${winnerText}`;
      return `<option value="${game.id}">${escapeHtml(label)}</option>`;
    }).join('');
    const group = pastOptions ? `<optgroup label="Past games">${pastOptions}</optgroup>` : '';
    select.innerHTML = `<option value="game">Current game</option><option value="all">All time</option>${group}`;
    const valid = [...select.options].some((option) => option.value === previous);
    select.value = valid ? previous : 'game';
  }

  function renderTurnOrder() {
    const order = (currentGameId ? getActiveTurnOrder() : getEditingTurnOrder())
      .filter((id) => players.some((player) => player.id === id));
    const list = $('turnOrderList');
    const empty = $('turnOrderEmpty');
    empty.hidden = order.length > 0;

    list.innerHTML = order.map((id, index) => {
      const player = players.find((entry) => entry.id === id);
      return `
        <li>
          <span class="turn-order-name">${escapeHtml(player.name)}</span>
          <span class="turn-order-actions">
            <button type="button" class="btn" data-move="up" data-id="${id}" ${index === 0 ? 'disabled' : ''}>Up</button>
            <button type="button" class="btn" data-move="down" data-id="${id}" ${index === order.length - 1 ? 'disabled' : ''}>Down</button>
            <button type="button" class="btn btn-danger" data-move="remove" data-id="${id}">Remove</button>
          </span>
        </li>
      `;
    }).join('');

    list.querySelectorAll('button').forEach((btn) => {
      btn.addEventListener('click', () => onTurnOrderAction(btn.dataset.move, btn.dataset.id));
    });

    const remaining = players.filter((player) => !order.includes(player.id));
    $('turnOrderPlayer').innerHTML = `<option value="">Add player…</option>${
      remaining.map((player) => `<option value="${player.id}">${escapeHtml(player.name)}</option>`).join('')
    }`;
  }

  async function setTurnOrder(nextOrder) {
    const unique = [];
    nextOrder.forEach((id) => {
      if (typeof id === 'string' && id && !unique.includes(id) && players.some((player) => player.id === id)) {
        unique.push(id);
      }
    });

    if (currentGameId) {
      const game = await api(`/api/games/${currentGameId}/order`, {
        method: 'PATCH',
        body: JSON.stringify({ playerOrder: unique }),
      });
      const index = games.findIndex((entry) => entry.id === game.id);
      if (index === -1) games.push(game);
      else games[index] = game;
    } else {
      draftTurnOrder = unique;
    }
    renderTurnOrder();
  }

  async function onTurnOrderAction(action, id) {
    const order = (currentGameId ? getActiveTurnOrder() : getEditingTurnOrder())
      .filter((playerId) => players.some((player) => player.id === playerId));
    const index = order.indexOf(id);
    if (index === -1) return;
    if (action === 'remove') {
      order.splice(index, 1);
    } else if (action === 'up' && index > 0) {
      [order[index - 1], order[index]] = [order[index], order[index - 1]];
    } else if (action === 'down' && index < order.length - 1) {
      [order[index + 1], order[index]] = [order[index], order[index + 1]];
    } else {
      return;
    }
    try {
      await setTurnOrder(order);
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function selectNextPlayer(recordedPlayerId) {
    const order = getActiveTurnOrder();
    if (order.length === 0) return;
    const index = order.indexOf(recordedPlayerId);
    const nextId = index === -1 ? order[0] : order[(index + 1) % order.length];
    const select = $('rollPlayer');
    if ([...select.options].some((option) => option.value === nextId)) {
      select.value = nextId;
    }
  }

  function buildRollCounts(scopedRolls) {
    const counts = Object.fromEntries(CATAN_VALUES.map((v) => [v, 0]));
    scopedRolls.forEach((r) => {
      if (counts[r.value] !== undefined) counts[r.value]++;
    });
    return counts;
  }

  function getChartType() {
    return document.querySelector('input[name="chartType"]:checked')?.value || 'bar';
  }

  function rollBarColors() {
    return CATAN_VALUES.map((v) =>
      v === 7 ? 'rgba(232, 93, 93, 0.75)' :
      HOT_NUMBERS.has(v) ? 'rgba(232, 168, 56, 0.75)' :
      'rgba(61, 139, 253, 0.65)'
    );
  }

  function solidRollColors(bgColors) {
    return bgColors.map((c) => c.replace('0.75', '1').replace('0.65', '1'));
  }

  function buildChartDataset(data, type) {
    const bgColors = rollBarColors();
    const borderColors = solidRollColors(bgColors);
    if (type === 'line') {
      return {
        label: 'Rolls',
        data,
        borderColor: 'rgba(61, 139, 253, 0.95)',
        backgroundColor: 'rgba(61, 139, 253, 0.15)',
        pointBackgroundColor: borderColors,
        pointBorderColor: '#162030',
        pointHoverBackgroundColor: borderColors,
        pointRadius: 5,
        pointHoverRadius: 7,
        pointBorderWidth: 2,
        borderWidth: 2,
        tension: 0.35,
        fill: true,
        order: 1,
      };
    }
    return {
      label: 'Rolls',
      data,
      backgroundColor: bgColors,
      borderColor: borderColors,
      borderWidth: 1,
      borderRadius: 4,
      order: 1,
    };
  }

  function chartOptions() {
    return {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            title: (items) => `Rolled ${items[0].label}`,
            label: (item) => `${item.raw} time${item.raw === 1 ? '' : 's'}`,
          },
        },
      },
      scales: {
        x: {
          title: { display: true, text: 'Dice Total', color: '#8b9cb3' },
          ticks: { color: '#8b9cb3' },
          grid: { color: 'rgba(45, 63, 86, 0.5)' },
        },
        y: {
          beginAtZero: true,
          ticks: { stepSize: 1, color: '#8b9cb3' },
          grid: { color: 'rgba(45, 63, 86, 0.5)' },
        },
      },
    };
  }

  function renderChartScopeNote(scopedRolls) {
    const note = $('chartScopeNote');
    const count = scopedRolls.length;
    const noun = count === 1 ? 'roll' : 'rolls';
    const scope = getChartScope();
    if (scope === 'all') {
      note.textContent = `${count} ${noun} across all games`;
      return;
    }
    if (scope === 'past') {
      const gameId = chartScopeValue();
      const game = games.find((entry) => entry.id === gameId);
      const when = game ? formatRollDate(game.startedAt) : 'that game';
      note.textContent = `${count} ${noun} on ${when}`;
      return;
    }
    if (!currentGameId) {
      note.textContent = 'No active game. These totals stay at zero until a game is started.';
      return;
    }
    note.textContent = `${count} ${noun} in the current game`;
  }

  // --- Compare to all time (line mode only) ---

  const CHART_COMPARE_KEY = 'diceTimer.chartCompare';
  const EXPECTED_PCT = CATAN_VALUES.map((v) => ((6 - Math.abs(7 - v)) / 36) * 100);

  function readChartComparePref() {
    try {
      return localStorage.getItem(CHART_COMPARE_KEY) === '1';
    } catch (err) {
      return false;
    }
  }

  function saveChartComparePref(on) {
    try {
      localStorage.setItem(CHART_COMPARE_KEY, on ? '1' : '0');
    } catch (err) {
      // Storage unavailable; the checkbox still works for this visit.
    }
  }

  function syncChartCompareControls(type) {
    const label = $('chartCompareLabel');
    const box = $('chartCompare');
    const isLine = type === 'line';
    const isAll = getChartScope() === 'all';
    label.hidden = !isLine;
    box.disabled = isAll;
    label.classList.toggle('disabled', isAll);
    label.title = isAll ? 'Pick a game to compare against all time' : '';
    return isLine && !isAll && box.checked;
  }

  // --- Bell curve layer (standalone expected 2d6 overlay) ---

  const CHART_BELL_KEY = 'diceTimer.chartBellCurve';
  const BELL_COLOR = 'rgba(226, 232, 240, 0.9)';

  function readChartBellPref() {
    try {
      return localStorage.getItem(CHART_BELL_KEY) === '1';
    } catch (err) {
      return false;
    }
  }

  function saveChartBellPref(on) {
    try {
      localStorage.setItem(CHART_BELL_KEY, on ? '1' : '0');
    } catch (err) {
      // Storage unavailable; the checkbox still works for this visit.
    }
  }

  function bellCurveOn() {
    return Boolean($('chartBell')?.checked);
  }

  // Expected roll counts for a scope: total * (6 - |7 - v|) / 36. Zero rolls gives all zeros.
  function expectedCountsFor(total) {
    return CATAN_VALUES.map((v) => (total * (6 - Math.abs(7 - v))) / 36);
  }

  function formatExpected(n) {
    return Number.isInteger(n) ? String(n) : n.toFixed(1);
  }

  function buildBellDataset(scoped, asPercent) {
    const expected = expectedCountsFor(scoped.length);
    return {
      type: 'line',
      label: 'Expected',
      data: asPercent ? EXPECTED_PCT.slice() : expected,
      expectedCounts: expected,
      borderColor: BELL_COLOR,
      backgroundColor: BELL_COLOR,
      borderDash: [6, 5],
      borderWidth: 2.5,
      fill: false,
      tension: 0.4,
      pointRadius: 2.5,
      pointHoverRadius: 5,
      pointBackgroundColor: BELL_COLOR,
      pointBorderColor: '#162030',
      pointBorderWidth: 1,
      order: 0,
    };
  }

  function bellTooltipLabel(item, total) {
    if (item.dataset.label === 'Expected') {
      const exp = item.dataset.expectedCounts[item.dataIndex];
      return ' Expected: ' + formatExpected(exp) + ' (' + EXPECTED_PCT[item.dataIndex].toFixed(1) + '%)';
    }
    const n = item.raw;
    const pct = (total ? (n / total) * 100 : 0).toFixed(1);
    return ' ' + n + ' time' + (n === 1 ? '' : 's') + ' (' + pct + '%)';
  }

  function bellChartOptions() {
    const options = chartOptions();
    options.interaction = { mode: 'index', intersect: false };
    options.plugins.tooltip = {
      callbacks: {
        title: (items) => 'Rolled ' + items[0].label,
        // Read the live total from the chart so scope changes stay accurate.
        label: (item) => bellTooltipLabel(item, (item.chart.data.datasets[0].data || []).reduce((a, b) => a + Number(b || 0), 0)),
      },
    };
    return options;
  }

  function syncChartLegend(comparing, bell) {
    const legend = $('chartLegend');
    const show = comparing || bell;
    legend.hidden = !show;
    legend.setAttribute('aria-hidden', show ? 'false' : 'true');
    $('chartLegendGameItem').hidden = !comparing;
    $('chartLegendAllItem').hidden = !comparing;
    $('chartLegendRollsItem').hidden = comparing || !bell;
    $('chartLegendExpectedItem').hidden = !bell;
  }

  function compareSeriesLabel() {
    const scope = getChartScope();
    if (scope === 'past') {
      const game = games.find((entry) => entry.id === chartScopeValue());
      return game ? formatRollDate(game.startedAt) : 'Selected game';
    }
    return 'Current game';
  }

  function toPercents(counts, total) {
    return CATAN_VALUES.map((v) => (total ? (counts[v] / total) * 100 : 0));
  }

  function gameGradient(context) {
    const { chart } = context;
    const area = chart.chartArea;
    if (!area) return 'rgba(245, 166, 35, 0.12)';
    const gradient = chart.ctx.createLinearGradient(0, area.top, 0, area.bottom);
    gradient.addColorStop(0, 'rgba(245, 166, 35, 0.32)');
    gradient.addColorStop(1, 'rgba(245, 166, 35, 0)');
    return gradient;
  }

  function buildCompareDatasets(scoped) {
    const gameCounts = buildRollCounts(scoped);
    const allCounts = buildRollCounts(rolls);
    return [
      {
        label: compareSeriesLabel(),
        data: toPercents(gameCounts, scoped.length),
        counts: CATAN_VALUES.map((v) => gameCounts[v]),
        borderColor: '#f5a623',
        backgroundColor: gameGradient,
        fill: 'origin',
        borderWidth: 3.5,
        tension: 0.4,
        pointRadius: 5.5,
        pointHoverRadius: 8,
        pointBackgroundColor: '#ffc65c',
        pointBorderColor: 'rgba(245, 166, 35, 0.35)',
        pointBorderWidth: 5,
        pointHoverBorderWidth: 7,
        order: 1,
      },
      {
        label: 'All time',
        data: toPercents(allCounts, rolls.length),
        counts: CATAN_VALUES.map((v) => allCounts[v]),
        borderColor: 'rgba(77, 163, 255, 0.95)',
        backgroundColor: 'rgba(77, 163, 255, 0.05)',
        fill: 'origin',
        borderWidth: 2,
        tension: 0.4,
        pointRadius: 3,
        pointHoverRadius: 6,
        pointBackgroundColor: '#4da3ff',
        pointBorderColor: '#162030',
        pointBorderWidth: 1.5,
        order: 2,
      },
      {
        label: 'Expected',
        data: EXPECTED_PCT,
        borderColor: 'rgba(160, 174, 196, 0.6)',
        borderDash: [4, 5],
        borderWidth: 1.5,
        fill: false,
        tension: 0.4,
        pointRadius: 0,
        pointHoverRadius: 3,
        pointBackgroundColor: 'rgba(160, 174, 196, 0.8)',
        order: 3,
      },
    ];
  }

  function compareChartOptions(scoped) {
    const options = chartOptions();
    options.animation = { duration: 650, easing: 'easeOutCubic' };
    options.interaction = { mode: 'index', intersect: false };
    options.plugins.tooltip = {
      callbacks: {
        title: (items) => `Rolled ${items[0].label}`,
        label: (item) => {
          const pct = `${item.raw.toFixed(1)}%`;
          const counts = item.dataset.counts;
          if (!counts) {
            if (!scoped) return ` ${item.dataset.label}: ${pct}`;
            const exp = (scoped.length * (6 - Math.abs(7 - CATAN_VALUES[item.dataIndex]))) / 36;
            return ` ${item.dataset.label}: ${pct} (${formatExpected(exp)} roll${exp === 1 ? '' : 's'})`;
          }
          const n = counts[item.dataIndex];
          return ` ${item.dataset.label}: ${pct} (${n} roll${n === 1 ? '' : 's'})`;
        },
      },
    };
    options.scales.y.ticks = {
      color: '#8b9cb3',
      callback: (value) => `${value}%`,
    };
    options.scales.y.suggestedMax = 20;
    return options;
  }

  function updateChart() {
    const scoped = getScopedRolls();
    renderChartScopeNote(scoped);
    const counts = buildRollCounts(scoped);
    const labels = CATAN_VALUES.map(String);
    const data = CATAN_VALUES.map((v) => counts[v]);
    const type = getChartType();
    const comparing = syncChartCompareControls(type);
    const bell = bellCurveOn();
    syncChartLegend(comparing, bell);

    // Signature of the chart structure; rebuild only when type, compare or bell layer changes.
    const signature = (comparing ? 'compare' : type) + (bell ? '|bell' : '|nobell');
    if (rollChart && rollChart.$signature !== signature) {
      rollChart.destroy();
      rollChart = null;
    }

    if (comparing) {
      $('chartLegendGame').textContent = compareSeriesLabel();
      const datasets = buildCompareDatasets(scoped).filter((ds) => bell || ds.label !== 'Expected');
      if (!rollChart) {
        rollChart = new Chart($('rollChart').getContext('2d'), {
          type: 'line',
          data: { labels, datasets },
          options: compareChartOptions(scoped),
        });
        rollChart.$signature = signature;
        rollChart.$compare = true;
        return;
      }
      rollChart.data.datasets = datasets;
      rollChart.options = compareChartOptions(scoped);
      rollChart.update();
      return;
    }

    const datasets = [buildChartDataset(data, type)];
    if (bell) datasets.push(buildBellDataset(scoped, false));
    const options = bell ? bellChartOptions(scoped.length) : chartOptions();

    if (!rollChart) {
      rollChart = new Chart($('rollChart').getContext('2d'), {
        type,
        data: { labels, datasets },
        options,
      });
      rollChart.$signature = signature;
      return;
    }

    rollChart.data.datasets[0].data = data;
    if (bell) rollChart.data.datasets[1] = datasets[1];
    rollChart.update(bell ? undefined : 'none');
  }

  function diceSvg(face) {
    const pips = PIP_LAYOUTS[face].map(([x, y]) =>
      `<circle class="die-pip" cx="${x}" cy="${y}" r="8"/>`
    ).join('');
    return `<svg class="die" viewBox="0 0 100 100" aria-hidden="true"><rect class="die-face" x="6" y="6" width="88" height="88" rx="16"/>${pips}</svg>`;
  }

  function diceWaysLabel(ways) {
    return ways.map(([a, b]) => `${a} and ${b}`).join(', or ');
  }

  function syncDiceSelection() {
    const value = String($('rollValue').value || '');
    document.querySelectorAll('.quick-roll-btn').forEach((btn) => {
      const selected = btn.dataset.value === value;
      btn.classList.toggle('selected', selected);
      btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
    });
  }

  // Board order: top row 2-6, then the tall 7, then the bottom row reversed (12 under 2 ... 8 under 6).
  // DOM order follows the visual order so Tab moves across each row left to right.
  const QUICK_ROLL_ORDER = [2, 3, 4, 5, 6, 7, 12, 11, 10, 9, 8];

  function buildQuickRolls() {
    const container = $('quickRolls');
    container.innerHTML = QUICK_ROLL_ORDER.map((value) => {
      const ways = DICE_WAYS[value];
      const pairs = ways.map(([a, b]) => `<span class="dice-pair">${diceSvg(a)}${diceSvg(b)}</span>`).join('');
      const tone = value === 7 ? ' seven' : HOT_NUMBERS.has(value) ? ' hot' : '';
      return `
        <button type="button" class="btn quick-roll-btn${tone}" data-value="${value}" aria-label="Set roll to ${value}: ${diceWaysLabel(ways)}">
          <span class="dice-total">${value}</span>
          <span class="dice-ways">${pairs}</span>
        </button>
      `;
    }).join('');

    container.querySelectorAll('.quick-roll-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        $('rollValue').value = btn.dataset.value;
        syncDiceSelection();
      });
    });
    syncDiceSelection();
  }

  // --- Actions ---

  async function addPlayer(name) {
    const player = await api('/api/players', {
      method: 'POST',
      body: JSON.stringify({ name }),
    });
    players.push(player);
    renderPlayers();
    populatePlayerSelects();
    renderTurnOrder();
    showToast(`Added player: ${player.name}`);
  }

  async function deletePlayer(id) {
    await api(`/api/players/${id}`, { method: 'DELETE' });
    players = players.filter((p) => p.id !== id);
    renderPlayers();
    populatePlayerSelects();
    await setTurnOrder(getEditingTurnOrder().filter((playerId) => playerId !== id));
    showToast('Player removed');
  }

  async function recordRoll(playerId, playerName, value) {
    const knightPlayed = $('rollKnightPlayed').checked;
    const calledIt = $('rollCalledIt').checked;
    const calledById = calledIt ? $('rollCalledBy').value : null;
    if (calledIt && !calledById) {
      showToast('Choose who called it', 'error');
      return;
    }
    const roll = await api('/api/rolls', {
      method: 'POST',
      body: JSON.stringify({
        playerId,
        playerName,
        value,
        gameId: currentGameId,
        knightPlayed,
        calledIt,
        calledById,
      }),
    });
    rolls.push(roll);
    updateChart();
    renderScoreboard();
    renderPlayerBreakdown();
    renderGameRollHistory();
    renderChartGameOptions();
    if (!$('pastGamesModal').hidden && selectedPastGameId === currentGameId) {
      renderPastGamesList();
      renderPastGameDetail(selectedPastGameId);
    }
    showToast(`${playerName} rolled ${value}`);
    $('rollValue').value = '';
    $('rollKnightPlayed').checked = false;
    $('rollCalledIt').checked = false;
    syncCalledByField('rollCalledIt', 'rollCalledByField', 'rollCalledBy');
    syncDiceSelection();
    selectNextPlayer(playerId);
    resetTimer();
  }

  async function recordWinner(playerId, playerName) {
    const winnerHadKnight = $('winnerHadKnight').checked;
    const winner = await api('/api/winners', {
      method: 'POST',
      body: JSON.stringify({
        playerId,
        playerName,
        gameId: currentGameId,
        winnerHadKnight,
      }),
    });
    winners.push(winner);
    $('winnerHadKnight').checked = false;
    renderWinnerHistory();
    renderChartGameOptions();
    if (!$('pastGamesModal').hidden && selectedPastGameId === currentGameId) {
      renderPastGamesList();
      renderPastGameDetail(selectedPastGameId);
    }
    showToast(`${playerName} wins!`);
  }

  async function startNewGame() {
    const playerOrder = getEditingTurnOrder().filter((id) => players.some((player) => player.id === id));
    const typedGoal = Number($('pointGoal').value);
    const pointGoal = Number.isInteger(typedGoal) && typedGoal >= 1 && typedGoal <= 99
      ? typedGoal
      : pointGoalOf(currentGame() || { pointGoal: draftPointGoal });
    const game = await api('/api/games', {
      method: 'POST',
      body: JSON.stringify({ playerOrder, pointGoal }),
    });
    currentGameId = game.id;
    games.push(game);
    const gamesData = await api('/api/games');
    renderGameInfo(gamesData);
    renderTurnOrder();
    renderChartGameOptions();
    updateChart();
    renderScoreboard();
    renderPlayerBreakdown();
    renderGameRollHistory();
    if (playerOrder[0]) $('rollPlayer').value = playerOrder[0];
    updateHeaderStatus();
    showToast('New game started');
  }

  async function savePointGoal(rawValue) {
    const goal = Number(rawValue);
    if (!Number.isInteger(goal) || goal < 1 || goal > 99) {
      updateHeaderStatus();
      throw new Error('Points to win must be a whole number from 1 to 99');
    }
    if (currentGameId) {
      const game = await api(`/api/games/${currentGameId}/goal`, {
        method: 'PATCH',
        body: JSON.stringify({ pointGoal: goal }),
      });
      const index = games.findIndex((entry) => entry.id === game.id);
      if (index === -1) games.push(game);
      else games[index] = game;
    } else {
      draftPointGoal = goal;
    }
    updateHeaderStatus();
  }

  async function deleteRoll(id) {
    const roll = rolls.find((entry) => entry.id === id);
    if (!roll) return;
    const confirmed = window.confirm(`Delete ${roll.playerName}'s roll of ${roll.value}?`);
    if (!confirmed) return;
    await api(`/api/rolls/${id}`, { method: 'DELETE' });
    rolls = rolls.filter((entry) => entry.id !== id);
    refreshAfterRollChange();
    showToast('Roll deleted');
  }

  async function deleteGame(id) {
    const game = games.find((entry) => entry.id === id);
    if (!game) return;
    const count = getRollsForGame(id).length;
    const rollText = `${count} roll${count === 1 ? '' : 's'}`;
    const confirmed = window.confirm(`Delete the ${formatRollDate(game.startedAt)} game and its ${rollText}? This also removes its winner.`);
    if (!confirmed) return;
    await api(`/api/games/${id}`, { method: 'DELETE' });
    if (currentGameId === id) {
      draftTurnOrder = [...(game.playerOrder || [])];
      draftPointGoal = pointGoalOf(game);
      currentGameId = null;
    }
    games = games.filter((entry) => entry.id !== id);
    rolls = rolls.filter((entry) => entry.gameId !== id);
    winners = winners.filter((entry) => entry.gameId !== id);
    if (selectedPastGameId === id) {
      selectedPastGameId = getSortedGames()[0]?.id || null;
    }
    const gamesData = await api('/api/games');
    games = gamesData.games;
    currentGameId = gamesData.currentGameId;
    renderGameInfo(gamesData);
    renderTurnOrder();
    renderWinnerHistory();
    renderChartGameOptions();
    updateHeaderStatus();
    refreshAfterRollChange();
    if (!$('pastGamesModal').hidden) {
      renderPastGamesList();
      if (selectedPastGameId) renderPastGameDetail(selectedPastGameId);
      else $('pastGameDetail').innerHTML = '<p class="empty-state">No games recorded yet</p>';
    }
    showToast('Game deleted');
  }

  function refreshAfterRollChange() {
    updateChart();
    renderScoreboard();
    renderPlayerBreakdown();
    renderGameRollHistory();
    renderChartGameOptions();
    if (!$('pastGamesModal').hidden) {
      renderPastGamesList();
      if (selectedPastGameId) renderPastGameDetail(selectedPastGameId);
    }
  }

  async function endCurrentGame() {
    if (!currentGameId) return;
    const endedId = currentGameId;
    const endedGame = await api(`/api/games/${endedId}/end`, { method: 'PATCH' });
    const gameIndex = games.findIndex((g) => g.id === endedId);
    if (gameIndex !== -1) games[gameIndex] = endedGame;
    draftTurnOrder = [...(endedGame.playerOrder || [])];
    draftPointGoal = pointGoalOf(endedGame);
    currentGameId = null;
    const gamesData = await api('/api/games');
    renderGameInfo(gamesData);
    renderTurnOrder();
    renderChartGameOptions();
    updateChart();
    renderScoreboard();
    renderPlayerBreakdown();
    renderGameRollHistory();
    updateHeaderStatus();
    showToast('Game ended');
  }

  function pointGoalOf(game) {
    const goal = Number(game && game.pointGoal);
    if (Number.isInteger(goal) && goal >= 1 && goal <= 99) return goal;
    return DEFAULT_POINT_GOAL;
  }

  function currentGame() {
    if (!currentGameId) return null;
    return games.find((game) => game.id === currentGameId) || null;
  }

  function formatElapsed(ms) {
    const total = Math.max(0, Math.floor(ms / 1000));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    const mm = String(minutes).padStart(2, '0');
    const ss = String(seconds).padStart(2, '0');
    if (hours > 0) return `${hours}:${mm}:${ss}`;
    return `${minutes}:${ss}`;
  }

  function formatGameLength(game) {
    if (!game || !game.startedAt) return '—';
    const start = new Date(game.startedAt).getTime();
    const end = game.endedAt ? new Date(game.endedAt).getTime() : Date.now();
    if (!Number.isFinite(start) || !Number.isFinite(end)) return '—';
    return formatElapsed(end - start);
  }

  function hasBias(game) {
    return Boolean(game) && game.bias === true;
  }

  function renderBiasBadge(game) {
    return hasBias(game)
      ? '<span class="bias-badge" title="The gavel of no bias was overruled">&#9878; Bias</span>'
      : '';
  }

  function updateBiasToggle(game) {
    const btn = $('biasToggle');
    const active = Boolean(game) && !game.endedAt;
    const bias = active && hasBias(game);
    btn.disabled = !active;
    btn.classList.toggle('is-biased', bias);
    btn.setAttribute('aria-pressed', String(bias));
    $('biasValue').textContent = bias ? 'Yes!' : 'No';
    btn.title = !active
      ? 'Start a game to record bias'
      : (bias ? 'Bias detected this game. Click to clear the record.' : 'The game of no bias. Click if there was bias.');
  }

  async function toggleBias() {
    const game = currentGame();
    if (!game || game.endedAt) return;
    const bias = !hasBias(game);
    const updated = await api(`/api/games/${game.id}/bias`, {
      method: 'PATCH',
      body: JSON.stringify({ bias }),
    });
    const index = games.findIndex((g) => g.id === game.id);
    if (index !== -1) games[index] = updated;
    updateHeaderStatus();
    if (!$('pastGamesModal').hidden) {
      renderPastGamesList();
      if (selectedPastGameId) renderPastGameDetail(selectedPastGameId);
    }
    showToast(bias ? 'Bias recorded. The gavel is disappointed.' : 'Bias cleared. No bias here.');
  }

  function updateHeaderStatus() {
    const game = currentGame();
    updateBiasToggle(game);
    const goal = game ? pointGoalOf(game) : draftPointGoal;
    $('pointGoalValue').textContent = String(goal);
    const goalInput = $('pointGoal');
    if (goalInput && document.activeElement !== goalInput) goalInput.value = String(goal);

    const clock = $('gameClock');
    const clockValue = $('gameClockValue');
    if (!game || game.endedAt) {
      clockValue.textContent = '—';
      clock.classList.remove('is-live');
    } else {
      clockValue.textContent = formatGameLength(game);
      clock.classList.add('is-live');
    }

    const durationEl = $('pastGameDuration');
    const pointsEl = $('pastGamePoints');
    if (selectedPastGameId && (durationEl || pointsEl)) {
      const selected = games.find((entry) => entry.id === selectedPastGameId);
      if (selected) {
        if (durationEl) durationEl.textContent = formatGameLength(selected);
        if (pointsEl) pointsEl.textContent = String(pointGoalOf(selected));
      }
    }
  }

  function startGameClock() {
    if (gameClockInterval) clearInterval(gameClockInterval);
    updateHeaderStatus();
    gameClockInterval = setInterval(updateHeaderStatus, 1000);
  }

  // --- Utilities ---

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function escapeAttr(str) {
    return escapeHtml(str).replace(/'/g, '&#39;');
  }

  function formatTimestamp(iso) {
    const d = new Date(iso);
    return d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  }

  function formatRollDate(iso) {
    const d = new Date(iso);
    return d.toLocaleDateString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }

  function formatRollTime(iso) {
    const d = new Date(iso);
    return d.toLocaleTimeString(undefined, {
      hour: 'numeric',
      minute: '2-digit',
      second: '2-digit',
    });
  }

  function getSelectedPlayer(selectEl) {
    const option = selectEl.selectedOptions[0];
    if (!option || !option.value) return null;
    return { id: option.value, name: option.dataset.name || option.textContent };
  }

  // --- Event wiring ---

  function bindEvents() {
    ['pointerdown', 'keydown', 'touchstart'].forEach((type) => {
      document.addEventListener(type, unlockTimerSound, { capture: true, passive: true });
    });
    $('timerPlay').addEventListener('click', playTimer);
    $('timerPause').addEventListener('click', pauseTimer);
    $('timerReset').addEventListener('click', resetTimer);
    $('timerExpiredOverlay').addEventListener('click', () => setTimerExpired(false));

    ['timerMinutes', 'timerSeconds'].forEach((id) => {
      $(id).addEventListener('change', () => {
        if (!timerRunning) resetTimer();
      });
    });

    $('playerForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = $('playerName');
      const name = input.value.trim();
      if (!name) return;
      try {
        await addPlayer(name);
        input.value = '';
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    $('rollForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const player = getSelectedPlayer($('rollPlayer'));
      const value = parseInt($('rollValue').value, 10);
      if (!player) {
        showToast('Select a player first', 'error');
        return;
      }
      try {
        await recordRoll(player.id, player.name, value);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    $('winnerForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const player = getSelectedPlayer($('winnerPlayer'));
      if (!player) {
        showToast('Select a winner', 'error');
        return;
      }
      try {
        await recordWinner(player.id, player.name);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    $('newGame').addEventListener('click', async () => {
      try {
        await startNewGame();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    $('endGame').addEventListener('click', async () => {
      try {
        await endCurrentGame();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    $('pointGoal').addEventListener('change', async () => {
      try {
        await savePointGoal($('pointGoal').value);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    $('deleteCurrentGame').addEventListener('click', async () => {
      if (!currentGameId) return;
      try {
        await deleteGame(currentGameId);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    $('rollValue').addEventListener('input', syncDiceSelection);
    $('biasToggle').addEventListener('click', () => {
      toggleBias().catch((err) => showToast(err.message, 'error'));
    });

    $('rollCalledIt').addEventListener('change', () => {
      syncCalledByField('rollCalledIt', 'rollCalledByField', 'rollCalledBy');
    });
    $('editRollCalledIt').addEventListener('change', () => {
      syncCalledByField('editRollCalledIt', 'editRollCalledByField', 'editRollCalledBy');
    });

    document.querySelectorAll('input[name="chartType"]').forEach((radio) => {
      radio.addEventListener('change', () => {
        updateChart();
      });
    });

    $('chartScope').addEventListener('change', () => {
      updateChart();
    });

    $('chartCompare').checked = readChartComparePref();
    $('chartCompare').addEventListener('change', (e) => {
      saveChartComparePref(e.target.checked);
      updateChart();
    });
    $('chartBell').checked = readChartBellPref();
    $('chartBell').addEventListener('change', (e) => {
      saveChartBellPref(e.target.checked);
      updateChart();
    });

    $('addTurnPlayer').addEventListener('click', async () => {
      const id = $('turnOrderPlayer').value;
      if (!id) {
        showToast('Choose a player to add', 'error');
        return;
      }
      try {
        await setTurnOrder([...getEditingTurnOrder(), id]);
      } catch (err) {
        showToast(err.message, 'error');
      }
    });

    $('openGame').addEventListener('click', openGameModal);
    $('closeGame').addEventListener('click', closeGameModal);
    $('gameBackdrop').addEventListener('click', closeGameModal);

    $('openPlayers').addEventListener('click', openPlayersModal);
    $('closePlayers').addEventListener('click', closePlayersModal);
    $('playersBackdrop').addEventListener('click', closePlayersModal);

    $('editRollForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        await saveEditedRoll();
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
    $('cancelEditRoll').addEventListener('click', closeEditRollModal);
    $('closeEditRoll').addEventListener('click', closeEditRollModal);
    $('editRollBackdrop').addEventListener('click', closeEditRollModal);

    $('expandGameRolls').addEventListener('click', openGameRollsModal);
    $('closeGameRolls').addEventListener('click', closeGameRollsModal);
    $('gameRollsBackdrop').addEventListener('click', closeGameRollsModal);

    $('openConstitution').addEventListener('click', openConstitutionModal);
    $('closeConstitution').addEventListener('click', closeConstitutionModal);
    $('constitutionBackdrop').addEventListener('click', closeConstitutionModal);
    $('proposeRuleForm').addEventListener('submit', handleProposeRule);
    $('constitutionModal').addEventListener('click', handleConstitutionClick);
    document.querySelectorAll('.constitution-tab').forEach((btn) => {
      btn.addEventListener('click', () => setConstitutionTab(btn.dataset.tab));
    });
    setInterval(() => {
      updateConstitutionBadge();
      if (!$('constitutionModal').hidden && constitutionTab === 'proposed') {
        renderConstitution();
      }
    }, 30000);

    $('openPastGames').addEventListener('click', openPastGamesModal);
    $('closePastGames').addEventListener('click', closePastGamesModal);
    $('pastGamesBackdrop').addEventListener('click', closePastGamesModal);

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!$('editRollModal').hidden) closeEditRollModal();
      else if (!$('gameRollsModal').hidden) closeGameRollsModal();
      else if (!$('gameModal').hidden) closeGameModal();
      else if (!$('playersModal').hidden) closePlayersModal();
      else if (!$('pastGamesModal').hidden) closePastGamesModal();
      else if (!$('constitutionModal').hidden) closeConstitutionModal();
    });
  }

  // --- Init ---

  async function init() {
    buildQuickRolls();
    bindEvents();
    resetTimer();

    try {
      await Promise.all([loadPlayers(), loadRolls(), loadWinners(), loadGames(), loadRules()]);
      renderTurnOrder();
      renderChartGameOptions();
      renderScoreboard();
      renderPlayerBreakdown();
      renderGameRollHistory();
      updateChart();
      updateHeaderStatus();
    } catch (err) {
      showToast('Failed to load data: ' + err.message, 'error');
    }
    startGameClock();
  }

  document.addEventListener('DOMContentLoaded', init);
})();