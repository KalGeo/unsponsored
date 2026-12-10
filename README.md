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
   Under *So far* it counts the sponsored posts caught; *See where* lists them
   site by site, with a button that clears the count (since 1.0.4).
4. Firefox for Android (since 1.0.4; Firefox 142 or later): with USB debugging
   on in the phone's developer options and **Remote debugging via USB** on in
   Firefox's settings, `npx web-ext run -t firefox-android --adb-device <id>
   --firefox-apk org.mozilla.firefox --source-dir <unzipped firefox package>`
   loads it as a temporary add-on. The popup is under the menu, **Extensions →
   Unsponsored**, and fills the screen. It works on a site's mobile pages
   (m.facebook.com counts as facebook.com), not inside the Facebook or Reddit
   apps, which no extension can reach. On Facebook it also hides the bar at the
   bottom that says "Open app", and opens the messages in the browser: the
   messages tab, m.facebook.com/messages and messenger.com lead to
   facebook.com/messages, which Facebook serves as it would to Firefox on a
   computer (the feed stays the mobile site, and leaving Messenger for a reel
   or the feed goes back to it). Without that, Facebook says the
   browser is not supported and asks for the Messenger app. The first time, it
   asks for the PIN that restores end-to-end encrypted chats, as on a
   computer. Facebook added to the home screen from Firefox's menu opens in a
   Firefox tab, not in a window of its own: Firefox then offers *Add to Home
   screen* for it instead of *Add app to Home screen* (in a tab opened after
   the add-on; an icon made before has to be made again). The text of a post
   can be selected and copied: press and hold on it, then drag the handles
   (Facebook's mobile site forbids selecting; the copy comes out in whole
   lines, not in the lines Facebook broke it into; comments keep Facebook's own
   menu, whose Copy takes a whole comment). A reel, or a video opened from the
   feed, has a bar along its bottom that shows how far it has played; a finger
   on it moves the video back or forth, and shows the time (Facebook's own bar
   there is a faint line until the video is paused; it is hidden while this one
   shows). The five switches,
   *Hide the "Open app" banner*, *Open Messenger in the browser*,
   *Home-screen icon opens in Firefox*, *Select and copy text* and *A bar under
   reels*, are on by default; they are in the add-on's settings (the
   gear beside Unsponsored in the menu, then **Settings**) and in the popup's
   *This site* box on Facebook, on a phone only. The bar is found by its
   shape (a container fixed to the bottom with one button, a few words and
   nothing to type in, outside any menu), the messages tab by the site's own
   id for it; neither depends on the language (checked in English, Greek,
   Arabic, Japanese and Hindi). With 1.0.4 the menu under a post's "..." and
   the comment box on a post's page were hidden with the bar; fixed in 1.0.5. A change made in the
   settings reaches the Facebook tab when it is in front again (Firefox pauses
   tabs behind). Chrome for Android takes no extensions at all.

   Firefox for Android keeps the manifest of a version it has seen: loaded
   again at the same version with new permissions, the add-on ran without them
   (2026-12-06). To try a changed manifest on a phone, give the unzipped copy a
   new version number.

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
its line (so "Ad astra" and "Ads" are not labels; a dot, a picture or an icon
such as ⓘ beside it is fine). It knows nothing about the page's markup.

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
label from the same word in a comment or a headline. When a list sits inside an
entry of a taller one (Reddit's comments, in the page's column next to the
post), the label may sit by the edge of an inner entry only; then that entry is
the block, unless it is part of a card in a grid (a card's picture, text and
button stack like a list; hiding the text alone would leave the rest). A block
as wide as the rows of a grid it sits in (a shop's shelf of sponsored products
between rows of product cards) is an entry of that grid. A grid makes the cards
of a row as tall as the tallest, so the distance from a block's bottom is
measured from where its content ends. A filter the extension found and
confirmed on a site also asks about a banner there: an ad that is no entry of
any list, low and wide, with the label right by its edge, when both the reader
and the eye see the label standing alone in it.

### Other sites: finding the filter

The extension ships a short list of the words sites use for paid content, in
some twenty languages (`packs/vocabulary.json`). On a site it has no filter
for, it looks for one of those words standing alone near the top or bottom
edge of an entry in a list, anywhere but the page's footer (where "Advertising"
is a link for advertisers). If it finds one, that site gets a filter *on
probation* (`src/discovery.js`):

- On probation nothing is hidden: the extension asks. Once the eye has seen a
  post's label on a screenshot, the post gets a strip across its top, **Is
  this an ad?** with **Yes** and **No**, and otherwise stays as the site drew
  it, until you answer. Only a click of yours answers; the page cannot.
- Your answer holds for every post like it on that site. **Yes**, and your
  chosen mode applies to all of them from then on; **No**, and the filter is
  dropped for that site. The popup lists the site's labels with what you said,
  and changes it.
- If the word turns out to be on most entries (a classifieds site where every
  entry says "Ad"), the filter is dropped without asking. *Forget what was
  learned on this site* in the popup undoes that, and a dropped filter.
- Once confirmed, the same word is also looked for at the other edge, for a
  second filter that asks the same way: a shop can label its product cards at
  the bottom and a shelf of sponsored products at the top. It counts there only
  painted at the label's size and on a block of another width than the ones the
  label is known on, so a comment saying "Ad" at the foot of a post is not
  taken for one.
- A found filter reaches a little past where its label was seen. If the eye
  sees the label, standing alone, a little further from the same edge in two
  entries of a page (a shop's front page puts it above the product's name),
  those entries ask too, and **Yes** makes the filter reach that far, up to
  about 150px. So does a banner with the label (above): **Yes** there holds
  for the site's banners.

Nothing is downloaded or shared for this. Every install works it out alone.

### Your own words

Posts that have one of your own words are hidden too, the way sponsored posts
are (your chosen mode), on every site (`src/words.js`). A user asked for it on
Facebook: to hide every post that names someone, or a topic of the day.

- **From a page**: select a word, or a few, right-click and choose **Hide
  posts with “…” for a week**. Every post with it goes, and a note at the
  bottom of the page says so and how many went on that page (or why none
  did), changes the span (**a week**, **a month** or **always**) and has
  **Undo**. The span is the one you chose last (a week at
  first). Only the browser's menu adds a word this way; the page cannot.
- **On a phone**: Firefox for Android has no such menu, so there selecting a
  word in a post brings up a small box under it that offers the same, with
  the span.
- **From the popup**: type the word under *Also hide posts with*. The list
  there shows each word with the time it has left, and **×** takes it out.
- A word matches the start of a word, whatever its capitals and accents:
  "τσουνη" hides "Τσούνη" and "ΤΣΟΥΝΗ", "elect" hides "election" and
  "elections". A Greek word written with its final ς also finds its other
  cases ("Τσούνης" finds "του Τσούνη"). Several words are a phrase.
- The post is the item of a list the word is in (a post in a feed, a card in a
  grid, comments included); a word anywhere else, such as in a menu, hides
  nothing. Text in pictures is not read.
- On a page whose address has the word (you searched for it, or opened its
  page), that word is left alone.
- A folded post says which word hid it; its right end, **Stop hiding**, takes
  the word out.

### Languages

Everything the extension writes is in the browser's language: Greek in a Greek
browser, English in any other (`_locales/`). English is the default, and a test
checks that no Greek letter is in it (`test/locales.test.mjs`). The pages name
their texts with `data-i18n` attributes (`src/i18n.js`); the page styles write
English, and in a Greek browser the content script sets their words on the
page's `<html>` as CSS properties (`localize` in `src/content.js`).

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

The harness has four layouts, each on its own host name so each gets its own
filters:

- `http://feed.localhost:8377/` — a feed that paints its labels the way Facebook
  does (SVG chain, decoys), label at the **top** of each post, plus a side section.
