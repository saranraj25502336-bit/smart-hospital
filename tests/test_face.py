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


class TestRecognitionService:
    """Test face recognition with ensemble matching."""

    def test_cosine_similarity(self):
        """Test cosine similarity calculation."""
        from recognition_service import RecognitionService
        service = RecognitionService()
        a = np.array([1.0, 0.0, 0.0])
        b = np.array([1.0, 0.0, 0.0])
        sim = service._cosine_similarity(a, b)
        assert sim == 1.0

    def test_cosine_similarity_orthogonal(self):
        """Test cosine similarity for orthogonal vectors."""
        from recognition_service import RecognitionService
        service = RecognitionService()
        a = np.array([1.0, 0.0, 0.0])
        b = np.array([0.0, 1.0, 0.0])
        sim = service._cosine_similarity(a, b)
        assert sim == 0.0


class TestPatientFaceRepository:
    """Test face embedding storage."""

    @patch('patient_face_repository.Database')
    def test_save_embedding(self, mock_db):
        """Test saving face embedding."""
        from patient_face_repository import PatientFaceRepository
        mock_db.return_value.execute_query.return_value = 1

        repo = PatientFaceRepository()
        result = repo.save_embedding(1, np.ones(128) * 0.1)

        assert result is True
        mock_db.return_value.execute_query.assert_called()
