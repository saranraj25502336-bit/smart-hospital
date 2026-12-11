# -*- coding: utf-8 -*-
"""Background worker for automatic appointment calls (CallGate).

Run it next to the Flask app, in its own window:

    python scripts/call_worker.py              # loops, default 10 s interval
    python scripts/call_worker.py --once       # one pass, then exit
    python scripts/call_worker.py --interval 5 # faster polling
    python scripts/call_worker.py --limit 10   # send up to 10 calls per pass

The worker only reads the `call_jobs` table, so Flask restarts do not lose
jobs. Two workers can run at the same time: each job is claimed with one
atomic UPDATE.
"""
import argparse
import logging
import os
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from config import Config  # noqa: E402
from modules import call_jobs  # noqa: E402

logging.basicConfig(
    level=getattr(logging, Config.LOG_LEVEL, logging.INFO),
    format='%(asctime)s [%(levelname)s] %(message)s',
    datefmt='%Y-%m-%d %H:%M:%S',
)
logger = logging.getLogger('call_worker')


def one_pass(limit):
    """Reset stale jobs, then send pending calls. Returns the summary."""
    stale = 0
    try:
        stale = call_jobs.requeue_stale_jobs()
    except Exception as exc:
        logger.warning('Could not reset stale call jobs: %s', exc)
    if stale:
        logger.info('Returned %d stuck job(s) to the queue', stale)

    summary = call_jobs.process_pending_jobs(limit=limit)
    if summary.get('skipped'):
        logger.info('Nothing sent: %s', summary['skipped'])
    elif summary.get('processed'):
        logger.info('Sent %d call(s): %d started, %d failed',
                    summary['processed'], summary['initiated'], summary['failed'])
    return summary


def main():
    parser = argparse.ArgumentParser(description='MediCare AI call worker (CallGate)')
    parser.add_argument('--once', action='store_true', help='run one pass and exit')
    parser.add_argument('--interval', type=int, default=Config.CALLGATE_WORKER_INTERVAL,
                        help='seconds between passes (default from env)')
    parser.add_argument('--limit', type=int, default=5, help='calls per pass')
    args = parser.parse_args()

    if not Config.CALLGATE_ENABLED:
        logger.warning('CALLGATE_ENABLED is 0 - the worker will not send any call.')

    if args.once:
        one_pass(args.limit)
        return

    logger.info('Call worker started (every %d s, up to %d calls per pass)',
                args.interval, args.limit)
    while True:
        try:
            one_pass(args.limit)
        except KeyboardInterrupt:
            logger.info('Call worker stopped')
            break
        except Exception as exc:  # keep the worker alive on any single error
            logger.exception('Call worker pass failed: %s', exc)
        time.sleep(max(1, args.interval))


if __name__ == '__main__':
    try:
        main()
    except KeyboardInterrupt:
        print('Stopped.')
