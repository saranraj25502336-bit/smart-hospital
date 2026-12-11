# ============================================
# RECOGNITION SERVICE MODULE
# Patient identification using the remote
# Hugging Face face service (saran35/face-api)
# and cosine similarity against stored embeddings.
# ============================================

import base64
import io
import logging
import time
from typing import Optional

import numpy as np
from PIL import Image

from config import Config
from face_service import FaceService
from hf_face_client import (
    get_embedding as hf_get_embedding,
    cosine_similarity_live,
    MATCH_THRESHOLD,
)
from patient_face_repository import PatientFaceRepository

logger = logging.getLogger(__name__)


class RecognitionResult:
    def __init__(
        self,
        success: bool,
        patient_id: Optional[int] = None,
        patient_name: Optional[str] = None,
        confidence: float = 0.0,
        similarity: float = 0.0,
        recognition_time: float = 0.0,
        message: str = "",
    ):
        self.success = success
        self.patient_id = patient_id
        self.patient_name = patient_name
        self.confidence = confidence
        self.similarity = similarity
        self.recognition_time = recognition_time
        self.message = message

    def to_dict(self) -> dict:
        return {
            "success": self.success,
            "patient_id": self.patient_id,
            "name": self.patient_name,
            "confidence": round(self.confidence, 4),
            "similarity": round(self.similarity, 4),
            "recognition_time": round(self.recognition_time, 3),
            "message": self.message,
        }

    def __repr__(self) -> str:
        return (f"<RecognitionResult(success={self.success}, "
                f"patient_id={self.patient_id}, confidence={self.confidence:.3f})>")


def _numpy_to_base64(image: np.ndarray) -> str:
    pil_image = Image.fromarray(image.astype("uint8"))
    buf = io.BytesIO()
    pil_image.save(buf, format="JPEG")
    payload = base64.b64encode(buf.getvalue()).decode("ascii")
    return "data:image/jpeg;base64," + payload


class RecognitionService:
    def __init__(self):
        self.face_service = FaceService()
        self.repository = PatientFaceRepository()
        self.threshold = MATCH_THRESHOLD

    def recognize_from_base64(self, base64_string: str) -> RecognitionResult:
        start_time = time.time()

        result = hf_get_embedding(base64_string)
        if not isinstance(result, dict) or not result.get("success"):
            msg = (result.get("message") if isinstance(result, dict) else None) or "No face detected. Please try again."
            return RecognitionResult(
                success=False,
                message=msg,
                recognition_time=time.time() - start_time,
            )

        embedding = result.get("embedding")
        if embedding is None:
            return RecognitionResult(
                success=False,
                message="Failed to generate face embedding",
                recognition_time=time.time() - start_time,
            )

        return self._match_embedding(np.asarray(embedding, dtype=np.float32), start_time)

    def recognize_from_image(self, image: np.ndarray) -> RecognitionResult:
        start_time = time.time()
        try:
            base64_string = _numpy_to_base64(image)
        except Exception as e:
            return RecognitionResult(
                success=False,
                message=f"Invalid image: {e}",
                recognition_time=time.time() - start_time,
            )
        return self.recognize_from_base64(base64_string)

    def recognize_embedding(self, embedding) -> RecognitionResult:
        start_time = time.time()
        emb = np.asarray(embedding, dtype=np.float32) if embedding is not None else None
        return self._match_embedding(emb, start_time)

    def _match_embedding(self, embedding: np.ndarray, start_time: float) -> RecognitionResult:
        patient_faces = self.repository.load_all_patient_faces()

        if not patient_faces:
            return RecognitionResult(
                success=False,
                message="No registered faces found. Please register first.",
                recognition_time=time.time() - start_time,
            )

        best_face = None
        best_score = 0.0
        for pf in patient_faces:
            score = cosine_similarity_live(embedding, pf.embedding)
            if score > best_score:
                best_score = score
                best_face = pf

        if best_face is not None and best_score >= self.threshold:
            confidence = max(0.0, min(1.0, (best_score - self.threshold) / (1.0 - self.threshold))) if self.threshold < 1.0 else best_score
            result = RecognitionResult(
                success=True,
                patient_id=best_face.patient_id,
                patient_name=best_face.name,
                confidence=round(confidence, 4),
                similarity=round(best_score, 4),
                recognition_time=time.time() - start_time,
                message=f"Patient identified: {best_face.name}",
            )
            logger.info("Face recognized: patient %d (%s) | sim=%.3f | time=%.2fs",
                        best_face.patient_id, best_face.name, best_score, result.recognition_time)
            return result

        if best_score > 0.3:
            msg = "Face not recognized with sufficient confidence. Please look directly at the camera and try again."
        else:
            msg = "Unknown patient. Face not recognized. Please register first."

        return RecognitionResult(
            success=False,
            message=msg,
            similarity=best_score,
            recognition_time=time.time() - start_time,
        )

    def get_top_candidates(self, base64_string: str, k: int = 3) -> list:
        result = hf_get_embedding(base64_string)
        if not isinstance(result, dict) or not result.get("success"):
            return []
        embedding = np.asarray(result.get("embedding"), dtype=np.float32)
        patient_faces = self.repository.load_all_patient_faces()
        if not patient_faces:
            return []

        scores = [(pf, cosine_similarity_live(embedding, pf.embedding)) for pf in patient_faces]
        scores.sort(key=lambda x: x[1], reverse=True)
        k_actual = min(k, len(scores))

        candidates = []
        for pf, score in scores[:k_actual]:
            candidates.append({
                "patient_id": pf.patient_id,
                "name": pf.name,
                "similarity": round(float(score), 4),
                "confidence": round(max(0.0, min(1.0, (score - self.threshold) / (1.0 - self.threshold) if self.threshold < 1.0 else score)), 4),
            })
        return candidates

    def get_status(self) -> dict:
        return {
            "available": self.face_service.is_available(),
            "threshold": self.threshold,
            "registered_faces": self.repository.count_registered_faces(),
        }
