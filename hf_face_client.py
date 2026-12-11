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
import tempfile
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import requests

logger = logging.getLogger(__name__)

HF_BASE_URL = os.environ.get("HF_FACE_BASE_URL", "https://saran35-face-api.hf.space")
MATCH_THRESHOLD = 0.45


def _auth_headers() -> dict:
    token = os.environ.get("HF_TOKEN") or os.environ.get("HUGGINGFACE_TOKEN") or os.environ.get("HUGGING_FACE_HUB_TOKEN")
    if token:
        return {"Authorization": f"Bearer {token}"}
    return {}

REQUEST_TIMEOUT = 60  # seconds, to handle cold starts


def _read_image_bytes(image_input: Any) -> bytes:
    """Read image bytes from a file path or base64 string/data URL."""
    if isinstance(image_input, (bytes, bytearray)):
        return bytes(image_input)

    if isinstance(image_input, str):
        # File path
        if os.path.exists(image_input):
            with open(image_input, "rb") as handle:
                return handle.read()

        # Base64 (possibly data URL)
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
    resp = requests.post(
        f"{HF_BASE_URL}/gradio_api/upload",
        files={"files": ("face.jpg", img_bytes, "image/jpeg")},
        headers=_auth_headers(),
        timeout=REQUEST_TIMEOUT,
    )
    resp.raise_for_status()
    data = resp.json()
    if isinstance(data, list) and data:
        return data[0]
    if isinstance(data, dict):
        # Some versions wrap in a dict
        for key in ("path", "name", "file"):
            if key in data:
                return data[key]
    raise ValueError(f"Unexpected upload response: {data!r}")


def _call_endpoint(api_name: str, data: List[Any]) -> Any:
    """Trigger a Gradio endpoint and read the SSE result. Returns parsed payload."""
    call_resp = requests.post(
        f"{HF_BASE_URL}/gradio_api/call/{api_name}",
        json={"data": data},
        headers=_auth_headers(),
        timeout=REQUEST_TIMEOUT,
    )
    call_resp.raise_for_status()
    event_id = call_resp.json().get("event_id")
    if not event_id:
        raise ValueError(f"No event_id in response: {call_resp.text[:200]}")

    # Read SSE stream
    result = None
    with requests.get(
        f"{HF_BASE_URL}/gradio_api/call/{api_name}/{event_id}",
        headers=_auth_headers(),
        stream=True,
        timeout=REQUEST_TIMEOUT,
    ) as resp:
        resp.raise_for_status()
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
                # Gradio wraps results in a list; keep the last parsed data
                result = parsed
            # Stop on complete event if present
            if line.startswith("event:") and "complete" in line.lower():
                # keep reading until data arrives; break after next data handled above
                pass
    return result


def _file_data(remote_path: str) -> Dict[str, Any]:
    return {"path": remote_path, "meta": {"_type": "gradio.FileData"}}


def extract_arcface_embedding(image_source: Any) -> Optional[List[float]]:
    """Extract a 512-float ArcFace embedding from a file path or base64 string.

    Returns the embedding list, or None if no face is detected or the call fails.
    """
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
                    return None
                embedding = first.get("embedding")
            elif isinstance(first, (list, tuple)):
                embedding = first
        elif isinstance(result, dict):
            if result.get("success") is False:
                return None
            embedding = result.get("embedding")

        if embedding is None:
            return None
        out = [float(x) for x in embedding]
        if len(out) == 0:
            return None
        return out
    except Exception as e:
        logger.warning("HF extract_arcface_embedding failed (Space may be waking up): %s", e)
        return None


def get_embedding(image_input: Any) -> Dict[str, Any]:
    """Call /get_embedding on the HF Space. Returns the API result dict."""
    embedding = extract_arcface_embedding(image_input)
    if embedding is None:
        return {"success": False, "embedding": None, "message": "No face detected or face service unavailable"}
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
            match = parsed.get("match", False)
            sim = parsed.get("similarity", 0.0)
            return {"match": bool(match), "similarity": float(sim) if sim is not None else 0.0}
        if isinstance(parsed, (list, tuple)):
            return {
                "match": bool(parsed[0]) if len(parsed) > 0 else False,
                "similarity": float(parsed[1]) if len(parsed) > 1 else 0.0,
            }
        return {"match": False, "similarity": 0.0, "message": "Unexpected response from face service"}
    except Exception as e:
        logger.warning("HF compare_faces failed (Space may be waking up): %s", e)
        return {"match": False, "similarity": 0.0, "message": f"Face service unavailable: {e}"}


def cosine_similarity_live(live_vec: Any, saved_vec: Any) -> float:
    """Cosine similarity between two embeddings using float(np.dot(...))."""
    try:
        live = np.asarray(live_vec, dtype=np.float32).flatten()
        saved = np.asarray(saved_vec, dtype=np.float32).flatten()
        if live.size == 0 or saved.size == 0:
            return 0.0
        # Assume unit-normalized embeddings; use raw dot product as specified.
        return float(np.dot(live, saved))
    except Exception:
        return 0.0


def match_live_to_stored(live_image: Any, stored_faces: List[Any]) -> Tuple[Optional[Any], float]:
    """Match a live webcam capture against stored patient embeddings.

    Returns (best_patient_face_or_None, best_similarity).
    Uses float(np.dot(live_vec, saved_vec)) with threshold 0.45.
    """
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
        requests.get(f"{HF_BASE_URL}/", timeout=10)
        return True
    except Exception:
        return False
