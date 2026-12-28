/**
 * QuizGame API. One POST endpoint: a JSON body with an `action`, sent as text/plain to avoid preflight.
 * The rules live in ../_shared and every change runs as one step in a Postgres function.
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import {
  cleanAnswer, isTooClose, MAX_PLAYERS, mergeSettings, normalise, shuffleTeams, sitOutLimit,
} from "../_shared/rules.mjs";
import {
  closeVoting, closeWriting, isDue, openQuestion, pausePatch, playAgain, playerView, present, resumePatch,
  setterOf, settingsOf, startProblem, toStage, tvView,
} from "../_shared/stages.mjs";
import { checkQuestion } from "../_shared/submissions.mjs";

// deno-lint-ignore no-explicit-any
type Any = any;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

/** An error whose message is meant for the player. */
class UserError extends Error {
  constructor(message: string, public code = "") {
    super(message);
  }
}

/* ---------- Database ---------- */

const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  db: { schema: "quizgame" },
  auth: { persistSession: false },
});

async function db(fn: string, args: Any): Promise<Any> {
  const { data, error } = await supabase.rpc(fn, { p: args });
  if (error) throw new Error(`${fn}: ${error.message}`);
  return data;
}

async function load(code: unknown) {
  const snap = await db("load_game", { code: String(code || "") });
  if (!snap) throw new UserError("That room doesn't exist", "NO_ROOM");
  return snap;
}

/** Works out a change from the latest state and applies it, trying again if something else got in first. */
async function change(snap: Any, work: (s: Any) => Any): Promise<Any> {
  for (let i = 0; i < 6; i++) {
    const patch = await work(snap);
    if (!patch) return snap;
    const next = await db("commit_game", { game_id: snap.game.id, version: snap.game.version, ...patch });
    if (!next.stale) return next;
    snap = await load(snap.game.code);
  }
  throw new UserError("The game is busy. Please try again");
}

/** Ends the write or vote stage if everyone has finished or time is up. Any screen's request can do this. */
function settle(snap: Any) {
  if (!isDue(snap, Date.now())) return snap;
  return change(snap, (s) => isDue(s, Date.now()) ? closeStage(s) : null);
}

function closeStage(s: Any) {
  return s.game.stage === "write" ? closeWriting(s, Date.now()) : closeVoting(s, Date.now());
}

async function nextQuestion(s: Any) {
  if (s.game.stage !== "lobby" && s.game.round_no >= settingsOf(s).questions) return toStage("final", Date.now());
  const { categories, source } = settingsOf(s);
  const question = await db("pick_question", {
    game_id: s.game.id, categories, source, sit_out_limit: sitOutLimit(settingsOf(s)),
  });
  if (question) return openQuestion(s, question, Date.now());
  if (s.game.stage === "lobby") throw new UserError("There are no unused questions in those categories");
  return toStage("final", Date.now());
}

/* ---------- Players' actions ---------- */

function who(snap: Any, token: unknown) {
  const player = present(snap).find((p: Any) => p.token === token);
  if (!player) throw new UserError("You are no longer in this game", "NOT_IN_GAME");
  return player;
}

const inPlay = (s: Any) => !["lobby", "final"].includes(s.game.stage);

