# 2026-12-22 — YouTube walkthroughs on ten guide pages

## Ownership
| Checkout / branch | Files |
|---|---|
| `~/Developer/f5472-wt/video-embed`, `seo/youtube-videos` | `src/lib/videos.ts`, `src/lib/videos.test.tsx`, `src/components/VideoGuide.tsx`, `src/app/(marketing)/[seoSlug]/page.tsx`, `src/app/(marketing)/blog/[slug]/page.tsx`, this log |

## What shipped
On YouTube (channel Form5472 Prep): 01 How to File and 03 Late Form 5472 are
public since 2026-12-22. The other eight are scheduled in Studio for 14:00 UTC:
07 Penalty 29 Dec, 09 Mistakes 31 Dec, 08 Deadline 5 Jan, 02 Fax 7 Jan,
06 Reportable transactions 12 Jan, 05 No income 14 Jan, 04 Final 19 Jan,
10 Wyoming/Delaware 21 Jan 2027.
On the site: each guide page shows its video by itself once `uploadDate` has
passed (guide pages refresh hourly, blog posts every minute). No deploy needed.
Verified: `tsc`, the video, landing, blog and baseline tests, `npm run build`,
a browser click-through on `next start`, and a fresh Codex review.

## Contracts
- A video renders only once its `uploadDate` has passed. That date must match the
  release time in YouTube Studio: **if a schedule moves, change it here too**, or
  the page will show a private ("unavailable") video.
- `onScreen` holds text the narration points at but does not read out.
- Transcripts are the recorded captions (`.srt`), verbatim. Do not edit copy.
- `durationSeconds` came from the `*-sample.mp4` renders. Re-check it and the
  chapter times against the uploaded video.
- `VideoGuide.tsx` is a client component (server-rendered on first load). It
  must import `videos.ts` types only, or every transcript enters the bundle.
- Nothing is requested from YouTube before a click on Play or a chapter. The
  privacy page says the same: keep them in step.
- Blog posts place the video before the first `##` heading; a post with no H2
  would show the JSON-LD but no player.

## Open
- Owner: verify the channel in Studio (phone, then advanced features). It unlocks
  custom thumbnails, clickable description links and pinned comments.
- Follow-up: each scheduled video needs its filing-link comment after release
  (comments cannot be posted on a private video).
- Follow-up: the transcript is also in the React payload (page weight). To avoid
  that, move the section into a server component and keep the player in its own
  client file.

## After the Codex review (same day)
- `?t=` now only sets where Play starts; YouTube is never contacted before a click (the privacy page says so, keep them in step). Choosing a chapter again restarts it; focus moves to the player.
- Not done on purpose: dedicated `/videos/...` watch pages (Google shows video features only for pages whose main content is the video) and escaping `<` in the shared `JsonLd` component (all current data is our own text).
