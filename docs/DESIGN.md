# Unsponsored — design: any site, filters found without a server, user filters

Status, 2026-12-01: **M1, M2 and M3 are built** (§6). M4 onwards is a plan.

Written to be implemented milestone by milestone (§6). Thresholds are starting
values, meant to be tuned.

**Requirements set by the owner (2026-12-01):** no person reviews anything; it
runs by itself; as little infrastructure as possible; it cannot be poisoned by
bad actors. Those four together rule out a pool decided by votes (Appendix A
explains why and keeps that design on record). The chosen design has no server
and collects nothing: §5.

## 1. The idea that makes the rest possible

A classic ad-blocker filter is a CSS selector or URL pattern. It breaks when the
site changes its markup, and two people writing a filter for the same ad rarely
write the same one.

Here a filter says **what a person sees**:

> on `x.com`, hide the block that carries the word **"Promoted"**

It names no class, id, attribute or URL. That has three consequences:

1. **Resilient.** The site can rewrite its markup freely; the filter only breaks
   if the visible label changes, which the site's own users would notice too.
2. **Canonical.** Two users who point at the same kind of ad produce the *same*
   filter, byte for byte. So does an install working alone: given the words
   that mark ads, every install arrives at the same filter for a site without
   being told (§5).
3. **Harmless by construction.** A filter is a word and a few numbers. It cannot
   run code, read data or load anything. The worst a bad one can do is hide a
   block that shows a given word near its edge.

**Decision: filters never contain selectors, scripts or URLs.** That is a
deliberate limit, not a missing feature.

### Out of scope

- Network-level blocking and unlabelled banners. The extension targets
  *labelled, in-feed* ads, the case conventional blockers lose. It is meant to run
  alongside a network blocker, not replace one.
- Labels that are pure images or icons, as shared filters. They can work locally
  (§4.4) but are not shared until a normalised form exists.

## 2. Filter model

```jsonc
{
  "v": 1,
  "site": "x.com",        // host suffix the filter applies to
  "label": "Promoted",    // the painted word or short phrase
  "edge": "top",          // block edge the label sits near: "top" | "bottom"
  "reach": 130,           // max CSS px from that edge
  "scope": "item",        // what may be hidden: "item" (an entry of a repeating list) |
                          // "section" (an item, or else a standalone section)
  "sizes": [13],          // optional hint: font sizes (CSS px) the label was seen at
  "lang": "el"            // optional: use only on pages in this language
}
```

**Identity.** `id = first 16 chars of base32(sha256("v1|" + site + "|" + norm(label) + tail))`
where `norm` is Unicode NFKC, lower-case, inner whitespace collapsed, trimmed,
and `tail` is `"|bottom"` for a filter at the bottom edge and nothing at the top.
`site`, `label` and `edge` identify a filter: a site can put the same label at
the foot of one kind of ad and at the head of another (Skroutz, §6), and each
placement earns its place on its own. Leaving the top edge out of the recipe
kept the ids of every filter made before 1.0.11, when the edge was no part of
it; filters at the bottom were moved to their new ids, with what they had
matched, by the first start of 1.0.11. `reach`, `scope`, `sizes` and `lang` are
*properties*: measured when the filter is created and merged when filters with
the same id meet (mode for `scope`, max for `reach`, union for `sizes`).
Keeping them out of the identity is what lets independent users agree.

**Site.** Host with a leading `www.`, `m.`, `mobile.`, `touch.` or `web.`
removed. A filter applies when the page host equals `site` or ends with
`"." + site`.

**Validation**, applied to every filter from any source: label 2–40
characters, not only digits or punctuation, not on the stoplist (§5.5);
`reach` 20–400; unknown fields ignored; anything invalid dropped.

### Local state

Stored in `chrome.storage.local`, keyed by id:

| field | meaning |
|---|---|
| `source` | `builtin`, `found`, `mine` or `subscribed` (§5). `mine` outranks `found`; `builtin` outranks both |
| `state` | `probation`, `confirmed` or `rejected` (§5.3); `builtin` and `mine` start confirmed |
| `enabled` | the user's own switch; **a user's explicit choice always wins** over any source |
| `user` | the user answered whether what the filter takes is an ad (§5.3): the evidence does not change its state |
| `banners` | for a found filter: absent until the user is asked about a banner with its label, then whether such banners are ads |
| `further` | for a found filter: the reach it would have, while the user is asked about labels that far; `false` once they said no |
| `created` | timestamp |

What a filter has matched (`seen`, `hits`, `items`, `loads`, `matches`,
`lastMatch`, `wrong`) is kept under a separate storage key, `evidence`, by id.
It changes with every page, and pages reconfigure whenever `filters` changes,
so keeping the two apart keeps the pages quiet.

`builtin` filters ship in `packs/builtin.json`. The current Facebook words move
there (`facebook.com` + "Ad"/"Sponsored", `edge: top`, `reach: 130`).

## 3. Engine changes

The detectors are already site-agnostic; the Facebook-specific parts are the
manifest match pattern, the word list and one constant.

- **Activation.** The content script runs on every site (static
  `<all_urls>` entry, `document_idle`) because finding filters (§5.3) happens
  wherever the user goes. It must be cheap where there is nothing to find: the
  first pass only asks the reader for vocabulary words; templates, screenshots
  and observers start only after a word is found or a filter exists for the
  site. A per-site switch and a master switch turn it off. The picker (§4) is
  injected on demand with `chrome.scripting.executeScript`.
- **Labels.** `reader.scan` and the template builder take the labels of the
  page's active filters. Templates use `sizes ± 1` when the hint exists, else
  11–18 px. *(Built in M1.)* A label found in a plain text node is drawn the
  way its own element paints it: font family, size, weight, italics,
  `text-transform`, letter spacing, all taken from the reader's hit. *(Built in
  M2.)* A filter the extension found uses only that; built-in and user filters
  keep the general guess as well, because their labels may be drawn in ways
  the reader cannot describe (Facebook's SVG chain). Still to do: labels of
  more than one word.
- **Judge.** `blocks.locate(el, rect, { edge, reach, scope })`: the offset is
  measured from the block's top or bottom edge per the filter. Each marked block
  records the id of the filter that matched (`data-…-filter`).
- **Collapsed bar.** *(Built in M2, differently from the first plan.)* The bar
  is the block's own `::before` and `::after`, laid out side by side while the
  block's children are hidden: the left part reads `"<label>" hidden · show`,
  the right part `not an ad`. A click lands on the block itself, and where it
  landed says which was meant. Nothing is inserted into the page (frameworks
  break when foreign children appear) and nothing has to be kept positioned
  over it, which an overlay would. Cost: no keyboard access to the two
  actions, and the right-hand zone assumes left-to-right layout.

## 4. How a user adds a filter

The user should never need to know what a label, a block or a filter is.

### 4.1 Point at an ad (main path)

1. Popup → **Hide something on this page**. The page dims; blocks outline on hover
   (using the existing list-item geometry). Wheel or arrow keys grow/shrink the
   selection through qualifying ancestors. Esc cancels.
2. The user clicks an ad, anywhere on it.
3. **Label mining.** The extension works out what makes this block different
   from its neighbours:
   - `B` = the clicked block; `S` = up to 20 rendered siblings of the same geometry.
   - For each, collect standalone painted words within 150 px of the top and of
     the bottom edge (a `reader` mode that returns all words, not just known labels).
   - Candidates = words in `B` that appear in under a third of `S`.
   - Rank by rarity among siblings, then by a bundled list of usual suspects
     ("Sponsored", "Promoted", "Ad", "Advertisement" and translations), then by
     distance from the edge.
4. One candidate → propose it. Several → show them as chips to choose from. None
   → §4.4.
5. **Preview.** Everything the new filter matches on the page is outlined, with
   a count: *"Hides 4 of 23 posts on this page."* Save or cancel.
   If it would hide more than half of the blocks, warn, require a second
   confirmation, and leave it out of exports.

`edge`, `reach`, `scope` and `sizes` are measured from the clicked example; the
user is not asked.

### 4.2 Select the word

Select the label text → context menu → **Hide blocks labelled "…" on this site**.
Goes straight to the preview step.

### 4.3 Try here

Most sites need nothing from the user: the extension finds the filter by itself
(§5.3). **Try here** in the popup is for the sites where it did not, usually
because the label is drawn so the reader cannot read it. It runs the eye over
the vocabulary (§5.2) at common sizes on the current page, in outline mode,
shows what it would hide, and the user keeps what is right.

### 4.4 When the label cannot be read as text

Mining finds no candidate (the label is drawn in a way the reader cannot see
through). Ask: *"What does the label on this ad say?"* The typed word is verified
by the eye on a fresh screenshot: it must be found inside the clicked block.
Accepted → an ordinary text filter. Not found → offer a local-only filter that
uses the label's pixels as its template (works on this device and zoom level;
never shared).