/** Actions for the host only. Each returns a patch, or null for no change. */
const HOST: Record<string, (s: Any, b: Any) => Any> = {
  settings(s, b) {
    const settings = mergeSettings(s.game.settings, b.settings, s.game.stage !== "lobby");
    const patch: Any = { game: { settings } };
    if (settings.teams && settings.teams !== s.game.settings.teams) patch.players = shuffleTeams(present(s), settings.teams);
    return patch;
  },
  /** Uses a family's questions, or stops using them if the code is empty. */
  async family(s, b) {
    if (s.game.stage !== "lobby") return null;
    const code = String(b.familyCode || "").replace(/[^a-z]/gi, "");
    const family = code ? await db("find_family", { code }) : null;
    if (code && !family) throw new UserError("That family code isn't right");
    const id = family?.id ?? null;
    if (id === s.game.family_id) return null;
    return {
      game: { family_id: id, settings: mergeSettings(s.game.settings, { source: id ? "family" : "library" }) },
      players: s.players.map((p: Any) => ({ id: p.id, setter_id: null })),
    };
  },
  shuffle(s) {
    return s.game.stage === "lobby" && settingsOf(s).teams
      ? { players: shuffleTeams(present(s), settingsOf(s).teams) } : null;
  },
  start(s) {
    if (s.game.stage !== "lobby") return null;
    const problem = startProblem(s);
    if (problem) throw new UserError(problem);
    return nextQuestion(s);
  },
  // `stage` and `roundNo` say what the host was looking at, so a double tap can't skip a stage.
  next(s, b) {
    if (s.game.stage !== b.stage || s.game.round_no !== b.roundNo) return null;
    switch (s.game.stage) {
      case "write": case "vote": return closeStage(s);
      case "reveal": return s.game.round_no >= settingsOf(s).questions
        ? toStage("final", Date.now()) : toStage("scores", Date.now());
      case "scores": return nextQuestion(s);
      default: return null;
    }
  },
  skip(s, b) {
    return ["write", "vote"].includes(s.game.stage) && s.game.round_no === b.roundNo ? nextQuestion(s) : null;
  },
  pause(s) {
    return ["write", "vote"].includes(s.game.stage) && !s.game.paused ? pausePatch(s, Date.now()) : null;
  },
  resume(s) {
    return s.game.paused ? resumePatch(s, Date.now()) : null;
  },
  remove(s, b) {
    return b.playerId === s.game.host_id ? null : leaving(s, b.playerId);
  },
  end(s) {
    return inPlay(s) ? toStage("final", Date.now()) : null;
  },
  again(s) {
    return s.game.stage === "final" ? playAgain(s, Date.now()) : null;
  },
};

function leaving(s: Any, id: string) {
  const patch: Any = { players: [{ id, left_at: new Date().toISOString() }] };
  if (s.game.host_id === id) patch.game = { host_id: present(s).find((p: Any) => p.id !== id)?.id ?? null };
  return patch;
}

const ANYONE: Record<string, (s: Any, b: Any, me: Any) => Any> = {
  team(s, b, me) {
    const team = Number(b.team);
    if (s.game.stage !== "lobby" || !(team >= 1 && team <= settingsOf(s).teams)) return null;
    return { players: [{ id: me.id, team }] };
  },
  /** Says which of the family's questions this player sent in, or none. */
  claim(s, b, me) {
    const id = b.setterId || null;
    if (id === (me.setter_id || null)) return null;
    if (id) {
      if (!s.family?.setters.some((x: Any) => x.id === id)) return null;
      const other = present(s).find((p: Any) => p.setter_id === id);
      if (other) throw new UserError(other.name + " has already chosen that name");
    }
    return { players: [{ id: me.id, setter_id: id }] };
  },
  takeHost: (_s, _b, me) => ({ game: { host_id: me.id } }),
  leave: (s, _b, me) => leaving(s, me.id),
};

async function submit(snap: Any, me: Any, body: Any) {
  const { stage } = snap.game;
  if (stage !== body.stage || snap.game.round_no !== body.roundNo) throw new UserError("Too late, time is up", "TOO_LATE");
  if (setterOf(snap) === me.id) throw new UserError("You set this question, so you sit it out");
  const row: Any = { game_id: snap.game.id, round_id: snap.game.round_id, player_id: me.id, stage };
  if (stage === "write") {
    row.text = cleanAnswer(body.text);
    if (!normalise(row.text)) throw new UserError("Type an answer first");
    if (isTooClose(row.text, snap.question)) throw new UserError("Too close to the real answer, try another", "TOO_CLOSE");
  } else {
    const option = snap.round.options.find((o: Any) => o.key === body.option);
    if (!option || option.authors.includes(me.id)) throw new UserError("Choose one of the answers");
    row.option_key = option.key;
  }
  const saved = await db("submit", row);
  if (saved.error) throw new UserError("Too late, time is up", "TOO_LATE");
}

