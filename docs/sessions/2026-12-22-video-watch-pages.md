# 2026-12-22: watch page per video and a /videos hub

**Status: Pushed to main 22 Dec 2026; see git log for the commit.**

## Ownership
| Checkout / branch | Files |
|---|---|
| `~/Developer/f5472-wt/video-embed`, `seo/video-watch-pages` | `src/app/(marketing)/videos/**`, `src/lib/videos.ts`, `src/lib/videos.test.tsx`, `src/lib/videoStart.ts`, `src/components/VideoGuide.tsx`, `src/app/sitemap.ts`, `src/app/sitemap.test.ts`, `src/components/marketing/MarketingChrome.tsx` (one footer link), `src/i18n/marketing/{en,de,zh-Hans}.json` (`chrome.videos`), `src/app/(marketing)/__snapshots__/chrome.html`, `src/lib/llms.ts` (one line), `src/app/(marketing)/privacy/page.tsx`, `src/lib/legalPages.test.ts`, `docs/COWORK-UPDATES.md`, this log |

## Why
Google gives video features only to pages where the video is the main content. A
guide with an embedded video does not count.

## What was built
- `/videos/<slug>`: H1, player, answer, key points, chapters, open transcript, link
  to the guide, `/start` button (`src=video-<slug>`), up to 3 other released videos.
- `/videos`: a card per released video.
- The guide embeds gained one small link to the watch page. Otherwise unchanged.
- Sitemap: hub and released watch pages. Footer: "Videos". `llms.txt`: the hub, as
  for `/press`.

## Contracts
- `getReleasedVideos()` in `videos.ts` is the only release check. Pages, links and the
  sitemap must go through it. Never list from `VIDEOS` directly.
- `keyPoints` (3 to 5 per video) may say only what that video's transcript says, with
  its qualifiers. If a video is re-recorded, re-check them. One reviewed exception: the
  reasonable-cause points say "initial" penalty, which the videos do not. Keep it.
- `videoJsonLd(video, path)`: `path` is the page the markup is on, because Google wants
  Clip URLs on the same page. It defaults to the guide.
- The watch page keeps the player directly under the H1. Put nothing tall between them.
- `VideoGuide` shows the watch-page layout when it is given `children`.
- **Owner decision, 22 Dec 2026: watch pages load the YouTube player on open; every
  other page stays click-only.** Google finds a video through the iframe in the rendered
  HTML and does not act on clicks. Watch pages never autoplay on open. The privacy page
  says exactly this: change both together. This replaces the "nothing before a click"
  contract in `2026-12-22-youtube-video-embeds.md` for watch pages only.
- `?t=<seconds>`: watch pages read it on the server and pass `initialStart`, so the player
  loads once, at that second. Guides are static, so they read it in the browser. Both use
  `startFromQuery` in `videoStart.ts`, kept out of `videos.ts` so that client code never
  imports the transcripts.
- The iframe is keyed by `run`, so choosing a chapter swaps the element. Changing `src` in
  place would add a step to the Back button.
- `/videos/<slug>` (page) and `/videos/<slug>.jpg` (file in `public/`) do not clash.
- **`/videos/<slug>` is `force-dynamic`: do not switch it to ISR.** With `revalidate`,
  a 404 fetched before release was cached. After release Next 14.2.35 (`next start`)
  regenerated the HTML but kept the 404 status, because background revalidation reuses
  the response that just served the stale 404 (`base-server.js`,
  `status: isAppPath ? res.statusCode : undefined`). Vercel takes another code path; that was not tested. The
  page has no database call. The hub never 404s, so it stays on hourly ISR.

## Checks
- Independent review in two rounds; all accepted findings are fixed. The second round found
  that `?t=` loaded the player twice (at 0, then again at the second), fixed as above.
- `npx tsc --noEmit`: clean. `npm run build`: passed, `/videos` static and `/videos/[slug]` per request.
- Targeted tests (videos, watch pages, sitemap, footer baseline, llms, markdown, SEO,
  marketing i18n, copy guards): 26 files, 2,391 tests, all passed. Full suite not run.
- Guide JSON-LD compared with the previous commit for all ten videos: identical.
- Release switch on `next start`, one video's date set a few minutes ahead (since
  reverted): 404 on every request up to 17:09:25, release at 17:09:44, 200 at 17:09:45. Hub
  (refresh shortened to 10 s for the test) and sitemap listed it by 17:10:01. No rebuild.
- Browser, first version (click to load, since replaced): player above the fold at
  1280x800 and 375x812, no sideways scroll, chapter click and `?t=` work.
- After the review (four key points reworded, stricter tests): videos, watch pages and
  sitemap 28 passed, copy and client guards 1,524 passed, `tsc` clean.
- Player on open: rebuilt, then checked on `next start` in a browser. Watch page at
  1280x800 and 375x812: one iframe, player fully visible, no scroll or focus change on
  load, not playing, no sideways scroll. `?t=55` gives `start=55` without autoplay. The
  chapter at 4:14 plays from there with focus on the player. No CSP or hydration errors
  (only the Vercel analytics scripts 404 locally). Guide page: zero requests to YouTube
  before a click.
- After that fix: 119 targeted tests passed, `tsc` clean, build passed. From the production
  build, `?t=20` returns 200 with one iframe at `?start=20`; no `t`, a repeated `t` or one
  out of range gives the plain embed URL; an unreleased slug is 404.

## Open
- Done after deployment (`6afa7efa`): both live watch pages, `/videos`, the sitemap and an
  unreleased 404 checked on the live site; indexing requested in Search Console for all three.
- The hub, the guides and the "More videos" links on watch pages: the hub and guides
  can lag a release by about an hour (ISR). Watch pages switch at once.
- Scheduled blog posts are ISR too, but the daily `blog-release` cron calls `revalidatePath`
  for each released post.
- Next 14.2 has no `videos` field for sitemaps, so there are no video sitemap tags. Add
  them when Next is upgraded to a version that supports it.
