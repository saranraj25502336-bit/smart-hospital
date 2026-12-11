#!/usr/bin/env python
"""Create the tables and sample rows in a new MySQL database.

Run it once from your own computer, with the database settings of the hosted
server. Example (Git Bash):

    DB_HOST=gateway01.ap-southeast-1.prod.aws.tidbcloud.com \
    DB_PORT=4000 DB_USER=xxxxxxxx.root DB_PASSWORD='your-password' \
    DB_NAME=medicare_ai python scripts/init_cloud_db.py

It creates the database if needed, creates the base tables, runs every file
in migrations/, then sets the doctor and pharmacist logins.
"""

import glob
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
sys.path.insert(0, os.path.join(ROOT, 'migrations'))

import mysql.connector
from mysql.connector import Error

from config import Config

# "already exists" errors that are safe to skip when the script runs again.
IGNORED_ERRORS = {1050, 1060, 1061, 1826}


def connect(**extra):
    return mysql.connector.connect(
        host=Config.DB_HOST,
        port=Config.DB_PORT,
        user=Config.DB_USER,
        password=Config.DB_PASSWORD,
        connection_timeout=20,
        **extra,
    )


def create_database():
    conn = connect()
    cursor = conn.cursor()
    try:
        cursor.execute(f"CREATE DATABASE IF NOT EXISTS `{Config.DB_NAME}`")
        print(f'Database `{Config.DB_NAME}` is ready.')
    except Error as exc:
        print(f'Cannot create the database ({exc}). Will use the existing one.')
    finally:
        cursor.close()
        conn.close()


def statements(path):
    """Yield each statement of a .sql file, one at a time."""
    with open(path, encoding='utf-8-sig') as handle:
        sql = handle.read()
    for raw in sql.split(';'):
        stmt = '\n'.join(
            line for line in raw.splitlines()
            if not line.strip().startswith('--')
        ).strip()
        if not stmt or stmt.upper().startswith('USE '):
            continue
        # MySQL 8 and TiDB have no "ADD COLUMN IF NOT EXISTS" (MariaDB does).
        stmt = stmt.replace('ADD COLUMN IF NOT EXISTS', 'ADD COLUMN')
        stmt = stmt.replace('ADD UNIQUE INDEX IF NOT EXISTS', 'ADD UNIQUE INDEX')
        stmt = stmt.replace('ADD INDEX IF NOT EXISTS', 'ADD INDEX')
        yield stmt


def run_migrations():
    applied = 0
    for path in sorted(glob.glob(os.path.join(ROOT, 'migrations', '*.sql'))):
        print(f'Applying {os.path.basename(path)} ...')
        conn = connect(database=Config.DB_NAME)
        cursor = conn.cursor()
        for stmt in statements(path):
            try:
                cursor.execute(stmt)
                conn.commit()
                applied += 1
            except Error as exc:
                conn.rollback()
                if exc.errno in IGNORED_ERRORS:
                    continue
                print(f'  skipped: {str(exc)[:180]}')
        cursor.close()
        conn.close()
    print(f'{applied} statements applied.')


def main():
    print(f'Target: {Config.DB_USER}@{Config.DB_HOST}:{Config.DB_PORT}/{Config.DB_NAME}')
    try:
        create_database()
    except Error as exc:
        print(f'Cannot reach MySQL: {exc}')
        return 1

    from database import Database
    Database()  # Base tables and 6 sample doctors.

    run_migrations()

    from run_migrations import seed_doctor_passwords, seed_pharmacist
    print(f'Doctor logins set: {seed_doctor_passwords()}')
    seed_pharmacist()
    print('Done. Open the Render URL and sign in.')
    return 0


if __name__ == '__main__':
    sys.exit(main())
