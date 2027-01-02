# QuizGame design

Status: **agreed**, 28 December 2026. All six steps in section 10 are built.

QuizGame is a party game for a room full of people. A TV shows an unusual question, players invent believable wrong answers on their phones, and everyone then tries to spot the true one. You score by finding the truth and by fooling other people.

It is for private use by family and friends, with 3 to about 25 players. Most are in the same room, but someone elsewhere can join too.

The main decisions are listed in [section 11](#11-main-decisions).

## 1. How a game runs

1. Someone opens the TV page. It creates a room and shows a QR code and a four-letter room code.
2. Players scan the code and enter a name. The first person to join who is connected to a host or admin account is the **host**, who runs the game from their phone (section 5a).
3. The host chooses the main settings: game mode, individual or team play, number of questions and, optionally, a family code (section 5). Everything else has a default.
4. Each question goes through the stages below.
5. After the last question, the TV adds up the final scores, then announces the winners. The host can start another game with the same players.

| Stage | TV | Phone | Ends when |
|---|---|---|---|
| Write | Question, countdown, number finished | Box for a wrong answer | Everyone finishes, or 45 seconds pass |
| Vote | Question and all the answers | The answers to choose from | Everyone votes, or 20 seconds pass |
| Reveal | Each wrong answer that fooled someone, who wrote it and who fell for it, then the truth | "Watch the TV", then your own result | The host taps Next |
| Scores | Leaderboard | Your score and position | The host taps Next |

The host can also pause, skip a question, remove a player or end the game. If the host's phone dies, anyone connected to a host or admin account can take over after confirming, on any phone in the game.

### More settings

These sit in a "More settings" section on the host's phone, so that starting a game stays quick.

| Setting | Default | Choices |
|---|---|---|
| Points for finding the truth | 1,000 | 0 to 2,000 |
| Points for each person fooled | 500 | 0 to 1,000 |
| Reduce fooling points in large groups | On | On or off |
| Final question counts double | On | On or off |
| Time to write | 45 seconds | 30, 45, 60, 90 or no limit |
| Time to vote | 20 seconds | 20, 30, 45, 60 or no limit |
| Time to answer in Quick quiz | 30 seconds | 20, 30, 45, 60 or no limit |
| Warning before time runs out | 5 seconds | 5, 10 or 15 |
| Wrong answers shown | Automatic (section 2) | Automatic, or 3 to 11 in total |
| Scale up short-handed teams | On | On or off |
| Points for fooling a teammate | Off | On or off |
| Players can report a problem with a question | On | On or off |
| Type out questions on the TV | On | On or off |
| Sounds on the TV | On | On or off |
| Background music on the TV | On | On or off |
| Spoken phrases on the TV | Hidden until there are recordings | On or off |
| Read questions aloud | Switched off (section 6) | |
| Question categories | All | Any selection |

- **Name:** the host can name the game in the lobby, in up to 30 characters. The name shows on the TV and on every phone throughout. It isn't remembered for the next room.
- **Remembered:** the host's phone keeps the other settings last used, with a "Reset to defaults" button.
- **Fixed during a game:** once a game has started, only the name, timings, problem reports, typing out, sounds, spoken phrases and reading aloud can change, so that every question is scored the same way.
- **The TV lobby** lists the three ways to play until someone is running the game. Then it shows what the host has chosen so far: the game, its length, teams and subjects, changing as they do.
- **Two addresses:** the TV lobby gives players the main page's address. `/tv` is only for the TV, because opening it starts a new room.
- **Team play:** the number of wrong answers shown is rounded so that every team has the same number.

The rest of this document describes the default settings.

## 2. Game modes

The host chooses Bluff, Quick quiz or QuizMaster. The sections above describe Bluff. Entering a family code adds a choice of questions, "Ours first" or "Library only", which works with Bluff and Quick quiz. Family bluff is therefore Bluff with "Ours first".

| Mode | Questions from | Write stage? |
|---|---|---|
| **Bluff** | The library | Yes |
| **Family bluff** | The family's own questions, topped up from the library | Yes |
| **Quick quiz** | Either | No. The wrong answers are the samples stored with the question |
| **QuizMaster** | A category for each round, or the family's own | Everyone types what they think is the real answer |

### Quick quiz

- Each question goes straight to choosing an answer, with its own time limit, usually 30 seconds. The true answer is mixed with up to 4 of the question's samples.
- The TV then shows all the answers at once, with the true one highlighted and the names of who chose each.
- Only the points for the truth apply (plus the setter's points on a family question), including the double final question and the scaling for short-handed teams. The settings about writing and fooling are hidden.

### QuizMaster

A pub quiz. The host is the **quizmaster**, who asks the questions and marks the answers but doesn't play.

- **Settings:** 1 to 10 rounds of 1 to 15 questions, and a category for each round (or Mixed, or the family's own questions). Usually 4 rounds of 5. The category of a later round can be changed between rounds.
- **Teams** share one answer sheet. Anyone in the team can fill it in, and everyone in it sees the changes and who made them. Without teams, each player has a sheet.
- **Points:** one for each right answer. There are no doubled questions or scaling for short-handed teams.
- **Timer:** the quizmaster shows each round's first question. After that, the next one follows when the time for each question is up (usually 60 seconds, or no limit). The quizmaster can pause it or move on early, and showing an earlier question again pauses it. Answers stay open until the round is completed, which this timer never does. No music plays, because the quizmaster may be talking.
- **Final countdown:** after a round's last question, the quizmaster can start a countdown of 5 to 120 seconds, usually 5. Their phone remembers the last choice. It fills the TV and shows on every phone, so that people can finish or change their answers. The answers lock when it ends. The quizmaster can pause or stop it, or complete the round without one.

Each round goes through these stages, moved on by the quizmaster:

| Stage | TV | Players | Quizmaster |
|---|---|---|---|
| Questions | The round's name, then each question, typed out, and who has answered it | The round's questions so far. They swipe between them and can change any answer | The next question with its answer, to show or swap, and everyone's answers to mark |
| Checking | "Round 1 is complete" | Their answers, locked | Any answers left to check, and the round's scores |
| Answers | Each question, then its answer and who got it right | Each answer as the TV shows it | Next answer |
| Scores | The scoreboard | Their place, saying if it is tied, their score for each round and the total. Then the whole round, marked | Start the next round. Earlier marks can still be changed, which changes the scores |

- **Leaderboard:** the quizmaster's phone has a section that opens and closes, with everyone's place and total, including ties. It is open at the scores and closed otherwise. A round is added once the TV has shown all its answers. The final list comes after the TV announces the winner.
- **Marking:** the app marks each answer and shows it green or red. It allows for spelling mistakes, extra words around the real answer, and a key word on its own such as a surname. A tap changes the mark, and never moves the answer in the list. The same answer always gets the same mark, whoever gives it, so the quizmaster marks it once.
- **What needs checking:** an answer that nobody has marked yet is labelled. That includes a changed answer to a question already checked. Changing to the real answer, or to one already marked, needs nothing from the quizmaster.
- **An answer that arrives as the quizmaster taps** is never accepted unseen. Only answers that were on the phone at that moment count as checked.
- **Completing a round** locks its answers for good, and leaves out any questions not yet shown.
- **Secrets:** the quizmaster's phone shows the answers, so keep it out of sight. If their account is signed out, it stops showing them until they connect again.
- A family member who is playing never gets a question they set. The quizmaster may have set them.

### Whose wrong answers are shown

**Everyone writes a wrong answer for every question.** In larger games only some of them are shown, so that the TV stays readable. Whose are shown rotates as fairly as possible.

| Game | Wrong answers shown per question |
|---|---|
| Individual, up to 11 players | Everyone's |
| Individual, 12 or more players | 11 |
| 2 teams | 5 from each team |
| 3 teams | 3 from each team |
| 4 or 5 teams | 2 from each team |
| 6 teams | 1 from each team |

With the truth, that makes at most 12 answers on the TV.

- **Choosing fairly:** the game picks the players whose answers have been shown least often so far, and picks at random between equals. In team play it does this within each team.
- **No answer in time:** the next player in line is used instead.
- **Keeping people trying:** nobody knows whose answers will be shown until voting starts. A phone whose answer wasn't chosen then says so.
- **Even turns:** the host sees which numbers of questions work out evenly. For example, with 22 individual players and 8 questions, everyone is shown four times.

### Rules for answers

- If there are fewer than 5 answers, sample wrong answers fill the gap.
- If a player types the real answer or something very close to it, they are asked for a different one.
- If two players write the same thing, it appears once and counts as shown for both. Both score, unless they are in the same team, when the team scores once.
- Players never see their own answer as a choice.
- All answers appear in capitals, so that typing style doesn't give the truth away.
- Library questions will be suitable for children in the room. What players type is not filtered.

## 3. Scoring

| Event | Points |
|---|---|
| Choosing the true answer | 1,000 |
| Each person fooled by your wrong answer | 500, or less in large groups |
| Each person fooled by a sample wrong answer on a question you set | Half the points for fooling a person. In individual play, you get everyone else's average for that question if it is higher |
| Choosing a sample wrong answer | 0 |

- **Large groups:** without an adjustment, one good lie among 25 players would decide the game. When there are more than 7 people you could fool, the points for each become 3,500 (7 × the fooling points) divided by that number. With 20 people to fool, that is 175 each. Fooling everyone is therefore worth at most 3,500 in any size of group.
- **Answers not shown:** these score nothing, which is why the rotation has to be fair.
- **Final question:** all points count double.

## 4. Individual and team play

The host chooses one before the game starts. In both, **every player uses their own phone and scores individually**. A couple or group who prefer to share a phone simply join as one player.

### Team play

- There are 2 to 6 teams. Players choose a team in the lobby, or the host shuffles everyone into even teams.
- A team's score is the total of its members' scores, with the points for finding the truth scaled up if the team is short-handed:

  **team score = truth points × (size of largest team ÷ size of this team) + fooling points**

- **Fooling points are not scaled.** Every team has the same number of wrong answers shown, so a small team has no disadvantage there, unless it has fewer players than its share of the answers.

| Team | Players | Truth points | Multiplier | Fooling points | Team score |
|---|---|---|---|---|---|
| Reds | 5 | 6,000 | 1 | 3,000 | 9,000 |
| Blues | 4 | 4,000 | 5 ÷ 4 = 1.25 | 4,500 | **9,500** |

- The TV shows the scaled score, with the multiplier beside it so that nobody is puzzled by the numbers.
- Fooling your own teammate scores nothing. Teammates may confer.
- The final screen shows the winning team and also the best individual players.
- The host is warned if one team is less than half the size of another, because one player's luck would then be multiplied too much.

**Late arrivals and early leavers:** a fixed team size would be unfair if someone plays only half the game. The size used in the formula is therefore the number of questions each member was present for, added up across the team. When everyone plays throughout, this gives exactly the result above.

## 5. Questions

Each question has:

- the question, the true answer and any other accepted spellings
- 3 to 5 sample wrong answers
- a category, and an optional fact to show at the reveal
- an optional picture or sound
- its source: the library, or a family and the person who set it

### The library

- Claude drafts the library and checks each answer against a source. The starting target is 150 questions.
- **It must never be committed to GitHub.** The repo is public, so the questions exist only in the database. The admin page can export a backup copy.
- The admin sections open from the main page. The questions section hides answers until they are tapped, so the owner can still play.
- An admin can switch a question off, or delete it for good unless it is being played at that moment.
- Players can flag a question as wrong or poor. Flagged questions are left out of games until someone reviews them on the admin page.

### Which question comes next

Within the chosen categories, a game takes the question least familiar to the people in it:

1. Never used.
2. Used, but not by anyone here or by a contact of theirs.
3. Used by a contact of someone here.
4. Used by someone here, starting with the one they had longest ago.

- **Contacts** are accounts that have played in the same game. Only direct contacts count, not contacts of contacts.
- **Only accounts can be recognised.** Someone who plays without connecting leaves no record, but the host's own history usually covers the same group.
- **A quizmaster** isn't playing, so questions they have had don't count as 4. They count as 3, because the people who played with them then may be here now. A quizmaster has seen the answers, so when they later play in another game, those questions do count as 4.
- Playing counts from when the question is shown. Someone who joins late, or connects part-way through, is credited with what they saw.
- A room never repeats a question. A family's own unplayed questions still come before all of these, and library questions that family has had count as 4.

### Loading from a spreadsheet

- Hosts and admins can load up to 500 questions at a time from a CSV or tab-separated file, or by pasting rows from a sheet. Each row is the question, the real answer, then up to 10 optional fake answers.
- The page checks the rows first and lists any that need fixing. The rest can still be loaded.
- Loaded questions join the library under a category the loader names. To play only those, the host chooses that category in the settings.
- People can correct their own questions by loading them again, or remove them. They can't change anyone else's. Admins see who loaded each one.
- Quick quiz skips questions with fewer than three fake answers.

### Pictures

- A question can have one picture. It shows on the TV and on the phones, from the question to the reveal.
- Picture questions are mixed in with the others. For a full picture round, put them in a category of their own and choose only that one.
- **Adding one:** on the admin page's question form, through the family link, or in a spreadsheet. In a sheet, a cell after the answer holds the picture's file name, and the loader then asks for the files.
- The browser shrinks each picture to about 100 KB before sending it, which also removes hidden details such as where a photo was taken.
- Files are in a private storage bucket. When a question is asked, the server makes a link that works for a day, and every screen uses that same link.
- Pictures that no question uses are deleted after a day, the next time someone adds one.
- The backup holds the questions but not the picture files. Restoring brings back a picture question only if its picture is still stored.

### Sounds

- A question can have a sound of up to 10 seconds instead of a picture. It is added in the same ways, and stored, linked and tidied up like a picture.
- **The sound plays on the TV only**, once the question has been typed out. The answers and the timer wait until it has finished, and the background music stays off while it plays.
- The host can tap **Play the sound again** until the scores appear. The timer keeps running, but the host can pause it.
- The sound plays even if the host has switched off the sound effects, because the question makes no sense without it.
- The phone cuts and converts the sound before sending it. On a question form, the person chooses which part of a long recording to use. The spreadsheet loader takes the first 10 seconds. Both skip any silence at the start.
- Clips are WAV files with one channel at 22,050 Hz, about 430 KB for 10 seconds, because TVs of any age can play those.

### Family questions

- Each family has a **family code**. Entering it in the lobby makes that family's questions available and avoids questions the family has already played.
- Each family also has a private link for sending in questions beforehand. People see only the questions they sent themselves. The owner sets up families on the admin page, where family questions stay out of sight unless chosen.
- A person's questions belong to the phone they used. If they lose access, the owner can let them back in from the admin page.
- Unplayed family questions come first, sharing turns between the people who set them. The library fills in after that.
- When a family code is entered, players who sent in questions pick their name from a list, unless they are using the same phone, which is recognised. This tells the game which questions are theirs.
- **Setters sit out their own questions.** They don't write or vote, but they score when their sample wrong answers fool people. At least one of those answers is always shown when the setter is playing, and normally two.
- **Limit:** nobody playing sits out more than a quarter of the questions (at least one). Their other questions wait for another game, and are used beyond the limit only if there is nothing else left to ask.
- **Teams:** a question that someone sits out doesn't count as one of their turns, so their team isn't penalised.

## 5a. Accounts

Accounts follow the shared Connect pattern (`cursor-sites-shared/account/USER_ACCOUNT.md`): a nickname and password, one-time invites, and reset codes from an admin. Hosts can invite other hosts, but not admins, and can have up to 10 unused invites. Switching a host off cancels them.

| Who | Can do |
|---|---|
| **Admin account** | Everything: run games, and use the admin page for questions, families and accounts |
| **Host account** | Run games, load questions from a spreadsheet, and invite other hosts |
| **No account** | Play, and send in family questions |

- **Main page:** anyone connected can go back to the main page from the join form, the game menu and the final screen. Doing so doesn't leave the game, and entering the room code again returns to it.
- **Becoming host:** the first connected player to join runs the game. If nobody in the room is connected, the TV says so and every phone offers **Connect to run this game**.
- **Staying host:** hosting lasts only while that phone is connected. Signing out, switching the account off or resetting its password ends it, and the room then needs another host. The game and scores are kept.
- **Joining again under the host's name** doesn't make someone the host unless they are connected too.
- **The TV needs no account.** Opening a room does nothing until a host joins, and typing a password with a remote is hard.
- **Games:** admins can see current, completed and partial games, with who played and their scores. A partial game was ended early, or had no activity for two hours. Lobbies show as current until they go quiet.
- **Counts:** the accounts page shows how many games each account has hosted, started and completed. "Started" is every game they were in once a question was shown, including as host or quizmaster. "Completed" means that the game was played to its end and they were still there.
- **Feedback:** admins, and hosts an admin has allowed to, have a round button at the bottom left of every phone page, never on the TV, for reporting a bug or idea with a screenshot. The Reports page lists the reports, with their status and a reply. They can hold questions, answers and names, so only admins see them all. A host sees only their own, with the replies, and can correct or delete one until it has been looked at. An admin allows a host with **Allow reports** on the Accounts page.
- An admin can't switch off or demote their own account, so there is always at least one.

## 6. The TV screen

**Heading:** every page, on the TV and phones, shows "QuizGame by" with the JP logo. The logo animation plays the first time a screen shows each game, including after "Start another game", but not when the page is reloaded. Tapping the logo plays it at any time.


The TV page is only a display. It needs no remote control during the game, apart from possibly one press to allow sound. It holds nothing secret, so several screens can show the same game. Someone at a distance can open it on a laptop and follow along.

| Way of showing it | Notes |
|---|---|
| Laptop with HDMI | The most reliable. The recommended route at a relative's house |
| Samsung TV's own browser | Preferred at home if it passes the test in section 10. The address needs entering only once, then bookmarking |
| Casting a Chrome tab to the Nvidia Shield | The laptop must stay on, because this mirrors its tab |

What the page needs:

- **Simple code:** TV browsers can be much older than phone browsers. The owner's Samsung runs a 2017 one (Chromium 56), so the TV page must work in that.
- **Sizing:** text scales with the screen and stays away from the edges, which some TVs crop.
- **Recovery:** the room code is kept in the page address, so refreshing or reopening the page returns to the game.
- **Sound:** short effects on the TV, made in the browser, on by default. A "ding-ding" warns that time is running out, usually when 5 seconds are left, followed by a tick for each second. The clock turns red too. The host can choose 5, 10 or 15 seconds. The game must make sense without them. If the browser blocks sound, the lobby shows a **Turn sound on** button.
- **Background music:** plays quietly while a timer runs and stops at the ding-ding. With no time limit it plays until everyone has finished. It pauses with the game, and the host can turn it off. The tune is "Sneaky Quirky" by leberch, from [Pixabay](https://pixabay.com/music/sneaky-sneaky-quirky-375841/), used under its Content License.
- **Typing out the question:** the TV types each question letter by letter, about 15 letters a second, with soft clicks. Phones say "Watch the TV" until it has finished, and only then does the timer start. When voting opens, all the answers appear together. In Quick quiz they follow a pause of about two seconds.
- **Spoken phrases:** switched off until there are recordings of real voices, because the owner found the computer voice too artificial (29 December 2026). The suggested lines and how to add recordings are in `docs/phrases.md`.
- **Movement:** answers, reveals and winners animate, and the scoreboard shows who moved up. Nothing animates for people who have asked their device for less movement.
- **Reading aloud:** built but switched off for the same reason, as it uses the browser's own computer voice. Players read the questions themselves.

Phones don't need to be on the same Wi-Fi as the TV. Mobile data works.

## 7. Technical design

QuizGame follows the usual CursorSites structure: static HTML, plain CSS and vanilla JS on GitHub Pages, with one Edge Function and one schema on the shared **Apps** Supabase project. Scrabble is the closest reference app.

### Pages

| Page | Purpose |
|---|---|
| `index.html` | Join with a room code, or open the TV screen. For hosts and admins, the main page, in sections that open: setting up the TV, each way to play, and everything else they can do. Admins see more |
| `tv.html` | Shared display. Creates a room if the address has none |
| `play.html?room=` | Player's phone, including the host controls |
| `submit.html?family=` | Send in family questions |
| `load.html` | Load questions from a spreadsheet. Needs a host or admin account |
| `admin.html` | Manage the library, families, flagged questions and accounts, and see the games played. Needs an admin account |
| `feedback.html` | Bug and idea reports. Needs an admin account, or a host account that may send reports |

Hosts and admins can install the app on their home screen. `sw.js` is registered only for connected accounts, and leaves the TV pages alone.

### Backend

- **Edge Function:** `quizgame-api`, deployed with `--no-verify-jwt`. It makes every change and decides what each screen may see.
- **Schema:** `quizgame`. Migrations hold the structure only, never questions, and are applied with `apply_migration`.
- **Database access:** changes that must happen as one step run in Postgres functions, called through the Supabase client. Scrabble opens a direct database connection for each request, which is a poor fit for 25 phones calling at once.
- **Dashboard step (done):** `quizgame` is in the project's Exposed Schemas, under Integrations → Data API → Settings.

| Table | Holds |
|---|---|
| `families` | Family code and private submission link |
| `setters` | People who have sent in questions |
| `questions` | Library and family questions, with their sample wrong answers |
| `media` | Pictures and sounds in storage, and who added them |
| `question_flags` | Problems reported by players |
| `games` | Room code, all the settings, current stage and its deadline |
| `players` | Name, secret token, team, host flag, score |
| `rounds` | Each question used in a game, and which answers were shown in what order |
| `answers` | Every wrong answer written in a round, who wrote it and whether it was shown |
| `votes` | Who chose what |
| `sheet_answers` | Answers in QuizMaster mode, one for each question from each player or team |
| `accounts`, `account_sessions` | Host and admin accounts, with hashed passwords, and where they are connected |
| `account_codes` | One-time invites and reset codes (hashed) |
| `question_accounts`, `question_families` | Which questions each account and each family has had, and when |
| `contacts` | Which accounts have played in the same game |
| `past_games` | Each game that reached its final screen, with its players and scores. Deleted after 30 days |
| `feedback_reports` | Bugs and ideas sent by admins and allowed hosts, with what was on their screen |
| `game_accounts` | Which accounts were in each game, whether they hosted it, and whether they completed it. No names or scores |

**Old games:** a room that never starts a game is deleted after a day without use, and any other after 30 days, with its players' names, answers and scores. This happens when someone opens a new room. `question_accounts`, `question_families`, `contacts` and `game_accounts` outlive the games. Triggers on `games` and `players` fill them in.

### Keeping screens in step

- When a game changes stage, the database sends a live message to the room (`realtime.send`). Each screen then fetches its own view. Unlike Scrabble, there is no signal table, so browsers can't read any table directly.
- **Only stage changes send a signal.** The free plan allows 100 realtime messages a second, and exceeding it disconnects people. Signalling all 25 phones for each of 25 answers would mean about 650 messages in a few seconds.
- The TV asks for progress ("14 of 22 answered") every 2 seconds instead.
- After a signal, each phone waits a random fraction of a second before fetching, to spread the load.
- Every visible screen also checks regularly in case a signal is missed: phones every 15 seconds, or every 4 if the live connection is lost. Scrabble's version stops after two minutes, which would freeze a TV.

### Timers

Nothing runs continuously on the server. Each stage has a stored deadline, and any screen can ask to move on once it has passed. The server checks the time and moves on once only, however many screens ask. Countdowns use the server's clock, so a phone with the wrong time doesn't matter.

### Secrets

- Before the reveal, the true answer and the authors of wrong answers are never sent to any screen.
- Each phone stores a secret token for its player. It restores the player after the phone locks or the page reloads.
- Account passwords and codes are checked only on the server. Repeated wrong attempts are blocked.
- The browser holds only the project's public key, used for the live signal.

## 8. Shared patterns

| Pattern | Use |
|---|---|
| Brief message | "Too close to the real answer", "Vote saved" |
| Confirm dialog | End game, remove player, take over as host |
| Working indicator | Slow saves |
| JP logo | The heading of every page |
| User accounts | Hosts and admins |
| Installable app, feedback reports | Possibly later |
| Contextual help | Not used |

## 9. Testing

- Automated tests cover scoring, team scaling, fair rotation of shown answers and matching of answers.
- A script simulates 25 players answering at the same moment, to check the realtime limit and that no answers are lost.
- Before the first real event, play a full game with a few phones on the actual TV.

## 10. Build order

1. **TV test page.** Checks text size, live updates, sound, voice, long idle periods and the screensaver. Try it in the Samsung browser, cast to the Shield and over HDMI.
2. **Core game.** Lobby, Bluff mode, individual and team play, with rotation within teams, game settings, sample wrong answers, basic admin page and a first set of about 50 questions.
3. **Large groups.** Rotation of shown answers in individual games, and the 25-player simulation.
4. **Quick quiz**, and the library extended to 150 questions.
5. **Family questions.** Family codes, submission link, setter scoring and Family bluff.
6. **Polish.** Sound, questions and answers read aloud (section 6), animation and anything learned from real games.

The game is playable with up to 8 people after step 2, and with a full house after step 3.

## 11. Main decisions

1. **Scoring:** the points in section 3, including smaller fooling points in large groups and a double-points final question.
2. **Team fairness:** scaling only the points for finding the truth, and scaling by questions played so that late arrivals are treated fairly.
3. **Teammates:** no points for fooling your own team, and conferring is allowed.
4. **Large groups:** everyone writes, and a fair rotation decides whose answers are shown, using the numbers in section 2.
5. **Web address:** the app is called QuizGame, but the repo is lowercase `quizgame`. The TV address is then `zarleyltd.github.io/quizgame/tv`, which is easier to type with a remote.
6. **Public repo:** the code, and this document, are public. The questions are not.
