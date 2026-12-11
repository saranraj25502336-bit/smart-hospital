# ============================================
# HF FACE CLIENT
# Remote face recognition via Hugging Face Space
# (saran35/face-api). Keeps heavy AI off Render.
# ============================================

import base64
import logging
import os
import tempfile
from typing import Any, Dict, List, Optional, Tuple

import numpy as np

logger = logging.getLogger(__name__)

HF_SPACE = "saran35/face-api"
MATCH_THRESHOLD = 0.45

_client = None


def get_client():
    """Return a cached Gradio client for the face Space."""
    global _client
    if _client is None:
        from gradio_client import Client
        _client = Client(HF_SPACE)
    return _client


def _save_base64_to_temp(base64_string: str) -> str:
    """Save a base64 data URL (or raw base64) to a temporary .jpg file."""
    payload = base64_string
    if payload.startswith("data:") and "," in payload:
        payload = payload.split(",", 1)[1]
    elif "," in payload:
        # Handle data:...;base64,... without regex match
        head = payload.split(",", 1)[0]
        if "base64" in head:
            payload = payload.split(",", 1)[1]

    image_bytes = base64.b64decode(payload)
    fd, path = tempfile.mkstemp(suffix=".jpg")
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(image_bytes)
    except Exception:
        try:
            os.remove(path)
        except OSError:
            pass
        raise
    return path


def _materialize_image(image_input: Any) -> Tuple[str, Optional[str]]:
    """Return (file_path, temp_path_or_None) for a file path or base64 input."""
    temp_path: Optional[str] = None

    if isinstance(image_input, str):
        if image_input.startswith("data:"):
            temp_path = _save_base64_to_temp(image_input)
            return temp_path, temp_path
        if os.path.exists(image_input):
            return image_input, None
        # Treat a bare base64 string as base64 payload
        try:
            _save_base64_to_temp("data:image/jpeg;base64," + image_input)
            temp_path = _save_base64_to_temp("data:image/jpeg;base64," + image_input)
            return temp_path, temp_path
        except Exception:
            pass

    raise ValueError("Unsupported image input: expected file path or base64 data URL")


def extract_arcface_embedding(image_source: Any) -> Optional[List[float]]:
    """Extract a 512-float ArcFace embedding from a file path or base64 string.

    Returns the embedding list, or None if no face is detected or the call fails.
    """
    temp_path: Optional[str] = None
    try:
        file_path, temp_path = _materialize_image(image_source)
        from gradio_client import handle_file

        client = get_client()
        result = client.predict(img=handle_file(file_path), api_name="/get_embedding")

        embedding = None
        if isinstance(result, dict):
            embedding = result.get("embedding")
            if embedding is None and result.get("success") is False:
                return None
        elif isinstance(result, (list, tuple)):
            if len(result) > 0 and isinstance(result[0], (list, tuple, float, int)):
                embedding = result[0] if isinstance(result[0], (list, tuple)) else list(result)

        if embedding is None:
            return None
        out = [float(x) for x in embedding]
        if len(out) == 0:
            return None
        return out
    except Exception as e:
        logger.warning("HF extract_arcface_embedding failed (Space may be waking up): %s", e)
        return None
    finally:
        if temp_path and os.path.exists(temp_path):
            try:
                os.remove(temp_path)
            except OSError:
                pass


def get_embedding(image_input: Any) -> Dict[str, Any]:
    """Call /get_embedding on the HF Space. Returns the API result dict."""
    embedding = extract_arcface_embedding(image_input)
    if embedding is None:
        return {"success": False, "embedding": None, "message": "No face detected or face service unavailable"}
    return {"success": True, "embedding": embedding}


def compare_faces(image1: Any, image2: Any) -> Dict[str, Any]:
    """Call /compare_faces on the HF Space. Returns the API result dict."""
    temp1: Optional[str] = None
    temp2: Optional[str] = None
    try:
        path1, temp1 = _materialize_image(image1)
        path2, temp2 = _materialize_image(image2)
        from gradio_client import handle_file

        client = get_client()
        result = client.predict(
            img1=handle_file(path1),
            img2=handle_file(path2),
            api_name="/compare_faces",
        )

        if isinstance(result, dict):
            return result
        if isinstance(result, (list, tuple)):
            return {"match": bool(result[0]), "similarity": float(result[1]) if len(result) > 1 else 0.0}
        return {"match": False, "similarity": 0.0, "message": "Unexpected response from face service"}
    except Exception as e:
        logger.warning("HF compare_faces failed (Space may be waking up): %s", e)
        return {"match": False, "similarity": 0.0, "message": f"Face service unavailable: {e}"}
    finally:
        for temp_path in (temp1, temp2):
            if temp_path and os.path.exists(temp_path):
                try:
                    os.remove(temp_path)
                except OSError:
                    pass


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
        # A lightweight call is not free; just report client constructible.
        get_client()
        return True
    except Exception:
        return False
