# Deployment

## This version, in order
1. **Revoke the old Groq and Google keys** and create new ones. They were in a committed file. Deleting the file doesn't help: they stay in Git history.
2. Set the variables in [ENVIRONMENT.md](ENVIRONMENT.md) on Render. `CORS_ALLOWED_ORIGINS` is the one that breaks everything if missed.
3. Back up the database ([DATABASE.md](DATABASE.md)).
4. Set `VITE_API_BASE_URL` and `VITE_CONTACT_EMAIL` on Vercel. Root directory: `frontend`.
5. Deploy the backend, then the frontend, then install the new Android app. An older app keeps working with the new backend, not the other way round.
6. Check: `/health/ready` says `ok`; sign in; send Ram a message; reset a password; open `/delete-account` in a private window.

## Monitoring
- UptimeRobot: `GET` or `HEAD /health` (process is up). `/health/ready` also checks the database.
- Logs are JSON lines with a `request_id`, which is also returned as the `x-request-id` header. Useful events: `unhandled_exception`, `ai_provider_unavailable`, `email_send_failed`, `scheduler_tick`, `tts_unavailable`, `stt_unavailable`, `interpreter_unavailable`.
- On a Render plan that sleeps, the scheduler sleeps too. It catches up on the next tick.

## Email
Resend works over HTTPS, so it isn't affected by hosts that block SMTP ports. Verify your sending domain there first.
