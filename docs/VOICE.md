# Voice and "Hey Ram"

## Status, 19 December 2026
"Tested here" means with the Android side simulated, or the real speech models on a computer. **No part of this has run on a phone yet.**

| Feature | Status | Evidence |
|---|---|---|
| Money, health and numbers need voice **and** phone unlock | Implemented | `engine.test.ts`. The unlock itself NOT RUN |
| Asking "I heard … Is that right?" | Partially implemented | Online recognition reports how sure it was. Most phone recognisers don't |
| Reminders, favourite playlist, your own app names | Implemented | `engine.test.ts`; reminders also E2E |
| Understanding commands in English, Telugu, mixed | Implemented | About 70 sentences in `parser.test.ts`. The rest goes to Groq: NOT RUN with a real key |
| Asking, confirming, refusing, cancelling, honest results | Implemented | `engine.test.ts`, `AssistantScreen.test.tsx`, E2E |
| Time, date, day, countdown, tasks, habits, health, money | Implemented | Unit tests; time, tasks and expenses also E2E |
| Weather | Implemented | Simulated answers only; the real service was NOT RUN |
| Ram's deep voice | Implemented, not heard | Requests and fallbacks tested. NOT RUN with a real key |
| Wake word | Partially implemented | Real model measured on synthetic voices (below). Service NOT RUN |
| Voice profile and check | Implemented, not proven | Real model measured on synthetic voices. Enrolment on a phone NOT RUN |
| Opening apps, alarms, timers, volume, camera, maps, settings | Implemented, not tested on a phone | Kotlin type-checked only |
| Playing a named song | Partially: depends on the music app | It is asked to play; Ram reports if no sound starts |
| WhatsApp message | **Blocked by WhatsApp at the last step** | Opens the chat with the text filled in. You tap Send |
| WhatsApp replies and location sharing | Not implemented | Needs access to your notifications or location; say so if you want it |
| Phone calls | Implemented, not tested on a phone | Dials after a yes, or opens the dialler |
| Reading recent calls aloud | **Blocked by Google Play** | The call-log permission is for phone apps. Ram opens the list instead |
| Switching Wi-Fi or Bluetooth | **Blocked by Android** | Opens the right page |
| Listening again by itself after a restart | **Blocked by Android** | A notification; one tap |
| Commands on a locked phone | **Not done, on purpose** | Ram asks you to unlock first |
| Headset-button start | Not implemented | Tap to talk works with a Bluetooth headset, through the phone's microphone |
| Widgets, Om icon | As in 1.0.0 | Not seen on a phone |

## How it works
1. Android shows a permanent notification while Ram listens. The detector runs on the phone.
2. "Hey Ram" and the command are one recording. The voice check uses that same recording, so nobody can speak after you've been recognised.
3. If you said only "Hey Ram", he answers "Yes. I'm listening."
4. Over another app, Ram opens by himself only if you allow "Display over other apps". Otherwise a notification asks for a tap.

## Measurements
Run with the app's own Kotlin classes and the real models. **All voices were computer-generated**: 109 English, mostly British, and 2 Hindi. Real people, rooms and phone microphones will do worse. Treat this as "the approach works", not as your accuracy.

**"Hey Ram"**, 133 recordings with it and 448 without, many chosen to be confusing ("Hey Raj", "Hey Sam", "he ran"):

| Setting | Heard | False alarms |
|---|---|---|
| Strict | 74 of 133 | 2 of 448 |
| Normal | 92 of 133 | 2 of 448 |
| Easy | 100 of 133 | 13 of 448 |

So expect misses. Voice setup listens to you say it three times and picks the strictest setting that hears you. If it still misses you, choose Easy or tap to talk.

**Voice check** at Normal, 39 people, each enrolled with 4 sentences: the right person passed 78 of 78 times, another person 0 of 2964.

**A recording played back.** 56 commands were replayed through a good and a phone speaker, both simulated, at close range: 112 attempts. (From across the room the voice check refused all 56.) The voice check accepted 72 of them, and the replay check then caught 66 of those. It also wrongly stopped the owner in 1 of 336 repeated commands, which then needed an unlock. It only recognises a recording of something **Ram has already heard** (the last 40 private commands). A recording made elsewhere isn't caught by it; the digits question makes that harder.

**A copied voice.** Every voice in these tests was made by a computer, and the voice check accepted them as people. So a good clone of your voice would probably pass too. That is why money, health and phone numbers also need your phone's unlock.

**Speed, on a 2-core server, not a phone:**

| Step | Time |
|---|---|
| Loading the wake word and speech detector | 0.65 s |
| Loading the voice model, with the first check | 0.14 to 0.19 s |
| Checking 2 seconds of speech | 35 ms, slowest 39 |
| Noticing "Hey Ram" after you finish saying it | 429 ms, slowest 586 (21 recordings) |
| Listening | 2% of one core |

**On your phone:** Voice settings > Speed shows the real times for your last 20 commands: voice check, words, deciding, starting to speak.

