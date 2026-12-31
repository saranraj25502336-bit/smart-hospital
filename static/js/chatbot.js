/* ============================================
   MediCare AI Chatbot - shared front-end logic
   Multilingual - Voice input - Voice output (TTS)
   ============================================ */
(function () {
    'use strict';

    /* ---------- Language support ---------- */
    // Option text -> ISO 639-1 code
    var LANGUAGES = {
        'English': 'en',
        'हिन्दी (Hindi)': 'hi',
        'தமிழ் (Tamil)': 'ta',
        'తెలుగు (Telugu)': 'te',
        'বাংলা (Bengali)': 'bn',
        'मराठी (Marathi)': 'mr',
        'ગુજરાતી (Gujarati)': 'gu',
        'اردو (Urdu)': 'ur',
        'ਪੰਜਾਬੀ (Punjabi)': 'pa',
        'മലയാളം (Malayalam)': 'ml',
        'ಕನ್ನಡ (Kannada)': 'kn',
        'Español (Spanish)': 'es',
        'Français (French)': 'fr',
        'Deutsch (German)': 'de',
        'العربية (Arabic)': 'ar',
        'Português (Portuguese)': 'pt',
        'Русский (Russian)': 'ru',
        '中文 (Chinese)': 'zh',
        '日本語 (Japanese)': 'ja',
        '한국어 (Korean)': 'ko'
    };

    var RECOG_REGION = {
        en: 'US', es: 'ES', fr: 'FR', de: 'DE', ar: 'SA',
        pt: 'BR', ru: 'RU', zh: 'CN', ja: 'JP', ko: 'KR', ur: 'PK'
    };

    function langCode() {
        var sel = document.getElementById('chatbotLang');
        return (sel && sel.value && LANGUAGES[sel.value]) ? LANGUAGES[sel.value] : '';
    }

    function languageName() {
        var sel = document.getElementById('chatbotLang');
        return sel && sel.value ? sel.value : '';
    }

    function recogLangCode() {
        var lc = langCode();
        if (!lc) return 'en-US';
        return lc + '-' + (RECOG_REGION[lc] || 'IN');
    }

    /* ---------- State ---------- */
    var isListening = false;
    var recognition = null;
    var recogActive = false;
    var preferServerStt = false;
    var lastRecogError = '';
    var micStream = null;
    var ttsEnabled = true;
    var ttsVoices = [];
    var mediaRecorder = null;
    var audioChunks = [];
    var selectedVoiceURI = '';
    var DEFAULT_RATE = 0.8;
    var speakTimer = null;
    var speakToken = 0;

    /* Shared audio guard so the chat assistant and the voice booking panel
       never talk over each other or play a reply twice. */
    function stopAllHospitalAudio(except) {
        if (speakTimer) {
            clearTimeout(speakTimer);
            speakTimer = null;
        }
        speakToken += 1;
        if (window.speechSynthesis) {
            try { window.speechSynthesis.cancel(); } catch (e) {}
        }
        if (except !== 'booking' && window.VoiceBooking && typeof window.VoiceBooking.stopAudio === 'function') {
            try { window.VoiceBooking.stopAudio(); } catch (e) {}
        }
    }
    window.stopAllHospitalAudio = stopAllHospitalAudio;

    function notify(type, msg) {
        if (typeof window.showToast === 'function') window.showToast(type, msg);
    }

    /* ---------- Open / close ---------- */
    function toggleChatbot() {
        var panel = document.getElementById('chatbotPanel');
        if (!panel) return;
        var isOpen = panel.classList.toggle('open');
        document.body.classList.toggle('chatbot-open', isOpen);
    }

    /* ---------- Safe rendering (escape HTML + light markdown) ---------- */
    function escapeHtml(text) {
        return String(text)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function formatMessage(text) {
        var esc = escapeHtml(text).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
        var lines = esc.split('\n');
        var html = '', inUl = false, inOl = false, i, m;
        for (i = 0; i < lines.length; i++) {
            var line = lines[i];
            if ((m = line.match(/^\s*[-*]\s+(.*)$/))) {
                if (!inUl) { html += '<ul>'; inUl = true; }
                html += '<li>' + m[1] + '</li>';
            } else if ((m = line.match(/^\s*\d+\.\s+(.*)$/))) {
                if (!inOl) { html += '<ol>'; inOl = true; }
                html += '<li>' + m[1] + '</li>';
            } else {
                if (inUl) { html += '</ul>'; inUl = false; }
                if (inOl) { html += '</ol>'; inOl = false; }
                if (line.trim() === '') { html += '<br>'; } else { html += line; }
            }
        }
        if (inUl) html += '</ul>';
        if (inOl) html += '</ol>';
        return html.replace(/`([^`]+)`/g, '<code>$1</code>');
    }

    function addMessage(text, sender, autoSpeak) {
        var container = document.getElementById('chatbotMessages');
        if (!container) return null;
        var wrap = document.createElement('div');
        wrap.className = 'message ' + sender;
        var bubble = document.createElement('div');
        bubble.className = 'message-content';
        bubble.innerHTML = formatMessage(text);
        wrap.appendChild(bubble);
        if (sender === 'bot') {
            var actions = document.createElement('div');
            actions.className = 'message-actions';
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'msg-speak-btn';
            btn.title = 'Play voice';
            btn.setAttribute('aria-label', 'Play voice');
            btn.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path></svg>';
            btn.addEventListener('click', function () { speakText(text); });
            actions.appendChild(btn);
            wrap.appendChild(actions);
        }
        container.appendChild(wrap);
        container.scrollTop = container.scrollHeight;
        if (sender === 'bot' && autoSpeak && ttsEnabled) speakText(text);
        return wrap;
    }

    function showTyping() {
        removeTyping();
        var container = document.getElementById('chatbotMessages');
        if (!container) return;
        var div = document.createElement('div');
        div.className = 'message bot';
        div.id = 'typingIndicator';
        div.innerHTML = '<div class="message-content"><div class="typing-indicator"><span></span><span></span><span></span></div></div>';
        container.appendChild(div);
        container.scrollTop = container.scrollHeight;
    }

    function removeTyping() {
        var t = document.getElementById('typingIndicator');
        if (t) t.remove();
    }

    /* ---------- Send text message (shared with Voice Receptionist) ---------- */
    function sendMessage() {
        var input = document.getElementById('chatbotInput');
        if (!input) return;
        var msg = input.value.trim();
        if (!msg) return;
        input.value = '';
        stopAllHospitalAudio();
        addMessage(msg, 'user', false);
        showTyping();
        fetch('/chatbot', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ message: msg, language: languageName() || null })
        })
        .then(function (r) { return r.json(); })
        .then(function (d) {
            removeTyping();
            addMessage(d.response || d.message || "Sorry, I couldn't process that.", 'bot', true);
        })
        .catch(function () {
            removeTyping();
            addMessage("I'm here to help! Try asking about symptoms, diseases, first aid, or hospital services.", 'bot', true);
        });
    }

    function sendSuggestion(text) {
        var input = document.getElementById('chatbotInput');
        if (input) input.value = text;
        sendMessage();
    }
    /* ---------- Voice OUTPUT (text-to-speech) ---------- */
    function loadVoices() {
        if (window.speechSynthesis) ttsVoices = window.speechSynthesis.getVoices();
    }
    if (window.speechSynthesis) {
        loadVoices();
        window.speechSynthesis.onvoiceschanged = function () {
            loadVoices();
            refreshVoiceOptions();
        };
    }

    /* ---------- Voice + speed controls ---------- */
    function refreshVoiceOptions() {
        var sel = document.getElementById('chatbotVoice');
        if (!sel) return;
        if (!ttsVoices.length) loadVoices();
        var want = langCode();
        var chosen = sel.value || selectedVoiceURI;
        var list = ttsVoices.slice();
        if (want) {
            var matching = list.filter(function (v) {
                return v.lang && v.lang.toLowerCase().split('-')[0] === want;
            });
            if (matching.length) list = matching;
        }
        sel.innerHTML = '';
        var auto = document.createElement('option');
        auto.value = '';
        auto.textContent = 'Auto voice';
        sel.appendChild(auto);
        for (var i = 0; i < list.length; i++) {
            var opt = document.createElement('option');
            opt.value = list[i].voiceURI;
            opt.textContent = list[i].name + ' (' + list[i].lang + ')';
            sel.appendChild(opt);
        }
        for (var j = 1; j < sel.options.length; j++) {
            if (sel.options[j].value === chosen) {
                sel.value = chosen;
                break;
            }
        }
    }

    function rateValue() {
        var sel = document.getElementById('chatbotRate');
        var val = sel ? parseFloat(sel.value) : NaN;
        return (isNaN(val) || val <= 0) ? DEFAULT_RATE : val;
    }

    function saveSpeechPrefs() {
        try {
            var sel = document.getElementById('chatbotVoice');
            if (sel) selectedVoiceURI = sel.value || '';
            localStorage.setItem('chatbotRate', String(rateValue()));
            localStorage.setItem('chatbotVoice', selectedVoiceURI);
        } catch (e) {}
    }

    function restoreSpeechPrefs() {
        try {
            var rate = localStorage.getItem('chatbotRate');
            var rs = document.getElementById('chatbotRate');
            if (rate && rs) rs.value = rate;
            selectedVoiceURI = localStorage.getItem('chatbotVoice') || '';
        } catch (e) {}
    }

    function detectScriptLang(text) {
        if (/[\u0900-\u097F]/.test(text)) return 'hi';
        if (/[\u0B80-\u0BFF]/.test(text)) return 'ta';
        if (/[\u0C00-\u0C7F]/.test(text)) return 'te';
        if (/[\u0980-\u09FF]/.test(text)) return 'bn';
        if (/[\u0A00-\u0A7F]/.test(text)) return 'pa';
        if (/[\u0D00-\u0D7F]/.test(text)) return 'ml';
        if (/[\u0C80-\u0CFF]/.test(text)) return 'kn';
        if (/[\u0600-\u06FF]/.test(text)) return 'ar';
        if (/[\u4E00-\u9FFF]/.test(text)) return 'zh';
        if (/[\u3040-\u30FF]/.test(text)) return 'ja';
        if (/[\uAC00-\uD7AF]/.test(text)) return 'ko';
        if (/[\u0400-\u04FF]/.test(text)) return 'ru';
        return 'en';
    }

    function pickVoice(text) {
        if (!ttsVoices.length) loadVoices();
        var sel = document.getElementById('chatbotVoice');
        var wanted = sel ? sel.value : selectedVoiceURI;
        if (wanted) {
            for (var i = 0; i < ttsVoices.length; i++) {
                if (ttsVoices[i].voiceURI === wanted) return ttsVoices[i];
            }
        }
        var target = langCode() || detectScriptLang(text);
        var exact = ttsVoices.filter(function (v) {
            return v.lang && v.lang.toLowerCase().indexOf(target) === 0;
        });
        if (exact.length) return exact[0];
        var partial = ttsVoices.filter(function (v) {
            return v.lang && v.lang.toLowerCase().split('-')[0] === target;
        });
        if (partial.length) return partial[0];
        return null;
    }

    function speakText(text) {
        if (!window.speechSynthesis) return;
        if (!text || !text.trim()) return;
        // Stop any previous speech across all voice controllers so nothing plays twice
        stopAllHospitalAudio('chatbot');
        var clean = String(text).replace(/[#*`>]/g, ' ').replace(/\s+/g, ' ').trim();
        if (!clean) return;
        var myToken = speakToken;
        var utter = new SpeechSynthesisUtterance(clean);
        var voice = pickVoice(clean);
        if (voice) utter.voice = voice;
        var spoken = langCode() || detectScriptLang(clean);
        utter.lang = (voice && voice.lang) || (spoken + '-IN');
        utter.rate = rateValue();
        utter.pitch = 1.0;
        utter.volume = 1.0;
        speakTimer = setTimeout(function () {
            speakTimer = null;
            if (myToken !== speakToken) return;
            try { window.speechSynthesis.speak(utter); } catch (e) {}
        }, 60);
    }

    function stopSpeaking() {
        stopAllHospitalAudio('chatbot');
    }

    function toggleTTS() {
        ttsEnabled = !ttsEnabled;
        var btn = document.getElementById('ttsToggleBtn');
        if (btn) {
            btn.classList.toggle('active', ttsEnabled);
            btn.title = ttsEnabled ? 'Voice replies ON (click to mute)' : 'Voice replies OFF (click to enable)';
        }
        if (!ttsEnabled) stopSpeaking();
    }

    function onLangChange() {
        if (recognition) {
            try { recognition.lang = recogLangCode(); } catch (e) {}
        }
        refreshVoiceOptions();
    }

    /* ---------- Voice INPUT (speech-to-text) ---------- */
    function initSpeechRecognition() {
        var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SR) return; // MediaRecorder + server-side Whisper fallback is used instead
        recognition = new SR();
        recognition.continuous = false;
        recognition.interimResults = true;
        recognition.maxAlternatives = 1;
        recognition.lang = recogLangCode();

        recognition.onstart = function () {
            recogActive = true;
            isListening = true;
            markMic(true);
        };

        recognition.onresult = function (event) {
            var interim = '';
            var finalText = '';
            var hasFinal = false;
            var start = event.resultIndex || 0;
            for (var i = start; i < event.results.length; i++) {
                var result = event.results[i];
                var piece = (result[0] && result[0].transcript) || '';
                if (result.isFinal) {
                    finalText += piece;
                    hasFinal = true;
                } else {
                    interim += piece;
                }
            }
            var input = document.getElementById('chatbotInput');
            var shown = (finalText + interim).trim();
            if (input && shown) input.value = shown;
            if (hasFinal && finalText.trim()) {
                if (input) input.value = finalText.trim();
                isListening = false;
                recogActive = false;
                markMic(false);
                try { recognition.stop(); } catch (e) {}
                sendMessage();
            }
        };

        recognition.onerror = function (event) {
            var code = (event && event.error) || 'error';
            if (code === 'aborted') return;
            lastRecogError = code;
            console.error('Speech error:', code);
            isListening = false;
            recogActive = false;
            markMic(false);
            if (code === 'network' || code === 'service-not-allowed' || code === 'language-not-supported') {
                // Browser speech needs internet. Switch to server-side Whisper instead.
                preferServerStt = true;
                notify('info', 'Using server voice recognition.');
                setTimeout(function () {
                    if (!isListening) startFallbackRecording();
                }, 120);
                return;
            }
            if (code === 'not-allowed') {
                notify('error', 'Microphone access denied. Please allow microphone permissions.');
            } else if (code === 'audio-capture') {
                notify('error', 'No microphone found. Connect a microphone and try again.');
            } else if (code === 'no-speech') {
                notify('info', 'No speech detected. Please tap the mic and speak again.');
            } else {
                notify('error', 'Voice input failed. Please tap the mic and try again.');
            }
        };

        recognition.onend = function () {
            recogActive = false;
            if (!isListening) return;
            isListening = false;
            markMic(false);
            var input = document.getElementById('chatbotInput');
            var text = input ? input.value.trim() : '';
            if (text) {
                sendMessage();
            } else if (!lastRecogError) {
                notify('info', 'No speech detected. Please tap the mic and speak again.');
            }
            lastRecogError = '';
        };
    }

    function toggleMic() {
        if (isListening) {
            if (recognition && recogActive) {
                var input = document.getElementById('chatbotInput');
                var text = input ? input.value.trim() : '';
                recogActive = false;
                isListening = false;
                lastRecogError = '';
                markMic(false);
                try { recognition.stop(); } catch (e) {}
                if (text) sendMessage();
                else notify('info', 'No speech detected. Please tap the mic and speak again.');
                return;
            }
            stopListening();
            return;
        }
        startListening();
    }

    function startListening() {
        stopAllHospitalAudio('chatbot');
        if (!recognition && !(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder)) {
            notify('error', 'Voice input is not supported in this browser. Please type your message.');
            return;
        }
        if (recognition && !preferServerStt) {
            try {
                recognition.lang = recogLangCode();
                lastRecogError = '';
                recognition.start();
                isListening = true;
                markMic(true);
                return;
            } catch (e) {
                console.error('Speech start error:', e);
            }
        }
        startFallbackRecording();
    }

    function releaseMicStream() {
        if (micStream) {
            try { micStream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
            micStream = null;
        }
    }

    function startFallbackRecording() {
        if (isListening) return;
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) {
            notify('error', 'Voice input is not supported in this browser. Please type your message.');
            return;
        }
        navigator.mediaDevices.getUserMedia({
            audio: {
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true,
                channelCount: 1
            }
        })
            .then(function (stream) {
                if (mediaRecorder && mediaRecorder.state !== 'inactive') {
                    stream.getTracks().forEach(function (t) { t.stop(); });
                    return;
                }
                micStream = stream;
                var mime = '';
                try {
                    if (window.MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) {
                        mime = 'audio/webm;codecs=opus';
                    }
                } catch (e) {}
                audioChunks = [];
                mediaRecorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
                mediaRecorder.ondataavailable = function (e) {
                    if (e.data && e.data.size > 0) audioChunks.push(e.data);
                };
                mediaRecorder.onerror = function () {
                    releaseMicStream();
                    mediaRecorder = null;
                    isListening = false;
                    markMic(false);
                    notify('error', 'Recording failed. Please tap the mic and try again.');
                };
                mediaRecorder.onstop = function () {
                    var rec = mediaRecorder;
                    var outMime = ((rec && rec.mimeType) || mime || 'audio/webm').split(';')[0];
                    var blob = new Blob(audioChunks, { type: outMime });
                    audioChunks = [];
                    mediaRecorder = null;
                    releaseMicStream();
                    isListening = false;
                    markMic(false);
                    if (blob.size < 256) {
                        notify('info', 'No audio recorded. Please tap the mic and try again.');
                        return;
                    }
                    var reader = new FileReader();
                    reader.onloadend = function () {
                        var b64 = String(reader.result || '').split(',')[1] || '';
                        if (b64) sendVoiceMessage(b64, outMime);
                        else notify('error', 'Could not read the recording. Please try again.');
                    };
                    reader.readAsDataURL(blob);
                };
                mediaRecorder.start();
                isListening = true;
                markMic(true);
            })
            .catch(function (err) {
                releaseMicStream();
                isListening = false;
                markMic(false);
                var name = (err && err.name) || '';
                if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
                    notify('error', 'Microphone access denied. Please allow microphone permissions.');
                } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
                    notify('error', 'No microphone found. Connect a microphone and try again.');
                } else if (name === 'NotReadableError' || name === 'TrackStartError') {
                    notify('error', 'The microphone is busy in another app. Close it and try again.');
                } else {
                    notify('error', 'The microphone could not start. Please type your message.');
                }
            });
    }

    function sendVoiceMessage(b64, mime) {
        showTyping();
        fetch('/chatbot/voice', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ audio: b64, mime_type: mime, language: languageName() || null })
        })
        .then(function (r) { return r.json(); })
        .then(function (d) {
            removeTyping();
            if (d && d.success === false) {
                addMessage((d && d.message) || "Sorry, I could not understand the audio. Please try again.", 'bot', false);
                return;
            }
            if (d && d.transcript) addMessage(d.transcript, 'user', false);
            addMessage((d && (d.response || d.message)) || "Sorry, I couldn't process that.", 'bot', true);
        })
        .catch(function () {
            removeTyping();
            addMessage("Sorry, I couldn't hear that clearly. Please try again.", 'bot', true);
        });
    }

    function stopListening() {
        isListening = false;
        markMic(false);
        if (recognition && recogActive) {
            recogActive = false;
            try { recognition.stop(); } catch (e) {}
        }
        if (mediaRecorder && mediaRecorder.state !== 'inactive') {
            try { mediaRecorder.stop(); } catch (e) {}
        }
    }

    function markMic(listening) {
        var btn = document.getElementById('micBtn');
        if (!btn) return;
        var input = document.getElementById('chatbotInput');
        if (listening) {
            btn.classList.add('listening');
            btn.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"></path><path d="M19 10v2a7 7 0 0 1-14 0v-2"></path><line x1="12" x2="12" y1="19" y2="22"></line></svg>';
            if (input) input.placeholder = 'Listening...';
        } else {
            btn.classList.remove('listening');
            btn.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"></path><path d="M19 10v2a7 7 0 0 1-14 0v-2"></path><line x1="12" x2="12" y1="19" y2="22"></line></svg>';
            if (input) input.placeholder = 'Type your message...';
        }
    }

    /* ---------- Init ---------- */
    function init() {
        initSpeechRecognition();
        var ttsBtn = document.getElementById('ttsToggleBtn');
        if (ttsBtn) ttsBtn.classList.toggle('active', ttsEnabled);
        restoreSpeechPrefs();
        refreshVoiceOptions();
        var voiceSel = document.getElementById('chatbotVoice');
        if (voiceSel) voiceSel.addEventListener('change', saveSpeechPrefs);
        var rateSel = document.getElementById('chatbotRate');
        if (rateSel) rateSel.addEventListener('change', saveSpeechPrefs);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', function () { setTimeout(init, 300); });
    } else {
        setTimeout(init, 300);
    }

    /* ---------- Expose globals used by inline HTML handlers ---------- */
    window.toggleChatbot = toggleChatbot;
    window.sendMessage = sendMessage;
    window.sendSuggestion = sendSuggestion;
    window.toggleMic = toggleMic;
    window.toggleTTS = toggleTTS;
    window.onLangChange = onLangChange;
    window.speakText = speakText;
    window.addChatbotMessage = addMessage;
    window.showChatbotTyping = showTyping;
    window.removeChatbotTyping = removeTyping;
})();
