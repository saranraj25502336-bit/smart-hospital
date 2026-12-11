# ============================================
# EMBEDDING SERVICE MODULE (REMOTE)
# Face recognition now runs on the Hugging Face
# Space saran35/face-api. This module keeps a
# small compatibility shim so existing imports
# and tests continue to work without the heavy
# insightface / onnxruntime / opencv stack.
# ============================================

import logging
import threading
from typing import List, Optional

import numpy as np

logger = logging.getLogger(__name__)

EMBEDDING_DIM = 512


class EmbeddingService:
    """Compatibility shim for the (now remote) embedding service."""

    _instance = None
    _lock = threading.Lock()

    def __new__(cls):
        with cls._lock:
            if cls._instance is None:
                cls._instance = super().__new__(cls)
                cls._instance._initialized = True
            return cls._instance

    @property
    def is_available(self) -> bool:
        return False

    def validate_embedding(self, embedding) -> bool:
        if embedding is None:
            return False
        try:
            emb = np.asarray(embedding, dtype=np.float32)
            if emb.ndim != 1:
                return False
            if emb.size != EMBEDDING_DIM:
                return False
            if not np.all(np.isfinite(emb)):
                return False
            return True
        except Exception:
            return False

    def get_embedding_dim(self) -> int:
        return EMBEDDING_DIM

    def get_embedding(self, image) -> Optional[np.ndarray]:
        return None

    def get_embedding_from_base64(self, base64_string: str) -> Optional[np.ndarray]:
        return None

    def detect_faces(self, image) -> List[dict]:
        return []


_embedding_service = None


def get_embedding_service() -> EmbeddingService:
    global _embedding_service
    if _embedding_service is None:
        _embedding_service = EmbeddingService()
    return _embedding_service
