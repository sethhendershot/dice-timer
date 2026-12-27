const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;
const DATA_DIR = path.join(__dirname, 'data');
const SAMPLE_DIR = path.join(DATA_DIR, 'sample');

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const FILES = {
  players: 'players.json',
  rolls: 'rolls.json',
  winners: 'winners.json',
  games: 'games.json',
  rules: 'rules.json',
};

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  seedDataFromSample();
}

// Copy bundled sample files into data/ only when the live file is missing.
// Never overwrites existing game data.
function seedDataFromSample() {
  if (!fs.existsSync(SAMPLE_DIR)) return;
  Object.values(FILES).forEach((filename) => {
    const dest = path.join(DATA_DIR, filename);
    if (fs.existsSync(dest)) return;
    const src = path.join(SAMPLE_DIR, filename);
    if (!fs.existsSync(src)) return;
    fs.copyFileSync(src, dest);
  });
}

function defaultData(filename) {
  const defaults = {
    'players.json': { players: [] },
    'rolls.json': { rolls: [] },
    'winners.json': { winners: [] },
    'games.json': { currentGameId: null, games: [] },
    'rules.json': { rules: [] },
  };
  return defaults[filename] || {};
}

function readJson(filename) {
  ensureDataDir();
  const filePath = path.join(DATA_DIR, filename);
  if (!fs.existsSync(filePath)) {
    const data = defaultData(filename);
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
    return data;
  }
  const raw = fs.readFileSync(filePath, 'utf8');
  return JSON.parse(raw);
}

function writeJson(filename, data) {
  ensureDataDir();
  const filePath = path.join(DATA_DIR, filename);
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2));
}

function newId() {
  return crypto.randomUUID();
}

function parsePointGoal(value) {
  if (value === undefined || value === null || value === '') return 21;
  const goal = Number(value);
  if (!Number.isInteger(goal) || goal < 1 || goal > 99) return null;
  return goal;
}

function cleanPlayerOrder(value) {
  if (!Array.isArray(value)) return [];
  const known = new Set(readJson(FILES.players).players.map((player) => player.id));
  const seen = new Set();
  const order = [];
  value.forEach((id) => {
    if (typeof id !== 'string') return;
    const trimmed = id.trim();
    if (!trimmed || seen.has(trimmed) || !known.has(trimmed)) return;
    seen.add(trimmed);
    order.push(trimmed);
  });
  return order;
}

// Settlements, cities and VP cards are tracked per game on the Player Standings table
// (game.builds[playerId] = { settlements, cities, victoryPoints }), not on rolls. Build fields
// sent with a roll (roadsBuilt, settlementsBuilt, citiesBuilt) are ignored; values already stored
// on older rolls are left untouched and still count toward that game's totals.
const GAME_COUNT_FIELDS = ['settlements', 'cities', 'victoryPoints'];
const GAME_COUNT_LABELS = { settlements: 'Settlements', cities: 'Cities', victoryPoints: 'Victory points' };
const MAX_GAME_COUNT = 999;

function parseAwardHolder(value) {
  if (value === null || value === '') return { id: null };
  if (typeof value !== 'string') return { error: 'Award holder must be a player id or null' };
  const id = value.trim();
  const known = readJson(FILES.players).players.some((player) => player.id === id);
  if (!known) return { error: 'Award holder must be a known player' };
  return { id };
}

