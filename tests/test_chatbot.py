"""Tests for the medical chatbot (mocked HTTP, no real API calls)."""
from unittest.mock import patch


class TestMedicalChatbot:
    def test_chatbot_initialization_loads_training(self):
        with patch('chatbot.get_all_training_data', return_value=[]) as loader:
            from chatbot import MedicalChatbot
            bot = MedicalChatbot()
        assert bot.training_data == []
        loader.assert_called_once()

    def test_emergency_keyword_gets_emergency_reply(self):
        with patch('chatbot.get_all_training_data', return_value=[]):
            from chatbot import MedicalChatbot
            bot = MedicalChatbot()
            bot.groq_api_key = ''
            bot.api_key = ''
            reply = bot.get_response('I have chest pain and cannot breathe', 'en')
        assert '108' in reply or '911' in reply

    def test_no_api_key_returns_text_reply(self):
        with patch('chatbot.get_all_training_data', return_value=[]):
            from chatbot import MedicalChatbot
            bot = MedicalChatbot()
            bot.groq_api_key = ''
            bot.api_key = ''
            for text, lang in (('What are your hours?', 'en'),
                               ('உங்கள் நேரம் என்ன?', 'ta'),
                               ('Completely unknown question', 'en'),
                               ('Hello', 'hi'), ('Hello', 'te')):
                reply = bot.get_response(text, lang)
                assert isinstance(reply, str) and len(reply) > 0

    def test_selfcare_suggestions_return_list(self):
        with patch('chatbot.get_all_training_data', return_value=[]):
            from chatbot import MedicalChatbot
            bot = MedicalChatbot()
            bot.groq_api_key = ''
            suggestions = bot.get_selfcare_suggestions('headache and fever')
        assert isinstance(suggestions, list) and len(suggestions) > 0

    def test_groq_response_used_when_configured(self):
        with patch('chatbot.get_all_training_data', return_value=[]):
            from chatbot import MedicalChatbot
            bot = MedicalChatbot()
        bot.groq_api_key = 'test-key'
        with patch.object(bot, '_get_groq_response', return_value='AI response') as call:
            reply = bot.get_response('Tell me about fever', 'en')
        assert reply == 'AI response'
        call.assert_called_once()

    def test_transcribe_without_key_returns_none(self):
        with patch('chatbot.get_all_training_data', return_value=[]):
            from chatbot import MedicalChatbot
            bot = MedicalChatbot()
        bot.groq_api_key = ''
        assert bot.transcribe_audio(b'fake audio bytes', 'audio/webm') is None
