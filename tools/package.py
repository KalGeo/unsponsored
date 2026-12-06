#!/usr/bin/env python3
"""Builds the two store packages from this folder.

    python3 tools/package.py

Writes dist/unsponsored-chrome-<version>.zip and dist/unsponsored-firefox-<version>.zip.
Both hold the same code. Only the manifest differs: each browser gets the keys it
uses (Chrome the service worker, Firefox the background script and its gecko id).
Tests, documents and tools stay out.
"""
import json
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / 'dist'
KEEP = ['src', 'packs']                                  # whole folders
ICONS = sorted((ROOT / 'icons').glob('icon-*.png'))      # only what the manifest names


def manifest(browser):
    m = json.loads((ROOT / 'manifest.json').read_text())
    if browser == 'chrome':
        m.pop('browser_specific_settings', None)
        m['background'].pop('scripts', None)
        m['action'].pop('default_area', None)            # Firefox only: where the button starts
        # Firefox for Android only (Messenger in the browser): Chrome runs on no phone,
        # and has no blocking webRequest in Manifest V3.
        m['permissions'] = [p for p in m['permissions'] if p not in ('webRequest', 'webRequestBlocking')]
    else:
        m['background'].pop('service_worker', None)
    return m


def build(browser):
    m = manifest(browser)
    out = DIST / f'unsponsored-{browser}-{m["version"]}.zip'
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('manifest.json', json.dumps(m, indent=2, ensure_ascii=False) + '\n')
        z.write(ROOT / 'LICENSE', 'LICENSE')
        for folder in KEEP:
            for f in sorted((ROOT / folder).rglob('*')):
                if f.is_file():
                    z.write(f, f.relative_to(ROOT).as_posix())
        for f in ICONS:
            z.write(f, f.relative_to(ROOT).as_posix())
    return out


DIST.mkdir(exist_ok=True)
for b in ('chrome', 'firefox'):
    p = build(b)
    print(f'{p.relative_to(ROOT)}  {p.stat().st_size // 1024} KB')