- `http://grid.localhost:8377/` — a three-column grid of cards with a plain-text
  "Promoted" at the **bottom** of each sponsored card, in a different font.
- `http://column.localhost:8377/` — a post's own page laid out the way Reddit
  lays one out: ads between the post and its comments, among the comments and
  among the related posts at the side.
- `http://shop.localhost:8377/` — a shop's products laid out the way Skroutz lays
  them out, in Greek: "Ad" in a pill near the bottom of a card with an ⓘ icon
  after it, the same pill at the top of a shelf of sponsored products and at the
  bottom of a brand's shelf, both as wide as a row, and "Διαφήμιση" in the
  page's footer, which is not a label (`?discover` to have the extension find
  "Ad" by itself, at the bottom and then at the top; `?home` for the shop's front
  page, a masonry with the label smaller and further from the bottom, which the
  found filter asks about, then grows to reach; `?banner` for a sponsor's
  banner over the list, white "Ad" on a dark pill over a picture, which only a
  confirmed filter asks about).

All plant the label word where it must not count (inside a sentence, split
across elements, at the wrong edge, inside a picture). Each page reports two
things in the box at its bottom-left corner:

- **reader** — reader and judge, loaded straight into the page;
- **extension** — what an unpacked build of the extension marked by itself,
  after the page handed it its filters through the development hook. The eye
  takes part only while the page's tab is the one in front, and not in *remove*
  mode (a removed block is gone before the eye can look).