### 4.5 Managing

- **Popup**, per site: on/off for the site, mode, the active filters with match
  counts and switches, *Hidden on this page: N · show*.
- **Options page**: all filters by site, import/export as JSON, subscriptions (§5.4).
- **Share by hand**: a filter serialises to `fa1:<base64url JSON>`; pasting such
  a string anywhere in the options page imports it (after validation and preview).

## 5. Filters without a server

Nothing is voted on, nothing is collected, nothing is hosted. Filters come from
four places:

| source | how it arrives | who is trusted |
|---|---|---|
| **builtin** | ships with the extension | the extension |
| **found** | each install finds it by itself on the sites its user visits | nobody: the install checks with its own eyes |
| **mine** | the user points at an ad (§4) | the user |
| **subscribed** | a list the user chose to add (§5.4, optional) | whoever the user chose |

### 5.1 Why this replaces the pool

A pool exists to carry a filter from the person who made it to everyone else.
But a filter here is canonical (§1): `x.com` + "Promoted" is what any install
would write down after seeing two or three promoted posts. If the extension
ships the short list of words sites use to mark ads, every install can reach
that filter alone, in a few page views, on any site, including ones no other
user has ever visited.

Nothing travels, so there is nothing to forge, nobody to impersonate, nothing
to moderate, and no data about users anywhere. Anonymity stops being a problem
to solve because no report exists.

What is given up: a label *outside* the vocabulary does not spread by itself.
That is deliberate. Any automatic way to spread arbitrary words is also a way
to hide a person's name or a topic from everyone, and stopping that takes
either a reviewer or a price on identities (Appendix A). Arbitrary words travel
only where a person chose to trust the source: their own filters and the lists
they subscribe to.

### 5.2 The ad vocabulary

`packs/vocabulary.json`: the words for "Ad", "Advertisement", "Sponsored",
"Promoted", "Paid partnership" in as many languages as can be gathered, keyed by
language. It replaces `src/words.js`.

- Only words that mean *paid*. "Featured", "Recommended", "Suggested",
  "Partner" stay out: they mark things that are often not ads. A user who wants
  them adds them (§4).
- On a page, the words tried are those of the page's language (`<html lang>`),
  the browser's UI language, and English.
- It grows only with extension releases. That is the one thing a maintainer
  does, when they feel like it; nothing waits on it.
- A wrong translation is harmless: it either matches nothing or fails
  probation (§5.3).

This bet rests on something outside the project: paid content has to be visibly
labelled in most markets (advertising disclosure rules such as the EU Digital
Services Act and the FTC's in the US). A site can change its markup every week;
it cannot drop the label.

### 5.3 Finding a filter

State is kept per `(site, word)` in `chrome.storage.local`.

```
 unseen ──(first hit)──▶ probation ──(the user: Yes)──▶ confirmed
                             │                              │
                             └──(the user: No / too many hits)──▶ rejected
```

Until 1.0.11 the evidence confirmed a filter by itself (three sightings by the
eye on two visits). The owner wanted the extension to ask when it is not sure,
and to leave what it asked about as it is until they answered (2026-12-10). So
probation now only asks; the evidence is still kept, and still rejects a word
that is on most of a list's items.

**First look** (`content.js`, `reader.scan(…, { light: true })`). On a site
with no answer for a vocabulary word, the page is read for that word standing
alone in a plain text node, inside an item of a repeating list, within 130 px
of the item's top or bottom edge. This reads text nodes only: no observer, no
screenshot, and no layout work on a page that does not contain the word. It
runs when the page is ready, twice more while it settles, and after scrolling.
When the word is found in several places, the placement seen most often is
taken (a label sits in the same place in every ad; a headline does not), and
a filter is stored on probation with that edge and a reach just past it.

**Probation: the user is asked.** The reader says where the label should be;
a block is touched only after the eye has seen the label there on a screenshot,
and then it is not hidden: it stays as the site drew it, outlined, with a strip
across its top, "Is this an ad?", and **Yes** and **No** at the strip's right
end, in every mode (`content.css`, *asking*). Only a click the browser says the
user made (`isTrusted`) answers; a page cannot answer for them. The answer holds
for the filter, so for every block like this one on the site, and is kept until
the user changes it (`answered` in discovery.js; the popup lists the site's
labels with the answers, and changes them). Two counts are still kept: `seen`
(items where the reader placed the label) and `hits` (of those, the ones the eye
confirmed).

**Confirmed** when the user answers **Yes**. From then on the reader acts at
once and the user's mode applies. Filters the extension confirmed by itself
before 1.0.11 stay confirmed.

**Rejected** when the user answers **No**, or clicks "not an ad" on a block
it hid, or without asking when `seen` exceeds half of the items over at least
10 items (the word is part of every entry, as on a classifieds site).
Remembered, and not tried again on that site, at either edge, until the user
changes it in the popup or chooses *Forget what was learned on this site*.

**Banners, and labels a little further.** A confirmed filter takes list items
without asking. Two things it can take besides, it asks about first, each on its
own: a banner with its label (§6, *Banners*; `banners` on the record: asked,
yes, no) and blocks whose label is further from the edge than the filter
reaches but where the eye has seen it in two blocks of a page (`further`: the
reach it would have, until the user answers; **Yes** makes it the filter's
reach, **No** keeps the filter where it is and stops it growing).

**The other edge.** Once a found filter is confirmed, its word is looked for at
the other edge too, the same way, with two more conditions: painted at a size
the label already has (within a pixel), and in a block of another width than
those the label is known in on that page (marked there, or seen at the known
edge). A site that labels two kinds of ads in two places uses the same pill on
both (Skroutz, §6); the same word at the foot of a post like the ones it heads
is a comment. The second filter goes through probation like the first. A word
with a filter that shipped or that the user made is not looked for at all, and
such a filter takes the place of what the extension is still trying for the
same word at the other edge.

**Kept honest.** A confirmed filter that matches more than half of the last
100 items goes back to probation with a clean record, unless the user said
**Yes** to it: what the user said stands. A user's own switch
always wins. "Not an ad" on a built-in or user-made filter spares that block
and is counted, but does not switch the filter off for the site.

The rules are `src/discovery.js`; the numbers are in `RULES` there.

Not found automatically: sections (scope `section`), and labels the reader
cannot read (drawn as images or on a canvas). For those the user points (§4) or
uses **Try here** (§4.3), which runs the eye over the vocabulary at common
sizes for that one page.

### 5.4 Subscriptions (optional)

For labels outside the vocabulary that a group of people want to share. This is
how filter lists have always worked, and it needs nothing from the project.

- A list is a JSON file (the export format) at any HTTPS URL its author
  controls: a gist, a repository, a personal site.
- The user pastes the URL in the options page. The extension fetches it daily,
  validates every entry (§2) and puts each through probation (§5.3) on that
  device before it can hide anything.
- The project keeps no directory of lists and hosts none.
- Stated in the options page: the host of a list sees that an address fetched
  it. That is the only network request the extension ever makes besides its
  own updates, and only for users who subscribe.

### 5.5 Limits that apply to every filter

1. **Tiny grammar** (§1): no code, no selectors, no URLs.
2. **Hit-rate cap**: a filter that hides most of a list is refused at creation
   and demoted later (§5.3). Real ads are a minority of a feed.
3. **Stoplist**: common interface words ("Like", "Reply", "Share", "Home",
   "Follow", "Comments", their translations) can never be labels, from any
   source.
4. **Bars before removal**: anything not made by the user or shipped with the
   extension starts in probation.
5. **Every hidden block names the filter that hid it**, with `show` and
   `not an ad` one click away.

### 5.6 The user's own words (1.0.11)

Not labels: words of the user's own, and every post that has one is hidden like a
sponsored post, in the user's mode, on every site (`src/words.js`, and the words
section of `content.js`). A user asked for it under the owner's Facebook post
(2026-12-10): to hide every post that names someone, or a topic of the day, by a
few key words. The owner chose, from four mock-ups, two ways in and the rest:

- **Select a word, right-click**: the browser's menu for a selection has *Hide
  posts with “…” for a week* (`contextMenus`, background.js; the span is the one
  chosen last). One click hides them, and a note at the bottom of the page says
  so, changes the span and has *Undo*, which puts back what the word was before.
  The note also counts the posts that went on that page, or says why none did:
  the page's address has the word, or no post or list item there has it. The
  word is added even when the selection is in a frame the extension does not run
  in; the note then shows in the page itself. On del.dhl.com in Firefox
  (2026-12-10) the owner's first two clicks on the item did nothing at all, and
  every one after worked; neither a frame, a sleeping background, a tab opened
  before the install nor an update over an open tab brought it back in tests.
  The owner first chose a box that came up under any selection; on seeing it on a
  real page they chose the menu instead, from three mock-ups (a box after the
  menu, the span as a submenu, or this), since people select text to copy it.
  A page cannot reach the menu, and the note's buttons act only on a click the
  browser says the user made (`isTrusted`).
- **On a phone** the box stays: Firefox for Android has no menu an extension can
  add to, so a word selected in a post brings up a box under it, with the span
  and *Hide*. The note and the box are in a closed shadow root on `<html>`, out of
  reach of the page's styles and scripts, and keep the selection while they are
  used.
- **The popup**: a field to type a word, the span, and the list of words with the
  time each has left.
- **The spans** are a week, a month or always, in that order (the owner dropped a
  day for a month). The one offered is the one chosen last, a week at first
  (`muteFor`).
- **What a hidden post looks like** is what the user's mode does with an ad:
  removed, a bar, an outline. A bar names the word, and its right end, *Stop
  hiding*, takes the word out. Under the list of words, *Shown* can give them a
  mode of their own (1.0.12; a user's request under the owner's Facebook post: ads
  removed, posts with his words outlined). It starts at *Like sponsored posts*, so
  nobody has anything more to click; it has no *left alone*, which the × beside a
  word already does. `<html>` carries both modes (`data-unsponsored-mode`, and
  `data-unsponsored-words` for blocks with `data-unsponsored-word`), and each rule
  of content.css takes its mode from the one that fits the block, through an
  `:is()` that keeps the specificity the rules had, so the asking rules still win.
- **Where**: every site, unless the extension is off on it, or the posts with
  words follow sponsored posts and those are *left alone*.

A word matches the start of a word, after both are put in lower case without
accents and with one kind of sigma; a Greek word written with its final ς also
finds itself without it, so a name in the nominative finds its other cases. A
post is the list item the word is in, as for a label (`listItem` in blocks.js),
and no taller than 2.5 screens: a word in a menu or in no list hides nothing,
and neither does one in what the user is typing. Text is read as the page adds or
changes it (a MutationObserver with `characterData`), the whole page only when
the words in force change; text with a word that is in no list yet is tried
three more times (it may not be laid out). A word the page's address has is left
alone on that page: the user searched for it, or opened its page. The words are
`words` in storage, `[{ word, until, added }]`, `until` 0 for always; a word that
runs out goes at that moment, on every open page.

### 5.7 Languages (1.0.11)

The owner's rule: Greek for Greek users, English for everyone else, and never Greek
for someone who is not Greek. The browser's language decides, through
`chrome.i18n`: `_locales/en` is the default and `_locales/el` is used only in a
browser in Greek. A unit test checks that the English has no Greek letter in it,
that both have every text, and that what shows before a translation arrives
(the pages' markup, the page styles' own words) is English. The store listings and
the manifest's name and description are not translated.

The pages name each text with `data-i18n` (`src/i18n.js`). The page styles
(`content.css`) cannot ask for a translation, so each phrase they write is a CSS
property with the English as its fallback, `var(--unsponsored-bar, "post hidden ·
Show")`; in a browser in another language the content script sets those
properties on `<html>`, the first time it marks something on the page. "Yes" and
"No" at the end of a question are a picture, drawn in the content script in that
language. The bar's right end is as wide as its words need (`barZone`: 96px in
English, 120 in Greek), and so is the part of it a click counts as "not an ad".

### 5.8 What can still go wrong

| what | result |
|---|---|
| a site paints "Sponsored" on ordinary posts so the blocker hides them | its own readers see the false label too; past half of the list the filter falls back to bars |
| a site stops labelling its ads | no filter can help; disclosure rules push the other way |
| a site draws the label so the reader cannot read it | the eye still sees it; **Try here** or pointing (§4) |
| a subscribed list is bad | the user chose it; tiny grammar, probation and the cap bound the damage; one click removes it |
| a hostile extension update | protect the store account (two-factor); same exposure as any extension |
| a site looks for the extension's marks in its own page | today the marks are fixed attribute names; before a public release, randomise them per page load and keep the counters out of the page |

There is no row for forged votes, a breached server or leaked user data,
because none of those exist.

## 6. Milestones

Each one leaves the extension working and releasable. Infrastructure needed for
all of them: the extension store listing and the repository.

**M1 — Any site, built-in filters.** *Built 2026-12-01.*
`src/filters.js` (schema, validation, id, merge, storage, filters-for-host);
`packs/builtin.json`; labels, sizes, edge, reach and scope driven by filters;
filter id recorded on marked blocks.
*Done when:* Facebook behaves exactly as today from the built-in pack; the
harness has a second layout (plain-text label near the **bottom** edge,
different list geometry) that passes for reader, eye and judge; unit tests for
`filters.js`; existing tests still pass.
*As built:* the content script already runs on every site and stays idle where
no filter applies. Two faults found on the way and fixed: the
reader could not tell, for a word below the fold, that it continued as a
sentence in another element; and marking one block shifted the page under the
other labels measured in the same pass. *Not verified:* the eye end to end
inside the extension on the second layout (it needs the tab in front); the eye
was checked there against a screenshot instead.

