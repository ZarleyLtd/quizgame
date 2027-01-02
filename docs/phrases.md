# Spoken phrases to record

The game uses sound effects only until there are recordings of real voices. These are suggested lines: change them freely, and record as many versions of each as you like.

| Name | When it plays | Suggested lines |
|---|---|---|
| `first` | The first question appears | Here we go! Your first question.<br>Eyes up! Here's the first question. |
| `next` | Any other question appears | Eyes up! Here's the next question.<br>Ready for another one?<br>Next question, coming up.<br>Look at the screen. Here it comes. |
| `last` | The last question appears | Here it is, the final question!<br>Last one! Make it count. |
| `write` | Players can write their fake answers | Enter your fake answers now!<br>Time to make something up!<br>Fool your friends. Start typing! |
| `vote` | Voting opens | Which one is true?<br>Spot the real answer!<br>One of these is true. Choose carefully. |
| `choose` | Quick quiz: the answers appear | Choose your answer now!<br>What do you think? |
| `hurry` | The warning before time runs out. The host chooses when, so don't name a number | Time's nearly up!<br>Hurry up! Nearly out of time. |
| `reveal` | The reveal starts | Let's see who fell for what.<br>Time to find out who was fooled. |
| `answer` | Quick quiz: the reveal starts | Let's see who got it right.<br>Time for the real answer. |
| `scores` | The scoreboard appears | Here are the scores.<br>Let's look at the scoreboard. |
| `end` | The game ends | That's the end of the game. Well played, everyone!<br>Game over! What a finish. |

The `first`, `next` and `last` lines must be under 2.5 seconds, because the question starts typing after that.

## Adding recordings

1. Convert each one to WAV (16-bit, mono, 22,050 Hz), trim the silence and even out the loudness.
2. Save them in `assets/audio/` as the name and a number, such as `next-1.wav` and `next-2.wav`.
3. In `assets/js/components/phrases.js`, set the number of recordings in `COUNTS`, and raise `VERSION`.
4. In `supabase/functions/_shared/rules.mjs`, set `VOICES.phrases` and the default `phrases` to `true`. Change the default in `play-page.js` too.
5. Raise the `?v=` numbers in `tv.html` and `play.html`, then deploy the API.
