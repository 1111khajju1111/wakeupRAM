# Audit, 1.1.0 to 1.2.0

19 December 2026. **No part of the Android app has run on a phone or been built with Gradle by me.** Google's build servers were not reachable. So every phone feature is at best "implemented but unverified", whatever the tests on a computer say.

- **Verified**: ran here, against the real thing or a real database.
- **Unverified**: written, type-checked and tested with the phone or provider simulated.

| Feature | State in 1.1.0 | Problems found | Changed in 1.2.0 | Verification | Status now |
|---|---|---|---|---|---|
| Wake word | Present, models checksummed | One sentence could wake Ram twice. A microphone silenced by another app looked like a quiet room | One second of rest after a command. Reports "microphone busy" | Real model on 581 computer-made recordings; `VoicePipelineTest` | IMPLEMENTED BUT UNVERIFIED |
| Voice authentication | Real speaker model, encrypted profile | A voice alone opened money and health. No replay check beyond optional digits | Money, health and phone numbers also need the phone's unlock. Repeated recordings are noticed | Real model: 78 right, 2,964 wrong, 112 replays at close range | IMPLEMENTED BUT UNVERIFIED. **Computer-made voices pass the check** |
| Ram's AI voice | Four providers behind one interface | Waited for the whole reply before speaking. Nobody has heard it | Speaks sentence by sentence. `voice_check` makes samples with your keys | Simulated provider only | IMPLEMENTED BUT UNVERIFIED |
| Speech recognition | Phone, or Groq if chosen | Unclear words were acted on | Asks "I heard … Is that right?" before acting | Simulated recogniser | IMPLEMENTED BUT UNVERIFIED. Most phone recognisers report no confidence, so there the question is only asked online |
| Phone automation | Fixed list in Kotlin | Couldn't learn your names for apps. No reminders | App names, reminders, "tell Mummy I'll be home by 7" | Engine and parser tests, Kotlin type check | IMPLEMENTED BUT UNVERIFIED |
| WhatsApp | Opens the chat with the text ready | None | None | Same | Sending is BLOCKED BY PLATFORM: you tap Send |
| Music | Asks the music app to play, checks for sound | No favourite playlist | Asked once, remembered | Same | PARTIALLY IMPLEMENTED: the music app decides whether a name plays |
| Five widgets | Complete | None in the code | Insight is shared with Home, so feedback counts for both | Server and JVM tests; layouts rendered | IMPLEMENTED BUT UNVERIFIED |
| Om icon | Adaptive, themed, all densities, web, splash | None | None | Web: end-to-end. Android: linked and rendered | Web COMPLETE AND VERIFIED, Android IMPLEMENTED BUT UNVERIFIED |
| Backend | Complete. **It was missing from my 1.1.0 ZIP, not from the project** | A retry could save twice. Memories were picked by age, not subject. An unused AI provider | Saves once per key. Picks related memories. Unused provider removed | 268 tests on PostgreSQL | COMPLETE AND VERIFIED, except real providers and hosting |
| Learning | Predictions with confidence | Never learned whether advice helped | Insights record shown, followed, helpful, and weak ones stop | Backend and Home tests | COMPLETE AND VERIFIED |
| Home | Clock, mission, habits | Countdown card showed "01", not days. No insight or voice status | All three, with real data | Screen and end-to-end tests | COMPLETE AND VERIFIED in a browser |
| Security | [Reviewed](SECURITY.md) | Android kept sign-in tokens unencrypted in the app's private storage | Encrypted with a keystore key; old tokens are moved over | Token tests. The keystore itself only on a phone | IMPLEMENTED BUT UNVERIFIED |
| Android build | Project complete | Never built | `scripts/build-app.ps1` does it in one command | The script ran with stand-in tools | BROKEN OR FINE: UNKNOWN until you run it |
| Release | Workflow and checklist | Version code was always 1 | Default is now 10200 | None | MISSING: signed bundle, needs your key |

## Asked for, and deliberately different
- **No server endpoint for voice profiles.** The profile never leaves your phone, so there is nothing to upload, leak or delete there.
- **Nickname copies on the server are opt-in**, and hold names only.
- **The Insight widget has no "helpful" buttons.** Home has them.
- **Automatic reply streaming from the voice provider** isn't used. Speaking sentence by sentence gives most of the gain with any provider.
- **Telling a synthetic voice from a real one** isn't attempted: I found no way to show that it works here. The phone's unlock protects what matters.
