# ============================================
# HF FACE CLIENT
# Remote face recognition via Hugging Face Space
# (saran35/face-api). Keeps heavy AI off Render.
# Uses the Hugging Face Gradio 6 HTTP REST API directly.
# ============================================

import base64
import json
import logging
import os
import traceback
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import requests

logger = logging.getLogger(__name__)

HF_BASE_URL = os.environ.get("HF_FACE_BASE_URL", "https://saran35-face-api.hf.space")
MATCH_THRESHOLD = 0.45

# Seconds. (connect, read) pairs keep a dead network from hanging a worker.
CONNECT_TIMEOUT = int(os.environ.get("HF_CONNECT_TIMEOUT", "10") or 10)
READ_TIMEOUT = int(os.environ.get("HF_READ_TIMEOUT", "60") or 60)
SSE_READ_TIMEOUT = int(os.environ.get("HF_SSE_READ_TIMEOUT", "90") or 90)
REQUEST_TIMEOUT = (CONNECT_TIMEOUT, READ_TIMEOUT)  # upload + call
SSE_TIMEOUT = (CONNECT_TIMEOUT, SSE_READ_TIMEOUT)  # long result stream

# Path prefixes to try (Gradio 6 sometimes serves under /gradio_api, sometimes /).
_PATH_PREFIXES = ["/gradio_api", ""]

# Last failure reason (for surfacing to callers/UI).
_LAST_ERROR: Optional[str] = None


class HFFaceError(Exception):
    """Raised when the HF face service returns an error."""


def get_last_error() -> Optional[str]:
    return _LAST_ERROR


def _set_last_error(msg: Optional[str]) -> None:
    global _LAST_ERROR
    _LAST_ERROR = msg


def _auth_headers() -> dict:
    token = (
        os.environ.get("HF_TOKEN")
        or os.environ.get("HUGGINGFACE_TOKEN")
        or os.environ.get("HUGGING_FACE_HUB_TOKEN")
    )
    if token:
        return {"Authorization": f"Bearer {token}"}
    return {}


def _read_image_bytes(image_input: Any) -> bytes:
    """Read image bytes from a file path or base64 string/data URL."""
    if isinstance(image_input, (bytes, bytearray)):
        return bytes(image_input)

    if isinstance(image_input, str):
        if os.path.exists(image_input):
            with open(image_input, "rb") as handle:
                return handle.read()

        payload = image_input
        if payload.startswith("data:") and "," in payload:
            payload = payload.split(",", 1)[1]
        elif "," in payload:
            head = payload.split(",", 1)[0]
            if "base64" in head:
                payload = payload.split(",", 1)[1]
        try:
            return base64.b64decode(payload, validate=False)
        except Exception:
            pass

    raise ValueError("Unsupported image input: expected file path, bytes, or base64 data URL")


def _upload_image(img_bytes: bytes) -> str:
    """Upload image bytes to the HF Space; return the remote path."""
    global _LAST_ERROR
    last_error = None
    for prefix in _PATH_PREFIXES:
        url = f"{HF_BASE_URL}{prefix}/upload"
        try:
            resp = requests.post(
                url,
                files={"files": ("face.jpg", img_bytes, "image/jpeg")},
                headers=_auth_headers(),
                timeout=REQUEST_TIMEOUT,
            )
        except requests.exceptions.Timeout as e:
            # Same host on every prefix, so a retry would only double the wait.
            detail = f"HF face service timed out after {READ_TIMEOUT}s: {e}"
            _set_last_error(detail)
            logger.warning("%s\n%s", detail, traceback.format_exc())
            raise HFFaceError(detail)
        except requests.exceptions.RequestException as e:
            detail = f"HF face service unreachable (upload): {e}"
            _set_last_error(detail)
            logger.warning("%s\n%s", detail, traceback.format_exc())
            raise HFFaceError(detail)
        if resp.status_code == 404:
            last_error = f"HF upload 404 at {url}"
            continue
        if not resp.ok:
            detail = f"HF API Error (status {resp.status_code}): {resp.text}"
            _set_last_error(detail)
            logger.warning("HF upload failed: %s\n%s", detail, traceback.format_exc())
            raise HFFaceError(detail)
        try:
            data = resp.json()
        except Exception as e:
            detail = f"HF upload invalid JSON: {e}; body={resp.text[:500]}"
            _set_last_error(detail)
            logger.warning("%s\n%s", detail, traceback.format_exc())
            raise HFFaceError(detail)
        if isinstance(data, list) and data:
            _set_last_error(None)
            return data[0]
        if isinstance(data, dict):
            for key in ("path", "name", "file"):
                if key in data:
                    _set_last_error(None)
                    return data[key]
        detail = f"Unexpected upload response: {data!r}"
        _set_last_error(detail)
        logger.warning("%s", detail)
        raise HFFaceError(detail)
    detail = last_error or "HF upload failed on all path prefixes"
    _set_last_error(detail)
    logger.warning("%s", detail)
    raise HFFaceError(detail)


