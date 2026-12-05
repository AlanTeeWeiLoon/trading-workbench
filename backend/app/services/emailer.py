"""Minimal outbound email — the only place in the backend that sends mail.

Kept tiny and dependency-free (stdlib smtplib + email). Configured entirely
through SMTP_* in .env; if those are blank, `settings.email_ready` is False and
callers never reach this module. Built for Gmail (SSL on 465 with a 16-char App
Password) but works with any SSL SMTP server.
"""
from __future__ import annotations

import smtplib
from email.message import EmailMessage

from ..config import settings


def send_pdf(subject: str, body: str, filename: str, pdf: bytes) -> None:
    """Send one email with a single PDF attachment. Raises on failure so the
    router can surface a clear 502 to the UI."""
    if not settings.email_ready:
        raise RuntimeError("email is not configured (set SMTP_* in backend/.env)")

    msg = EmailMessage()
    msg["From"] = settings.smtp_user
    msg["To"] = settings.email_to
    msg["Subject"] = subject
    msg.set_content(body)
    msg.add_attachment(
        pdf, maintype="application", subtype="pdf", filename=filename
    )

    with smtplib.SMTP_SSL(settings.smtp_host, settings.smtp_port, timeout=30) as smtp:
        smtp.login(settings.smtp_user, settings.smtp_pass)
        smtp.send_message(msg)
