# ============================================
# NOTIFICATIONS MODULE
# Handles Email and SMS notifications
#
# SMS provider: SMS Gateway for Android (https://sms-gate.app)
#   POST {SMS_GATEWAY_URL}/messages with HTTP Basic Auth
#   Query param skipPhoneValidation=true allows locally formatted numbers.
# ============================================

import logging
import re
import smtplib
import time as time_module
from datetime import date, datetime, time, timedelta
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText

import requests

from config import Config
from database import log_notification_delivery, save_notification, get_patient_by_id

logger = logging.getLogger(__name__)

# SMS Gateway for Android returns one of these when the message was accepted.
SMS_SUCCESS_STATUS_CODES = (200, 201, 202)


def normalize_phone_number(phone_number, default_country_code=None):
    """
    Normalize a phone number to E.164 (e.g. "+919876543210").

    Handles:
      - spaces, dashes, dots, parentheses and other separators
      - explicit international prefix: "+91 98765 43210", "0091 98765 43210"
      - leading trunk zero: "09876543210"
      - locally formatted numbers: "98765 43210" -> "+919876543210"
      - country code already present without "+": "919876543210"

    Returns None when the value cannot be normalized.
    """
    if phone_number is None:
        return None

    raw = str(phone_number).strip()
    if not raw:
        return None

    country_code = re.sub(r'\D', '', str(default_country_code or Config.SMS_DEFAULT_COUNTRY_CODE or ''))
    digits = re.sub(r'\D', '', raw)

    if not digits:
        return None

    explicit_plus = raw.startswith('+')
    international_prefix = digits.startswith('00')

    if international_prefix:
        digits = digits[2:]
        explicit_plus = True

    if explicit_plus:
        return f'+{digits}'

    # Strip national trunk zeros ("0" in India).
    digits = digits.lstrip('0')
    if not digits:
        return None

    if country_code:
        if len(digits) == 10:
            return f'+{country_code}{digits}'
        if digits.startswith(country_code):
            return f'+{digits}'
        return f'+{country_code}{digits}'

    return f'+{digits}'


def format_appointment_date(value):
    """Readable appointment date (handles date/datetime/string)."""
    if isinstance(value, datetime):
        return value.strftime('%d %b %Y')
    if isinstance(value, date):
        return value.strftime('%d %b %Y')
    if value is None:
        return 'N/A'
    text = str(value)
    for fmt in ('%Y-%m-%d', '%Y-%m-%d %H:%M:%S'):
        try:
            return datetime.strptime(text, fmt).strftime('%d %b %Y')
        except ValueError:
            continue
    return text


def format_appointment_time(value):
    """Readable appointment time (handles time/timedelta/string)."""
    if isinstance(value, timedelta):
        total = int(value.total_seconds()) % 86400
        return f"{total // 3600:02d}:{(total % 3600) // 60:02d}"
    if isinstance(value, time):
        return value.strftime('%H:%M')
    if value is None:
        return 'N/A'
    text = str(value)
    # "10:30:00" -> "10:30"
    if len(text) >= 5 and text[2] == ':':
        return text[:5]
    return text


def _doctor_label(name):
    """Avoid "Dr. Dr. X" when the stored name already has a title."""
    name = str(name or 'Doctor').strip()
    if re.match(r'^(dr\.?|doctor)\b', name, re.IGNORECASE):
        return name
    return f'Dr. {name}'