**Not measured:** your voice, background noise, a cold, family members with similar voices, battery use, real providers' speed.

Repeat it: put 16 kHz mono WAV files in `pos/` (with "Hey Ram"), `neg/` (without) and run `RealModelsTest` with `-Dvoice.models=`, `-Dvoice.recordings=` and sherpa-onnx's desktop library on `java.library.path`. Without those it is skipped.

## Models
| Job | Model | Size |
|---|---|---|
| Wake word | sherpa-onnx Zipformer, Chinese-English, 3M | 5.4 MB |
| Is someone speaking | Silero VAD | 0.6 MB |
| Whose voice | WeSpeaker ResNet34-LM, trained on VoxCeleb | 26.5 MB |

`npm run voice:models` downloads them with the sherpa-onnx 2.0.4 library from its GitHub releases and checks each file. I compared three speaker models; this had the fewest errors on short speech. SpeechBrain's ECAPA-TDNN was considered but needs a server or a conversion, and your voiceprint would leave the phone. **Read each model's licence before selling the app:** I didn't find a licence file inside these downloads.

## Ram's voice
Set on the server. Keys never reach the app.

| Provider | Telugu and mixed | Note |
|---|---|---|
| Gemini (default, voice `Algenib`) | Yes | Follows the "deep, calm, unhurried" directions. Uses your existing key |
| Sarvam | Yes, made for Indian languages | Probably the most natural Telugu. Listen to the speakers and set `SARVAM_SPEAKER`; I couldn't confirm which names are male |
| ElevenLabs | Yes | Choose a stock voice or design one; set its id |
| Groq | English only | Male voices Austin, Daniel, Troy. 200 characters a request |

I couldn't listen to any of them: no key was used here. **Hear them all before deciding.** In `backend`, with your keys in `.env`:
```powershell
python -m scripts.voice_check
```
It saves English, Telugu and mixed samples from every provider you have a key for in `backend\voice_check`, and says how long each took. The greeting is kept on the phone: clear the app's cache after changing voice. If the server's voice takes about 5 seconds or more, the phone's own voice speaks instead.

## Where speech becomes text
- **Phone (default).** The recording goes to the phone's recogniser. Needs Android 13, and **not every recogniser accepts recordings**: test this first. If it fails, Ram says so.
- **Online (opt-in).** Groq Whisper through your server. Probably better for mixed speech. The recording isn't stored.

## Phone checklist
Nothing here has been run. Do it in this order; the first failure tells you the most.

**Basics**
- [ ] Ram button > tap > "What time is it?" Answer is spoken
- [ ] If "couldn't turn that into words": Voice settings > Online speech recognition > on
- [ ] "Instagram open cheyyi" · "YouTube Music open cheyyi" · "ఇప్పుడు టైమ్ ఎంత"
- [ ] "Play Naatu Naatu" in YouTube Music: does it start, or only search?
- [ ] "Pause" · "Set an alarm for 5:30 a.m.", then look in the clock app · "Ten minute timer"
- [ ] "Mummy ki good morning message pampinchu": choose the contact, hear the read-back, say yes. The right chat opens with the text, unsent
- [ ] The same, answering "no", silence, and Stop while he speaks: nothing opens

**Your voice**
- [ ] Set up my voice. Then "How much did I spend this month?" works
- [ ] **Someone else** asks the same: refused, phone unlock offered. They can still ask the time
- [ ] Someone else says "yes" to your message: refused
- [ ] "How much did I spend" also asks for your fingerprint or PIN, then not again for 5 minutes
- [ ] Record yourself saying "What are my tasks" while Ram hears it. Play it back: he should say it sounds like a recording. A recording he never heard may pass: turn on the digits check and try again
- [ ] Delete the profile; set up again

**New in 1.2.0**
- [ ] "Remind me to drink water in two minutes": confirm, close the app, wait. It may come some minutes late
- [ ] "Play my favourite playlist" twice: he asks only the first time
- [ ] "Open songs", answer "YouTube Music". Say "Open songs" again: no question
- [ ] "Tell Mummy I'll be home by 7": the text is exactly that
- [ ] Updating from 1.1.0: you stay signed in and your voice profile still works
- [ ] Voice settings > Speed: send me those four lines

**Hey Ram**
- [ ] Turn on. Notification with Stop, green dot. Say it 20 times from 1 and 3 metres, quiet and noisy: count
- [ ] Leave it on for an evening with the TV: count false alarms
- [ ] In another app, with and without "Display over other apps"
- [ ] Screen off, locked: he asks you to unlock
- [ ] Start a voice call and a phone call while it's on: both work, and it listens again after
- [ ] Nothing Phone: Settings > Apps > Wake Up Ram > App battery usage > Unrestricted. Still listening after an hour? Battery used overnight?
- [ ] Restart the phone: the "paused" notification turns it back on

**Failures**
- [ ] Airplane mode: open an app, time, alarm still work; others explain
- [ ] Refuse contacts, microphone · uninstall WhatsApp · sign out: listening stops · another account: your voice profile doesn't apply