The grid page has variants for the extension finding a filter by itself, with
nothing installed: `?discover` (add `&fresh` to forget the site first; the
cards the eye has seen ask, and your answer holds for the rest), `?all` (the word on every card: rejected),
`?none` (the word nowhere: nothing happens), `?caps` (the label in capitals,
spaced, in another font), `?wrapped` (every card alone inside wrappers that
have no box, the way LinkedIn builds its feed; works with and without
`&discover`), `?rows` (cards side by side in rows that scroll sideways, the
way Wolt lists restaurants: the label belongs to its card, not to the row). The box then shows the filter's state and what
happened to the ads. `?words` sets a word of the user's own, "Sport", on three
cards and in the menu (only the cards go); `?words&menu` selects "bakery" in a
card's title, then does what the right-click menu's item does (a dev command);
`?words&clear` sets none.

`npm run firefox` needs geckodriver (it ships with Firefox's snap). It starts a
Firefox of its own with a throwaway profile, loads the extension as a temporary
add-on, and checks that the extension finds the grid's and the shop's filters
by itself and asks (learning nothing from the shop's footer); that a real click
on **No** leaves the grid's cards alone for good and, once the site is
forgotten, **Yes** hides them all; that the shop asks about its shelf once its
cards are answered, then about the banner and the front page's further
labels, and that each **Yes** holds for the rest; that a word of the user's
own hides the grid's cards that have it and not the menu, that selecting a
word offers nothing on a computer, that the right-click menu's item hides the
cards with it and a real click on **Undo** in the note shows them again; then it
passes the feed, the grid, the column and the shop, and keeps
the screen still on `virtual.html` (http://virtual.localhost:8377/), a
feed laid out the way m.facebook.com's is: it counts every post at a height it
computed itself and swaps posts far above the screen for spacers that high, so
a post the extension removed would make the page jump. The page scrolls itself
slowly and fast, with the browser's scroll anchoring and without it, and fails
on any painted frame where the middle of the screen moved by other than the
scroll.
`--mode=hide` runs it in remove mode (the default is outline, so the eye takes
part) and also checks how a removed post is removed: in a column it must stay
in its place as a box one pixel high, beside other cards it must have no box
at all. `--mode=collapse` runs it with bars. `--show` opens a window. `npm run chrome` does the same checks in a
Chrome of its own; both take `--addon=dist/….zip` to test a built package. Screenshots land in `test/harness/out/firefox`.

The feed page takes `?mobile`: one column the width of the screen, with a
mobile viewport, for Firefox for Android. Checked on 2026-12-05 in an Android 16
emulator (Pixel 7 screen, devicePixelRatio 2.6) with Firefox 161.0.1: the
desktop feed marked 5/5 and removed right; with `?mobile` in outline mode the
eye confirmed the label in view (1/1). The popup and *See where* work there
too. Firefox for Android draws `captureVisibleTab` at devicePixelRatio from the
page's top left corner, whatever the zoom, so on Android the eye takes its
scale from devicePixelRatio, not from the picture's width; on a page with no
mobile layout, shown zoomed out, it then sees only the part of the page that
fits the screen at full size.

On a real phone (2026-12-06, the owner's, Android 16, Firefox 161.0.1, loaded
with `web-ext run` over USB) on the owner's own m.facebook.com feed: both
sponsored posts in view were removed before they reached the screen and the
eye confirmed both labels (score 1.00). Scrolling slowly, the screen jumped by
about a post each time a removed ad had scrolled far past; fixed the same day
(docs/DESIGN.md, under milestones), after which 26 ads were removed in about
34,000px of feed and the owner saw no jump.

To check the eye against a saved 1:1 screenshot instead:
`node test/harness/check.mjs <outDir> <screenshot> [--name=grid]`.

## Known limits

- Site access: Chrome grants it at install. Firefox may not: on 2026-12-05 the
  1.0.3 installed from Firefox Add-ons (Firefox 161) had no site at all, and
  Firefox offered access one site at a time. Since 1.0.4, when access is
  missing the toolbar button shows a red "!", the popup offers "Allow on all
  sites", and an install or update opens a page that asks once. Checked in Firefox
  with `extensions.originControls.grantByDefault` off (which reproduces it);
  the browser's own question, after the click, cannot be driven by a test.
- It works on every site. The popup's "Works on <site>" turns it off on the
  site in front: that site's pages get no filters and no words to look for, so
  nothing runs there, and the toolbar icon turns grey on it (since 1.0.4; the
  "Look for sponsored posts on every site" switch of 1.0.3 is gone, and its
  stored value is deleted). The browser still lists access to all sites,
  because of the next point.
- The count under *So far* is of posts shown, not of different posts: a post
  counts once per page load, so one seen on two visits counts twice. A post
  the page draws afresh while scrolling (m.facebook.com does) counts once, by
  its text, so two different ads with the same first 300 characters count as
  one. A post the user calls "not an ad" comes off it. It is kept in the
  extension's storage on the device, never from a private window, and a page that
  closes within 1.5 s of catching a post may leave it out (the count is sent
  when the page hides, which a browser does not always wait for).
- Scrolling up fast past a post the page drew afresh, the post can reach the
  screen before the reader gets to it (it reads half a screen above and 2½
  below, a few times a second), and is then removed in sight. Seen only in the
  harness at 90px a frame.
- Access to all sites cannot be narrowed to a list of sites without losing the
  eye. `tabs.captureVisibleTab` is only there with access to all sites (or
  after a click on the toolbar button, tab by tab). Tried on 2026-12-05 with
  access to the test site alone: Firefox 161 answers "captureVisibleTab is
  not a function", Chrome 158 "Either the '<all_urls>' or 'activeTab'
  permission is required". The reader still works then, but only Facebook has
  built-in filters; every other site gets its filter from what the eye sees.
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
- "Removed" removes on every site (since 1.0.4). In 1.0.3 it removed only on
  the sites where that was checked by hand (Facebook, Instagram, LinkedIn, X,
  BBC) and folded the post to a bar anywhere else, unless the user ticked
  "Remove here too" in the popup; that row confused, so it is gone, and its
  stored value is deleted. Taking posts out of a page broke three of the first
  five sites it was tried on (below), before the 1.0.3 fix; a site nobody has
  checked may still break. The way out is the popup: "Folded to a bar", or
  "Works on <site>" turned off. While a site's label is still being learned,
  "Removed" folds its posts to bars anyway, until the eye confirms the label.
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
- A post that is a shadow host (its inside drawn from a shadow root, as on
  Reddit) cannot have that inside hidden by the page's styles. Seen in the
  owner's Firefox on Reddit on 2026-12-05: the bar was squeezed into a narrow
  column beside the post, which still showed. Since 1.0.4 such a post is
  marked `data-unsponsored-shadow` and its bar is laid over it, one bar high,
  with the inside unseen and cut off; a long bar text ends in "…". Checked on
  a stand-in page with an open and a closed shadow root (Firefox 161, Chrome
  158), not on Reddit itself.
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
