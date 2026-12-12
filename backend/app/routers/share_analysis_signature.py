"""Authenticate temporary analysis results without storing citizen text."""
import hashlib
import hmac
import json
import os
import secrets
from pathlib import Path

from dotenv import load_dotenv

# Set the same secret on every worker for multi-worker deployments.
_process_key = secrets.token_bytes(32)


def sign_analysis(result: dict) -> str:
    load_dotenv(Path(__file__).resolve().parents[2] / ".env", override=False)
    configured = os.getenv('SHARE_ANALYSIS_SIGNING_KEY')
    key = configured.encode('utf-8') if configured else _process_key
    data = json.dumps(result, sort_keys=True, separators=(',', ':'), ensure_ascii=True)
    return hmac.new(key, data.encode('utf-8'), hashlib.sha256).hexdigest()


def verify_analysis(result: dict, signature: str) -> bool:
    return hmac.compare_digest(sign_analysis(result), signature)
