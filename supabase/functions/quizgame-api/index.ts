/**
 * QuizGame API. One POST endpoint: a JSON body with an `action`, sent as text/plain to avoid preflight.
 * The rules live in ../_shared and every change runs as one step in a Postgres function.
 */
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";
import { cleanCode, cleanNickname, nicknameProblem, passwordProblem } from "../_shared/accounts.mjs";
import {
  cleanAnswer, isTooClose, MAX_ANSWER_LENGTH, MAX_PLAYERS, mergeSettings, normalise, shuffleTeams, sitOutLimit,
} from "../_shared/rules.mjs";
import {
  closeVoting, closeWriting, hostOf, isDue, leaving, openQuestion, pausePatch, playAgain, playerView, present,
  replayPatch, resumePatch, setterOf, settingsOf, startProblem, toStage, tvView,
} from "../_shared/stages.mjs";
import { checkEdit, checkList, checkReport, checkReview, isId } from "../_shared/feedback.mjs";
import { gamesList } from "../_shared/games.mjs";
import * as Master from "../_shared/master.mjs";
import { QUICK_SAMPLES, readQuestions } from "../_shared/spreadsheet.mjs";
import { checkQuestion, fileKind, PICTURE } from "../_shared/submissions.mjs";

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

/** Ends the write or vote stage if everyone has finished or time is up, or asks QuizMaster mode's next question. Any screen's request can do this. */
function settle(snap: Any) {
  const due = (s: Any) => isDue(s, Date.now()) || Master.isDue(s, Date.now());
  return due(snap) ? change(snap, (s) => due(s) ? closeStage(s) : null) : snap;
}

function closeStage(s: Any) {
  if (s.game.stage === "quiz") return Master.timeUp(s, Date.now());
  return s.game.stage === "write" ? closeWriting(s, Date.now()) : closeVoting(s, Date.now());
}

async function nextQuestion(s: Any) {
  if (s.game.stage !== "lobby" && s.game.round_no >= settingsOf(s).questions) return toStage("final", Date.now());
  const { categories, source, mode } = settingsOf(s);
  const quick = mode === "quick";
  const question = await db("pick_question", {
    game_id: s.game.id, categories, source, sit_out_limit: sitOutLimit(settingsOf(s)),
    min_samples: quick ? QUICK_SAMPLES : 0,
  });
  if (question) {
    if (question.picture) question.pictureUrl = (await links([question.picture], 24 * 3600))[0];
    return openQuestion(s, question, Date.now());
  }
  if (s.game.stage === "lobby") {
    throw new UserError("There are no unused questions in those categories" + (quick ? ` with ${QUICK_SAMPLES} or more wrong answers, which Quick quiz needs` : ""));
  }
  return toStage("final", Date.now());
}

/* ---------- QuizMaster mode ---------- */

const isMaster = Master.isMaster;

async function pickForRound(s: Any, round: number, count: number) {
  const questions = await db("quiz_pick", Master.wanted(s, round, count));
  const pictured = questions.filter((q: Any) => q.picture);
  const urls = await links(pictured.map((q: Any) => q.picture), 24 * 3600);
  pictured.forEach((q: Any, i: number) => q.pictureUrl = urls[i]);
  return questions;
}

async function startRound(s: Any, round: number) {
  const questions = await pickForRound(s, round, settingsOf(s).perRound);
  if (!questions.length) {
    throw new UserError(`There are no unused questions for round ${round} (${Master.categoryName(s, round)}). Choose another category for it`);
  }
  return Master.openRound(s, round, questions, Date.now());
}

/** The same game with another round's questions and answers, for looking back. */
function withRound(s: Any, round: unknown) {
  const n = Number(round);
  if (!s.game.quiz || !n || n === s.game.quiz.round) return s;
  return db("load_game", { code: s.game.code, quiz_round: n });
}

/** Whether the quizmaster was looking at this round, so that a late or double tap does nothing. */
const sameRound = (s: Any, b: Any) => !!s.game.quiz && s.game.quiz.round === b.round;