async function handle(body: Any): Promise<Any> {
  const action = String(body.action || "");
  if (action === "createRoom") return db("create_room", {});
  if (action === "adminLogin") return adminResult(await db("admin_login", { password: String(body.password || "") }));
  if (action === "admin") return adminResult(await db("admin", body));
  if (action === "setter") return setter(body);
  if (action === "tv") return tvView(await settle(await load(body.code)), Date.now());

  if (action === "join") {
    const name = String(body.name || "").replace(/\s+/g, " ").trim().slice(0, 16);
    if (!name) throw new UserError("Type your name first");
    const joined = await db("join_game", { code: String(body.code || ""), name, reclaim: body.reclaim === true, max: MAX_PLAYERS });
    if (joined.error === "NO_ROOM") throw new UserError("That room doesn't exist", "NO_ROOM");
    if (joined.error === "NAME_TAKEN") throw new UserError("Someone here is already called " + name, "NAME_TAKEN");
    if (joined.error) throw new UserError("This room is full");
    return joined;
  }

  let snap = await load(body.code);
  const me = who(snap, body.token);
  if (action === "submit") {
    await submit(snap, me, body);
    snap = await load(body.code);
  } else if (action === "flag") {
    if (snap.question && settingsOf(snap).reports && ["reveal", "scores"].includes(snap.game.stage)) {
      await db("flag_question", { question_id: snap.question.id, reason: String(body.reason || "") });
    }
  } else if (HOST[action]) {
    snap = await change(snap, (s) => {
      if (s.game.host_id !== me.id) throw new UserError("Only the host can do that", "NOT_HOST");
      return HOST[action](s, body);
    });
  } else if (ANYONE[action]) {
    snap = await change(snap, (s) => ANYONE[action](s, body, who(s, body.token)));
    if (action === "leave") return {};
  } else if (action !== "state") {
    throw new UserError("Unknown action");
  }
  snap = await settle(snap);
  return playerView(snap, who(snap, body.token), Date.now());
}

const SETTER_ERRORS: Record<string, string> = {
  NO_FAMILY: "This link doesn't work. Ask for a new one",
  NAME_TAKEN: "Someone has already used that name",
  NOT_SETTER: "Please enter your name again",
  FULL: "Too many people have used this link",
  DUPLICATE: "That question has already been sent in",
  TOO_MANY: "You have sent in as many questions as we can take",
};

/** The page for sending in family questions. */
async function setter(body: Any) {
  const args: Any = { op: String(body.op || ""), key: String(body.key || ""), token: String(body.token || "") };
  if (args.op === "join") {
    args.name = String(body.name || "").replace(/\s+/g, " ").trim().slice(0, 16);
    if (!args.name) throw new UserError("Type your name first");
  }
  if (args.op === "remove") args.id = String(body.id || "");
  if (args.op === "save") {
    const { question, problem } = checkQuestion(body.question);
    if (problem) throw new UserError(problem);
    args.question = question;
  }
  const result = await db("setter", args);
  if (result.error) throw new UserError(SETTER_ERRORS[result.error] || result.error, result.error);
  return result;
}

function adminResult(result: Any) {
  if (result.error === "NOT_SIGNED_IN") throw new UserError("Please sign in again", "NOT_SIGNED_IN");
  if (result.error) throw new UserError(result.error);
  return result;
}

function reply(body: unknown) {
  return new Response(JSON.stringify(body), { headers: { ...CORS, "Content-Type": "application/json" } });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    return reply({ data: await handle(JSON.parse(await req.text() || "{}")) });
  } catch (e) {
    if (e instanceof UserError) return reply({ error: e.message, code: e.code });
    console.error(e);
    return reply({ error: "Something went wrong. Please try again", code: "SERVER" });
  }
});
