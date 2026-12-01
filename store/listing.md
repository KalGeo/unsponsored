# Store listing

What goes into the Chrome Web Store and Firefox Add-ons forms. Checked against
the stores' own pages on 2026-12-01; where a rule could not be confirmed there,
it says so.

## Both stores

**Name:** Unsponsored

**Summary** (also the manifest's `description`; 112 characters, Firefox allows 250):

> Hides sponsored posts your ad blocker misses, on Facebook and other sites. Works beside your regular ad blocker.

**Description:**

> Your ad blocker stops banners and video ads. Sponsored posts in a feed still
> get through, because they arrive the same way your friends' posts do.
>
> Unsponsored finds them the way you do: by the label. A site can rewrite its
> code every day, but it still shows you the word "Sponsored". Unsponsored
> looks for that word on the screen and hides the post it belongs to.
>
> • Built for Facebook. On other sites it works the label out by itself, and
> folds a post into a bar you can undo before it hides anything for good.
> • Keep your ad blocker. This does the one job it cannot.
> • It will not catch every one. It hides posts a site labels as paid, and it
> can miss some.
> • Nothing leaves your browser. No account, no server, no statistics.
> • Open source (GPL-3.0).
> • Not affiliated with Facebook or Meta.

**Category:** Chrome: *Privacy & Security* or *Tools* (the listing page has a
primary category field; whether it is required is not stated there).

**Privacy policy:** https://kalgeo.github.io/unsponsored/PRIVACY.html (the
project's GitHub Pages site; the plain file is at
https://raw.githubusercontent.com/KalGeo/unsponsored/main/docs/PRIVACY.md)

**Homepage / support:** https://github.com/KalGeo/unsponsored

**Images** (`node store/shots.mjs` retakes them: the extension working on a
made-up feed, `store/stage/feed.html`, in a Firefox of its own):

- Icon: `icons/icon-128.png` (96 px of artwork inside 128, as Chrome asks).
- `store/screenshot-1.png`: the same feed before and after. 1280×800.
- `store/screenshot-2.png`: sponsored posts folded into bars, with *Show* and
  *Not an ad*. 1280×800.
- `store/screenshot-3.png`: the popup over the feed. 1280×800.
- `store/tile-440x280.png`: the small promo tile (optional on Chrome).
- `store/marquee-1400x560.png`: the marquee tile (optional on Chrome; only
  used if the store features the extension).

All are 24-bit PNG with no alpha channel, which Chrome's form asks for.

Chrome takes between 1 and 5 screenshots at 1280×800 or 640×400; Firefox
recommends 1280×800.

## Chrome Web Store, privacy tab

**Single purpose:**

> Hides posts that a site labels as sponsored (for example "Sponsored" or "Ad")
> in feeds such as Facebook's.

**Permission justifications:**

- `storage`: keeps the user's settings and, per site, the label found there
  and how often it was seen. Stored locally only.
- Host permission, all sites: the extension looks for labelled sponsored posts
  on whatever site the user is reading, so the sites cannot be listed in
  advance. It also needs the active tab's site permission to call
  `tabs.captureVisibleTab`, which it uses to confirm that a label is really
  visible on screen before hiding a post. The screenshot is examined in memory
  and discarded; it is never stored or sent.

**Remote code:** No, I am not using remote code.

**Data usage:** tick **Website content** (the extension reads the page's text
and takes screenshots of it) and **Web history** (it remembers, per site, the
label it found there). Both stay on the user's computer, but Chrome's user
data FAQ says handling must be disclosed "even when data is processed or
stored locally on a user's device and is not transmitted". All three
limited-use certifications apply (nothing is sold, used for unrelated
purposes, or used for credit).

## Firefox Add-ons

- Package: `dist/unsponsored-firefox-<version>.zip`, and the source archive:
  `git archive --format=zip --prefix=unsponsored-<version>/ -o dist/unsponsored-source-<version>.zip HEAD`.
- Add-on id: `unsponsored@kalgeo` (in the manifest; cannot change later).
- Data collection: the manifest declares `"required": ["none"]`, which new
  extensions must do since 3 November 2025.
- Source code: asked for, because the package's manifest is written by a
  script. Nothing is minified or bundled.
- Licence: GPL-3.0.

## Status

- Chrome Web Store: submitted for review on 2026-12-01, to be published
  automatically when it passes. Item id `mcmggmjifbapkpdobbcjbgdlkmdilhji`.
  The dashboard warned that the request for all sites means an in-depth
  review and a delay. Contact address: a forwarding alias, set in the
  dashboard's settings.
- Firefox Add-ons: version 1.0.2 submitted on 2026-12-01, awaiting review. It
  replaced 1.0.1, sent the same day and never reviewed (the site now lists
  1.0.1 as disabled).
  Address: https://addons.mozilla.org/firefox/addon/unsponsored-posts/ (the
  plain `unsponsored` was taken). Validated with no errors and one warning,
  about Firefox for Android, which is not targeted. Minimum Firefox 140, the
  first version that knows the data-collection declaration. Because
  `tools/package.py` rewrites the manifest, the source archive
  (`git archive` of this version) was uploaded with it, and the notes to
  reviewers give the build steps; rebuilding from that archive gives the same
  files as the submitted package. Icon and the three screenshots are on the
  listing.
- 1.0.3 (not submitted anywhere yet) fixes removal on Instagram and X: with
  1.0.2 and earlier Instagram's feed stops after the first removed post and X
  keeps a white gap where the ad was. It also removes only on the five
  checked sites and folds to a bar elsewhere. The popup changed a little
  (a "Remove here too" row, shorter words on two tiles); screenshot 3 on the
  listings still shows the popup as it was. Firefox is
  reviewing 1.0.2 and Chrome 1.0.0, both with that fault.
- Chrome has 1.0.0, also without two earlier changes: nothing is remembered
  from a private window (1.0.1), and a label on a card in a sideways row hides
  the card, not the whole row (1.0.2). The dashboard takes no new package
  while an item is pending review, so a new one goes up either after
  cancelling that review or as an update once 1.0.0 is published.