// Resolves the "called it" fields for a roll. Returns { error } or { calledIt, calledById, calledByName }.
// existing is the roll being edited (if any) so a caller who has since been removed can be kept as-is.
function resolveCalledIt(calledIt, calledById, existing) {
  if (typeof calledIt !== 'boolean') {
    return { error: 'Called it must be true or false' };
  }
  if (!calledIt) {
    if (calledById !== undefined && calledById !== null && calledById !== '') {
      return { error: 'Called by is only allowed when Called it is checked' };
    }
    return { calledIt: false, calledById: null, calledByName: null };
  }
  const id = typeof calledById === 'string' ? calledById.trim() : '';
  if (!id) {
    return { error: 'Choose who called it' };
  }
  const player = readJson(FILES.players).players.find((entry) => entry.id === id);
  if (player) {
    return { calledIt: true, calledById: player.id, calledByName: player.name };
  }
  if (existing && existing.calledById === id && existing.calledByName) {
    return { calledIt: true, calledById: id, calledByName: existing.calledByName };
  }
  return { error: 'Called by must be a known player' };
}

// --- Players ---

app.get('/api/players', (req, res) => {
  res.json(readJson(FILES.players));
});

app.post('/api/players', (req, res) => {
  const { name } = req.body;
  if (!name || !name.trim()) {
    return res.status(400).json({ error: 'Player name is required' });
  }
  const data = readJson(FILES.players);
  const player = {
    id: newId(),
    name: name.trim(),
    createdAt: new Date().toISOString(),
  };
  data.players.push(player);
  writeJson(FILES.players, data);
  res.status(201).json(player);
});

app.delete('/api/players/:id', (req, res) => {
  const data = readJson(FILES.players);
  const index = data.players.findIndex((p) => p.id === req.params.id);
  if (index === -1) {
    return res.status(404).json({ error: 'Player not found' });
  }
  data.players.splice(index, 1);
  writeJson(FILES.players, data);
  res.json({ ok: true });
});

// --- Rolls ---

app.get('/api/rolls', (req, res) => {
  const data = readJson(FILES.rolls);
  const { gameId } = req.query;
  if (gameId) {
    data.rolls = data.rolls.filter((r) => r.gameId === gameId);
  }
  res.json(data);
});

app.post('/api/rolls', (req, res) => {
  const { playerId, playerName, value, gameId, knightPlayed, calledIt, calledById } = req.body;
  const rollValue = Number(value);
  if (!playerId || !playerName) {
    return res.status(400).json({ error: 'Player is required' });
  }
  if (!Number.isInteger(rollValue) || rollValue < 2 || rollValue > 12) {
    return res.status(400).json({ error: 'Roll must be an integer between 2 and 12' });
  }
  const called = resolveCalledIt(calledIt === undefined ? false : calledIt, calledById);
  if (called.error) {
    return res.status(400).json({ error: called.error });
  }
  const data = readJson(FILES.rolls);
  const roll = {
    id: newId(),
    playerId,
    playerName,
    value: rollValue,
    gameId: gameId || null,
    knightPlayed: knightPlayed === true,
    calledIt: called.calledIt,
    calledById: called.calledById,
    calledByName: called.calledByName,
    timestamp: new Date().toISOString(),
  };
  data.rolls.push(roll);
  writeJson(FILES.rolls, data);
  res.status(201).json(roll);
});

app.patch('/api/rolls/:id', (req, res) => {
  const body = req.body || {};
  const updates = {};

  if (body.value !== undefined) {
    const rollValue = Number(body.value);
    if (!Number.isInteger(rollValue) || rollValue < 2 || rollValue > 12) {
      return res.status(400).json({ error: 'Roll must be an integer between 2 and 12' });
    }
    updates.value = rollValue;
  }

  if (body.playerId !== undefined || body.playerName !== undefined) {
    const playerId = typeof body.playerId === 'string' ? body.playerId.trim() : '';
    const playerName = typeof body.playerName === 'string' ? body.playerName.trim() : '';
    if (!playerId || !playerName) {
      return res.status(400).json({ error: 'Player is required' });
    }
    updates.playerId = playerId;
    updates.playerName = playerName;
  }

  if (body.knightPlayed !== undefined) {
    if (typeof body.knightPlayed !== 'boolean') {
      return res.status(400).json({ error: 'Knight played must be true or false' });
    }
    updates.knightPlayed = body.knightPlayed;
  }

  const data = readJson(FILES.rolls);
  const roll = data.rolls.find((entry) => entry.id === req.params.id);
  if (!roll) {
    return res.status(404).json({ error: 'Roll not found' });
  }

  if (body.calledIt !== undefined || body.calledById !== undefined) {
    const calledIt = body.calledIt !== undefined ? body.calledIt : roll.calledIt === true;
    const calledById = body.calledById !== undefined
      ? body.calledById
      : (calledIt === true ? roll.calledById : undefined);
    const called = resolveCalledIt(calledIt, calledById, roll);
    if (called.error) {
      return res.status(400).json({ error: called.error });
    }
    Object.assign(updates, called);
  }

  if (Object.keys(updates).length === 0) {
    return res.status(400).json({ error: 'Nothing to update' });
  }

  Object.assign(roll, updates, { editedAt: new Date().toISOString() });
  writeJson(FILES.rolls, data);
  res.json(roll);
});