class NotificationService:
    """Service for sending notifications via Email and SMS."""

    def __init__(self):
        self.email_enabled = Config.EMAIL_ENABLED
        self.sms_enabled = Config.SMS_ENABLED

        # SMS Gateway for Android settings
        self.sms_gateway_url = (Config.SMS_GATEWAY_URL or '').rstrip('/')
        self.sms_username = Config.SMS_GATEWAY_USERNAME
        self.sms_password = Config.SMS_GATEWAY_PASSWORD
        self.sms_device_id = Config.SMS_GATEWAY_DEVICE_ID
        self.sms_sim_number = Config.SMS_GATEWAY_SIM_NUMBER
        self.sms_default_country_code = Config.SMS_DEFAULT_COUNTRY_CODE
        self.sms_ttl = Config.SMS_TTL_SECONDS
        self.sms_timeout = Config.SMS_TIMEOUT_SECONDS
        self.hospital_name = Config.SMS_HOSPITAL_NAME or 'Hospital'

        # Result of the last SMS attempt (dict) so callers can show its status.
        self.last_sms_result = None

    # ------------------------------------------------------------------
    # Reusable SMS sender
    # ------------------------------------------------------------------
    def send_sms(self, phone_number, message):
        """
        Send one SMS through SMS Gateway for Android.

        Returns a dict:
            {
                'success': bool,
                'to': normalized number or None,
                'status_code': HTTP status or None,
                'message_id': gateway message id or None,
                'error': error string or None,
            }

        Never raises: SMS failures must not break registration/appointment flows.
        """
        result = {
            'success': False,
            'to': None,
            'status_code': None,
            'message_id': None,
            'error': None,
        }

        if not self.sms_enabled:
            result['error'] = 'SMS disabled (SMS_ENABLED=0)'
            logger.info('SMS skipped: %s', result['error'])
            return result

        if not all([self.sms_gateway_url, self.sms_username,
                    self.sms_password, self.sms_device_id]):
            result['error'] = 'SMS gateway credentials are not configured'
            logger.warning('SMS skipped: %s', result['error'])
            return result

        to = normalize_phone_number(phone_number, self.sms_default_country_code)
        if not to:
            result['error'] = f'Invalid phone number: {phone_number!r}'
            logger.warning('SMS skipped: %s', result['error'])
            return result
        result['to'] = to

        body = str(message or '').strip()
        if not body:
            result['error'] = 'Empty SMS body'
            logger.warning('SMS skipped: %s', result['error'])
            return result

        payload = {
            'textMessage': {'text': body},
            'phoneNumbers': [to],
            'ttl': self.sms_ttl,
            'withDeliveryReport': True,
            'deviceId': self.sms_device_id,
            'simNumber': self.sms_sim_number,
        }

        url = f'{self.sms_gateway_url}/messages'
        try:
            response = requests.post(
                url,
                json=payload,
                params={'skipPhoneValidation': 'true'},
                auth=(self.sms_username, self.sms_password),
                timeout=self.sms_timeout,
            )
            result['status_code'] = response.status_code

            if response.status_code in SMS_SUCCESS_STATUS_CODES:
                result['success'] = True
                try:
                    data = response.json()
                    if isinstance(data, dict):
                        result['message_id'] = data.get('id') or data.get('messageId')
                except ValueError:
                    pass
                logger.info('SMS sent to %s (HTTP %s, id=%s)',
                            to, response.status_code, result['message_id'])
            else:
                result['error'] = (
                    f'HTTP {response.status_code}: {response.text[:300]}'
                )
                logger.error('SMS to %s failed: %s', to, result['error'])

        except requests.RequestException as exc:
            result['error'] = f'Request failed: {exc}'
            logger.error('SMS to %s failed: %s', to, result['error'])
        except Exception as exc:  # never let notifications break a flow
            result['error'] = f'Unexpected error: {exc}'
            logger.exception('SMS to %s failed', to)

        return result

    def check_sms_credentials(self):
        """Ask the gateway if the login works. Returns a dict, never raises.

        A 401 on send is almost always a wrong username or password, so this
        separates a login problem from a sending problem.
        """
        if not all([self.sms_gateway_url, self.sms_username, self.sms_password]):
            return {'ok': False, 'error': 'credentials not configured'}
        try:
            response = requests.get(
                f'{self.sms_gateway_url}/devices',
                auth=(self.sms_username, self.sms_password),
                timeout=self.sms_timeout,
            )
        except requests.RequestException as exc:
            return {'ok': False, 'error': f'Request failed: {exc}'}
        except Exception as exc:
            return {'ok': False, 'error': f'Unexpected error: {exc}'}
        out = {'ok': response.status_code == 200,
               'status_code': response.status_code}
        if response.status_code != 200:
            out['error'] = response.text[:300]
        return out

    def get_message_state(self, message_id):
        """Read the real delivery state of one SMS from the gateway.

        Returns one of 'Pending', 'Processed', 'Sent', 'Delivered', 'Failed',
        or None when the state cannot be read. Never raises.
        """
        if not message_id or not self.sms_gateway_url:
            return None
        try:
            response = requests.get(
                f'{self.sms_gateway_url}/messages/{message_id}',
                auth=(self.sms_username, self.sms_password),
                timeout=self.sms_timeout,
            )
            if response.status_code != 200:
                return None
            data = response.json() or {}
            states = [r.get('state') for r in (data.get('recipients') or [])
                      if r.get('state')]
            if states:
                order = {'Pending': 0, 'Processed': 1, 'Sent': 2,
                         'Delivered': 3, 'Failed': 4}
                return max(states, key=lambda s: order.get(s, 0))
            return data.get('state')
        except Exception as exc:
            logger.debug('Could not read SMS state for %s: %s', message_id, exc)
            return None

    def wait_for_message_state(self, message_id, seconds=4, interval=2):
        """Poll the gateway a few times and return the last known state."""
        state = None
        deadline = time_module.time() + max(0, seconds)
        while True:
            state = self.get_message_state(message_id) or state
            if state in ('Delivered', 'Failed') or time_module.time() >= deadline:
                return state
            time_module.sleep(max(0.5, interval))

    # Backwards-compatible boolean helper
    def _send_sms(self, phone_number, message):
        """Send an SMS and return True only when the gateway accepted it."""
        return self.send_sms(phone_number, message)['success']

    # ------------------------------------------------------------------
    # Delivery log helpers
    # ------------------------------------------------------------------
    def _log_delivery(self, ntype, patient_id, channel, status, error=None):
        """Persist a delivery log row; never raises."""
        try:
            log_notification_delivery(
                ntype, 'patient', patient_id, channel, status, error
            )
        except Exception as exc:
            logger.debug('Could not write notification delivery log: %s', exc)

    def _record(self, patient_id, ntype, message, sent_via):
        """Write the in-app notification row; never raises."""
        try:
            save_notification(patient_id, ntype, message, sent_via)
        except Exception as exc:
            logger.warning('Could not save notification record: %s', exc)

    def send_registration_notification(self, patient):
        """
        Notify a patient that their registration succeeded (SMS + email).

        `patient` may be a patient dict or a patient_id. The SMS always
        contains the patient name and Patient ID.
        """
        if not isinstance(patient, dict):
            patient = get_patient_by_id(patient)
        if not patient:
            return False

        patient_id = patient.get('patient_id')
        name = patient.get('name') or 'Patient'

        sms_message = (
            f"Dear {name}, your registration is successful. "
            f"Your Patient ID is {patient_id}. "
            f"Please use this ID for appointments. - {self.hospital_name}"
        )
        email_message = (
            f"Dear {name},\n\n"
            f"Welcome! Your registration is successful.\n\n"
            f"Your Patient ID is {patient_id}.\n"
            f"Please use this ID for appointments and hospital services.\n\n"
            f"Regards,\n{self.hospital_name}"
        )

        return self._deliver(
            patient, 'registration', 'Registration Successful',
            email_message, sms_message
        )

    # ------------------------------------------------------------------
    # Appointment notifications
    # ------------------------------------------------------------------
    def send_appointment_confirmation(self, patient_id, appointment_data):
        """Send notification when an appointment is booked."""
        patient = get_patient_by_id(patient_id)
        if not patient:
            return False

        name = patient.get('name') or 'Patient'
        doctor = _doctor_label(appointment_data.get('doctor_name'))
        appt_date = format_appointment_date(appointment_data.get('appointment_date'))
        appt_time = format_appointment_time(appointment_data.get('appointment_time'))
        status = (appointment_data.get('status') or 'pending').upper()

        sms_message = (
            f"Dear {name}, your appointment with {doctor} on {appt_date} "
            f"at {appt_time} is {status}. Patient ID: {patient_id}. "
            f"- {self.hospital_name}"
        )
        email_message = (
            f"Dear {name},\n\n"
            f"Your appointment has been successfully booked!\n\n"
            f"Details:\n"
            f"- Doctor: {doctor}\n"
            f"- Date: {appt_date}\n"
            f"- Time: {appt_time}\n"
            f"- Status: {status}\n"
            f"- Patient ID: {patient_id}\n\n"
            f"You will receive a notification once your appointment is confirmed.\n\n"
            f"Regards,\n{self.hospital_name} Management System"
        )

        return self._deliver(
            patient, 'appointment_booked', 'Appointment Booked Successfully',
            email_message, sms_message
        )

    def send_appointment_status_update(self, appointment):
        """Send notification when a doctor approves or rejects an appointment."""
        if not appointment:
            return False

        patient = get_patient_by_id(appointment.get('patient_id'))
        if not patient:
            return False

        # The appointment query also returns the patient phone. Use it when the
        # patient row has no phone, so an approval SMS is still sent.
        if not patient.get('phone') and appointment.get('patient_phone'):
            patient['phone'] = appointment.get('patient_phone')

        status = str(appointment.get('status') or '').upper()
        if status not in ('APPROVED', 'REJECTED', 'CANCELLED'):
            return False

        patient_id = patient.get('patient_id', appointment.get('patient_id'))
        name = patient.get('name') or 'Patient'
        doctor = _doctor_label(appointment.get('doctor_name'))
        appt_date = format_appointment_date(appointment.get('appointment_date'))
        appt_time = format_appointment_time(appointment.get('appointment_time'))

        if status == 'APPROVED':
            sms_message = (
                f"Dear {name}, your appointment with {doctor} on {appt_date} "
                f"at {appt_time} is APPROVED. Kindly visit the hospital and "
                f"check in at the reception. Patient ID: {patient_id}. "
                f"- {self.hospital_name}"
            )
            email_message = (
                f"Dear {name},\n\n"
                f"Great news! Your appointment has been APPROVED!\n\n"
                f"Details:\n"
                f"- Doctor: {doctor}\n"
                f"- Date: {appt_date}\n"
                f"- Time: {appt_time}\n"
                f"- Patient ID: {patient_id}\n\n"
                f"Please arrive 15 minutes before your scheduled time.\n\n"
                f"Regards,\n{self.hospital_name} Management System"
            )
        elif status == 'CANCELLED':
            sms_message = (
                f"Dear {name}, your appointment with {doctor} on {appt_date} "
                f"at {appt_time} has been CANCELLED. Please book a new slot "
                f"if you still need a visit. Patient ID: {patient_id}. "
                f"- {self.hospital_name}"
            )
            email_message = (
                f"Dear {name},\n\n"
                f"Your appointment has been CANCELLED.\n\n"
                f"Details:\n"
                f"- Doctor: {doctor}\n"
                f"- Date: {appt_date}\n"
                f"- Time: {appt_time}\n"
                f"- Patient ID: {patient_id}\n\n"
                f"Book a new appointment from your patient portal if needed.\n\n"
                f"Regards,\n{self.hospital_name} Management System"
            )
        else:
            sms_message = (
                f"Dear {name}, your appointment with {doctor} on {appt_date} "
                f"at {appt_time} has been REJECTED. Please book a new slot "
                f"or contact us. Patient ID: {patient_id}. - {self.hospital_name}"
            )
            email_message = (
                f"Dear {name},\n\n"
                f"We regret to inform you that your appointment has been REJECTED.\n\n"
                f"Details:\n"
                f"- Doctor: {doctor}\n"
                f"- Date: {appt_date}\n"
                f"- Time: {appt_time}\n"
                f"- Patient ID: {patient_id}\n\n"
                f"Please book a new appointment with a different date/time.\n\n"
                f"Regards,\n{self.hospital_name} Management System"
            )

        delivered = self._deliver(
            patient, f'appointment_{status.lower()}', f'Appointment {status}',
            email_message, sms_message
        )

        # Read the real delivery state so the doctor sees the truth.
        if self.last_sms_result and self.last_sms_result.get('success'):
            self.last_sms_result['delivery_state'] = self.wait_for_message_state(
                self.last_sms_result.get('message_id'), seconds=4, interval=2
            )
        return delivered

    def send_prescription_notification(self, patient_id, prescription_data):
        """Send notification when a prescription is added."""
        patient = get_patient_by_id(patient_id)
        if not patient:
            return False

        message = (
            f"Dear {patient['name']},\n\n"
            f"Your doctor has added a new prescription for you.\n\n"
            f"Prescription Details:\n"
            f"- Doctor: {prescription_data.get('doctor_name', 'N/A')}\n"
            f"- Diagnosis: {prescription_data.get('diagnosis', 'N/A')}\n"
            f"- Prescription: {prescription_data.get('prescription', 'N/A')}\n\n"
            f"Please follow the prescribed medication as directed.\n"
            f"If you experience any side effects, contact your doctor immediately.\n\n"
            f"Regards,\nHospital Management System"
        )
        sms_message = (
            f"Dear {patient['name']}, a new prescription has been added by "
            f"{_doctor_label(prescription_data.get('doctor_name'))}. "
            f"Check your patient portal for details. - {self.hospital_name}"
        )

        return self._deliver(patient, 'prescription_added',
                             'New Prescription Added', message, sms_message)

    # ------------------------------------------------------------------
    # Email
    # ------------------------------------------------------------------
    def _send_email(self, to_email, subject, body):
        """Send email using Gmail SMTP."""
        if not self.email_enabled:
            logger.info('Email service is disabled. Enable it in config.py')
            return False

        try:
            msg = MIMEMultipart()
            msg['From'] = Config.EMAIL_ADDRESS
            msg['To'] = to_email
            msg['Subject'] = subject

            msg.attach(MIMEText(body, 'plain'))

            server = smtplib.SMTP('smtp.gmail.com', 587, timeout=15)
            server.starttls()
            server.login(Config.EMAIL_ADDRESS, Config.EMAIL_PASSWORD)
            server.send_message(msg)
            server.quit()

            logger.info('Email sent successfully to %s', to_email)
            return True

        except Exception as exc:
            logger.error('Error sending email: %s', exc)
            return False

    # ------------------------------------------------------------------
    # Shared delivery pipeline: attempts each enabled channel and logs
    # exactly what succeeded.
    # ------------------------------------------------------------------
    def _deliver(self, patient, ntype, subject, message, sms_message):
        patient_id = patient.get('patient_id')
        channels = []
        self.last_sms_result = None

        if self.email_enabled and patient.get('email'):
            email_sent = self._send_email(patient['email'], subject, message)
            self._log_delivery(ntype, patient_id, 'email',
                               'sent' if email_sent else 'failed')
            if email_sent:
                channels.append('email')

        if self.sms_enabled and patient.get('phone'):
            sms_result = self.send_sms(patient['phone'], sms_message)
            self.last_sms_result = sms_result
            self._log_delivery(
                ntype, patient_id, 'sms',
                'sent' if sms_result['success'] else 'failed',
                sms_result.get('error'),
            )
            if sms_result['success']:
                channels.append('sms')
        elif not self.sms_enabled:
            # Log the reason: without this line a missing SMS looks like a bug.
            logger.info('SMS skipped (%s): SMS_ENABLED is off', ntype)
        else:
            logger.warning('SMS skipped (%s): no phone number for patient %s',
                           ntype, patient_id)

        sent_via = ','.join(channels) if channels else 'none'
        self._record(patient_id, ntype, str(message).strip(), sent_via)
        return bool(channels)

    # ------------------------------------------------------------------
    # Smart check-in & queue notifications (writes delivery logs)
    # ------------------------------------------------------------------
    def send_checkin_notification(self, patient_id, data):
        """Check-in confirmation with department + token."""
        patient = get_patient_by_id(patient_id)
        if not patient:
            return False
        message = (f"Dear {patient['name']},\n\nYou have been checked in successfully.\n\n"
                   f"- Department: {data.get('department', 'N/A')}\n"
                   f"- Token: {data.get('token_code', 'N/A')}\n"
                   f"- Queue: {data.get('queue_category', 'regular')}\n"
                   f"- Estimated wait: {data.get('est_wait_min', 0)} minutes "
                   f"(approximate)\n\nPlease watch the display screens for your turn.\n"
                   f"Regards,\nHospital Management System")
        sms = (f"Check-in OK. Dept: {data.get('department', '')}, "
               f"Token: {data.get('token_code', '')}. "
               f"Est wait {data.get('est_wait_min', 0)} min (approx).")
        return self._deliver(patient, 'checkin_confirmed',
                             'Check-in Confirmation', message, sms)

    def send_patient_called_notification(self, patient_id, token_code):
        """Notify patient that their token is being called."""
        patient = get_patient_by_id(patient_id)
        if not patient:
            return False
        message = (f"Dear {patient['name']},\n\nYour turn has arrived. "
                   f"Token {token_code} is now being called. "
                   f"Please report to the doctor immediately.\nRegards,\nHospital")
        sms = f"Your turn now! Token {token_code} is being called. Please proceed."
        return self._deliver(patient, 'token_called',
                             'Your Turn - Token Called', message, sms)

    def send_followup_reminder(self, patient_id, followup):
        """Remind patient about an upcoming follow-up visit."""
        patient = get_patient_by_id(patient_id)
        if not patient:
            return False
        message = (f"Dear {patient['name']},\n\nThis is a reminder for your follow-up "
                   f"visit on {followup.get('followup_date', 'N/A')} with Dr. "
                   f"{followup.get('doctor_name', 'N/A')}.\nRegards,\nHospital")
        sms = (f"Follow-up reminder: {followup.get('followup_date', 'N/A')} with "
               f"Dr. {followup.get('doctor_name', 'N/A')}.")
        return self._deliver(patient, 'followup_reminder',
                             'Follow-up Reminder', message, sms)

    # ------------------------------------------------------------------
    # Diagnostics
    # ------------------------------------------------------------------
    def send_test_sms(self, phone_number):
        """Send a test SMS and return a human-readable result string."""
        result = self.send_sms(
            phone_number,
            f"Test SMS from {self.hospital_name} Hospital Management System."
        )
        if result['success']:
            return f"Test SMS sent successfully to {result['to']} (id: {result['message_id']})"
        return f"Test SMS failed: {result['error']}"

    def send_test_email(self):
        """Send a test email to verify configuration."""
        if not self.email_enabled:
            return "Email is not enabled. Set EMAIL_ENABLED = 1 in config.py"

        try:
            msg = MIMEText("This is a test email from the Hospital Management System.")
            msg['Subject'] = 'Test Email - Hospital Management System'
            msg['From'] = Config.EMAIL_ADDRESS
            msg['To'] = Config.EMAIL_ADDRESS

            server = smtplib.SMTP('smtp.gmail.com', 587, timeout=15)
            server.starttls()
            server.login(Config.EMAIL_ADDRESS, Config.EMAIL_PASSWORD)
            server.send_message(msg)
            server.quit()

            return "Test email sent successfully!"
        except Exception as exc:
            return f"Error: {str(exc)}"
