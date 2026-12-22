# Aegis deployment and maintenance

Aegis answers public questions about NEST India and gives general instructions for using NEST Workforce. The website and portal use separate collections of approved guidance. Both are accessible before login. Never put confidential material in either collection.

## Turn on generation

1. Create a [Google AI Studio API key](https://aistudio.google.com/apikey) for the company project. Review provider data handling and usage limits before enabling it.
2. Set `GEMINI_API_KEY` in the **API service** environment on Render. For local development use the ignored root `.env`. Never put the value in a Vite variable, static website, source file, chat or build log.
3. The default `GEMINI_MODEL` is `gemini-3.6-flash`. Set it to a model available to your project that supports [generateContent](https://ai.google.dev/api/generate-content). Restart the API after changing settings.
4. Check that `WEB_ORIGIN` matches the portal origin and `WEBSITE_ORIGIN` matches the public site. The portal uses `VITE_API_ORIGIN` or the Vite proxy. The website uses `js/backend-config.js` generated with the website repository's `API_ORIGIN` variable. Point both clients to the updated API.
5. Deploy the API first, then the portal and the static website. Check the API readiness endpoint, then open Ask Aegis on both sites. Ask “How do I convert PDF to Excel?” and “How do I download a payslip?” respectively. Confirm the source links and the “AI answer based on NEST guidance” label. “NEST guidance” means the API returned a guide directly.

## What happens to questions

The widget sends a question and optional previous topic ID without cookies to `POST /api/v1/website/public/aegis` or `POST /api/v1/aegis`. The server checks origin, input and a shared rate limit of 12 questions per minute per IP per surface. MongoDB stores rate counters. These routes do not read personnel data or perform account actions.

The service ranks titles, keywords and guide text by word overlap, with a topic boost for follow-ups. It sends the question and up to two retrieved excerpts to Gemini. The server supplies the source links separately. The widget renders answers as text and opens only existing portal navigation buttons. Aegis keeps the visible conversation in page memory and does not save chat transcripts to the application database. Google may process questions under the configured project's terms. The sensitive-pattern filter is best effort. Do not enter private data.

Unmatched questions get a scope reminder. Missing keys, likely sensitive inputs, unsupported model responses and provider errors use local guidance. The guide fallback still requires the NEST API and its rate-limit store. If the API is unavailable, check the configured origin, readiness and deployment before retrying.

## Customize Aegis

Edit `apps/api/src/aegis-guides.ts` to change the public excerpts, search terms and destinations. Match the portal navigation labels exactly. Rebuild and redeploy the API after editing. The collection is curated, so edits to site copy and portal documentation need a corresponding guide review.

The widget source is `apps/web/src/aegis.js`. Sync the static copy from this repository root after changes.

```powershell
Copy-Item apps/web/src/aegis.js ../NEST_INDIA/js/aegis.js
```

Run `npm run test -w @nest/api -- src/aegis.test.ts src/app.test.ts` and `npm run build` before release. Tests use simulated provider responses and never need a real key.