def _call_endpoint(api_name: str, data: List[Any]) -> Any:
    """Trigger a Gradio endpoint and read the SSE result. Returns parsed payload."""
    global _LAST_ERROR
    last_error = None
    event_id = None
    call_url_used = None
    for prefix in _PATH_PREFIXES:
        url = f"{HF_BASE_URL}{prefix}/call/{api_name}"
        try:
            resp = requests.post(
                url,
                json={"data": data},
                headers=_auth_headers(),
                timeout=REQUEST_TIMEOUT,
            )
        except requests.exceptions.Timeout as e:
            detail = f"HF face service timed out after {READ_TIMEOUT}s: {e}"
            _set_last_error(detail)
            logger.warning("%s\n%s", detail, traceback.format_exc())
            raise HFFaceError(detail)
        except requests.exceptions.RequestException as e:
            detail = f"HF face service unreachable (call): {e}"
            _set_last_error(detail)
            logger.warning("%s\n%s", detail, traceback.format_exc())
            raise HFFaceError(detail)
        if resp.status_code == 404:
            last_error = f"HF call 404 at {url}"
            continue
        if not resp.ok:
            detail = f"HF API Error (status {resp.status_code}): {resp.text}"
            _set_last_error(detail)
            logger.warning("HF call failed: %s\n%s", detail, traceback.format_exc())
            raise HFFaceError(detail)
        try:
            event_id = resp.json().get("event_id")
        except Exception as e:
            detail = f"HF call invalid JSON: {e}; body={resp.text[:500]}"
            _set_last_error(detail)
            logger.warning("%s\n%s", detail, traceback.format_exc())
            raise HFFaceError(detail)
        if not event_id:
            detail = f"No event_id in response: {resp.text[:200]}"
            _set_last_error(detail)
            logger.warning("%s", detail)
            raise HFFaceError(detail)
        call_url_used = prefix
        break

    if event_id is None:
        detail = last_error or f"HF call failed on all path prefixes for {api_name}"
        _set_last_error(detail)
        logger.warning("%s", detail)
        raise HFFaceError(detail)

    # Read SSE stream
    result = None
    sse_ok = False
    for prefix in ([call_url_used] + [p for p in _PATH_PREFIXES if p != call_url_used]):
        url = f"{HF_BASE_URL}{prefix}/call/{api_name}/{event_id}"
        try:
            resp = requests.get(
                url,
                headers=_auth_headers(),
                stream=True,
                timeout=SSE_TIMEOUT,
            )
        except requests.exceptions.Timeout as e:
            detail = f"HF face service timed out after {SSE_READ_TIMEOUT}s: {e}"
            _set_last_error(detail)
            logger.warning("%s\n%s", detail, traceback.format_exc())
            raise HFFaceError(detail)
        except requests.exceptions.RequestException as e:
            detail = f"HF face service unreachable (result stream): {e}"
            _set_last_error(detail)
            logger.warning("%s\n%s", detail, traceback.format_exc())
            raise HFFaceError(detail)
        if resp.status_code == 404:
            last_error = f"HF SSE 404 at {url}"
            continue
        if not resp.ok:
            detail = f"HF API Error (status {resp.status_code}): {resp.text}"
            _set_last_error(detail)
            logger.warning("HF SSE failed: %s\n%s", detail, traceback.format_exc())
            raise HFFaceError(detail)
        sse_ok = True
        try:
            for raw in resp.iter_lines(decode_unicode=True):
                if not raw:
                    continue
                line = raw.strip()
                if line.startswith("data:"):
                    payload_str = line[len("data:"):].strip()
                    if not payload_str:
                        continue
                    try:
                        parsed = json.loads(payload_str)
                    except json.JSONDecodeError:
                        continue
                    result = parsed
        except requests.exceptions.RequestException as e:
            detail = f"HF result stream interrupted: {e}"
            _set_last_error(detail)
            logger.warning("%s\n%s", detail, traceback.format_exc())
            raise HFFaceError(detail)
        finally:
            resp.close()
        break

    if not sse_ok:
        detail = last_error or "HF SSE failed on all path prefixes"
        _set_last_error(detail)
        logger.warning("%s", detail)
        raise HFFaceError(detail)

    return result