**M2 — Finds ads by itself.** *Built 2026-12-01.*
`packs/vocabulary.json`; content script on every site with the cheap first pass
(§3); the probation state machine (§5.3); overlay collapsed bar with *show* /
*not an ad* (§3); master and per-site switches in the popup.
*Done when:* on the harness's second layout, with no filter installed, ads show
as bars on the first load and follow the user's mode after the second; a layout
where every item carries the word ends in `rejected`; one click on "not an ad"
ends in `rejected`; a page with no vocabulary word takes no screenshot and adds
no observer; state-machine unit tests.
*As built:* all five checked in the browser on the harness grid
(`?discover`, `?all`, `?none`, and `?caps` for a label in capitals, spaced, in
another font), plus the "show" side of the bar. Default mode is now *remove*.
Also built, beyond the list: labels drawn the way their element paints them
(§3), and a popup line per filter of the site with its state.
*First real site, LinkedIn (2026-12-01):* the first try folded only the post's
header. LinkedIn wraps every post, alone, in elements with no box
(`display: contents`), so in the markup a post has no siblings and the rows
inside it looked like the list. `blocks.js` now goes by what is laid out, not
by the markup's parent and children (harness: `?wrapped`). After that:
"Promoted" found at the top edge, the whole post folded into a bar once the
eye had seen the label (score 1.00).
*Second real site, Instagram (2026-12-01, the owner's Chrome, no other
blocker):* "Ad" found at the top edge (reach 43) with no help. The owner saw
an ad while the filter was on probation with two of the three sightings it
needs; the third confirmed it, and the next two ads in the feed were removed
by the reader alone. This is the first confirmation on a real site.
*Instagram again (2026-12-01, the owner's Chrome): removal stopped the feed.*
Once "Ad" was confirmed and posts were removed instead of folded, nothing came
after the first removed post. Instagram draws only the posts near the screen
and pads the list above and below; it measures the posts it has drawn to know
where it is. A post with `display: none` has no box and no position, and the
list stopped moving its window. Folded to a bar the same feed worked, and so
did a post left in place as an empty box. X, checked next, wanted more: it
places every post itself from the size of the post's inner box and ignores a
size of nothing, so with that inner box gone a white gap the size of the ad
stayed; at one pixel high X moved the next post up. So "removed" in a column
now means: the block and each thing directly inside it stay, one pixel high
and unseen, and nothing deeper is drawn (1.0.3). `display: none` is kept only
for a card beside other cards, where a box left behind would be a hole in the
row. The rule for which is
which is geometry again: does the block have a neighbour to its left or right
at the moment it is marked. Facebook, LinkedIn and BBC News, checked the same
day, load and space their lists as before. The lesson for the order of work:
a site is only known to work once posts have actually been removed on it, and
on the first five sites where that happened three had a fault (Wolt,
Instagram, X). The round of sites and what each showed is in the README's
known limits.

*Decision (owner, 2026-12-01): bars where removal has not been checked.* The
default mode stays "Removed", but it removes only on the sites checked by hand
(Facebook, Instagram, LinkedIn, X, BBC); on any other site the same mode folds
the post to a bar. A mistake on a site nobody has looked at then shows as a
bar with "Show" and "Not an ad", not as a broken page. The user can turn on
removal for one more site in the popup ("Remove completely on this site"; "Remove here too" in 1.0.3). A site is added to
the list after posts were really removed on it and its list still loaded and
closed up.

*Decision (owner, 2026-12-05): "Removed" removes everywhere.* The popup row
for removing on one more site read as a second on/off switch next to "Works on
<site>", and the owner found the two confusing. Since 1.0.4 there is one
switch per site, "Works on <site>", and the mode applies on every site. A page
that breaks is the user's to fix with that switch or with "Folded to a bar".
Bars still come first while a found label is on probation.

*m.facebook.com in Firefox for Android (2026-12-06, the owner's phone): the
screen jumped.* Scrolling slowly, the page leapt up by about a post every time
a removed ad had scrolled far past. The mobile site lays out every post at a
height it computes itself (inline), swaps a post far above the screen for a
spacer that high, and sometimes draws a post afresh; it never measures the
page. A removed ad is one pixel high, but its spacer, or its fresh copy, was
the full 450–950px, so the page above the screen grew by that much, and
Firefox's own scroll anchoring did not step in on that site. Now `content.js`
notes where something on screen is as each scroll begins and, when a marked
block changes size (a ResizeObserver) or one is marked above the screen, puts
it back before the browser paints, undoing only the page's change, not the
user's own scroll. A post drawn afresh is marked at once (the observer that
saw the old one go reads the page right away), and counted once. Two more
causes of the same jump: a bar overrode the site's own `display: none` and
stayed behind as a box the feed no longer counted (the site now gets its way),
and Chrome's anchoring followed content that a caption pushed down inside an
outlined post (marked blocks now have `overflow-anchor: none`). On the phone,
26 ads in about 34,000px of feed, 14 such changes of 628–1478px, none seen;
the owner saw no jump. The harness page `virtual.html` copies that feed and
checks every painted frame, with the browser's anchoring and without it; with
the fix switched off it shows 8 jumps of 659px.

*Decision (owner, 2026-12-06): hide Facebook's "Open app" banner on a phone.*
The mobile site keeps a bar at the bottom of the screen asking to open the
app. The owner asked for it to go, on by default, with a switch "in the
settings": *Hide the "Open app" banner*, on a settings page of its own
(`options.html`, which Firefox for Android shows as **Settings** under the
gear beside the add-on in its menu; the owner looked for it there first) and
in the popup's *This site* box on Facebook, both on a phone only. The settings
page also has the mode, so it is not empty on a desktop. The banner is the one
thing the extension hides that is not a sponsored post. It is found by the
component id the site gives it, `data-comp-id="22222"` (its other components
are numbered 5, 6, 7...), which stayed the same over reloads and with
Facebook in English, Greek, Arabic, Japanese and Hindi (the owner's account
switched to each and back with their leave, 2026-12-06), where the bar reads
"Open app", "Άνοιγμα εφαρμογής", "فتح التطبيق", "アプリを開く" and "ऐप खोलें". In
case the id changes, also the old way, by place and words: the
innermost fixed element at the bottom of the screen, at most 160px high, whose
short text is one of those two. Not by width: held sideways, the page kept the
bar as wide as the upright screen. It stops with the rest of the extension when
the site is switched off.

*Then (2026-12-10, 1.0.11): what sat over the bar comes down.* On a group the
owner had not joined, "Join group" is a container fixed above the bottom one
(`.fixed-container.above-bottom`, `bottom: 67px`, the bar's height), so with the
bar hidden it floated 67px over the edge of the screen with the feed showing
under it. While the bottom container is the hidden bar, a rule in content.css
(`:has()`) sets it at the edge; with the switch off it goes back over the bar.
Checked on the owner's phone (Firefox 161).

*Fix (2026-12-08, 1.0.5): 22222 is any container fixed to the bottom, not the
banner's.* With 1.0.4 the owner tapped a post's "..." and got only the grey
shade: the menu (Save post, Report post...) is a bottom sheet in the same kind
of container, inside a `role="dialog"`, so it was hidden too. Looking on the
owner's phone found one more: the comment box under a post on its own page
(`story.php`) is one as well, so no comment could be written there. What sets
the bar apart: one button, nothing to type in, a few words (8 characters in
English), 67px high by the height the page writes in `data-actual-height`
(its own box is empty once hidden), and no dialog around it. The menu had 6
buttons and 338px; the comment box 6 buttons and 5 places to type. On the
feed, notifications, friends, groups, Marketplace and an item there, a
profile, a Page and search, the bar was the only bottom container (bookmarks
and a Marketplace category had an empty one). The number of the bar's button
(`data-action-id`) changes at every load, so it cannot be used. Each check
asks again of every such container, so one the page fills with something else
is shown again. Checked on the owner's phone: the bar hidden on all those
pages, the post menu and the comment box shown.

*Decision (owner, 2026-12-06): Messenger in the browser, on a phone.* On
m.facebook.com the messages tab offers only "Get Messenger", and
facebook.com/messages tells a phone "This browser isn't supported". With
Firefox's own "Desktop site" switch the same page is Messenger, laid out for
the screen. The owner asked for messages to open in Firefox without the app,
so on Firefox for Android, while *Open Messenger in the browser* is on (by
default; settings page and popup), `background.js` gives the request for
www.facebook.com/messages, and what that page asks facebook.com for, the
User-Agent this Firefox sends as a desktop, and redirects m.facebook.com/messages
and messenger.com there; `content.js` sends the messages tab there, found by
the site's key for its counter (`messages.jewel...`, the same in all five
languages; the tab's label stayed English in all of them, and is the
fallback). Messenger opened from the tab in each. Firefox
then also reports the desktop agent to the page's scripts. The feed stays the
mobile site, because only requests from www.facebook.com change, which a phone
otherwise only sees redirected to m.facebook.com. Firefox for Android has no
declarativeNetRequest (161 drops the permission), so this is blocking
webRequest, which Firefox keeps in Manifest V3; the listeners are added on a
phone only, and the Chrome package leaves the two permissions out. Checked on
the owner's phone: the tab, both addresses, and a feed that stays mobile.

*Decision (owner, 2026-12-09): out of Messenger, back to the mobile site.* The
owner went from Messenger to a reel and got the computer's reel viewer: the
video 168x299 on a screen 384 wide. Messenger is www.facebook.com as a
computer gets it, and Facebook moves inside that page without loading another
(from a chat to a reel, or by its logo to the feed), so the tab stayed the
computer's site. On a phone, a www.facebook.com page that began in Messenger
goes to the same address on m.facebook.com as soon as it leaves Messenger's
addresses (`/messages`, `/messenger_media`), with `location.replace`, so Back
returns to the chat. A page opened with Firefox's own "Desktop site" outside
Messenger is left alone. The content script learns it is on a phone from the
background (`env`): the page's `navigator.userAgent` is the desktop one there.
Checked on the owner's phone: the reel then played 384x628 on m.facebook.com,
within a second, and Back went to Messenger.

*Decision (owner, 2026-12-09): Facebook's home-screen icon opens in Firefox.*
Facebook's web-app manifest (`/data/manifest/`, `"display": "minimal-ui"`,
blue `theme_color`, `start_url` `/?ref=homescreenpwa`) makes Firefox for
Android offer only *Add app to Home screen* ("Προσθήκη εφαρμογής στην αρχική
οθόνη"), whose icon opens Facebook in a window of its own: a blue bar, no tabs,
no add-ons menu (so no popup, no switching the add-on off), and *Open in
Firefox* as the only way out. The owner asked for the icon to open Firefox. With
a switch, *Home-screen icon opens in Firefox* (on by default, phone only),
`background.js` cancels requests of type `web_manifest` to facebook.com; Firefox
then offers *Add to Home screen*, whose icon opens a Firefox tab. A tab keeps
the manifest it had while it stays on the site (Firefox drops it only for an
address outside the manifest's scope): checked on the owner's phone, the old
tab still offered the app after a reload and another address, a new tab
offered *Add to Home screen*. An icon made before is still the app, and has to
be removed and made again.

*Decision (owner, 2026-12-09): text you can select on m.facebook.com.* The
owner asked to select and copy as much of a post as they liked. The mobile site
forbids it twice: `<html class="unselectable">` (the page `user-select: none`)
and `pointer-events: none` on the text (`span.native-text` and its spans), so a
long press lands on the box around it, where there is no word. With a switch,
*Select and copy text* (on by default, phone only), the content script sets
`data-unsponsored-select` on `<html>` and `content.css` gives that text back
`user-select: text` and `pointer-events: auto`. Checked on the owner's phone: a
long press selected a word, with Firefox's handles and Copy menu; a tap on the
text still expanded the post, *See more* still opened it, a commenter's name
still opened the profile. The page sends a post broken into lines with a line
break at the end of each (`white-space: pre`), so on copying a break is joined
with a space when the next word would not have fitted on that line, measured
with a canvas in the post's font and width, less 16 px of slack (the page broke
two lines whose next word measured 1 and 3 px short of the edge; the lines it
ended by choice were 100 px and more shorter); a word too long for any line is
joined without a space. Checked: "Hey all," then a new line, then the next two
lines as one. A long press on a comment opens Facebook's own menu (Reply, Copy,
Hide, Report); its Copy gave the whole comment as one line, and it is left as it
is: taking the long press from it would lose the menu.

