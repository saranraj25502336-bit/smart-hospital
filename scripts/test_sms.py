"""
Send a test SMS through SMS Gateway for Android (sms-gate.app).

Usage (from the project root):
    python scripts/test_sms.py +919876543210
    python scripts/test_sms.py 9876543210 "Custom message"

The receiver number is normalized to E.164 using SMS_DEFAULT_COUNTRY_CODE.
This reads the SMS_* values from .env via config.Config.
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from config import Config  # noqa: E402
from notifications import NotificationService, normalize_phone_number  # noqa: E402


def main():
    if len(sys.argv) < 2:
        print('Usage: python scripts/test_sms.py <phone> [message]')
        return 1

    phone = sys.argv[1]
    message = (
        sys.argv[2]
        if len(sys.argv) > 2
        else 'Test SMS from Hospital Management System.'
    )

    print('SMS_ENABLED          :', Config.SMS_ENABLED)
    print('SMS_GATEWAY_URL      :', Config.SMS_GATEWAY_URL)
    print('SMS_GATEWAY_DEVICE_ID:', Config.SMS_GATEWAY_DEVICE_ID or '(missing)')
    print('Normalized number    :', normalize_phone_number(phone))
    print('Sending...')

    result = NotificationService().send_sms(phone, message)
    print('Result               :', result)
    return 0 if result['success'] else 1


if __name__ == '__main__':
    sys.exit(main())
