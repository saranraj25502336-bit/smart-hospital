# ============================================
# EMBEDDING SERVICE MODULE
# Lightweight face detection (YuNet) and
# recognition (SFace) using OpenCV only.
# No heavy AI packages are required, so this
# runs on Render's free tier.
# ============================================

import logging
import os
from typing import List, Optional

import cv2
import numpy as np

from config import Config
from face_utils import ensure_rgb

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------
EMBEDDING_DIM = 128
MAX_FACES_PER_IMAGE = 5

MODEL_DIR = os.path.join(Config.BASE_DIR, 'static', 'models', 'face')
YUNET_MODEL = os.path.join(MODEL_DIR, 'face_detection_yunet_2023mar.onnx')
SFACE_MODEL = os.path.join(MODEL_DIR, 'face_recognition_sface_2021dec_int8.onnx')

SCORE_THRESHOLD = max(0.5, float(Config.FACE_MIN_DETECTION_CONFIDENCE))
NMS_THRESHOLD = 0.3
TOP_K = 5000


class EmbeddingService:
    """Face detection and embedding generation using OpenCV models."""

    _instance = None

    def __new__(cls):
        if cls._instance is None:
            cls._instance = super().__new__(cls)
            cls._instance._initialized = False
            cls._instance._detector = None
            cls._instance._recognizer = None
        return cls._instance

    # =======================================================================
    # Initialization
    # =======================================================================

    def _initialize(self) -> bool:
        if self._initialized:
            return self._recognizer is not None

        try:
            if not (os.path.isfile(YUNET_MODEL) and os.path.isfile(SFACE_MODEL)):
                logger.error('Face model files are missing in %s', MODEL_DIR)
                self._initialized = True
                return False

            self._detector = cv2.FaceDetectorYN.create(
                YUNET_MODEL, '', (320, 320), SCORE_THRESHOLD, NMS_THRESHOLD, TOP_K
            )
            self._recognizer = cv2.FaceRecognizerSF.create(SFACE_MODEL, '')

            self._initialized = True
            logger.info('OpenCV face models loaded successfully')
            return True

        except Exception as e:
            logger.error('Face model initialization failed: %s', e)
            self._initialized = True
            self._detector = None
            self._recognizer = None
            return False

    @property
    def is_available(self) -> bool:
        if not self._initialized:
            self._initialize()
        return self._recognizer is not None

    # =======================================================================
    # Face detection
    # =======================================================================

    def detect_faces(self, image: np.ndarray) -> List[dict]:
        if not self.is_available:
            logger.warning('Face models not available')
            return []

        rgb = ensure_rgb(image)
        if rgb is None:
            return []

        try:
            bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)
            h, w = bgr.shape[:2]
            self._detector.setInputSize((w, h))
            _, faces = self._detector.detect(bgr)

            if faces is None:
                return []

            results = []
            for face in faces:
                x, y, fw, fh = [int(v) for v in face[:4]]
                x = max(0, x)
                y = max(0, y)
                fw = min(fw, w - x)
                fh = min(fh, h - y)
                if fw <= 0 or fh <= 0:
                    continue

                score = float(face[14])
                try:
                    aligned = self._recognizer.alignCrop(bgr, face)
                except Exception:
                    aligned = bgr[y:y + fh, x:x + fw]

                feature = self._recognizer.feature(aligned)
                emb = np.asarray(feature).flatten().astype(np.float32)
                norm = np.linalg.norm(emb)
                if norm > 0:
                    emb = emb / norm

                crop_rgb = cv2.cvtColor(aligned, cv2.COLOR_BGR2RGB)
                area = fw * fh
                quality_score = score * (area ** 0.5)

                results.append({
                    'bbox': [x, y, x + fw, y + fh],
                    'confidence': score,
                    'embedding': emb,
                    'face_crop': crop_rgb,
                    'quality_score': quality_score,
                })

                if len(results) >= MAX_FACES_PER_IMAGE:
                    break

            return results

        except Exception as e:
            logger.warning('Face detection error: %s', e)
            return []

    # =======================================================================
    # Embedding generation
    # =======================================================================

    def get_embedding(self, image: np.ndarray) -> Optional[np.ndarray]:
        faces = self.detect_faces(image)
        if not faces:
            return None

        best_face = max(faces, key=lambda f: f.get('quality_score', f['confidence']))
        if best_face.get('embedding') is None:
            return None
        return best_face['embedding']

    def get_embedding_from_base64(self, base64_string: str) -> Optional[np.ndarray]:
        from face_utils import decode_base64_image
        image = decode_base64_image(base64_string)
        if image is None:
            return None
        return self.get_embedding(image)

    def get_embeddings_from_image(self, image: np.ndarray) -> List[np.ndarray]:
        faces = self.detect_faces(image)
        return [f['embedding'] for f in faces if f.get('embedding') is not None]

    def align_face(self, image: np.ndarray) -> Optional[np.ndarray]:
        faces = self.detect_faces(image)
        if not faces:
            return None
        best_face = max(faces, key=lambda f: f.get('quality_score', f['confidence']))
        return best_face.get('face_crop')

    # =======================================================================
    # Utility
    # =======================================================================

    def get_embedding_dim(self) -> int:
        return EMBEDDING_DIM

    def validate_embedding(self, embedding: np.ndarray) -> bool:
        if embedding is None:
            return False
        try:
            emb = np.asarray(embedding, dtype=np.float32)
            if emb.ndim != 1:
                return False
            if emb.size != EMBEDDING_DIM:
                logger.warning('Embedding has wrong dimension: %d (expected %d)',
                               emb.size, EMBEDDING_DIM)
                return False
            if not np.all(np.isfinite(emb)):
                logger.warning('Embedding contains non-finite values')
                return False
            return True
        except Exception as e:
            logger.warning('Embedding validation error: %s', e)
            return False


# ---------------------------------------------------------------------------
# Singleton instance
# ---------------------------------------------------------------------------
_embedding_service = None


def get_embedding_service() -> EmbeddingService:
    global _embedding_service
    if _embedding_service is None:
        _embedding_service = EmbeddingService()
    return _embedding_service