const MASTER: Record<string, (s: Any, b: Any) => Any> = {
  quizShow: (s, b) => sameRound(s, b) ? Master.showPatch(s, Number(b.to), Date.now()) : null,
  async quizSwap(s, b) {
    if (!sameRound(s, b)) return null;
    const [question] = await pickForRound(s, b.round, 1);
    if (!question) throw new UserError("There are no other unused questions in this category");
    return Master.swapPatch(s, String(b.id), question);
  },
  quizFinal: (s, b) => sameRound(s, b) ? Master.finalPatch(s, Number(b.secs), Date.now()) : null,
  quizComplete: (s, b) => sameRound(s, b) ? Master.completePatch(s, Date.now()) : null,
  async quizMark(s, b) {
    const patch = Master.markPatch(await withRound(s, b.round), b);
    // Once the scores are out, a changed mark shows everywhere.
    return patch && { ...patch, ...(["quiz", "check"].includes(s.game.stage) && sameRound(s, b) ? { quiet: true } : {}) };
  },
  quizSeen(s, b) {
    const patch = sameRound(s, b) ? Master.seenPatch(s, b.seen) : null;
    return patch && { ...patch, quiet: true };
  },
  quizChecked: (s, b) => sameRound(s, b) ? Master.checkedPatch(s, b.seen, Date.now()) : null,
  quizScores: (s, b) => sameRound(s, b) && s.game.stage === "answers" ? toStage("scores", Date.now()) : null,
};

/** Saves a player's or team's answer. It can be changed until the round is completed. */
async function quizAnswer(s: Any, me: Any, body: Any) {
  if (!s.game.quiz || me.id === s.game.host_id) throw new UserError("The quizmaster doesn't play");
  const saved = await db("quiz_answer", {
    game_id: s.game.id, round_id: String(body.id || ""), entrant: Master.entrantOf(s, me), player_id: me.id,
    text: String(body.text || "").replace(/\s+/g, " ").trim().slice(0, MAX_ANSWER_LENGTH),
  });
  if (saved.error) throw new UserError("Too late, this round has closed", "TOO_LATE");
}

/* ---------- Pictures and sounds ---------- */

const bucket = (name = "quizgame") => supabase.storage.from(name);
const MAX_PICTURE = 200 * 1024; // browsers aim for half this
const MAX_FILE = 500 * 1024;    // 10 seconds of sound is about 430 KB

/** Saves a picture or sound that the browser has already made small, and returns the name to save with the question. */
async function addPicture(body: Any) {
  const data = String(body.data || "");
  if (data.length > MAX_FILE * 1.4) throw new UserError("That file is too big");
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  } catch {
    throw new UserError("That file didn't arrive properly. Please try again");
  }
  const kind = fileKind(bytes);
  if (!kind) throw new UserError("That isn't a picture or sound we can use");
  if (bytes.length > (kind.ending === ".jpg" ? MAX_PICTURE : MAX_FILE)) throw new UserError("That file is too big");
  const path = crypto.randomUUID() + kind.ending;
  const { strays } = accountResult(await db("add_media", {
    path, token: String(body.token || ""), ...(body.setterToken ? { setter_token: String(body.setterToken) } : {}),
  }));
  const { error } = await bucket().upload(path, bytes, { contentType: kind.type, cacheControl: "86400" });
  if (error) throw new Error("upload: " + error.message);
  if (strays.length) await bucket().remove(strays);
  return { picture: path };
}

/** Temporary links, in the same order. */
async function links(paths: string[], seconds: number, from = "quizgame"): Promise<(string | null)[]> {
  if (!paths.length) return [];
  const { data, error } = await bucket(from).createSignedUrls(paths, seconds);
  if (error) throw new Error("links: " + error.message);
  return paths.map((path) => data.find((d: Any) => d.path === path)?.signedUrl || null);
}

/** Adds a link to each question that has a picture, for the pages where questions are edited. */
async function withLinks(result: Any) {
  const pictured = (result.questions || []).filter((q: Any) => q.picture);
  const urls = await links(pictured.map((q: Any) => q.picture), 3600);
  pictured.forEach((q: Any, i: number) => q.pictureUrl = urls[i]);
  return result;
}

/* ---------- Players' actions ---------- */

function who(snap: Any, token: unknown) {
  const player = present(snap).find((p: Any) => p.token === token);
  if (!player) throw new UserError("You are no longer in this game", "NOT_IN_GAME");
  return player;
}

const inPlay = (s: Any) => !["lobby", "final"].includes(s.game.stage);

/** Everyone who takes part. A quizmaster doesn't. */
const playing = (s: Any, settings = settingsOf(s)) => settings.mode === "master" ? Master.contestants(s) : present(s);