def _file_data(remote_path: str) -> Dict[str, Any]:
    return {"path": remote_path, "meta": {"_type": "gradio.FileData"}}


def extract_arcface_embedding(image_source: Any) -> Optional[List[float]]:
    """Extract a 512-float ArcFace embedding from a file path or base64 string.

    Returns the embedding list, or None if no face is detected or the call fails.
    On failure, the reason is stored in get_last_error().
    """
    global _LAST_ERROR
    try:
        img_bytes = _read_image_bytes(image_source)
        remote_path = _upload_image(img_bytes)
        result = _call_endpoint("get_embedding", [_file_data(remote_path)])

        embedding = None
        # result may be a list like [{"success": True, "embedding": [...]}]
        if isinstance(result, list) and result:
            first = result[0]
            if isinstance(first, dict):
                if first.get("success") is False:
                    detail = first.get("error") or first.get("message") or "No face detected"
                    _set_last_error(str(detail))
                    return None
                if "error" in first:
                    detail = first.get("error") or first.get("message") or "HF error"
                    _set_last_error(str(detail))
                    return None
                embedding = first.get("embedding")
            elif isinstance(first, (list, tuple)):
                embedding = first
        elif isinstance(result, dict):
            if result.get("success") is False:
                detail = result.get("error") or result.get("message") or "No face detected"
                _set_last_error(str(detail))
                return None
            if "error" in result:
                detail = result.get("error") or result.get("message") or "HF error"
                _set_last_error(str(detail))
                return None
            embedding = result.get("embedding")

        if embedding is None:
            _set_last_error("No face detected or empty embedding")
            return None
        out = [float(x) for x in embedding]
        if len(out) == 0:
            _set_last_error("Empty embedding returned")
            return None
        _set_last_error(None)
        return out
    except HFFaceError as e:
        _set_last_error(str(e))
        logger.warning("HF extract_arcface_embedding failed: %s\n%s", e, traceback.format_exc())
        return None
    except requests.exceptions.RequestException as e:
        detail = f"HF face service unreachable: {e}"
        _set_last_error(detail)
        logger.warning("%s\n%s", detail, traceback.format_exc())
        return None
    except Exception as e:
        detail = f"HF extract_arcface_embedding error: {e}"
        _set_last_error(detail)
        logger.warning("%s\n%s", detail, traceback.format_exc())
        return None


