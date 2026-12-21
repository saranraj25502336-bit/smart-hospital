# Browserless managed browsers (MediCare AI)

This project includes a small Playwright example that opens a public page in a
Browserless cloud browser. Other app features do not use Browserless.

## 1. Get a token

1. Sign in at https://browserless.io/account/ (the free tier includes a limited
   number of browser sessions each month).
2. Copy your API token from the dashboard.

## 2. Set the token

Add it to your local `.env` file (never commit `.env`):

```
BROWSERLESS_TOKEN=your-token-here
```

`BROWSERLESS_TOKEN` is declared empty in `.env.example`.

## 3. Install Playwright

```bat
.venv\Scripts\activate
pip install -r requirements.txt
```

You do not need `playwright install`. The example connects to the remote
browser with CDP, so no local browser binaries are used.

## 4. Run the example

```bat
python scripts\browserless_example.py
```

It opens https://www.example.com/ and prints the page title and HTTP status.
Use another public page with `--url`:

```bat
python scripts\browserless_example.py --url https://www.python.org/
```

The script uses `BROWSERLESS_ENDPOINT` if set; the default is the US West
endpoint `wss://production-sfo.browserless.io`. Set it to another regional
endpoint from the Browserless docs if needed, for example:

```
BROWSERLESS_ENDPOINT=wss://production-ams.browserless.io
```

The token is read from the environment at run time and is never printed or
stored in code.