/** Actions for the host only. Each returns a patch, or null for no change. */
const HOST: Record<string, (s: Any, b: Any) => Any> = {
  settings(s, b) {
    const settings = mergeSettings(s.game.settings, b.settings, s.game.stage !== "lobby");
    const patch: Any = { game: { settings } };
    // Switching the timer off stops the one that is running. Other changes start with the next question.
    if (s.game.stage === "quiz" && !settings.quizSecs && !s.game.quiz.closing) Object.assign(patch.game, { deadline: null, paused: false, left_ms: null });
    if (settings.teams && settings.teams !== s.game.settings.teams) patch.players = shuffleTeams(playing(s, settings), settings.teams);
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
      ? { players: shuffleTeams(playing(s), settingsOf(s).teams) } : null;
  },
  start(s) {
    if (s.game.stage !== "lobby") return null;
    const problem = isMaster(s) ? Master.startProblem(s) : startProblem(s);
    if (problem) throw new UserError(problem);
    return isMaster(s) ? startRound(s, 1) : nextQuestion(s);
  },
  // `stage` and `roundNo` say what the host was looking at, so a double tap can't skip a stage.
  next(s, b) {
    if (s.game.stage !== b.stage || s.game.round_no !== b.roundNo) return null;
    if (s.game.stage === "answers") return Master.nextAnswer(s, Date.now());
    if (s.game.stage === "scores" && isMaster(s)) {
      const { round } = s.game.quiz;
      return round >= settingsOf(s).rounds ? toStage("final", Date.now()) : startRound(s, round + 1);
    }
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
    const timed = ["write", "vote"].includes(s.game.stage) || (s.game.stage === "quiz" && s.game.deadline);
    return timed && !s.game.paused ? pausePatch(s, Date.now()) : null;
  },
  resume(s) {
    return s.game.paused ? resumePatch(s, Date.now()) : null;
  },
  replay: (s) => replayPatch(s, Date.now()),
  remove(s, b) {
    return b.playerId === hostOf(s) ? null : leaving(s, b.playerId, Date.now());
  },
  end(s) {
    if (!inPlay(s)) return null;
    return isMaster(s) ? Master.endPatch(s, Date.now()) : toStage("final", Date.now());
  },
  again(s) {
    return s.game.stage === "final" ? playAgain(s, Date.now()) : null;
  },
  ...MASTER,
};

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
  leave: (s, _b, me) => leaving(s, me.id, Date.now()),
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

async function handle(body: Any, ip: string): Promise<Any> {
  const action = String(body.action || "");
  if (action === "createRoom") return db("create_room", {});
  if (action === "account") return account(body, ip);
  if (action === "admin") return admin(body);
  if (action === "setter") return setter(body);
  if (action === "picture") return addPicture(body);
  if (action === "invites") return accountResult(await db("host_invites", body));
  if (action === "bulk") return bulk(body);
  if (FEEDBACK[action]) return FEEDBACK[action](body);
  if (action === "tv") {
    const s = await settle(await load(body.code));
    return (isMaster(s) ? Master.tvView : tvView)(s, Date.now());
  }

  if (action === "join") {
    const name = String(body.name || "").replace(/\s+/g, " ").trim().slice(0, 16);
    if (!name) throw new UserError("Type your name first");
    const joined = await db("join_game", { code: String(body.code || ""), name, reclaim: body.reclaim === true, max: MAX_PLAYERS, session: body.session });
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
  } else if (action === "quizAnswer") {
    await quizAnswer(snap, me, body);
    snap = await load(body.code);
  } else if (action === "quizReview") {
    if (hostOf(snap) !== me.id) throw new UserError("Only the host can do that", "NOT_HOST");
    return { round: Number(body.round), marking: Master.masterSheet(await withRound(snap, body.round)) };
  } else if (action === "flag") {
    if (snap.question && settingsOf(snap).reports && ["reveal", "scores"].includes(snap.game.stage)) {
      await db("flag_question", { question_id: snap.question.id, reason: String(body.reason || "") });
    }
  } else if (HOST[action]) {
    snap = await change(snap, (s) => {
      if (hostOf(s) !== me.id) throw new UserError("Only the host can do that", "NOT_HOST");
      return HOST[action](s, body);
    });
  } else if (ANYONE[action]) {
    if (action === "takeHost") {
      const linked = await db("link_session", { player_id: me.id, session: body.session });
      if (linked.error) throw new UserError("Connect with a host account first", "NOT_CONNECTED");
      snap = await load(body.code);
    }
    snap = await change(snap, (s) => ANYONE[action](s, body, who(s, body.token)));
    if (action === "leave") return {};
  } else if (action !== "state") {
    throw new UserError("Unknown action");
  }
  snap = await settle(snap);
  return (isMaster(snap) ? Master.playerView : playerView)(snap, who(snap, body.token), Date.now());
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
  return withLinks(result);
}

