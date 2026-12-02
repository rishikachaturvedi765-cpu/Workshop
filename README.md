# Opportunity Radar

**Opportunity Radar** helps Indian college students discover **currently open** internships, hackathons, competitions, scholarships, fellowships, and open-source programs matched to their profile using live web data.

Instead of relying on stale listings, it combines **Google Gemini** (to understand your goals, triage live search results, and extract structured opportunities with fit scores) and **TinyFish Search & Fetch** (to search across 20 trusted Indian and global sources and read live pages in real time), streaming progress directly to the UI over Server-Sent Events (SSE).

---

## Setup in 4 Steps

1. **Install dependencies**

   ```bash
   npm install
   ```

2. **Add API keys to `.env.local`**

   Copy `.env.example` to `.env.local` and fill in your keys:

   ```bash
   cp .env.example .env.local
   ```

   ```env
   TINYFISH_API_KEY=your_tinyfish_api_key_here
   GEMINI_API_KEY=your_gemini_api_key_here
   GEMINI_MODEL=gemini-3.8-flash
   ```

3. **Test all 20 trusted sources**

   ```bash
   npm run test:sources
   ```

   This fetches all 20 URLs defined in `config/sources.ts` using TinyFish Fetch and prints a table with each source's status (`ok`, `thin`, or `failed`), character count, and a 120-character preview.

4. **Start the development server**

   ```bash
   npm run dev
   ```

   Open [http://localhost:3000](http://localhost:3000) in your browser.

---

## Adding or Removing Sources

All 20 trusted sources live in [`config/sources.ts`](./config/sources.ts) in the `TRUSTED_SOURCES` array. Each entry has:

```ts
{
  name: "Devfolio",
  url: "https://devfolio.co/hackathons",
  domain: "devfolio.co",
  category: "Hackathons",
  jsHeavy: false,
}
```

- **To add a source:** Append an object to `TRUSTED_SOURCES` with one of the 6 categories (`"Internships"`, `"Hackathons"`, `"Competitions"`, `"Scholarships"`, `"Fellowships"`, `"Open Source"`).
- **To remove a source:** Delete its entry from `TRUSTED_SOURCES`.

Both the `POST /api/radar` pipeline and `npm run test:sources` automatically pick up changes to `config/sources.ts`.

---

## Note on `jsHeavy` Sources

Sources marked `jsHeavy: true` (such as **Hack2skill**, **DoraHacks**, **Unstop**, **Kaggle**, and **Buddy4Study**) rely heavily on client-side JavaScript rendering or anti-bot protections. With **TinyFish Fetch**, their listing pages may return thin text (`< 500` characters). In those cases, Opportunity Radar still discovers individual opportunity pages on those domains via **TinyFish Search**, and these `jsHeavy` sources are prime candidates for upgrading to the **TinyFish Agent API** (`POST https://agent.tinyfish.ai/v1/automation/run-sse`) in a future version.