app.delete('/api/rolls/:id', (req, res) => {
  const data = readJson(FILES.rolls);
  const index = data.rolls.findIndex((roll) => roll.id === req.params.id);
  if (index === -1) {
    return res.status(404).json({ error: 'Roll not found' });
  }
  data.rolls.splice(index, 1);
  writeJson(FILES.rolls, data);
  res.json({ ok: true });
});

// --- Winners ---

app.get('/api/winners', (req, res) => {
  res.json(readJson(FILES.winners));
});

app.post('/api/winners', (req, res) => {
  const { playerId, playerName, gameId, winnerHadKnight } = req.body;
  if (!playerId || !playerName) {
    return res.status(400).json({ error: 'Player is required' });
  }
  const data = readJson(FILES.winners);
  const winner = {
    id: newId(),
    playerId,
    playerName,
    gameId: gameId || null,
    winnerHadKnight: winnerHadKnight === true,
    timestamp: new Date().toISOString(),
  };
  data.winners.push(winner);
  writeJson(FILES.winners, data);
  res.status(201).json(winner);
});

// --- Games ---

app.get('/api/games', (req, res) => {
  res.json(readJson(FILES.games));
});

app.post('/api/games', (req, res) => {
  const pointGoal = parsePointGoal(req.body && req.body.pointGoal);
  if (pointGoal === null) {
    return res.status(400).json({ error: 'Points to win must be a whole number from 1 to 99' });
  }
  const data = readJson(FILES.games);
  const game = {
    id: newId(),
    startedAt: new Date().toISOString(),
    endedAt: null,
    pointGoal,
    playerOrder: cleanPlayerOrder(req.body && req.body.playerOrder),
    longestRoadPlayerId: null,
    largestArmyPlayerId: null,
    coastToCoastPlayerId: null,
  };
  data.games.push(game);
  data.currentGameId = game.id;
  writeJson(FILES.games, data);
  res.status(201).json(game);
});

app.patch('/api/games/:id/goal', (req, res) => {
  const pointGoal = parsePointGoal(req.body && req.body.pointGoal);
  if (pointGoal === null) {
    return res.status(400).json({ error: 'Points to win must be a whole number from 1 to 99' });
  }
  const data = readJson(FILES.games);
  const game = data.games.find((entry) => entry.id === req.params.id);
  if (!game) {
    return res.status(404).json({ error: 'Game not found' });
  }
  game.pointGoal = pointGoal;
  writeJson(FILES.games, data);
  res.json(game);
});

app.patch('/api/games/:id/awards', (req, res) => {
  const body = req.body || {};
  const updates = {};
  for (const field of ['longestRoadPlayerId', 'largestArmyPlayerId', 'coastToCoastPlayerId']) {
    if (body[field] === undefined) continue;
    const holder = parseAwardHolder(body[field]);
    if (holder.error) {
      return res.status(400).json({ error: holder.error });
    }
    updates[field] = holder.id;
  }
  if (Object.keys(updates).length === 0) {
    return res.status(400).json({ error: 'Nothing to update' });
  }
  const data = readJson(FILES.games);
  const game = data.games.find((entry) => entry.id === req.params.id);
  if (!game) {
    return res.status(404).json({ error: 'Game not found' });
  }
  Object.assign(game, updates);
  writeJson(FILES.games, data);
  res.json(game);
});

