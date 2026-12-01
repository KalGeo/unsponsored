# Unsponsored

A browser extension (Chrome and Firefox) that hides sponsored posts by reading the page the way a
person does. A site can rename every class and reshuffle its markup daily, but
it still has to paint a label a human can read — "Sponsored", "Ad", "Promoted".
Unsponsored looks for that label in what is actually on screen.

Built for Facebook, where it is verified in both browsers. The engine is not tied to it: what to
look for on a site is a *filter* (a site and a word), and on other sites the
extension works the filter out by itself (see *Other sites* below and
`docs/DESIGN.md`).

## It works with your ad blocker, not instead of it

A regular ad blocker (uBlock Origin, AdGuard, the one built into your browser)
stops ads by blocking the requests that fetch them. That works for banners,
pop-ups and video ads. It does not work for a sponsored post in a feed, which
arrives through the same channel as your friends' posts and looks like one.

Unsponsored does the opposite job: it blocks no requests and knows nothing about
ad servers. It finds the posts a site itself has labelled as paid and hides
them. So:

- keep your ad blocker on, for banners and video ads;
- add Unsponsored, for the sponsored posts it cannot see.

The two do not interfere with each other. Checked on Facebook in Firefox with
uBlock Origin on (2026-12-01): it left the posts labelled "Ad" in the feed, and
Unsponsored marked them.

## Install (unpacked)

1. Chrome: open `chrome://extensions`, turn on **Developer mode**, **Load
   unpacked** → choose this folder.
2. Firefox: open `about:debugging#/runtime/this-firefox`, **Load Temporary
   Add-on…** → choose `manifest.json` in this folder. It stays until Firefox
   is closed.
3. Open facebook.com. Sponsored posts are removed (the default). The toolbar
   popup switches to *folded to a bar*, to *outlined* (for checking) or off, turns the
   extension off for one site, and shows what it uses on the current site.

The extension asks for access to all sites for two reasons: the screenshot
API (`tabs.captureVisibleTab`) requires it, and filters can name any site. On a
site with no filter it only reads the page's text now and then for a label
word; it adds no observer and takes no screenshot. Screenshots are processed in
memory and discarded. Nothing leaves the browser; the extension makes no
network requests.

## How it works

**Filters** (`src/filters.js`, `packs/builtin.json`). A filter says what a
person would say: *on `facebook.com`, hide the block that carries the word
"Sponsored" near its top*. It has a site, a label, the edge the label sits near
(`top` or `bottom`), how far from that edge it may be (`reach`), and what may be
hidden (`item`: an entry of a list; `section`: also a standalone side section).
It never contains a selector, a script or a URL. The filters that ship with the
extension are in `packs/builtin.json`.

Two detectors look for the labels, one judge decides what to hide.

**The eye** (`src/matcher.js`, run by `src/background.js`). Takes a screenshot of
the tab, finds word-sized blobs of ink, and compares them with the label words
rendered in the page's own font (`src/templates.js`). A match must agree as a
whole *and* in its weakest part (so "Ab" is not "Ad"), and must stand alone on
its line (so "Ad astra" and "Ads" are not labels). It knows nothing about the
page's markup.

**The reader** (`src/reader.js`). Reconstructs visible text from layout geometry,
without a screenshot: it follows SVG `<use>` chains, joins letters split across
elements, reads `::before`/`::after`, and discards anything a person could not
see (zero size, clipped, transparent, covered, same colour as its background).
It is instant and sees posts before they scroll into view; the eye is the check
on it.

**The judge** (`src/blocks.js`, `src/content.js`). Maps a label to the block to
hide using geometry alone: the ancestor that repeats in the tallest list (a feed
post, a card in a grid), or the enclosing side section. The label must sit
within the filter's reach of the filter's edge, which is what separates a post's
label from the same word in a comment or a headline.

### Other sites: finding the filter

The extension ships a short list of the words sites use for paid content, in
some twenty languages (`packs/vocabulary.json`). On a site it has no filter
for, it looks for one of those words standing alone near the top or bottom
edge of an entry in a list. If it finds one, that site gets a filter *on
probation* (`src/discovery.js`):

- On probation the eye decides. A post is touched only after its label has
  been seen on a screenshot, and then it folds into a bar that says what
  happened, with **Show** and **Not an ad**. Nothing vanishes on a first
  impression.
- After three labels seen by the eye, on two separate visits, with the word on
  no more than half of the list's entries, the filter is confirmed and your
  chosen mode applies.
