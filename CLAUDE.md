# CLAUDE.md

QuizGame is a party game shown on a TV and played on phones. `docs/design.md` is the agreed design; read it before building anything. Only the TV test page exists so far (build step 1).

- **Repo and site:** `ZarleyLtd/quizgame` (lowercase, public), at https://zarleyltd.github.io/quizgame/. The local folder is `Quizgame`.
- **Never commit questions or answers**, including in migrations, tests and docs. They live only in the database. The owner plays the game, so don't show them library answers in chat either.
- **TV pages** (`tv*.html`, `assets/css/tv.css` and the scripts they load) must work in old TV browsers: ES5 JavaScript, and no CSS grid, `min()`, `clamp()`, `inset` or flexbox `gap`. The owner's Samsung TV runs **Chromium 56** (Tizen 4.0), so that is the minimum. It has no wake lock.
- **Live updates in the browser** use `assets/js/utils/live-channel.js`, a plain WebSocket. Don't load supabase-js on TV pages: it crashes on loading before Chromium 71.
- **TV test page:** `tv-test.html` and `tv-test-phone.html` talk over a Realtime broadcast channel and use no database tables. The game itself will use a `quizgame.game_pulse` table, as Scrabble does.
- **Serve locally:** `npx serve .`. `serve.json` sets `cleanUrls: false` so that query strings survive.
