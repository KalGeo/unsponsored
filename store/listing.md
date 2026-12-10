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
> finds that word and hides the post it belongs to.
>
> • Works on Facebook and other sites. Elsewhere than Facebook it works the
> label out by itself, and asks you before it hides anything.
> • Hides posts with your own words too: select a word and right-click it, or
> type it, for a week, a month or always.
> • Keep your ad blocker. This does the one job it cannot.
> • It will not catch every one. It hides posts a site labels as paid, and it
> can miss some.
> • Nothing leaves your browser. No account, no server, no statistics.
> • Open source (GPL-3.0).
> • Not affiliated with Facebook or Meta.

**Description on Firefox Add-ons, from 1.0.4** (approved by the owner on
2026-12-06; on the listing since 2026-12-08, after 1.0.4 was published there).
On the form the bullets are written "- ", and the phone list needs an empty
line before and after it, or Firefox Add-ons shows the dashes as text. The same as above with a part for
the phone, the GitHub address, and "no tracking" for "no statistics": since
1.0.4 the popup counts the posts caught, which stays on the device, and "no
statistics" would read as if it did not. On the Chrome Web Store the owner
made the same change on 2026-12-06 as a draft, submitted it once 1.0.4 was
published there, and it was live by 2026-12-07 (the store page says "no
tracking").

> Your ad blocker stops banners and video ads. Sponsored posts in a feed still
> get through, because they arrive the same way your friends' posts do.
>
> Unsponsored finds them the way you do: by the label. A site can rewrite its
> code every day, but it still shows you the word "Sponsored". Unsponsored
> finds that word and hides the post it belongs to.
>
> • Works on Facebook and other sites. Elsewhere than Facebook it works the
> label out by itself, and asks you before it hides anything.
> • Hides posts with your own words too: select a word and right-click it, or
> type it, for a week, a month or always.
> • Keep your ad blocker. This does the one job it cannot.
> • It will not catch every one. It hides posts a site labels as paid, and it
> can miss some.
>
> On your phone (Firefox for Android):
> • Hides sponsored posts on mobile sites such as m.facebook.com.
> • Hides Facebook's "Open app" banner at the bottom of the page.
> • Opens your Facebook messages right in Firefox, instead of asking you to
> install Messenger. For the messages page only, it tells Facebook that you
> are on a computer.
> • Facebook added to your home screen opens in a Firefox tab, not in a
> window of its own.
> • Lets you select and copy the text of a post.
> • Adds a bar under reels that shows how far they have played, to move back
> or forth.
> The last five are switches in the add-on's settings, on by default.
>
> • Nothing leaves your browser. No account, no server, no tracking.
> • Open source (GPL-3.0): https://github.com/KalGeo/unsponsored
> • Not affiliated with Facebook or Meta.

**From 1.0.6, both stores** (owner, 2026-12-09): "looks for that word on the
screen" became "finds that word", in both descriptions above. Words about
looking could make people think something watches their pages; the privacy
policy and the stores' data forms still say plainly that it takes screenshots.
On Firefox Add-ons it changed on 2026-12-09, when 1.0.6 was submitted; the
Chrome listing changes with the owner's 1.0.6 upload.

**From 1.0.7, Firefox Add-ons only** (owner, 2026-12-09): the phone part
gained the home-screen line, and "Both are switches" became "The last three
are switches". On the listing since 2026-12-09, the day 1.0.7 was submitted.

**From 1.0.8, Firefox Add-ons only** (owner, 2026-12-09): two lines more in
the phone part, for selecting text and for the bar under reels, and "The last
five are switches". On the listing since 2026-12-09, the day 1.0.8 was
submitted.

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
- `contextMenus` (from 1.0.11): adds one item to the menu of selected text,
  "Hide posts with “…”", with which the user hides the posts that contain a word
  they choose. The extension reads the selected text only when the user clicks
  that item.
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
- Firefox for Android: from 1.0.4 the manifest declares `gecko_android` with
  a minimum of 142 (the first Firefox for Android that knows the
  data-collection declaration). On upload, tick Android as well as desktop
  among the compatible platforms. On a phone it also hides Facebook's "Open
  app" banner and opens Facebook's messages in the browser instead of asking
  for the Messenger app (two switches in the add-on's new settings page and in
  the popup, both on by default); worth a line each in the release notes and
  the description.
- Permissions new in 1.0.4, Firefox only (the Chrome package leaves them out):
  `webRequest` and `webRequestBlocking`, for Messenger in the browser on a
  phone: requests for www.facebook.com/messages, and what that page asks
  facebook.com for, carry the User-Agent this Firefox sends as a desktop, and
  m.facebook.com/messages and messenger.com are redirected there. The
  listeners are added on Firefox for Android only. Neither permission has an
  install or update prompt in Firefox. Firefox for Android has no
  declarativeNetRequest (161 drops the permission).

## Status

- Chrome Web Store: version 1.0.3 submitted for review on 2026-12-01. The
  review of 1.0.0, sent earlier the same day, was cancelled first, because
  the dashboard takes no new package while an item is pending review. It is
  not set to publish automatically: when it passes, the owner publishes it
  from the dashboard, within 30 days, or it goes back to a draft and has to
  be reviewed again (Chrome's publishing page, read 2026-12-01). Item id `mcmggmjifbapkpdobbcjbgdlkmdilhji`.
  The dashboard warned that the request for all sites means an in-depth
  review and a delay. Contact address: a forwarding alias, set in the
  dashboard's settings.
- Firefox Add-ons: version 1.0.3 submitted on 2026-12-01 and approved: public
  by 2026-12-04, the first published version anywhere. It replaced 1.0.1 and
  1.0.2, sent the same day and never reviewed (the site lists both as
  disabled). The author shown on the listing is the account's display name.
  Address: https://addons.mozilla.org/firefox/addon/unsponsored-posts/ (the
  plain `unsponsored` was taken). Validated with no errors and one warning,
  about Firefox for Android, which is not targeted. Minimum Firefox 140, the
  first version that knows the data-collection declaration. Because
  `tools/package.py` rewrites the manifest, the source archive
  (`git archive` of this version) was uploaded with it, and the notes to
  reviewers give the build steps; rebuilding from that archive gives the same
  files as the submitted package. Icon and the three screenshots are on the
  listing.
- 1.0.3 fixes removal on Instagram and X: with 1.0.2 and earlier Instagram's
  feed stops after the first removed post and X keeps a white gap where the
  ad was. It also removes only on the five checked sites and folds to a bar
  elsewhere. The popup changed a little (a "Remove here too" row, shorter
  words on two tiles); screenshot 3 on the listings still showed the popup as
  it was until 1.0.6. Both stores have published 1.0.3: Firefox by 2026-12-04, Chrome on
  2026-12-04 (approved 2026-12-02, published by hand that day; Chrome's update
  service then answered version 1.0.3, not yet on the Enhanced Safe Browsing
  allowlist). Chrome: https://chromewebstore.google.com/detail/mcmggmjifbapkpdobbcjbgdlkmdilhji
  1.0.0,
  1.0.1 and 1.0.2 were never published anywhere.
- 1.0.4 (commit c8395bc): Firefox for Android, the screen kept still on
  m.facebook.com, a settings page, and on a phone Facebook's "Open app" banner
  hidden and its messages opened in the browser. Firefox Add-ons: submitted
  on 2026-12-06 with Firefox and Firefox for Android ticked (Android was ticked
  and locked by the manifest's `gecko_android`), validated with no errors or
  warnings, the source archive attached, and release notes and notes to
  reviewers explaining the two new permissions (`webRequest`,
  `webRequestBlocking`); awaiting review. The listing's description does not
  yet mention the phone features; the new one above went on it on
  2026-12-08. Chrome Web Store: submitted for review by
  the owner on 2026-12-06, the same day; the Chrome package has the same
  permissions as 1.0.3 (the two webRequest permissions are left out).
  Published the same day: the store page reads Version 1.0.4, Updated
  December 6, 2026, and Chrome's update service answers version 1.0.4 (still
  not on the Enhanced Safe Browsing allowlist). Its description says "no
  tracking" since 2026-12-07. Firefox Add-ons published 1.0.4 on 2026-12-07
  (18:53 UTC), for Firefox 140+ and Firefox for Android 142+; the reviewers
  asked nothing.
- 1.0.5: on a phone, 1.0.4 hid every container Facebook fixes to the bottom of
  the screen with the "Open app" bar, among them the menu a post's "..." opens
  (Save post...) and the comment box on a post's page; the owner found the
  first on 2026-12-08. 1.0.5 hides the bar alone (docs/DESIGN.md). Nothing
  else changed. Firefox Add-ons only: the bug is on Facebook's mobile site, which
  a Chrome extension never sees (Chrome for Android takes none), so the Chrome
  Web Store keeps 1.0.4 until the next version. Submitted to Firefox Add-ons
  on 2026-12-08 (Firefox and Firefox for Android), validated with no errors or
  warnings, with the source archive, release notes and notes to reviewers;
  published by 2026-12-08
  (16:39 UTC).
- 1.0.6: the popup's *This tab* says one number ("2 sponsored posts removed in
  this tab") in place of three tiles (found, in the page, on screen), and the
  popup no longer uses words about looking (docs/DESIGN.md). Screenshot 3
  retaken with the new popup (`node store/shots.mjs`; screenshot 1 came out a
  few pixels off and was kept as it was). For both stores, with the
  description's "finds that word". Firefox Add-ons: submitted on 2026-12-09
  (Firefox and Firefox for Android), no errors or warnings, with the source
  archive; published the same day. Screenshot 3 on the
  listing was replaced with the new one once 1.0.6 was public, same caption,
  so that the listing never showed a popup its version lacked. Chrome Web
  Store: uploaded by the owner on 2026-12-09 with the new description sentence
  and screenshot 3; still pending review that afternoon (the dashboard's
  Status page: "This draft is pending review"; the store keeps 1.0.4).
- 1.0.7: on a phone, Facebook added to the home screen opens in a Firefox tab
  (the add-on blocks Facebook's web-app manifest, so Firefox offers a plain
  shortcut, not an app of its own), and leaving Facebook's messages for
  anything else goes back to the mobile site (docs/DESIGN.md). A third switch
  on the phone, "Home-screen icon opens in Firefox". Firefox Add-ons only, as
  with 1.0.5: nothing changes on a computer, so the Chrome Web Store keeps
  1.0.6. No new permissions (it uses the `webRequest` ones from 1.0.4).
  Submitted to Firefox Add-ons on 2026-12-09 (Firefox and Firefox for
  Android), no errors or warnings, with the source archive, release notes and
  notes to reviewers; published the same day (the owner's phone had updated
  to it by the evening). The description's line for the home-screen icon went
  on the listing the same day.
- 1.0.8: on a phone, the text of a post on m.facebook.com can be selected and
  copied, in whole lines, and a reel, or a video opened from the feed, has a
  bar along its bottom that shows how far it has played and moves it back and
  forth (docs/DESIGN.md). Two more switches on the phone, "Select and copy
  text" and "A bar under reels". The owner tried both on their phone before
  the release. Firefox Add-ons only: nothing changes on a computer, so the
  Chrome Web Store keeps 1.0.6. No new permissions. Submitted to Firefox
  Add-ons on 2026-12-09 (Firefox and Firefox for Android) with the source
  archive, release notes and notes to reviewers; published the same day. The
  first upload got one warning from the validator, "Unsafe assignment to innerHTML"
  (the reel bar's own fixed markup); it was not submitted, the bar was rebuilt
  from elements (commit 2510727), and the second upload had no errors or
  warnings.
- 1.0.9: on a site whose filter the extension found by itself, ads in more
  layouts are found: an entry drawn a little wider than its column on both
  sides still counts as one of its neighbours, and when a list sits inside an
  entry of a taller one, the label belongs to the entry whose edge it sits by.
  On Reddit this was the ad between a post and its comments and the ad among
  the related posts at the side, which 1.0.8 left alone (docs/DESIGN.md). In
  outline mode the eye now also confirms blocks the reader outlined first.
  For both stores. No new permissions. The owner checked the Reddit page with
  the new code before the release. Submitted to Firefox Add-ons on 2026-12-09
  (Firefox and Firefox for Android), no errors or warnings, with the source
  archive, release notes and notes to reviewers; published the same day.
  Chrome Web Store: the owner uploads it once 1.0.6's review is done (1.0.9 has
  all of 1.0.6).
- 1.0.10: Skroutz, asked about under the Facebook post. The eye now sees a
  label with an icon right after it ("Ad ⓘ"), which it took for the start of
  another word, so the promoted products there were found but never confirmed;
  and a label the extension finds by itself is no longer learned from, or
  used in, the page's footer, where Skroutz has "Διαφήμιση" (advertise with us)
  and the owner's Chrome folded that column of links into a bar
  (docs/DESIGN.md). In remove mode, the bar over an ad whose label is still on
  trial now says what comes next: "After a few more sightings, ads like this
  disappear without this note." Not submitted: 1.0.11 followed the same day and
  includes it.
- 1.0.11: Skroutz's shelves. A shelf of sponsored products as wide as a row of
  the product grid ("Προτεινόμενα προϊόντα · Ad", and a brand's shelf) is now an
  entry of the grid, and goes entirely in remove mode. A label can now have a
  filter at each edge: once the filter found for the cards (label at the bottom)
  is confirmed, the same pill at the top of a shelf, on a block of another
  width, starts a second one on trial. A filter's id now includes its edge; ids
  of filters at the top are unchanged, those at the bottom move with their
  record on the first start (docs/DESIGN.md §2). Then, from the owner's request
  to surf Skroutz: a promoted product in a stretched row is hidden whole, no
  longer its text alone (picture and cart button were left); and Skroutz's front
  page, where "Ad" is smaller and further from the card's bottom, is caught: a
  found filter now grows when the eye sees its label a little further, in two
  entries, and the eye sees a faint circled "i" after a small label. And a
  sponsor's banner over a shop's list (Skroutz's, with the same "Ad"): a
  confirmed filter now takes a low, wide banner with its label by the edge,
  when the reader and the eye both see the label there. The reader no longer takes light text over a picture
  for invisible, and the eye draws a light label light on dark. Last, at the
  owner's request: what the extension is not sure about, it no longer decides
  alone. A filter it found, a banner, a label further from the edge than usual:
  the block stays as the site drew it, with "Is this an ad? Yes / No" across its
  top, until the user answers, and the answer holds for every one like it on
  the site (the popup shows it, and changes it). Filters confirmed before stay
  confirmed. The store descriptions say so instead of the bar. Then, from a
  user's request under the owner's Facebook post: posts with the user's own
  words are hidden too, in the user's mode, on every site. A word selected and
  right-clicked has "Hide posts with “…” for a week" (a week, a month or always:
  the span chosen last), and a note on the page then changes the span or undoes
  it; on Firefox for Android, which has no such menu, selecting a word in a post
  offers it. The popup has a list of the words. Capitals and accents do not
  matter, and a word finds the words it starts. And the extension speaks Greek
  in a Greek browser, English everywhere else (_locales; the manifest's name and
  description, and the store listings, stay English). The store descriptions
  gain a line on the words. On the phone, what Facebook keeps over the "Open
  app" bar, such as a group's "Join group", comes down to the edge of the
  screen while the bar is hidden. For both
  stores, with all of 1.0.10; on the Chrome Web Store it takes the place of
  1.0.9 once 1.0.6's review is done. One new permission, `contextMenus`, for
  the menu (its justification is above); it is not one of those that show the
  user a warning, so the update installs without asking. Submitted to Firefox Add-ons
  on 2026-12-10 (Firefox and Firefox for Android), no errors or warnings, with
  the source archive, release notes and notes to reviewers; published within
  the hour (the listing showed 1.0.11 the same afternoon). The listing's
  description got the line on the words, and "asks you before it hides
  anything" in place of the bar. Chrome Web Store: the dashboard cannot be
  driven by an extension (Chrome does not let one script the Web Store), so the
  owner uploads it. The owner submitted it there the same day, after giving
  the `contextMenus` justification and the words line in the description, and
  rewording its first line: "Works on Facebook and other sites. Elsewhere than
  Facebook it works the label out by itself, and asks you before it hides
  anything." Firefox Add-ons' description got the same line.