- If the word turns out to be on most entries (a classifieds site where every
  entry says "Ad"), or you click **Not an ad** once, the filter is dropped
  for that site and not tried again. *Forget what was learned on this site* in
  the popup undoes that.

Nothing is downloaded or shared for this. Every install works it out alone.

### What Facebook does (measured 2026-11-30)

- The feed label is not text in the post. It is an SVG `<use>` that references
  another SVG, nine levels deep, ending in a `<text>` elsewhere in the document.
  Timestamps are drawn the same way, so the two look identical in the markup.
- Every organic post carries an invisible decoy ("Learn More") hidden by size,
  clipping and overflow.
- React internals are no longer reachable from DOM nodes, and the JSON the feed
  is loaded from uses scrambled field names. Both rule out the approaches most
  existing blockers and userscripts rely on.

## Tests

    npm test              # filters, probation rules, the judge's edge rule, and the eye against glyphs rendered by Chrome
    npm run harness       # serves two stand-in pages with known answers on :8377
    npm run firefox       # runs those pages in a separate headless Firefox with the extension loaded
    npm run chrome        # the same in a separate headless Chrome

The harness has two layouts, on two host names so each gets its own filters:

- `http://feed.localhost:8377/` — a feed that paints its labels the way Facebook
  does (SVG chain, decoys), label at the **top** of each post, plus a side section.
- `http://grid.localhost:8377/` — a three-column grid of cards with a plain-text
  "Promoted" at the **bottom** of each sponsored card, in a different font.

Both plant the label word where it must not count (inside a sentence, split
across elements, at the wrong edge, inside a picture). Each page reports two
things in the box at its bottom-left corner:

- **reader** — reader and judge, loaded straight into the page;
- **extension** — what an unpacked build of the extension marked by itself,
  after the page handed it its filters through the development hook. The eye
  takes part only while the page's tab is the one in front, and not in *remove*
  mode (a removed block is gone before the eye can look).

The grid page has variants for the extension finding a filter by itself, with
nothing installed: `?discover` (add `&fresh` to forget the site first; load it
twice to see bars, then removal), `?all` (the word on every card: rejected),
`?none` (the word nowhere: nothing happens), `?caps` (the label in capitals,
spaced, in another font), `?wrapped` (every card alone inside wrappers that
have no box, the way LinkedIn builds its feed; works with and without
`&discover`), `?rows` (cards side by side in rows that scroll sideways, the
way Wolt lists restaurants: the label belongs to its card, not to the row). The box then shows the filter's state and what
happened to the ads.