/* ---------- Accounts ---------- */

const ACCOUNT_ERRORS: Record<string, string> = {
  WRONG: "Nickname or password is wrong",
  WRONG_CURRENT: "Current password is wrong",
  LOCKED: "Too many attempts. Try again in a few minutes",
  BAD_INVITE: "That invite code is wrong, used or out of date. Ask for a new one",
  BAD_RESET: "Nickname or reset code is wrong, or the code is out of date",
  NICKNAME_TAKEN: "That nickname is already taken",
  NOT_CONNECTED: "Please connect again",
  NOT_ADMIN: "This needs an admin account",
  NOT_SETTER: "Please enter your name again",
};

function accountResult(result: Any) {
  if (result.error) throw new UserError(ACCOUNT_ERRORS[result.error] || result.error, result.error);
  return result;
}

/** Slows down guessing from one address. Each server instance counts separately, and the database also locks accounts. */
const attempts = new Map<string, { count: number; until: number }>();
function limitAttempts(ip: string) {
  const now = Date.now();
  const seen = attempts.get(ip);
  if (!seen || seen.until < now) {
    if (attempts.size > 5000) attempts.clear();
    attempts.set(ip, { count: 1, until: now + 15 * 60_000 });
  } else if (++seen.count > 40) {
    throw new UserError(ACCOUNT_ERRORS.LOCKED, "LOCKED");
  }
}

async function account(body: Any, ip: string) {
  const op = String(body.op || "");
  const args: Any = {
    op, token: String(body.token || ""), nickname: cleanNickname(body.nickname), code: cleanCode(body.code),
    password: String(body.password || ""), current: String(body.current || ""),
  };
  if (!["whoami", "signout"].includes(op)) limitAttempts(ip);
  const problem = (op === "register" && nicknameProblem(args.nickname)) ||
    (["register", "reset", "password"].includes(op) && passwordProblem(args.password));
  if (problem) throw new UserError(problem);
  return accountResult(await db("account", args));
}

async function admin(body: Any) {
  if (body.op === "games") return { games: gamesList(accountResult(await db("admin_games", body)), Date.now()) };
  if (["invite_add", "account_role"].includes(body.op) && !["host", "admin"].includes(body.role)) {
    throw new UserError("Choose Host or Admin");
  }
  const fn = body.op === "delete" ? "delete_question" : ["save", "import"].includes(body.op) ? "admin_questions" : "admin";
  return withLinks(accountResult(await db(fn, body)));
}

/** Loading many questions from a spreadsheet, for hosts and admins. `check` says what would happen without saving. */
async function bulk(body: Any) {
  const args: Any = { op: String(body.op || ""), token: String(body.token || "") };
  args.category = String(body.category || "").replace(/\s+/g, " ").trim().slice(0, 30);
  if (!["check", "load"].includes(args.op)) return accountResult(await db("bulk_questions", args));

  const text = String(body.text || "");
  if (text.length > 400_000) throw new UserError("That is too much at once. Split it into smaller files");
  const read = readQuestions(text);
  const { problems, few } = read;
  const pictures = [...new Set(read.questions.map((q: Any) => q.picture).filter(Boolean))];
  let questions: Any[] = read.questions;
  if (args.op === "load") {
    // Each file name becomes the stored picture. A question whose picture didn't come is left out.
    const stored = (name: string) => PICTURE.test(body.pictures?.[name]) ? body.pictures[name] : null;
    questions = questions.map((q) => q.picture ? { ...q, picture: stored(q.picture), wanted: true } : q)
      .filter((q) => q.picture || !q.wanted);
  }
  if (args.op === "load") {
    if (!args.category) throw new UserError("Give the questions a category first");
    if (!questions.length) throw new UserError("There are no questions to load");
  }
  const result = accountResult(await db("bulk_questions", { ...args, questions }));
  return { ...result, problems: problems.slice(0, 50), problemCount: problems.length, few, pictures, example: questions[0] || null };
}

/* ---------- Feedback reports ---------- */

const REPORTS = "quizgame-feedback";
const MAX_REPORT_PICTURE = 1024 * 1024;