app.patch('/api/games/:id/bias', (req, res) => {
  const bias = req.body && req.body.bias;
  if (typeof bias !== 'boolean') {
    return res.status(400).json({ error: 'Bias must be true or false' });
  }
  const data = readJson(FILES.games);
  const game = data.games.find((entry) => entry.id === req.params.id);
  if (!game) {
    return res.status(404).json({ error: 'Game not found' });
  }
  game.bias = bias;
  writeJson(FILES.games, data);
  res.json(game);
});

app.patch('/api/games/:id/builds', (req, res) => {
  const body = req.body || {};
  const playerId = typeof body.playerId === 'string' ? body.playerId.trim() : '';
  if (!playerId) {
    return res.status(400).json({ error: 'Player is required' });
  }
  const counts = {};
  for (const field of GAME_COUNT_FIELDS) {
    if (body[field] === undefined) continue;
    const count = body[field];
    if (!Number.isInteger(count) || count < 0 || count > MAX_GAME_COUNT) {
      return res.status(400).json({ error: `${GAME_COUNT_LABELS[field]} must be a whole number from 0 to ${MAX_GAME_COUNT}` });
    }
    counts[field] = count;
  }
  if (Object.keys(counts).length === 0) {
    return res.status(400).json({ error: 'Nothing to update' });
  }
  const data = readJson(FILES.games);
  const game = data.games.find((entry) => entry.id === req.params.id);
  if (!game) {
    return res.status(404).json({ error: 'Game not found' });
  }
  const inGame = Array.isArray(game.playerOrder) && game.playerOrder.includes(playerId);
  const known = readJson(FILES.players).players.some((player) => player.id === playerId);
  const rolledInGame = readJson(FILES.rolls).rolls.some((roll) => roll.gameId === game.id && roll.playerId === playerId);
  if (!inGame && !known && !rolledInGame) {
    return res.status(400).json({ error: 'Player is not part of this game' });
  }
  if (!game.builds || typeof game.builds !== 'object' || Array.isArray(game.builds)) {
    game.builds = {};
  }
  const current = game.builds[playerId] || {};
  game.builds[playerId] = {
    settlements: Number.isInteger(current.settlements) ? current.settlements : 0,
    cities: Number.isInteger(current.cities) ? current.cities : 0,
    victoryPoints: Number.isInteger(current.victoryPoints) ? current.victoryPoints : 0,
    ...counts,
  };
  writeJson(FILES.games, data);
  res.json(game);
});

app.patch('/api/games/:id/order', (req, res) => {
  const data = readJson(FILES.games);
  const game = data.games.find((g) => g.id === req.params.id);
  if (!game) {
    return res.status(404).json({ error: 'Game not found' });
  }
  game.playerOrder = cleanPlayerOrder(req.body && req.body.playerOrder);
  writeJson(FILES.games, data);
  res.json(game);
});

