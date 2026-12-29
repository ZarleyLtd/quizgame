"""Makes the TV's spoken phrases in assets/audio with Piper, an offline text-to-speech program.

    pip install piper-tts
    python scripts/make-phrases.py cori.onnx assets/audio

The voice is en_GB-cori-high (public domain): https://huggingface.co/rhasspy/piper-voices
Keep each list the same length as its number in COUNTS in assets/js/components/phrases.js. To use a
recording instead, save it as a WAV under the same name. "first", "next" and "last" must be shorter
than PHRASE_MS in stages.mjs, because the question appears after that.
"""
import wave, io, sys, os, array
from piper_tts import PiperVoice, SynthesisConfig
LINES={'first':["Here we go! Your first question.","Eyes up! Here's the first question."],
'next':["Eyes up! Here's the next question.","Ready for another one?","Next question, coming up.","Look at the screen. Here it comes."],
'last':["Here it is, the final question!","Last one! Make it count."],
'write':["Enter your fake answers now!","Time to make something up!","Fool your friends. Start typing!"],
'vote':["Which one is true?","Spot the real answer!","One of these is true. Choose carefully."],
'choose':["Choose your answer now!","What do you think?"],
'hurry':["Ten seconds left!","Hurry up! Nearly out of time."],
'reveal':["Let's see who fell for what.","Time to find out who was fooled."],
'answer':["Let's see who got it right.","Time for the real answer."],
'scores':["Here are the scores.","Let's look at the scoreboard."],
'end':["That's the end of the game. Well played, everyone!","Game over! What a finish."]}
model, out = sys.argv[1:3]
os.makedirs(out, exist_ok=True)
v = PiperVoice.load(model)
for group, lines in LINES.items():
    for n, text in enumerate(lines, 1):
        raw = io.BytesIO()
        with wave.open(raw, 'wb') as w:
            v.synthesize_wav(text, w, syn_config=SynthesisConfig(length_scale=0.95))
        raw.seek(0)
        with wave.open(raw) as r:
            rate = r.getframerate()
            a = array.array('h', r.readframes(r.getnframes()))
        # Trim the silence and make every clip equally loud.
        loud = [j for j, x in enumerate(a) if abs(x) > 250]
        a = a[max(0, loud[0] - rate // 50):loud[-1] + rate // 12]
        peak = max(abs(x) for x in a)
        a = array.array('h', (int(x * 26000 / peak) for x in a))
        with wave.open(f'{out}/{group}-{n}.wav', 'wb') as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(rate)
            w.writeframes(a.tobytes())
        print(f'{group}-{n} {len(a) / rate:.2f}s  {text}')