*Decision (owner, 2026-12-09): a bar under reels.* The owner asked for a bar
under a reel that shows how long it is and moves it back and forth. A reel on
m.facebook.com is a `<video>` without controls, the height of the screen, one
per reel in a scroller that snaps. The site has its own bar
(`.seekbar-container`, a range input over a 2 px track), and it works in
Firefox, but while the reel plays it is a faint line, and only a paused reel
shows it whole with the time, which one of the site's reel pages wrote "0:00 /
0:00"; the owner had not noticed it. With a switch, *A bar under reels* (on by
default, phone only), the content script draws a bar of its own in a shadow
root along the bottom of the video that fills the screen (85% of its height and
80% of its width: a reel, or a video opened from the feed, which opens the same
way; not one in the feed), where the site's track sits, white over a
translucent track, always visible, and hides the site's bar for that video
(`data-unsponsored-sitebar`). A finger anywhere on its 28 px strip moves the
video there; while it is held the bar thickens and the time shows high enough
to clear the site's own line of time and buttons. The video keeps playing: a
pause would bring up the site's paused screen. Its touches stop at the bar, so
the page takes them for neither a tap nor a swipe. It is placed every 250 ms
(the toolbar of Firefox comes and goes, reels change). Checked on the owner's
phone: a swipe along it went from 0:38 to 0:13 in some 50 steps, the reel kept
playing, and the page stayed on the same reel. At the very bottom of the screen
the bar was lost against Firefox's light toolbar, so it sits 12 px up, over the
video.

