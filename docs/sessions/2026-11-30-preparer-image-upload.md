# 2026-11-30: Upload an image for the preparer name/signature; stamps keep their proportions

**Owner request:** import their existing handwritten-name image as a pre-selected preparer name.

## Ownership
| Worktree | Branch | State |
|---|---|---|
| `~/Developer/f5472-wt/prep-upload` | `feat/preparer-image-upload` | merged to main |

## What shipped
**Upload image**
- Both preparer pads on the admin place-signature page (name and signature) now have an "Upload image" option (PNG/JPEG).
- The upload is converted in the browser by `place-signature/preparerImage.ts`:
  - output is always 600×160, the same as a drawn image: white background, aspect-preserving fit with no upscaling, centred;
  - near-white pixels (all channels ≥215) become pure white, so the server's chroma-key removes the paper;
  - images over 25 MP or over 5 MB are rejected.
- No server change. The existing Remember path saves the image to the admin's account (`Admin.preparerNameKey` / `preparerSignatureKey`).
- The owner's image is NOT stored in the repo, because the GitHub repo is public. The owner uploads it once, with Remember ticked, from their personal admin login.

**Stamp fix (wider impact)**
- `src/lib/pdf/stampPlacements.ts` now draws every image placement (customer signature, preparer signature, preparer name) aspect-preserving and centred inside its box. This matches the admin preview (`object-contain`).
- Before this, images were stretched to fill the box, so 600×160 drawings were distorted in the 200×32 name box.
- This applies to all future signed PDFs, including EIN/ITIN via `adminSignature.ts`.
- Customer signatures drawn on narrow phone canvases now render narrower but undistorted. Staff can enlarge the box before saving.

**Verification**
- Full vitest after rebase: 5415 passed. `tsc` clean. `next build` exit 0.
- Two independent reviews (Codex and Opus) over three rounds; the final verdict from both was SHIP.

## Contracts
- Image placements are contain-fit and centred. The preview and the stamp must stay in sync.
- Uploaded and drawn preparer images share the 600×160 format.

## Open (follow-ups)
- Neither pad trims the whitespace around the ink, so signatures can look small. Trimming would help.
- The pixel cap runs only after the image decodes.
- The tests use a mocked canvas, so real rasterisation is unverified.
