"""Tests for face recognition service."""
import pytest
import numpy as np
from unittest.mock import MagicMock, patch


class TestEmbeddingService:
    """Test OpenCV embedding extraction."""

    def test_singleton_pattern(self):
        """Test EmbeddingService is singleton."""
        from embedding_service import EmbeddingService
        service1 = EmbeddingService()
        service2 = EmbeddingService()
        assert service1 is service2

    def test_validate_embedding_valid(self):
        """Test embedding validation for valid 128-dim vector."""
        from embedding_service import EmbeddingService
        service = EmbeddingService()
        embedding = np.random.rand(128).astype(np.float32)
        embedding = embedding / np.linalg.norm(embedding)

        assert service.validate_embedding(embedding) is True

    def test_validate_embedding_wrong_dim(self):
        """Test embedding validation fails for wrong dimension."""
        from embedding_service import EmbeddingService
        service = EmbeddingService()
        embedding = np.random.rand(256).astype(np.float32)

        assert service.validate_embedding(embedding) is False

    def test_get_embedding_dim(self):
        """Embedding dimension is 128 for SFace."""
        from embedding_service import EmbeddingService
        service = EmbeddingService()
        assert service.get_embedding_dim() == 128