*Decision (owner, 2026-12-09): one number for the tab.* The popup's *This tab*
showed three tiles, "found", "in the page" and "on screen": the posts found,
and how many the reader and the eye each found. The owner said nobody would
understand them, the owner included. They were for building the two ways of
finding. Now it says one thing, "3 sponsored posts removed in this tab" (or
folded, or outlined, as the mode is), counting each post once: the
content script reports `posts`, the posts it counted for the tab, which a feed
drawing the same post afresh does not raise (m.facebook.com does, while
scrolling). How the reader and the eye did is under *More* in an unpacked
build only. The owner also said that words about looking ("by looking at the
screen", "Looking for:", "seen") could make people think something or someone
watches their pages, and wonder whether an AI reads their mail and messages.
The extension does read the page and take pictures of the screen, but only to
find the label, on the device; the popup now says what it does without
those words: "Posts labelled “Sponsored”.", "Other words that mark a sponsored
post", and, where it asks for access, that it only checks the pages for labels
such as "Sponsored", on this device, and sends nothing anywhere. The privacy
policy and the stores' forms still say plainly that it takes screenshots.

*Third real site, Wolt (2026-12-01, the owner's Firefox): a wrong block.* The
label "Χορηγούμενο" sits at the bottom of a restaurant card, and the cards sit
side by side in a row that scrolls sideways. `blocks.js` only knew items
stacked in a column, so the item it found was the whole row, sponsored and
unsponsored cards alike. It now also takes an element with same-width
neighbours beside it as an item, and prefers that one when it lies inside the
column item (harness: `?rows`, which fails on the old code). Facebook and
Instagram behave as before. Re-checked on Wolt by the owner the same day:
only the sponsored cards are marked.

*Fourth real site, Reddit (2026-12-09, the owner's Firefox): two ads missed.*
"Ad" was found at the top edge (reach 40) and confirmed, and an ad among a
post's comments was removed, but on the same page the ad between the post and
its comments and an ad in the list of related posts at the side were not
(`rejected` 24). Measured in the owner's browser with snippets pasted into the
console (the browser tool cannot open Reddit):
- The first ad's column holds the post, the ad and the comments. The post is
  drawn 8px wider than the column on both sides, for its hover background, so
  only one neighbour had the ad's left edge. Entries of a column are now those
  with the same width and either the same left edge or the same centre.
- The related posts are a list of their own, and the whole list is an entry of
  the side column, at 69.8% of its height, just under the 70% that rules an
  entry out. The taller list won, and the label was 158px from that entry's top.
  The comments are the same: with the centre rule they became an entry of the
  page's column (69% of it), beside the post and the first ad. So the label now
  belongs to the entry whose edge it sits by: the one in the tallest list, or,
  when the label is not near that one's edge, an entry of a list inside it.
Harness: `column.localhost`, the same layout (the post 8px wider, ads that are
shadow hosts, the comments and the related posts under 70% of their columns);
the old code puts two of its three labels in the wrong block. The owner loaded
the new `blocks.js` in Firefox and checked the same page on Reddit before the
release: it works (the change below came after that check).

Building that page showed one more thing, there from the start: in *outline*
mode the reader marks a block first, and the caption on top of the outline
pushes the block's content down about 22px. A filter found by the extension
reaches only 24px past where it saw the label, so the eye, looking after the
reader, found the label too far from the top and gave up. Outlined blocks were
still outlined, by the reader alone. Now a label the eye sees inside a block
already marked for that label is that block's, without measuring it again.

*Fifth real site, Skroutz (2026-12-10, the owner's Chrome): nothing hidden, and
a footer link learned.* Someone asked under the Facebook post about Skroutz, a
Greek price-comparison shop. Its list of products has promoted ones, with "Ad"
in a grey pill near the bottom of the card and a circled "i" drawn 4px after
the word (a glyph of an icon font, 12px across, 1px past the word's ink above
and below). The extension found "Ad" by itself and the reader put each label in
its card, but the eye never saw one: it took the icon for the start of another
word, as in "Ad astra". On a 1:1 capture of the page the old eye finds no label
and the new one both (scores 0.98 and 0.97). A shape within half an em of the
word is now no word when it is at least as tall as the word, about as wide as it
is tall, and either solid (an emoji, a filled icon) or holding something else
inside (ⓘ, ©). Letters that tall and that wide are outlines with nothing inside
(O, Q, D, @), and letters reaching above and below the line are narrow.

The same visit, scrolled to the end, learned "Διαφήμιση" from the page's
footer: a link for advertisers, alone at the bottom of the "Συνεργάτες" column,
which sits beside three other columns and so is an entry of a list. On
probation, the eye saw it and folded the column into a bar. A filter the
extension finds by itself is now neither found nor used in the page's footer:
a `<footer>` that belongs to no article, aside, main, nav or section (the rule
browsers use for the footer landmark), or `role="contentinfo"`. Skroutz also
has a `<footer>` inside its `<main>`, which is not the page's. This is markup,
not geometry, and it only keeps the extension from learning; it decides nothing
about built-in filters or the user's own.

Harness: `shop.localhost`, the same layout (in Greek; the icon drawn after
"Ad"; the footer's columns; a `<footer>` in each card). On the old code the eye
sees none of the labels on screen, the filter for "Ad" stays on probation, and
"Διαφήμιση" goes on probation from the footer.

*Not fixed then (fixed in 1.0.11, below):* the cards of a row in Skroutz's grid
are as tall as the tallest, so a label low in a card sits at different distances
from the card's bottom (4–74px on one page). A found filter reaches 24px past the
distance seen most often, 55px by the distances measured there, and one promoted
product in twelve was beyond it.

*Skroutz again (the same day): shelves, and a label at the other edge.* On a
search for cables, the only ad was a shelf of sponsored products, "Προτεινόμενα
προϊόντα" with the same pill by its heading, between the rows of cards and as
wide as a row; on another page, a brand's shelf (a video and products) with the
pill at its foot. Neither was hidden: nothing beside a shelf is as wide, so it
was no entry of a list; and the cable shelf's label is at the top, while the
filter the cards taught is at the bottom, and a label had one filter per site.
A block as wide as the rows of a grid it sits in, with at least two full rows
of two or more narrower entries, is now an entry of that grid, and in *remove*
mode it goes entirely, as a card does, since a box left behind would still take
a row and its gaps. A label can now have a filter at each edge (§2, §5.3). With
the filter for the cards confirmed, the cable shelf, 1205px against the cards'
283px, teaches the second filter. Harness: `shop.localhost` has both shelves,
and with `?discover` the cable one only, since on a page with both the shelf
with the label at the top is a block of the width the label is known in at the
bottom, and is not learned from there (it is, on any page without the other).

*Skroutz, surfed (the same day, 1.0.11 in the owner's Chrome, remove mode):* six
pages. On the lists (air fryers, men's jackets, phones) every promoted product
was caught, and the brands' shelves; the footer's "Διαφήμιση" stayed alone. Two
gaps:

- *Half cards.* In a stretched row, a label beyond the reach of its card's box
  was in reach of the box of the card's text, which stacks with the picture and
  the cart button like the entries of a list, so that part alone was hidden: a
  picture and a cart button were left (4 cards of 12 on one page, 2 of 12 on
  another; since 1.0.10). Now the distance from a block's bottom is measured from
  where its content ends (the lowest child in the flow), unless the label is
  below that; and a part of a card in a grid or a row is never the block. The
  shop harness has a card with a long description in its first row, which puts
  the promoted cards' labels 70px or so above the bottom of their boxes.
- *The front page.* A masonry of 152 cards, 47 with "Ad", none caught: there the
  label is 11px and above the product's name, 66–115px from the card's bottom,
  and the filter the lists taught reached 40px. A found filter now grows: when
  the reader finds its label in a list item nearer the filter's edge, beyond its
  reach but within 130px, it points the eye there and tells it how the label is
  painted; when the eye has seen the label so, standing alone, in two blocks of
  the page, the filter reaches 24px past the furthest (`farther` in content.js,
  `reachFurther` in discovery.js; found filters only, never past 154px). Since
  the owner asked to be asked (§5.3), a confirmed filter asks first: those
  blocks get the question, and **Yes** makes the filter reach that far. The eye
  missed this label at first: the dot of its "i", 25 levels from the
  background, touched the ring through a pixel of anti-aliasing, so the icon
  read as an empty ring, a letter like O. What is inside a shape is now also
  found by following its outline through ink only (40 levels), 2px or more
  inside its edges. `test/fixtures/skroutz-front-ad.json` is that label, captured
  1:1; without the "i" it is still no label. Harness: `shop.localhost/?home`.
  On the real front page afterwards the filter grew to 137px and all 47 went,
  nothing else did. Two had been scrolled past before it grew; the reader reads
  near the screen, so they went when scrolled back to, and on later visits all
  go at once. The lists kept 12 of 12, whole cards, and both brands' shelves.

*Banners (the owner, the same day):* over the air fryers, a sponsor's picture
(Fairy, 1500x172) with "Ad ⓘ" in its bottom right corner, the same pill as the
cards', stayed: it is no entry of a list (the band it sits in is wider than the
page's main part, and the shop's own offer under it is its only sibling), and a
found filter hid list items only. Now a found filter, once confirmed, also asks
about a banner (`banner` in blocks.js, `bannerFor` in content.js), and **Yes**
holds for the site's banners with that label: the smallest box
around the label at least 250x50, no higher than 40% of the window, with the
label within 80px of the filter's edge (and within its reach), and the wrappers
about it that are as wide; never when the label is in a list item. Both the
reader and the eye have to see the label standing alone there: the eye alone took
the harness's result line ("Ad bottom: confirmed, ...", the word first on its
line, in a box 300px wide) for a banner. What a banner matches is not evidence
for the filter, which was judged on lists; and "not an ad" on one stops the
filter taking banners on the site (`notABanner`), not the filter. Only the picture
goes, not the offer under it. Harness: `shop.localhost/?discover&banner`.

On the real page that was not enough, twice over. The banner's "Ad" is not the
cards': white, weight 600, on a translucent dark pill laid over the picture.
- The reader took it for invisible: it compared the text's colour with the first
  solid background among its ancestors, the white page, and white on white is
  nothing to see. What is under a label is not always an ancestor; now, on
  screen, it asks the browser what is painted under the label, and a picture
  there (an image, a canvas, a background image) before any solid colour means
  the colours are not compared (`overPicture` in reader.js; since 1.0.0).
- The eye scored it 0.87: text is anti-aliased one way light on dark and another
  dark on light, and the words were drawn dark on white. The reader now says
  when a label's letters are light, and such a label is drawn white on black
  (`light`; 0.98). `test/fixtures/skroutz-banner-ad.json` is that label, 1:1.
The harness's banner has both: a white label on a dark pill, over a picture.

Left alone: a full-width offer at the top of a list ("Κέρδισε 30€ κουπόνι με τη
Snappi · Ad") when it has the label itself, as on the day of the survey: it is a
line 38px high, lower than a banner; and shelves headed "Προτεινόμενα και
χορηγούμενα προϊόντα" (recommended and sponsored), which mix paid and unpaid
products without saying which is which. One of them, "Παρόμοια προϊόντα" on a
product's page, is 120 products long.

*Not verified:* any other real site. On Facebook and on a search results page
with no labelled ads the extension correctly found nothing. *Known gaps:*
text inside shadow DOM is not read; a comment or caption that consists of the
label word alone, at the edge of a list item, counts as a sighting.

**M3 — Firefox.** *Built and checked on Facebook 2026-12-01.*
The same extension, from the same folder, in Firefox. That is where the full
uBlock Origin still runs, so that is where a companion to it belongs (§7).
*Done when:* in the owner's Firefox, with uBlock Origin on, Facebook's
sponsored posts are hidden and the eye sees them.
*As built:* one manifest for both browsers (`background.scripts` beside
`service_worker`; a `gecko` id). One real difference found: for a label drawn
through a chain of SVG references, Firefox's client rectangle also covers the
empty viewports of the nested `<svg>`s, so a 13px label measured 31px tall and
the reader took the text after it for part of a sentence. The reader now
measures such a label by the part of that rectangle the bounding box of the
painted shapes agrees with, which is the same in both browsers.
`test/harness/firefox.mjs` (`npm run firefox`) runs the test pages in a
separate, headless Firefox with the extension loaded: finding a filter by
itself (bars, then confirmed), the feed and the grid, in outline and in remove
mode, all pass on Firefox 161; the eye works there. Checked by hand the same
way: the popup page, and *show* / *not an ad* on a bar.
*On Facebook, in the owner's Firefox (2026-12-01):* in remove mode 12 sponsored
posts found by the reader in one session; in outline mode a feed ad marked
`eye+reader` and a second block outlined in the right column (2 found, 2 seen
by the eye, 2 by the reader, 2 by both, 6 screen looks), the organic post
above the ad untouched. So Facebook
draws its label in Firefox in a way both detectors read with no change.
*Correction, same day:* the owner has uBlock Origin switched off on
facebook.com, so the check above ran without it. Repeated with uBlock Origin
switched on there: with Unsponsored set to leave posts alone, many posts
labelled "Ad" stayed visible, so uBlock Origin does not hide them; switched to
outline, Unsponsored marked them, with no reload and nothing on the page
broken. The milestone's condition is met.
*Not verified:* any Firefox older than 161; Firefox for Android. The popup was
taller than the 600px Firefox gives a popup; the redrawn one (§7, look) fits.

**M4 — Release.**
Chrome Web Store and Firefox Add-ons: icon, listing text (§7, positioning),
privacy text, the reason for access to all sites. The `gecko` id is
`unsponsored@kalgeo` (decided 2026-12-01); it cannot change after the first
upload. The code goes public on GitHub (decided the same day).
*Done when:* it installs from both stores.
*So far (2026-12-01):* licence GPL-3.0; version 1.0.0; `tools/package.py`
builds one package per store, each with the manifest keys its browser uses
; `docs/PRIVACY.md`; the forms' texts in `store/listing.md`, checked
against the stores' pages; the code is public at
https://github.com/KalGeo/unsponsored; three screenshots and the tile, taken
by `store/shots.mjs` from a made-up feed with the extension running on it.
Both packages pass the test pages when loaded as built (`npm run chrome` and
`npm run firefox` with `--addon`). Chrome Web Store: submitted for review on
2026-12-01; Firefox Add-ons: 1.0.1 submitted the same day (status of both in
`store/listing.md`). Both await review, so the milestone's condition is not
met yet.
*If Chrome refuses the request for all sites:* install with Facebook,
Instagram and LinkedIn only, reader only, and put the eye and other sites
behind an optional all-sites permission asked for in the popup. The browsers
let an extension screenshot a tab only with access to all sites (or after a
click on its button), so naming three sites in the manifest would switch the
eye off; that is why this is the fallback and not the first choice.

**M5 — Facebook in depth.**
Whatever Facebook labels as paid outside the feed (Marketplace, video,
groups), and the label in other languages, as each case is found.
*Done when:* each case found is hidden with no wrongly hidden post.

**Done in 1.0.11 — the user's own words** (§5.6), and the extension in Greek (§5.7).

**Later, only if asked for — User filters.**
One path, not the full §4: select the word, right-click, "hide posts labelled
like this here"; the filter goes through the same probation. The picker with
label mining and preview, "Try here", the options page and import/export are
not planned: as a companion (§7) the extension has to work on the few hard
sites with nothing for the user to do.

**Not planned — Subscriptions.** §5.4.

## 7. Open decisions

- Nothing open at the moment.

Decided (owner, 2026-12-01):

- Unsponsored is a **companion** to the ad blocker the user already has. It
  does not have to remove every ad. It is doing its job if it removes the
  hard ones the regular blocker leaves behind (sponsored posts inside feeds).
  What follows from that: a site or an ad format the regular blocker already
  handles is not worth work here; a missed ad costs little, a wrongly hidden
  post costs trust, so in doubt leave the post alone.
- Look and words (2026-12-01): the icon is the struck-out label, ink and paper
  with one yellow accent (README, *Look*). Not an eye: an extension that asks
  for every site and takes screenshots should not have a logo that says "I am
  watching". Tagline: "Hides sponsored posts your ad blocker misses." (no "the":
  it does not claim to catch every one, and the listing says so). Tone:
  plain, says what it does not do. "Facebook" appears in the description only,
  never in the name or the icon.
- Order of work: Firefox (M3), release (M4), Facebook in depth (M5). The
  owner's uBlock Origin in Firefox leaves only Facebook's sponsored posts
  (measured for Facebook on 2026-12-01, see M3; for other sites it is the
  owner's impression), so other sites get no further work until
  one is shown where the regular blocker fails. Finding filters by itself (M2)
  stays on. In Chrome the full uBlock Origin no longer runs, only the more
  limited uBlock Origin Lite; what that leaves behind is not measured.

- The name is **Unsponsored**, everywhere.
- "Look for ads on every site" is **on by default**. Bars first (§5.3) is the
  safeguard.
- Positioning: an ad blocker for Facebook and other sites. Facebook is the
  headline because it is the verified case; the rest follows from §5. The
  listing should say what it does in plain terms (hides sponsored posts in
  feeds, works beside a regular ad blocker) so nobody expects banners and
  video ads to go, and must not suggest any affiliation with Facebook (name
  used descriptively, no logo).

---

## Appendix A. A pool decided by votes (not planned)

Kept as a record of the alternative. It cannot meet the requirements at the top
of this document: without accounts, one actor can pose as many, so votes need
either a reviewer for anything risky or a price on identities (issuer, relay,
collector). That is people or infrastructure, and it only makes forgery
expensive, never impossible. Build none of this unless those requirements
change.

```
 mine ──(kept 24h, opted in)──▶ candidates ──(agreement)──▶ trial ──(clean record)──▶ pool
                                     ▲                         │                        │
                                     └──────────────(goes stale)────────────────────────┘
                                                        complaints: pool ⇄ disputed (shown as bars)
```

### A.1 Stages

| stage | who has it | how it gets there |
|---|---|---|
| **mine** | its author | created locally; works at once |
| **candidate** | nobody else | reported by opted-in users who created *or imported* it and kept it enabled 24 h with at least one match |
| **trial** | a fraction of opted-in users, shown as collapsed bars with a "trial" tag | ≥ 3 `keep` votes, on ≥ 2 different days, from ≥ 2 networks; label is in the ad vocabulary (§B.9) or a maintainer approved it; median hit rate ≤ 50 %; passes validation |
| **pool** | everyone | ≥ 3 days in trial, ≥ 20 `health` reports, `wrong` reports ≤ 2 % of them |
| **disputed** | everyone, but forced to collapsed bars whatever the user's mode | `wrong` reports > 5 % of that week's `health` reports. Returns to pool when a week passes under 2 %, or a maintainer decides |
| **stale** | removed everywhere on next sync | no `health` report for 14 days (the site changed its label) |

"Kept and matched" is the vote, not "created": it is harder to fake by accident
and it means the filter did something useful for a day.

Votes are counted as reports, not as people: the server does not know who
anyone is (§A.5). What keeps one actor from sending many is in §A.6.

Complaints never delete a filter, they only make it visible again (disputed).
Only silence deletes one. When a site renames its label, the old filter goes
stale and users pointing at the new label create its replacement: the pool
heals without anyone maintaining it.

### A.2 What the extension sends (only if the user opted in)

| message | when | contents |
|---|---|---|
| `keep` | once per filter, after 24 h enabled with ≥ 1 match | the filter (§2 fields), its hit rate rounded to a quarter |
| `wrong` | user clicks "not an ad" | filter id |
| `health` | at most once a week for each pool/trial filter that matched | filter id |

A report with the name removed is not yet anonymous. These rules make it so:

- **No identifier of any kind.** No install id, account, cookie, locale or
  extension version. An install id, even hashed, would let the server join one
  person's reports into the list of sites they use, and that list is the thing
  to protect.
- **One filter per request, never a batch.** Each queued report goes out at its
  own random time within 48 h, in a body padded to a fixed size, so reports
  cannot be joined by arriving together.
- **Never sent:** URLs, page content, screenshots, what was hidden.
- **Never shared, decided on the device:** filters for hosts that are not public
  websites (IP addresses, `localhost`, single-label names, `.local`,
  `.internal`, `.lan`, `.corp`, `.home.arpa`, hosts with a port). They work
  locally and can be exported by hand.
- **Shown before sent.** The opt-in prompt and each filter's row show exactly
  what leaves the device: "x.com · Promoted — nothing else".

The domain in a report says that *somebody* uses that site. Sharing is still
opt-in, asked when the first filter is saved.

### A.3 Distribution

- One static file, `pool.json`, plus a detached signature (ECDSA P-256 /
  SHA-256; public key embedded in the extension). Fetched daily
  (`chrome.alarms`) with a conditional GET.
- The extension **downloads the whole pool, not per-site pieces**, so the server
  never learns which sites a user visits. (Hash-prefix buckets if it outgrows a
  few hundred KB.)
- Reject on: bad signature, `generated` older than the cached copy (rollback),
  size over the cap, schema errors (drop the entry, keep the rest).
- Filter data is configuration, not code, so this is within Manifest V3's
  remote-code rule. Store listing must disclose the opt-in reporting.

```jsonc
{ "v": 1, "generated": "2026-12-01T00:00:00Z",
  "automatic": true,                    // false = kill switch (§B.11)
  "vocabulary": [ "Sponsored", "…" ],   // additions to the shipped list (§B.9)
  "filters": [ { "id": "…", "site": "x.com", "label": "Promoted", "edge": "top",
                 "reach": 130, "scope": "item", "sizes": [13],
                 "state": "pool",       // trial | pool | disputed
                 "approved": false } ], // true = a maintainer looked at it
  "removed": [ "…" ] }                  // stale or withdrawn: delete locally
```

### A.4 Server (small, last milestone)

A serverless function with a key-value or SQL store is enough:
`POST /v1/keep`, `POST /v1/wrong`, `POST /v1/health`, and an hourly job that
applies §A.1 and writes the signed `pool.json` to static hosting. Request
logging off. What it may know about the sender is set by §A.5.

### A.5 Who sees what

A report without identifiers still arrives from a network address. Three
levels, each a superset of the one before. The report format of §A.2 is the
same in all of them, so moving up a level changes the transport, not the
extension's data.

**Level 1: anonymous by policy (P2).** One server. It keeps no request logs.
To count distinct networks it stores, per filter and day, a set of
`HMAC(day key, address prefix)` (/24 for IPv4, /48 for IPv6). The day key is
random and deleted after 24 h, so the sets cannot be reversed or joined across
days. Users have to trust the operator to run this code.

**Level 2: anonymous by construction (P3).** Three roles, none of which sees
both who and what:

| role | sees | never sees |
|---|---|---|
| **issuer** | network address, an install id used only here | any filter or site |
| **relay**, run by someone else | network address, fixed-size ciphertext | what a report says |
| **collector** | the report and its token | network address, install id |

- Tokens are Privacy Pass tokens of the publicly verifiable kind (blind RSA,
  RFC 9474 / RFC 9578). The issuer signs a token it cannot see; the collector
  checks the signature and that the token was not spent before. Issuing and
  spending cannot be linked, even if issuer and collector compare notes.
- The relay is Oblivious HTTP (RFC 9458): the report is encrypted to the
  collector's key and posted through the relay.
- "Run by someone else" is the point. One operator running relay and collector
  is separation by wiring, not by trust; say so in the privacy text if that is
  how it ships.

**Level 3: unreadable below the threshold (P4, optional).** Threshold
encryption in the style of STAR (Brave's telemetry): a report is encrypted so
that the collector can read it only once *k* different clients have sent the
same filter. This is the pre-pool in cryptographic form: a filter only one
person uses stays unreadable to the server as well. It needs one more small
service (site + label is guessable, so the key must come from a rate-limited
oblivious function, not from a plain hash). Build it only if the audience asks.

### A.6 Counting votes without knowing the voters

Without something that vouches for identities, one actor can always pose as
many (Douceur, "The Sybil Attack", 2002). With no accounts this cannot be
prevented, only priced. The price is set at the issuer, the one place that sees
something scarce: network addresses and elapsed time.

- **Age.** An install registers with the issuer and gets nothing for 7 days.
- **Budget.** Per install and week: 3 vote tokens (`keep`, `wrong`) and 20
  health tokens. Different signing keys per kind, so the collector can tell
  them apart without learning anything else.
- **Network cap.** Per address prefix and week, at most ten installs' worth.
- **Epochs.** Signing keys rotate weekly and a token reveals only its week.
  Promotion needs votes from at least 2 weeks.
- **Thresholds are counted in tokens.** One install may spend all 3 vote tokens
  on the same filter, and the numbers in §A.1 are to be tuned with that in
  mind. (Tying a token to one filter without showing the filter to the issuer
  needs zero-knowledge proofs; not worth it here.)

In P2 the same roles are played by cruder means: the day-keyed prefix sets of
§A.5 and "on ≥ 2 different days".

What this buys: forging a promotion stops being one script on one machine and
becomes aged installs spread over many networks for weeks. It does not become
impossible. §B is about what happens when someone does it anyway.

### A.7 Milestones, if this is ever built

**P1 — Pool, read side, no server.**
`src/pool.js`: fetch, verify, cache, merge with local state, trial tagging.
`pool.json` lives in the repository and is signed by a maintainer script.
"Suggest to the community" opens a pre-filled issue instead of calling an API.
*Done when:* tests cover bad signature, rollback, oversize, invalid entries and
user-override-wins; a pool filter appears on a clean profile after sync.

**P2 — Automatic consensus, anonymous by policy.**
Opt-in prompt showing what is sent; `keep` / `wrong` / `health` reporting per
§A.2 (no identifiers, one filter per request, random delay, offline queue); the
server of §A.4 at level 1 of §A.5 with the promotion job; ad vocabulary gate,
disputed state, kill switch; trial rollout fraction. At first every promotion
also waits for a maintainer's click: with few users that is the real defence,
and it costs minutes a week.
*Done when:* an end-to-end test with simulated installs walks a filter from
mine to pool, to disputed and to stale; a test shows a non-vocabulary label
stops at the review queue; a test shows 100 reports from one prefix count as
one network.

**P3 — Anonymous by construction.**
Issuer with blind tokens (§A.6), Oblivious HTTP relay, collector that accepts
only reports carrying an unspent token. Check current library support before
choosing (a Privacy Pass / blind RSA implementation that runs in a service
worker; an OHTTP client) and whether a relay operator is available to a small
project.
*Done when:* the collector's stored data and logs contain no address and no
install id; a spent token is refused; an install younger than 7 days gets none.

**P4 — Threshold encryption (optional).** §A.5 level 3.

## Appendix B. Abuse of a voting pool

There are no accounts, so identities are cheap and votes can be forged. The
design does not try to make forgery impossible; it limits what a forged filter
can do and how long it lasts.

1. **Tiny grammar** (§1): no code, no selectors, no URLs.
2. **Hit-rate cap**: a filter that hides most of a page is refused at creation
   and at promotion. Real ads are a minority of a feed.
3. **Stoplist**: common interface words ("Like", "Reply", "Share", "Home",
   "Follow", "Comments", their translations) can never be labels.
4. **Trial before pool**: a filter is tried by few users, in collapsed mode
   where mistakes are visible and one click reports them.
5. **Fast demotion** on complaints, and every hidden block names the filter
   that hid it. A user's own switch overrides the pool permanently.
6. **Vote hygiene**: age, budgets, network caps, epochs (§A.6).
7. **Human gate for big sites**: filters for the most-visited domains wait for a
   maintainer's approval before leaving trial. Automatic for the long tail,
   reviewed where a mistake reaches many people.
8. **Signed pool** with rollback protection. The signing key stays offline or
   in the build secret store, never on the collector.
9. **Ad vocabulary gate.** The extension ships a list of advertising words in
   many languages ("Sponsored", "Promoted", "Ad", "Anzeige", "Publicité",
   "Χορηγούμενη", …), kept by maintainers and updated through the signed pool
   file. Only labels on that list can be promoted automatically. Any other
   label works locally and can be shared by hand, but enters the pool only
   after a maintainer has looked at it. Without this, a label can be a
   person's or a publication's name, and the pool becomes a way to hide them
   from everyone; the hit-rate cap does not catch that.
10. **Complaints demote, they never delete** (§A.1 disputed). Forged complaints
    can at most turn hidden ads into thin bars. Built-in and maintainer-pinned
    filters ignore votes altogether.
11. **Kill switch.** The signed file can carry `"automatic": false`; clients
    then use only maintainer-approved entries until it is lifted.
12. **Public history.** `pool.json` lives in a public repository; every
    promotion and demotion is a commit anyone can read and a maintainer can
    revert.

What each kind of attacker gets:

| wants | does | result |
|---|---|---|
| hide a person or a topic for everyone | forges `keep` votes for a label that is a name | not an ad word, so it waits for a maintainer (9) |
| make ads come back | forges `wrong` votes on good filters | ads become thin bars for a week (10); pinned filters unaffected |
| annoy users | pushes filters that hide a lot | hit-rate cap, stoplist, trial (2–4) |
| learn who visits a site | runs or breaks into the server | nothing to find at level 2 (§A.5) |
| ship a pool of their own | breaks into the hosting | signature and rollback checks fail (8) |

Useful by-product: `health` reports show when a pool filter stops matching
everywhere at once (the site changed its label), and the reader/eye
disagreement counter shows when a site starts hiding its label from the DOM.
Both are early warnings for maintainers.
