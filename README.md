# يعرف حقك تمام

Zero-dependency Node 18+ app. `npm start`. Deploy on any Node host (Render, Railway, Fly) with a persistent disk for data.json (set DATA_DIR).
Set env vars from .env.example on the HOST (never in browser code): GEMINI_API_KEY, RESEND_API_KEY, MAIL_TO, MAIL_FROM, ADMIN_TOKEN.
Reply-from-email: in Resend enable Inbound, set REPLY_TO to the inbound address, webhook -> https://YOUR-SITE/api/inbound?secret=INBOUND_SECRET.
Fallback reply UI: https://YOUR-SITE/admin?token=ADMIN_TOKEN
