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

**Privacy policy:** https://github.com/KalGeo/unsponsored/blob/main/PRIVACY.md

**Homepage / support:** https://github.com/KalGeo/unsponsored

**Images:**

- Icon: `icons/icon-128.png` (96 px of artwork inside 128, as Chrome asks).
- Screenshots: 1280×800, between 1 and 5 on Chrome; Firefox recommends the same
  size. To take, from a staged page, not a real feed:
  1. the same feed with the sponsored post and without it;
  2. a post folded into a bar, with *Show* and *Not an ad*;
  3. the popup open beside an ad blocker's button.
- Small promo tile 440×280 (optional on Chrome): the tile on the design canvas.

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

**Data usage:** no data type is collected. All three limited-use certifications
apply (nothing is sold, used for unrelated purposes, or used for credit).

## Firefox Add-ons

- Package: `dist/unsponsored-firefox-<version>.zip`.
- Add-on id: `unsponsored@kalgeo` (in the manifest; cannot change later).
- Data collection: the manifest declares `"required": ["none"]`, which new
  extensions must do since 3 November 2025.
- Source code: not needed separately; nothing is minified or bundled.
- Licence: GPL-3.0.

## Still to settle

- The contact address shown in the stores.
- Chrome's registration fee and what it shows publicly about the developer
  were not stated on the pages read.
