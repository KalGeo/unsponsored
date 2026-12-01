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
- **Remembers a few settings.** Your chosen mode, the sites you switched it off
  for, any extra label words you typed, and, for each site, which label it
  found there and how often it was seen. This is kept in the browser's own
  extension storage on your computer. Removing the extension removes it.
  Nothing is remembered from a private window.

## Why it asks for access to all sites

Two reasons. The browser only lets an extension take a screenshot of a tab if
it has access to that tab's site. And the extension looks for labelled posts on
any site you visit, not on a fixed list. You can switch it off for a single
site, or switch off looking on other sites altogether, in the popup.

## What it shares

Nothing. No data about you, your browsing or the pages you visit is collected,
sold, or passed to anyone.

## Checking this

The code is public at https://github.com/KalGeo/unsponsored, under the GPL-3.0
licence. The claims above can be checked
against it: the extension contains no code that contacts a server.

## Questions

Open an issue at https://github.com/KalGeo/unsponsored/issues.

Last changed: 2026-12-01.