`npm run firefox` needs geckodriver (it ships with Firefox's snap). It starts a
Firefox of its own with a throwaway profile, loads the extension as a temporary
add-on, and checks four things: the extension finds the grid's filter by
itself, confirms it on the second visit, and passes the feed and the grid.
`--mode=hide` runs it in remove mode (the default is outline, so the eye takes
part) and also checks how a removed post is removed: in a column it must stay
in its place as a box one pixel high, beside other cards it must have no box
at all. `--mode=collapse` runs it with bars. `--show` opens a window. `npm run chrome` does the same checks in a
Chrome of its own; both take `--addon=dist/….zip` to test a built package. Screenshots land in `test/harness/out/firefox`.

To check the eye against a saved 1:1 screenshot instead:
`node test/harness/check.mjs <outDir> <screenshot> [--name=grid]`.

## Known limits

- Firefox: checked on the test pages and on Facebook (Firefox 161, 2026-12-01,
  eye and reader both). With `privacy.resistFingerprinting` on, Firefox hands
  back noise for anything read from a canvas, which is how the eye gets its
  templates; the eye is expected to see nothing then (not tried).
- It hides *labelled* posts. An ad with no label at all (a plain banner) is a
  regular ad blocker's job.
- The eye can only see what is on screen, and only while the tab is in front. An
  ad it alone detects is visible for a moment before it goes. The reader
  normally gets there first.
- A post whose entire text is the single word "Ad" looks like a label to both
  detectors.
- Finding a filter by itself has been checked on the test pages and on two real
  sites (Chrome, 2026-12-01). LinkedIn: "Promoted" found, the whole post folded
  into a bar after the eye saw the label. Instagram: "Ad" found, confirmed
  after three sightings by the eye on two visits, and the next ads removed by
  the reader. Until a site's filter is confirmed, an ad the eye has not looked
  at yet stays visible. Other sites are untried.
- "Removed" only removes on the sites where that was checked by hand:
  Facebook, Instagram, LinkedIn, X and BBC (`CHECKED_SITES` in
  `src/filters.js`). On every other site it folds the post to a bar, which a
  page survives and a person can open, until the user turns on "Remove here
  too" for that site in the popup. Taking posts out of a page broke three of
  the first five sites it was tried on (below), so a site joins the list only
  after posts were really removed on it and the page went on working.
- Removing a post by giving it no box at all (`display: none`) broke two
  sites on 2026-12-01. On Instagram the feed stopped: nothing came after the
  first removed post. On X the post went but a white gap of its size stayed.
  Both draw only the posts near the screen and measure them. From 1.0.3 a
  removed post in a column stays in place one pixel high, and so does each
  thing directly inside it; beside other cards it still goes entirely.
- Checked in Chrome on 2026-12-01 with that change, each site scrolled about
  ten screens with the extension off and then on. Posts removed and the feed
  still loading, no gaps: Facebook, Instagram, LinkedIn, X (Greek label),
  BBC News (banner slots). Nothing found, page unchanged: YouTube (an account
  with no ads), Google search (one "Sponsored results" heading over several
  results is not a label on each), eBay, Wikipedia. Not caught: Amazon search
  (the word is read in the page but the eye does not see it), MSN (its cards
  are built in a way the reader cannot read into), Bing search and Etsy
  search (the word sits inside a line of other text, so it is not taken for
  a label). Wolt, not a checked site: the section headed "Χορηγούμενο" folded
  to a bar. Not checked: Reddit, Pinterest, TikTok, Quora and the Guardian
  (no session, or a consent wall), and every other site.
- On Wolt (2026-12-01) the first version took a whole row of restaurant cards
  for the labelled thing, because it only knew lists that run down the page.
  Cards side by side are now items too (checked on a test page, and on Wolt
  again the same day: only the sponsored cards are marked).
- Labels of more than one word ("Paid partnership") are accepted in filters but
  not detected yet.
- Text inside shadow DOM (some sites build their feed that way) is not read.
- A label drawn as SVG or generated content is drawn by the eye in the page's
  body font, as on Facebook; if its real font differs, only the reader finds it.
- Label words for languages other than English are unverified; extra words can
  be added in the popup.
- A comment or caption that is nothing but a label word, at the very edge of a
  list entry, counts as a sighting while a site is being learned.
- The eye matches rendered text. If a label is ever drawn in a way the canvas
  cannot reproduce (an image, a custom glyph mapping), it needs real OCR.
- Marked blocks carry fixed attribute names, which a site could look for.

## Look

The icon is the site's own label, struck out (`icons/`; `python3 icons/make.py`
redraws the PNGs, with a bolder drawing for 16 and 32 px). Ink `#16181D`, paper
`#F4F5F7`, one accent, yellow `#FFD43B`: not the red or green of the ad
blockers it sits beside, and not Facebook's blue. The same mark leads the bar a
folded post becomes; it is inline in `src/content.css`, so nothing is fetched.
The popup and the bar use system fonts for the same reason.

## Development

Unpacked builds listen for a page event so a reload does not need a trip to
`chrome://extensions`:

    dispatchEvent(new CustomEvent('unsponsored-dev', { detail: '{"cmd":"reload"}' }))

Other commands: `{"cmd":"look"}`, `{"cmd":"set","values":{"mode":"hide"}}`,
`{"cmd":"filters","list":[…]}` (install filters), `{"cmd":"forget","site":"…"}`
(remove a site's non-built-in filters), `{"cmd":"state"}` (writes what the
extension knows about the site to `dataset.unsponsoredDev`), and
`{"cmd":"front"}` / `{"cmd":"back"}` (put this tab in front so the eye can see
it, and give the place back). Marked blocks carry `data-unsponsored`, `-via`,
`-detail`, `-filter` (the filter's id), `-label` and `-state`; counters are in
`document.documentElement.dataset.unsponsoredStats`. The hooks work only in an
unpacked install and can be switched off in the popup.

## Packages and licence

    npm run package       # dist/unsponsored-chrome-<version>.zip and -firefox-<version>.zip

Both packages hold the same code; each gets the manifest keys its browser
uses. What goes into the stores' forms is in `store/listing.md`, the privacy
text in `docs/PRIVACY.md`.

Licence: GPL-3.0 (`LICENSE`).

The `docs/` folder is also the project's small website (GitHub Pages). Nothing
in the top folder may have a name starting with `_`: Chrome refuses to load
such a folder as an extension, which is why the site does not live there.
