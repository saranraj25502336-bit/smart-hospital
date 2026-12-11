# Deploy on Render

Render hosts the Flask app. It cannot host MySQL, so the database lives at
another provider. This guide uses TiDB Cloud Starter: free, MySQL-compatible,
no card needed.

The repo is ready for Render. The files that make it work:

| File | Purpose |
| --- | --- |
| `render.yaml` | Render blueprint: build command, start command, env vars |
| `Procfile` | The same start command for other hosts |
| `requirements.txt` | Web packages only, all with Linux wheels |
| `requirements-ai.txt` | Optional face-recognition packages (need 1 GB+ RAM) |
| `scripts/init_cloud_db.py` | Creates the tables and sample rows, one time |

## Step 1 - Create the database (free)

1. Go to https://tidbcloud.com and sign up. No card is needed.
2. Create a **Starter** cluster with **MySQL** compatibility. Pick a region
   near you, for example Singapore.
3. Open the cluster, click **Connect**, and copy these values:
   host, port (`4000`), user (ends with `.root`), password.
4. Open **SQL Editor** and run one line, so the database exists:
   `CREATE DATABASE IF NOT EXISTS medicare_ai;`
5. In **Network** / **IP Access List**, allow all addresses (`0.0.0.0/0`).
   Render uses changing IP addresses, so a fixed list blocks it.

## Step 2 - Put the code on GitHub

The repo `saranraj25502336-bit/smart-hospital` now holds the whole project.
When you change a file, commit and push it again. Never upload `.env`.

## Step 3 - Create the tables (once)

Run this from the project folder on your computer, with the values from
step 1. The database is empty, so run it before the first Render deploy;
then Render's health check finds a working database.

Windows, easiest way: double-click `scripts\setup_db.bat`. It asks for the
host, the user and the password, then runs the script for you.

Command line (Git Bash or any terminal):

```bash
DB_HOST=your-host DB_PORT=4000 DB_USER=your-user \
DB_PASSWORD='your-password' DB_NAME=medicare_ai \
python scripts/init_cloud_db.py
```

The script creates the database, all tables, six sample doctors, the doctor
logins (password `doctor123`) and one pharmacist. It prints `Done` when the
work is complete. Run it again only after a database reset.

## Step 4 - Create the Render service

1. Go to https://dashboard.render.com and sign up with GitHub.
2. Click **New** -> **Blueprint**, pick the repo, and click **Apply**.
   Render reads `render.yaml` and asks for the values that are not in it.
3. Fill these when asked:

| Variable | Value |
| --- | --- |
| `DB_HOST` | host from step 1 |
| `DB_PORT` | `4000` |
| `DB_USER` | user from step 1 |
| `DB_PASSWORD` | password from step 1 |
| `ADMIN_USERNAME` | your admin name |
| `ADMIN_PASSWORD` | your admin password |
| `DOCTOR_ACCESS_CODE` | your staff code |
| `GROQ_API_KEY`, `OPENROUTER_API_KEY` | chatbot keys, can stay empty |

`SECRET_KEY` is created by Render. Do not set it by hand. `DB_NAME` is
`medicare_ai` in the blueprint; change it there if you used another name.

Build: `pip install -r requirements.txt`.
Start: `gunicorn app:app` on `$PORT`. Health check: `/healthz`.

## Step 5 - Open the site

Render gives a URL like `https://smart-hospital-xxxx.onrender.com`. Open it,
then sign in:

- Admin: `ADMIN_USERNAME` / `ADMIN_PASSWORD` from step 4.
- Doctor: pick a doctor, password `doctor123`. Change it later.
- Patient: register a new patient.

## Limits of the free plan

- The web service sleeps after 15 idle minutes. The next request takes about
  30 seconds to wake it.
- RAM is 512 MB. That is too small for the InsightFace face models, so face
  login and face registration are off. The rest of the site works. For face
  AI, use a paid plan with 2 GB RAM and run `pip install -r requirements-ai.txt`.
- The disk is not kept. Photos in `static/uploads/` are lost on each deploy.
- TiDB free plan keeps one day of backups.

## Problems and fixes

- Build fails: open the Render log. A package that needs a compiler is the
  usual cause. `requirements.txt` avoids those packages.
- Database error on the page: check `DB_HOST`, `DB_PORT`, `DB_USER` and the
  database IP access list.
- Health check fails: Render cannot reach the database. Test the same values
  with `python scripts/init_cloud_db.py`.