def get_embedding(image_input: Any) -> Dict[str, Any]:
    """Call /get_embedding on the HF Space. Returns the API result dict."""
    embedding = extract_arcface_embedding(image_input)
    if embedding is None:
        err = get_last_error() or "No face detected or face service unavailable"
        return {"success": False, "embedding": None, "message": err}
    return {"success": True, "embedding": embedding}


def compare_faces(image1: Any, image2: Any) -> Dict[str, Any]:
    """Call /compare_faces on the HF Space. Returns the API result dict."""
    try:
        remote1 = _upload_image(_read_image_bytes(image1))
        remote2 = _upload_image(_read_image_bytes(image2))
        result = _call_endpoint("compare_faces", [_file_data(remote1), _file_data(remote2)])

        parsed = None
        if isinstance(result, list) and result:
            parsed = result[0]
        elif isinstance(result, dict):
            parsed = result

        if isinstance(parsed, dict):
            if "error" in parsed and "match" not in parsed:
                detail = parsed.get("error") or parsed.get("message") or "HF error"
                _set_last_error(str(detail))
                return {"match": False, "similarity": 0.0, "message": str(detail)}
            match = parsed.get("match", False)
            sim = parsed.get("similarity", 0.0)
            _set_last_error(None)
            return {"match": bool(match), "similarity": float(sim) if sim is not None else 0.0}
        if isinstance(parsed, (list, tuple)):
            _set_last_error(None)
            return {
                "match": bool(parsed[0]) if len(parsed) > 0 else False,
                "similarity": float(parsed[1]) if len(parsed) > 1 else 0.0,
            }
        detail = "Unexpected response from face service"
        _set_last_error(detail)
        return {"match": False, "similarity": 0.0, "message": detail}
    except HFFaceError as e:
        _set_last_error(str(e))
        logger.warning("HF compare_faces failed: %s\n%s", e, traceback.format_exc())
        return {"match": False, "similarity": 0.0, "message": str(e)}
    except requests.exceptions.RequestException as e:
        detail = f"HF face service unreachable: {e}"
        _set_last_error(detail)
        logger.warning("%s\n%s", detail, traceback.format_exc())
        return {"match": False, "similarity": 0.0, "message": detail}
    except Exception as e:
        detail = f"Face service unavailable: {e}"
        _set_last_error(detail)
        logger.warning("%s\n%s", detail, traceback.format_exc())
        return {"match": False, "similarity": 0.0, "message": detail}


def cosine_similarity_live(live_vec: Any, saved_vec: Any) -> float:
    """Cosine similarity between two embeddings using float(np.dot(...))."""
    try:
        live = np.asarray(live_vec, dtype=np.float32).flatten()
        saved = np.asarray(saved_vec, dtype=np.float32).flatten()
        if live.size == 0 or saved.size == 0:
            return 0.0
        return float(np.dot(live, saved))
    except Exception:
        return 0.0


def match_live_to_stored(live_image: Any, stored_faces: List[Any]) -> Tuple[Optional[Any], float]:
    """Match a live webcam capture against stored patient embeddings."""
    result = get_embedding(live_image)
    if not isinstance(result, dict) or not result.get("success"):
        return None, 0.0

    live_vec = result.get("embedding")
    if live_vec is None:
        return None, 0.0

    best_face = None
    best_score = 0.0
    for face in stored_faces or []:
        saved_vec = getattr(face, "embedding", None)
        if saved_vec is None:
            continue
        score = cosine_similarity_live(live_vec, saved_vec)
        if score > best_score:
            best_score = score
            best_face = face

    if best_face is not None and best_score >= MATCH_THRESHOLD:
        return best_face, best_score
    return None, best_score


def is_available() -> bool:
    """Best-effort availability check for the remote face service."""
    try:
        resp = requests.get(
            f"{HF_BASE_URL}/",
            headers=_auth_headers(),
            timeout=(CONNECT_TIMEOUT, 10),
        )
        return bool(resp.ok)
    except requests.exceptions.RequestException as e:
        logger.warning("HF face service availability check failed: %s", e)
        return False
