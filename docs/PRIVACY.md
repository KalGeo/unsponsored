# Unsponsored: privacy

Unsponsored collects nothing and sends nothing. It has no server, no account,
no analytics and no advertising. The extension makes no network requests of its
own.

## What it does on your computer

- **Reads the page you are looking at.** To find a label such as "Sponsored" or
  "Ad", it reads the text and layout of the page in your browser.
- **Takes screenshots of the tab in front.** To check that a label is really on
  screen, it captures the visible part of the tab, looks for the label in the
  picture, and discards the picture. Screenshots are held in memory for a
  fraction of a second. They are never saved and never leave your browser.
- **On a phone, opens Facebook's messages in the browser.** Facebook tells a
  phone's browser that it is not supported and asks for the Messenger app. So,
  in Firefox for Android only, and only while the switch in the settings is
  on, the extension tells facebook.com that the browser is Firefox on a
  computer when it asks for the messages page and for what that page loads.
  That changes one line Firefox sends to Facebook in any case (its
  User-Agent); nothing is added, and nothing is sent anywhere else.
- **Remembers a few settings.** Your chosen mode, the sites you switched it off
  for, any extra label words you typed, whether to hide Facebook's "Open app"
  banner, to open Facebook's messages in the browser, to open Facebook's
  home-screen icon in Firefox, to let you select Facebook's text and to show
  a bar under Facebook's reels on a phone, and, for
  each site, which label it
  found there and how often it was seen, and how many sponsored posts it
  caught on each site (the count the popup shows; you can clear it from
  there). This is kept in the browser's own
  extension storage on your device. Removing the extension removes it.
  Nothing is remembered from a private window.

## Why it asks for access to all sites

Two reasons. The browser only lets an extension take a screenshot of a tab if
it has access to that tab's site. And the extension looks for labelled posts on
any site you visit, not on a fixed list. You can switch it off for any site
in the popup.

## What it shares

Nothing. No data about you, your browsing or the pages you visit is collected,
sold, or passed to anyone.

## Checking this

The code is public at https://github.com/KalGeo/unsponsored, under the GPL-3.0
licence. The claims above can be checked
against it: the extension contains no code that contacts a server.

## Questions

Open an issue at https://github.com/KalGeo/unsponsored/issues.

Last changed: 2026-12-09.
