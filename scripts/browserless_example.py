# -*- coding: utf-8 -*-
"""Connect to a Browserless managed browser and open a public page.

Browserless runs the browser in its cloud. This computer only needs Playwright,
not local Chrome browser binaries.

Set BROWSERLESS_TOKEN in .env or in the environment (see BROWSERLESS_SETUP.md).

Usage:
    python scripts/browserless_example.py
    python scripts/browserless_example.py --url https://www.example.com/
"""
import argparse
import os
import sys

from dotenv import load_dotenv
from playwright.sync_api import sync_playwright

load_dotenv()

# US West endpoint from https://docs.browserless.io/baas/quick-start
DEFAULT_BROWSERLESS_ENDPOINT = 'wss://production-sfo.browserless.io'
DEFAULT_URL = 'https://www.example.com/'


def build_endpoint(token):
    """Return the Browserless CDP WebSocket URL with the token as query parameter."""
    endpoint = os.environ.get('BROWSERLESS_ENDPOINT', '').strip() or DEFAULT_BROWSERLESS_ENDPOINT
    return f'{endpoint}?token={token}'


def main():
    parser = argparse.ArgumentParser(description='Open a public page in a Browserless managed browser.')
    parser.add_argument('--url', default=DEFAULT_URL, help='page to open (default: %(default)s)')
    args = parser.parse_args()

    token = os.environ.get('BROWSERLESS_TOKEN', '').strip()
    if not token:
        print('BROWSERLESS_TOKEN is not set. Add it to .env or the environment.', file=sys.stderr)
        return 1

    with sync_playwright() as playwright:
        browser = playwright.chromium.connect_over_cdp(build_endpoint(token))
        context = browser.contexts[0] if browser.contexts else browser.new_context()
        page = context.new_page()
        try:
            response = page.goto(args.url, wait_until='domcontentloaded')
            status = response.status if response else 'no response'
            print(f'Browserless answered: {page.title()} (HTTP {status})')
        finally:
            page.close()
            browser.close()
    return 0


if __name__ == '__main__':
    raise SystemExit(main())