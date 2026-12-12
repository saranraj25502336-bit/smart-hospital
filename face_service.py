# ============================================
# FACE SERVICE MODULE
# High-level face recognition service that
# orchestrates detection, embedding, and
# patient face registration via the remote
# Hugging Face Space (saran35/face-api).
# ============================================

import base64
import io
import logging
import os
import re
import time
from typing import Any, Optional

import numpy as np
from PIL import Image

from config import Config
from database import update_patient_face_image
from hf_face_client import extract_arcface_embedding, get_embedding as hf_get_embedding, get_last_error as hf_get_last_error
from patient_face_repository import PatientFaceRepository

logger = logging.getLogger(__name__)


def _numpy_to_base64(image: np.ndarray) -> str:
    """Encode a numpy RGB array as a base64 data URL."""
    pil_image = Image.fromarray(image.astype("uint8")) if not isinstance(image, Image.Image) else image
    buf = io.BytesIO()
    pil_image.save(buf, format="JPEG")
    payload = base64.b64encode(buf.getvalue()).decode("ascii")
    return "data:image/jpeg;base64," + payload


class FaceService:
    """High-level face recognition service backed by the HF Space."""

    def __init__(self):
        self.repository = PatientFaceRepository()

    # =======================================================================
    # Profile image storage
    # =======================================================================

    def save_patient_image(self, base64_string: str,
                           face_image: Optional[str] = None) -> Optional[str]:
        if not base64_string:
            return None
        try:
            payload = base64_string
            if payload.startswith("data:") and "," in payload:
                payload = payload.split(",", 1)[1]
            elif "," in payload and ";base64" in payload.split(",", 1)[0]:
                payload = payload.split(",", 1)[1]

            image_bytes = base64.b64decode(payload)
            if not image_bytes:
                return None
            if len(image_bytes) > 8 * 1024 * 1024:
                logger.warning("Patient image too large (%d bytes), not saved",
                               len(image_bytes))
                return None

            filename = os.path.basename(str(face_image or "").replace("\\", "/")).strip()
            filename = re.sub(r"[^A-Za-z0-9._-]", "_", filename)
            if not filename:
                filename = f"patient_{time.time_ns()}.jpg"
            if not filename.lower().endswith((".jpg", ".jpeg", ".png")):
                filename = f"{filename}.jpg"

            os.makedirs(Config.UPLOAD_FOLDER, exist_ok=True)
            path = os.path.join(Config.UPLOAD_FOLDER, filename)
            with open(path, "wb") as handle:
                handle.write(image_bytes)

            logger.info("Saved patient image: %s", path)
            return filename

        except Exception as exc:
            logger.warning("Could not save patient image: %s", exc)
            return None

    def _persist_photo_data(self, patient_id: int, base64_string: str) -> None:
        """Keep the photo bytes in TiDB; Render's disk is temporary."""
        if not patient_id or not base64_string:
            return
        try:
            from database import save_patient_photo_data
            payload = base64_string
            if payload.startswith("data:") and "," in payload:
                payload = payload.split(",", 1)[1]
            save_patient_photo_data(patient_id, payload)
        except Exception as exc:
            logger.warning("Could not store patient photo for %s: %s",
                           patient_id, exc)

    def _persist_patient_image(self, patient_id: int,
                               face_image: Optional[str]) -> None:
        if not patient_id or not face_image:
            return
        try:
            from database import update_patient_face_image
            update_patient_face_image(patient_id, face_image)
        except Exception as exc:
            logger.warning("Could not store patient image for %s: %s",
                           patient_id, exc)

    # =======================================================================
    # Embedding generation
    # =======================================================================

    def extract_embedding_from_base64(self, base64_string: str) -> dict:
        image = None
        try:
            from face_utils import decode_base64_image
            image = decode_base64_image(base64_string)
        except Exception:
            image = None

        if image is None:
            # Fall back: let the HF client handle the base64 directly
            pass

        embedding_list = extract_arcface_embedding(base64_string)
        if embedding_list is None:
            detail = hf_get_last_error() or "No face detected in the image"
            return {
                "success": False,
                "embedding": None,
                "message": detail,
                "face_count": 0,
                "quality": None,
            }
        embedding = np.asarray(embedding_list, dtype=np.float32)
        return {
            "success": True,
            "embedding": embedding,
            "message": "Face embedding generated successfully",
            "face_count": 1,
            "quality": None,
        }

    def extract_embedding_from_image(self, image: np.ndarray) -> dict:
        if image is None:
            return {
                "success": False,
                "embedding": None,
                "message": "Invalid image format",
                "face_count": 0,
                "quality": None,
            }
        try:
            base64_string = _numpy_to_base64(image)
        except Exception as e:
            return {
                "success": False,
                "embedding": None,
                "message": f"Invalid image format: {e}",
                "face_count": 0,
                "quality": None,
            }
        return self.extract_embedding_from_base64(base64_string)

    # =======================================================================
    # Patient face registration
    # =======================================================================

    def register_patient_face(
        self,
        patient_id: int,
        base64_string: str,
        face_image: Optional[str] = None,
        check_duplicate: bool = True,
    ) -> dict:
        stored_image = self.save_patient_image(base64_string, face_image)
        if stored_image:
            face_image = stored_image
        # Always keep the photo bytes in TiDB, even when the disk copy failed.
        # This is the photo the patient sees after login.
        self._persist_photo_data(patient_id, base64_string)

        result = self.extract_embedding_from_base64(base64_string)

        if not result["success"]:
            self._persist_patient_image(patient_id, face_image)
            return {
                "success": False,
                "message": result["message"],
                "embedding": None,
                "duplicate_patient": None,
            }

        embedding = result["embedding"]

        if check_duplicate:
            duplicate = self.repository.find_duplicate_embedding(
                embedding,
                threshold=Config.FACE_RECOGNITION_TOLERANCE,
                exclude_patient_id=patient_id,
            )
            if duplicate:
                logger.warning("Duplicate face detected: patient %d matches patient %d",
                               patient_id, duplicate.patient_id)
                self._persist_patient_image(patient_id, face_image)
                return {
                    "success": False,
                    "message": f"This face is already registered to patient {duplicate.name} "
                               f"(ID: {duplicate.patient_id})",
                    "embedding": None,
                    "duplicate_patient": {
                        "patient_id": duplicate.patient_id,
                        "name": duplicate.name,
                    },
                }

        saved = self.repository.save_face_embedding(patient_id, embedding, face_image)
        if not saved:
            self._persist_patient_image(patient_id, face_image)
            return {
                "success": False,
                "message": "Failed to save face embedding to database",
                "embedding": None,
                "duplicate_patient": None,
            }

        return {
            "success": True,
            "message": "Face registered successfully",
            "embedding": embedding,
            "duplicate_patient": None,
        }

    # =======================================================================
    # Face detection status
    # =======================================================================

    def check_face_in_image(self, base64_string: str) -> dict:
        embedding_list = extract_arcface_embedding(base64_string)
        if embedding_list is not None:
            return {"success": True, "face_count": 1, "message": "1 face(s) detected"}
        return {"success": False, "face_count": 0, "message": "No face detected"}

    # =======================================================================
    # Service status
    # =======================================================================

    def is_available(self) -> bool:
        try:
            from hf_face_client import is_available as hf_available
            return hf_available()
        except Exception:
            return True

    def get_status(self) -> dict:
        return {
            "available": self.is_available(),
            "embedding_dim": 512,
            "registered_faces": self.repository.count_registered_faces(),
        }