app.put('/api/games/:id/winner', (req, res) => {
  const body = req.body || {};
  const playerId = typeof body.playerId === 'string' ? body.playerId.trim() : '';
  if (!playerId) {
    return res.status(400).json({ error: 'Player is required' });
  }
  const gamesData = readJson(FILES.games);
  const game = gamesData.games.find((entry) => entry.id === req.params.id);
  if (!game) {
    return res.status(404).json({ error: 'Game not found' });
  }
  const playersData = readJson(FILES.players);
  const matchedPlayer = playersData.players.find((entry) => entry.id === playerId);
  const suppliedName = typeof body.playerName === 'string' ? body.playerName.trim() : '';
  const playerName = suppliedName || (matchedPlayer ? matchedPlayer.name : '');
  if (!playerName) {
    return res.status(400).json({ error: 'Player is required' });
  }

  const winnersData = readJson(FILES.winners);
  const existing = winnersData.winners.find((entry) => entry.gameId === game.id);
  if (existing) {
    existing.playerId = playerId;
    existing.playerName = playerName;
    existing.winnerHadKnight = body.winnerHadKnight === true;
    winnersData.winners = winnersData.winners.filter(
      (entry) => entry.gameId !== game.id || entry === existing
    );
    writeJson(FILES.winners, winnersData);
    return res.status(200).json(existing);
  }

  const winner = {
    id: newId(),
    playerId,
    playerName,
    gameId: game.id,
    winnerHadKnight: body.winnerHadKnight === true,
    timestamp: game.endedAt || new Date().toISOString(),
  };
  winnersData.winners.push(winner);
  writeJson(FILES.winners, winnersData);
  return res.status(201).json(winner);
});

app.patch('/api/games/:id/end', (req, res) => {
  const data = readJson(FILES.games);
  const game = data.games.find((g) => g.id === req.params.id);
  if (!game) {
    return res.status(404).json({ error: 'Game not found' });
  }
  game.endedAt = new Date().toISOString();
  if (data.currentGameId === game.id) {
    data.currentGameId = null;
  }
  writeJson(FILES.games, data);
  res.json(game);
});

app.delete('/api/games/:id', (req, res) => {
  const gamesData = readJson(FILES.games);
  const index = gamesData.games.findIndex((game) => game.id === req.params.id);
  if (index === -1) {
    return res.status(404).json({ error: 'Game not found' });
  }
  gamesData.games.splice(index, 1);
  if (gamesData.currentGameId === req.params.id) {
    gamesData.currentGameId = null;
  }
  writeJson(FILES.games, gamesData);

  const rollsData = readJson(FILES.rolls);
  rollsData.rolls = rollsData.rolls.filter((roll) => roll.gameId !== req.params.id);
  writeJson(FILES.rolls, rollsData);

  const winnersData = readJson(FILES.winners);
  winnersData.winners = winnersData.winners.filter((winner) => winner.gameId !== req.params.id);
  writeJson(FILES.winners, winnersData);

  res.json({ ok: true });
});

// --- Constitution / House Rules ---

app.get('/api/rules', (req, res) => {
  res.json(readJson(FILES.rules));
});

app.post('/api/rules', (req, res) => {
  const { title, body, proposedById, waitingDays } = req.body || {};
  if (!title || typeof title !== 'string' || !title.trim()) {
    return res.status(400).json({ error: 'Rule title is required' });
  }
  if (!body || typeof body !== 'string' || !body.trim()) {
    return res.status(400).json({ error: 'Rule wording is required' });
  }

  let days = 7;
  if (waitingDays !== undefined && waitingDays !== null && waitingDays !== '') {
    const parsed = Number(waitingDays);
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 365) {
      return res.status(400).json({ error: 'Waiting period must be a whole number of days from 0 to 365' });
    }
    days = parsed;
  }

  let proposer = null;
  if (proposedById !== undefined && proposedById !== null && proposedById !== '') {
    if (typeof proposedById !== 'string') {
      return res.status(400).json({ error: 'Invalid proposer' });
    }
    const trimmedId = proposedById.trim();
    if (trimmedId) {
      proposer = readJson(FILES.players).players.find((p) => p.id === trimmedId) || null;
      if (!proposer) {
        return res.status(400).json({ error: 'Proposer must be a known player' });
      }
    }
  }

  const proposedAt = new Date().toISOString();
  const eligibleAt = new Date(Date.parse(proposedAt) + days * 86400000).toISOString();
  const data = readJson(FILES.rules);
  if (!Array.isArray(data.rules)) data.rules = [];

  const rule = {
    id: newId(),
    articleNumber: null,
    title: title.trim(),
    body: body.trim(),
    proposedById: proposer ? proposer.id : null,
    proposedByName: proposer ? proposer.name : null,
    waitingDays: days,
    proposedAt,
    eligibleAt,
    status: 'proposed',
    votes: {},
    decidedAt: null,
    repealedAt: null,
  };

  data.rules.push(rule);
  writeJson(FILES.rules, data);
  res.status(201).json(rule);
});

