# -*- coding: utf-8 -*-
"""Send one real test call through CallGate and check if the phone dialled.

Usage:
    python scripts/test_callgate_call.py --to 9894612592
    python scripts/test_callgate_call.py --to 9894612592 --seconds 8

The check works like this:
  * POST /api/v1/calls starts the call.
  * DELETE /api/v1/calls answers 204 when a call is ringing or active,
    and 404 when the phone has no call. So 404 right after the POST means
    the phone did not dial.

The script sends no SMS and writes nothing to the database.
"""
import argparse
import sys
import os
import time

import requests

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from config import Config  # noqa: E402
from modules.callgate_service import mask_phone, normalize_indian_mobile  # noqa: E402


def main():
    parser = argparse.ArgumentParser(description='CallGate test call')
    parser.add_argument('--to', required=True, help='number to call, e.g. 9894612592')
    parser.add_argument('--seconds', type=int, default=8, help='how long to watch the call')
    args = parser.parse_args()

    number = normalize_indian_mobile(args.to)
    if not number:
        print(f'Invalid Indian mobile number: {args.to}')
        return 1

    base = Config.CALLGATE_BASE_URL
    auth = (Config.CALLGATE_USERNAME, Config.CALLGATE_PASSWORD)
    if not base or not all(auth):
        print('CallGate URL or login is empty in .env')
        return 1

    print(f'Calling {mask_phone(number)} through {base} ...')
    try:
        response = requests.post(f'{base}/calls', json={'call': {'phoneNumber': number}},
                                 auth=auth, timeout=Config.CALLGATE_TIMEOUT)
    except requests.RequestException as exc:
        print(f'Cannot reach the phone: {exc.__class__.__name__}')
        return 1

    print(f'POST /calls -> HTTP {response.status_code} {response.text[:120]}')
    if response.status_code != 200:
        print('CallGate did not accept the request. Check the login and the number.')
        return 1

    dialled = False
    for _ in range(max(1, args.seconds // 2)):
        time.sleep(2)
        try:
            check = requests.delete(f'{base}/calls', auth=auth, timeout=10)
        except requests.RequestException:
            continue
        if check.status_code == 204:
            dialled = True
            print('DELETE /calls -> 204: a call is active on the phone. The phone dialled.')
            break
        print('DELETE /calls -> 404: the phone has no call.')

    if dialled:
        print('RESULT: the phone placed the call.')
        return 0
    print('RESULT: the phone did NOT dial, although CallGate answered 200.')
    print('Open the CallGate app, keep it on the screen, and try again.')
    return 2


if __name__ == '__main__':
    raise SystemExit(main())