const FEEDBACK_ERRORS: Record<string, string> = {
  NO_REPORT: "That report doesn't exist any more",
  RATE_LIMITED: "Too many reports in the last hour. Try again later",
  REVIEWED: "This report has been looked at, so it can't be changed now",
  NOT_REPORTER: "Your account can't send reports. An admin can allow it",
  BAD_DUPLICATE: "Give the ID of the other report that this one repeats",
};

/** Throws a check's problem, or returns the rest. */
function checked(result: Any) {
  if (result.problem) throw new UserError(result.problem);
  return result;
}

async function feedbackDb(op: string, body: Any, args: Any = {}) {
  if (body.id !== undefined && !isId(body.id)) throw new UserError(FEEDBACK_ERRORS.NO_REPORT, "NO_REPORT");
  const result = await db("feedback", { id: body.id, ...args, op, token: String(body.token || "") });
  if (FEEDBACK_ERRORS[result.error]) throw new UserError(FEEDBACK_ERRORS[result.error], result.error);
  return accountResult(result);
}

/** The bytes of a JPEG sent as a data address. */
function reportPicture(image: Any): Uint8Array {
  const data = String(image?.base64 || "").replace(/^data:[^,]*,/, "");
  if (data.length > MAX_REPORT_PICTURE * 1.4) throw new UserError("That picture is too big");
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  } catch {
    throw new UserError("A picture didn't arrive properly. Please try again");
  }
  if (fileKind(bytes)?.type !== "image/jpeg") throw new UserError("That isn't a picture we can use");
  if (bytes.length > MAX_REPORT_PICTURE) throw new UserError("That picture is too big");
  return bytes;
}

async function storeReportPicture(path: string, bytes: Uint8Array) {
  const { error } = await bucket(REPORTS).upload(path, bytes, { contentType: "image/jpeg", upsert: true });
  if (error) throw new Error("upload: " + error.message);
}

async function withPictures({ report, paths }: Any) {
  return { report: { ...report, images: (await links(paths, 3600, REPORTS)).map((url) => ({ url })) } };
}

const FEEDBACK: Record<string, (body: Any) => Promise<Any>> = {
  async submitFeedback(body) {
    await feedbackDb("may_send", { token: body.token });
    const { report } = checked(checkReport(body));
    const pictures = (body.images || []).map(reportPicture);
    const id = crypto.randomUUID();
    const paths = pictures.map((_: Uint8Array, i: number) => `${id}/${i + 1}.jpg`);
    try {
      await Promise.all(pictures.map((bytes: Uint8Array, i: number) => storeReportPicture(paths[i], bytes)));
      return await feedbackDb("add", { token: body.token }, { ...report, id, paths });
    } catch (e) {
      if (paths.length) await bucket(REPORTS).remove(paths);
      throw e;
    }
  },
  listFeedback: (body) => feedbackDb("list", { token: body.token }, checked(checkList(body)).list),
  getFeedback: async (body) => withPictures(await feedbackDb("get", body)),
  setFeedbackStatus: async (body) => ({ report: (await feedbackDb("status", body, checked(checkReview(body)).review)).report }),
  /** A marked picture replaces the stored one. The unmarked original isn't kept. */
  async editFeedback(body) {
    const { paths } = await feedbackDb("get", body, { for_edit: true });
    const { edit, replace, add } = checked(checkEdit(body, paths.length));
    const puts = [
      ...replace.map((x: Any) => ({ path: paths[x.index], bytes: reportPicture(x) })),
      ...add.map((x: Any, i: number) => ({ path: `${body.id}/${paths.length + i + 1}.jpg`, bytes: reportPicture(x) })),
    ];
    await Promise.all(puts.map((x) => storeReportPicture(x.path, x.bytes)));
    return withPictures(await feedbackDb("edit", body, { ...edit, paths: [...paths, ...puts.slice(replace.length).map((x) => x.path)] }));
  },
  async deleteFeedback(body) {
    const { paths } = await feedbackDb("delete", body);
    if (paths.length) await bucket(REPORTS).remove(paths);
    return {};
  },
};

function reply(body: unknown) {
  return new Response(JSON.stringify(body), { headers: { ...CORS, "Content-Type": "application/json" } });
}

function clientIp(req: Request) {
  return (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "unknown";
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    return reply({ data: await handle(JSON.parse(await req.text() || "{}"), clientIp(req)) });
  } catch (e) {
    if (e instanceof UserError) return reply({ error: e.message, code: e.code });
    console.error(e);
    return reply({ error: "Something went wrong. Please try again", code: "SERVER" });
  }
});
