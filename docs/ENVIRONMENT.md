# Environment variables

`backend/.env.example` and `frontend/.env.example` describe every variable. These are the ones that matter in production.

## Render (backend)
| Variable | Value |
|---|---|
| `ENVIRONMENT` | `production` |
| `DATABASE_URL` | Aiven string, starting `postgresql+psycopg2://` |
| `DATABASE_SSL_MODE` | `require` |
| `JWT_SECRET_KEY` | long and random; changing it signs everyone out |
| `CORS_ALLOWED_ORIGINS` | `https://<vercel domain>,https://localhost` (the second is the Android app) |
| `CLIENT_IP_HEADER` | `cf-connecting-ip` |
| `FRONTEND_BASE_URL` | `https://<vercel domain>`, for links in emails |
| `EMAIL_PROVIDER`, `EMAIL_FROM`, `RESEND_API_KEY` | without these, verification, password reset and web deletion answer "not set up" |
| `SCHEDULER_ENABLED` | `true` |
| `GROQ_API_KEY`, `AI_MODEL_NAME` | secret |
| `TTS_PROVIDER`, `TTS_FALLBACK_PROVIDERS` | Who speaks for Ram, and who's next if that fails. Any without a key is skipped. See [VOICE.md](VOICE.md#rams-voice) |
| `GOOGLE_API_KEY`, `TTS_MODEL_NAME`, `TTS_GOOGLE_VOICE` | secret; optional. Gemini voice, default `Algenib` |
| `SARVAM_API_KEY`, `SARVAM_MODEL`, `SARVAM_SPEAKER` | secret; optional |
| `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID`, `ELEVENLABS_MODEL` | secret; optional. A stock or self-designed voice, never a clone |
| `STT_MODEL_NAME` | Online speech recognition, uses `GROQ_API_KEY` |
| `RATE_LIMIT_VOICE` | Voice, recognition, understanding, weather. Default `40/minute` |

Removed: `BACKEND_BASE_URL`, `STT_PROVIDER`, `ANTHROPIC_API_KEY` (nothing used them). Nothing new to set for 1.2.0.

## Vercel, and GitHub repository variables
`VITE_API_BASE_URL` (the Render URL, `https`) and `VITE_CONTACT_EMAIL`. Both are public.

## GitHub secrets, for the release workflow
`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.

Weather comes from Open-Meteo without a key. Its free service is for non-commercial use: if you charge for the app, get a plan or change `weather_service.py`.