app.put('/api/rules/:id/vote', (req, res) => {
  const { playerId, vote } = req.body || {};
  const data = readJson(FILES.rules);
  const rule = (data.rules || []).find((r) => r.id === req.params.id);
  if (!rule) return res.status(404).json({ error: 'Rule not found' });
  if (rule.status !== 'proposed') {
    return res.status(400).json({ error: 'Voting is only open for proposed rules' });
  }
  if (!playerId || typeof playerId !== 'string') {
    return res.status(400).json({ error: 'Player is required' });
  }
  const player = readJson(FILES.players).players.find((p) => p.id === playerId.trim());
  if (!player) return res.status(404).json({ error: 'Player not found' });
  if (vote !== 'yes' && vote !== 'no' && vote !== null) {
    return res.status(400).json({ error: 'Vote must be yes, no, or null' });
  }

  if (!rule.votes || typeof rule.votes !== 'object') rule.votes = {};
  const existing = rule.votes[player.id];
  if (vote === null || (existing && existing.vote === vote)) {
    delete rule.votes[player.id];
  } else {
    rule.votes[player.id] = {
      vote,
      playerName: player.name,
      votedAt: new Date().toISOString(),
    };
  }

  writeJson(FILES.rules, data);
  res.json(rule);
});

app.patch('/api/rules/:id/status', (req, res) => {
  const { status } = req.body || {};
  const data = readJson(FILES.rules);
  const rule = (data.rules || []).find((r) => r.id === req.params.id);
  if (!rule) return res.status(404).json({ error: 'Rule not found' });

  if (status === 'approved') {
    if (rule.status !== 'proposed') {
      return res.status(400).json({ error: 'Only proposed rules can be approved' });
    }
    if (Date.now() < Date.parse(rule.eligibleAt)) {
      return res.status(400).json({ error: 'Waiting period has not passed yet' });
    }
    const maxArticle = (data.rules || []).reduce(
      (max, r) => (typeof r.articleNumber === 'number' && r.articleNumber > max ? r.articleNumber : max),
      0
    );
    rule.articleNumber = maxArticle + 1;
    rule.status = 'approved';
    rule.decidedAt = new Date().toISOString();
  } else if (status === 'rejected') {
    if (rule.status !== 'proposed') {
      return res.status(400).json({ error: 'Only proposed rules can be rejected' });
    }
    rule.status = 'rejected';
    rule.decidedAt = new Date().toISOString();
  } else if (status === 'repealed') {
    if (rule.status !== 'approved') {
      return res.status(400).json({ error: 'Only active rules can be repealed' });
    }
    rule.status = 'repealed';
    rule.repealedAt = new Date().toISOString();
  } else {
    return res.status(400).json({ error: 'Status must be approved, rejected, or repealed' });
  }

  writeJson(FILES.rules, data);
  res.json(rule);
});

app.delete('/api/rules/:id', (req, res) => {
  const data = readJson(FILES.rules);
  const idx = (data.rules || []).findIndex((r) => r.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Rule not found' });
  if (data.rules[idx].status !== 'proposed') {
    return res.status(400).json({ error: 'Only proposed rules can be deleted' });
  }
  data.rules.splice(idx, 1);
  writeJson(FILES.rules, data);
  res.json({ ok: true });
});

app.listen(PORT, () => {
  ensureDataDir();
  console.log(`Dice Timer running at http://localhost:${PORT}`);
});