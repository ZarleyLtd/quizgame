/**
 * The admin's list of games. Pure functions over quizgame.admin_games():
 * { open: [record], past: [record with completed and ended_at], nicknames: { account id: nickname } }.
 */
import { teamScores } from './rules.mjs';
import { ranked, settingsOf } from './stages.mjs';
import { total } from './master.mjs';

const IDLE_MS = 2 * 3600 * 1000; // a game with no activity for this long has been abandoned

/** current, completed or partial. Nothing for a lobby that everyone has walked away from. */
export function statusOf(record, now) {
  if (record.stage === 'final') return record.completed ? 'completed' : 'partial';
  if (now - Date.parse(record.updated_at) < IDLE_MS) return 'current';
  return record.stage === 'lobby' ? null : 'partial';
}

function summary(record, nicknames, now) {
  const settings = settingsOf({ game: record });
  const master = settings.mode === 'master';
  const lobby = record.stage === 'lobby';
  const began = Date.parse(record.started_at);
  // Not those who had already gone before this game began.
  const people = record.players.filter((p) => !p.left_at || (!lobby && Date.parse(p.left_at) >= began));
  const host = people.find((p) => p.id === record.host_id);
  const snap = { game: record };
  const playing = master ? people.filter((p) => p !== host) : people;
  const score = (p) => (!master ? p.truth_score + p.fool_score : settings.teams ? 0 : total(snap, p.id));
  const teams = !settings.teams ? [] : master
    ? Array.from({ length: settings.teams }, (_, i) => ({ team: i + 1, score: total(snap, 't' + (i + 1)) }))
    : teamScores(people, settings).map(({ team, score }) => ({ team, score }));
  return {
    status: statusOf(record, now), code: record.code, title: settings.title, mode: settings.mode, lobby,
    at: master ? record.quiz?.round || 0 : record.round_no, of: master ? settings.rounds : settings.questions,
    startedAt: record.started_at, lastAt: record.ended_at || record.updated_at,
    host: host ? { name: host.name, account: nicknames[host.account_id] || null } : null,
    teams: ranked(teams.filter((t) => playing.some((p) => p.team === t.team))),
    // In QuizMaster mode a team shares one score, so its players have none of their own.
    players: ranked(playing.map((p) => ({
      name: p.name, account: nicknames[p.account_id] || null, team: settings.teams ? p.team : null, left: !!p.left_at, score: score(p),
    }))).map((p) => (master && settings.teams ? { ...p, rank: null, score: null } : p)),
  };
}

export function gamesList({ open, past, nicknames }, now) {
  return [...open, ...past].map((r) => summary(r, nicknames, now)).filter((g) => g.status && g.players.length)
    .sort((a, b) => Date.parse(b.lastAt) - Date.parse(a.lastAt));
}
