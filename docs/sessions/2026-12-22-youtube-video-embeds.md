# 2026-12-22 — YouTube walkthroughs on ten guide pages

## Ownership
| Checkout / branch | Files |
|---|---|
| `~/Developer/f5472-wt/video-embed`, `seo/youtube-videos` | `src/lib/videos.ts`, `src/lib/videos.test.tsx`, `src/components/VideoGuide.tsx`, `src/app/(marketing)/[seoSlug]/page.tsx`, `src/app/(marketing)/blog/[slug]/page.tsx`, this log |

## What shipped
Committed locally only: **not pushed, not deployed**. All ten videos have a
null `youtubeId` and `uploadDate`, so no page renders anything new.
Verified: `tsc --noEmit`, the new test plus the landing/blog/baseline tests,
`npm run build`, and a build with a fake ID and date on videos 01 and 05 (one VideoObject each,
transcript in HTML, no iframe before a click; click, chapter and `?t=` checked
in a browser on `next start`).

## Contracts
- A video renders only when BOTH `youtubeId` and `uploadDate` (ISO with time
  zone) are set. Add `public/videos/<slug>.jpg` (1280x720) in the same commit.
- Transcripts are the recorded captions (`.srt`), verbatim. Do not edit copy.
- `durationSeconds` came from the `*-sample.mp4` renders. Re-check it and the
  chapter times against the uploaded video.
- `VideoGuide.tsx` is a client component (server-rendered on first load). It
  must import `videos.ts` types only, or every transcript enters the bundle.
- Nothing is requested from YouTube before a click, except on a `?t=` URL.
- Blog posts place the video before the first `##` heading; a post with no H2
  would show the JSON-LD but no player.

## Open
- Owner: add the YouTube line to the privacy page before the first video goes live.
- Follow-up: the transcript is also in the React payload (page weight). To avoid
  that, move the section into a server component and keep the player in its own
  client file.
- Follow-up: one independent Codex review before merge (not run in this session).

## After the Codex review (same day)
- `?t=` now only sets where Play starts; YouTube is never contacted before a click (the privacy page says so, keep them in step). Choosing a chapter again restarts it; focus moves to the player.
- Not done on purpose: dedicated `/videos/...` watch pages (Google shows video features only for pages whose main content is the video) and escaping `<` in the shared `JsonLd` component (all current data is our own text).
- Before release: fill in the IDs and dates, click through one landing page and one blog page in a browser, then push.
