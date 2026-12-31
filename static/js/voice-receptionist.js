/* ============================================================================
   MediCare AI — ChatGPT-Style Start Voice Controller
   Integrated directly inside the existing patient chatbot widget.

   ONE CHATBOT + ONE AI ENGINE + ONE CONVERSATION + TEXT & VOICE MODES.
   Turn-based voice interaction (no false full-duplex claim).
   Centralized states:
     IDLE | CONNECTING | LISTENING | PROCESSING | SPEAKING | INTERRUPTED | ERROR | ENDED
   ============================================================================ */
(function () {
    'use strict';

    var STATES = {
        IDLE: 'IDLE',
        CONNECTING: 'CONNECTING',
        LISTENING: 'LISTENING',
        PROCESSING: 'PROCESSING',
        SPEAKING: 'SPEAKING',
        INTERRUPTED: 'INTERRUPTED',
        ERROR: 'ERROR',
        ENDED: 'ENDED'
    };

    var state = {
        voiceState: STATES.IDLE,
        active: false,
        muted: false,
        micPaused: false,
        showTranscript: true,
        language: '',          // '' = auto, 'ta' = Tamil, 'en' = Indian English
        recognition: null,
        activeAudio: null,
        mediaStream: null,
        restartTimer: null,
        privacyShown: false,
        tamilVoiceWarned: false,
        csrfToken: '',
        voices: [],
        sending: false,
        turnId: 0,
        chunkTimer: null,
        silenceTimer: null,
        speechFinalized: false,
        mediaRecorder: null,
        audioChunks: [],
        preferServerStt: false
    };

    /* ---------- Helpers ---------- */
    function getEl(id) { return document.getElementById(id); }

    function getCsrfToken() {
        if (state.csrfToken) return state.csrfToken;
        var meta = document.querySelector('meta[name="csrf-token"]');
        if (meta && meta.content) return meta.content;
        if (window.SELF_CSRF) return window.SELF_CSRF;
        if (window.CSRF_TOKEN) return window.CSRF_TOKEN;
        return '';
    }

    function selectedLangCode() {
        var sel = getEl('chatbotLang');
        var val = sel ? String(sel.value || '').toLowerCase() : '';
        if (val.indexOf('tamil') !== -1 || val.indexOf('தமிழ்') !== -1 || val === 'ta') return 'ta';
        if (val.indexOf('english') !== -1 || val === 'en') return 'en';
        return state.language || '';
    }

    function speechLocale(code) {
        if (code === 'ta') return 'ta-IN';
        if (code === 'en') return 'en-IN';
        // Default to Indian English if Auto, or Tamil if user previously spoke Tamil
        return state.language === 'ta' ? 'ta-IN' : 'en-IN';
    }

    function detectScript(text) {
        return /[\u0B80-\u0BFF]/.test(String(text || '')) ? 'ta' : 'en';
    }

    function hasSpeechRecognition() {
        return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
    }

    function toast(type, msg) {
        if (typeof window.showToast === 'function') {
            window.showToast(type, msg);
        }
    }

    /* Inline SVGs so voice controls render crisply on both FontAwesome and Lucide pages */
    var VR_ICONS = {
        mic: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"></path><path d="M19 10v2a7 7 0 0 1-14 0v-2"></path><line x1="12" x2="12" y1="19" y2="22"></line></svg>',
        micOff: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="2" x2="22" y1="2" y2="22"></line><path d="M18.89 13.23A7.12 7.12 0 0 0 19 12v-2"></path><path d="M5 10v2a7 7 0 0 0 12 5"></path><path d="M15 9.34V5a3 3 0 0 0-5.68-1.33"></path><path d="M9 9v3a3 3 0 0 0 5.12 2.12"></path><line x1="12" x2="12" y1="19" y2="22"></line></svg>',
        volOn: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path></svg>',
        volOff: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"></polygon><line x1="22" x2="16" y1="9" y2="15"></line><line x1="16" x2="22" y1="9" y2="15"></line></svg>',
        cc: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="20" height="14" x="2" y="5" rx="2"></rect><path d="M7 15h4M15 15h2M7 11h2M13 11h4"></path></svg>',
        phoneOff: '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-3.33-2.67m-2.67-3.34a19.79 19.79 0 0 1-3.07-8.63A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91"></path><line x1="22" x2="2" y1="2" y2="22"></line></svg>',
        alert: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"></path><line x1="12" x2="12" y1="9" y2="13"></line><line x1="12" x2="12.01" y1="17" y2="17"></line></svg>',
        spinner: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-6.219-8.56"></path></svg>'
    };

    /* ---------- Inject inline Voice Mode bar inside existing #chatbotPanel ---------- */
    function ensureVoiceBar() {
        var existing = getEl('vrVoiceBar');
        if (existing) return existing;
        var panel = getEl('chatbotPanel');
        if (!panel) return null;

        var bar = document.createElement('div');
        bar.id = 'vrVoiceBar';
        bar.className = 'vr-voice-bar';
        bar.setAttribute('data-state', STATES.IDLE);
        bar.setAttribute('role', 'region');
        bar.setAttribute('aria-label', 'Voice receptionist controls');

        bar.innerHTML =
            '<div class="vr-voice-top">' +
                '<div class="vr-status-group">' +
                    '<button type="button" class="vr-orb" id="vrOrbBtn" title="Tap to interrupt / speak" aria-label="Voice status orb">' +
                        '<span id="vrOrbIcon" style="display:inline-flex;align-items:center;justify-content:center;">' + VR_ICONS.mic + '</span>' +
                    '</button>' +
                    '<div class="vr-status-text">' +
                        '<span class="vr-status-label" id="vrStatusLabel">Ready</span>' +
                        '<span class="vr-status-sub" id="vrStatusSub">Start Voice inside this chat</span>' +
                    '</div>' +
                    '<div class="vr-wave" aria-hidden="true"><span></span><span></span><span></span><span></span></div>' +
                '</div>' +
                '<div class="vr-controls">' +
                    '<button type="button" class="vr-ctrl-btn" id="vrMicToggleBtn" title="Pause / Resume mic" aria-label="Pause or resume microphone">' + VR_ICONS.mic + '</button>' +
                    '<button type="button" class="vr-ctrl-btn" id="vrMuteBtn" title="Mute / Unmute voice reply" aria-label="Mute or unmute voice reply">' + VR_ICONS.volOn + '</button>' +
                    '<button type="button" class="vr-ctrl-btn" id="vrTranscriptBtn" title="Show / Hide live transcript" aria-label="Toggle live transcript">' + VR_ICONS.cc + '</button>' +
                    '<button type="button" class="vr-ctrl-btn vr-end-btn" id="vrEndBtn" title="End Voice" aria-label="End voice mode">' + VR_ICONS.phoneOff + ' End</button>' +
                '</div>' +
            '</div>' +
            '<div class="vr-transcript" id="vrTranscript" aria-live="polite"></div>' +
            '<div class="vr-privacy-note" id="vrPrivacyNote" style="display:none;"></div>';

        var inputEl = panel.querySelector('.chatbot-input');
        if (inputEl && inputEl.parentNode === panel) {
            panel.insertBefore(bar, inputEl);
        } else {
            panel.appendChild(bar);
        }

        getEl('vrOrbBtn').addEventListener('click', handleOrbClick);
        getEl('vrMicToggleBtn').addEventListener('click', toggleMicPause);
        getEl('vrMuteBtn').addEventListener('click', toggleMute);
        getEl('vrTranscriptBtn').addEventListener('click', toggleTranscript);
        getEl('vrEndBtn').addEventListener('click', endVoiceMode);
        return bar;
    }

    function setVoiceState(newState, subtitle) {
        state.voiceState = newState;
        var bar = ensureVoiceBar();
        if (!bar) return;
        bar.setAttribute('data-state', newState);
        bar.classList.toggle('is-active', state.active);

        var labelEl = getEl('vrStatusLabel');
        var subEl = getEl('vrStatusSub');
        var orbIcon = getEl('vrOrbIcon');
        var micBtn = getEl('micBtn');

        var map = {
            IDLE: ['Ready', 'Press mic to speak', VR_ICONS.mic],
            CONNECTING: ['Connecting...', 'Initializing voice receptionist', VR_ICONS.spinner],
            LISTENING: ['Listening...', 'Speak naturally in Tamil or English', VR_ICONS.mic],
            PROCESSING: ['Thinking...', 'Checking hospital details', VR_ICONS.spinner],
            SPEAKING: ['Speaking...', 'Tap orb to interrupt', VR_ICONS.volOn],
            INTERRUPTED: ['Interrupted', 'Listening to you now', VR_ICONS.mic],
            ERROR: ['Voice issue', 'You can keep typing below', VR_ICONS.alert],
            ENDED: ['Voice ended', 'Conversation saved in chat', VR_ICONS.micOff]
        };
        var info = map[newState] || map.IDLE;
        if (labelEl) labelEl.textContent = info[0];
        if (subEl) subEl.textContent = subtitle || info[1];
        if (orbIcon) orbIcon.innerHTML = info[2];

        if (micBtn) {
            micBtn.classList.toggle('vr-active', state.active && !state.micPaused);
            micBtn.classList.toggle('listening', newState === STATES.LISTENING);
            micBtn.setAttribute('title', state.active ? 'Voice active (click to pause/end)' : 'Start Voice');
            micBtn.setAttribute('aria-label', state.active ? 'Voice mode active' : 'Start Voice');
        }
    }

    function setTranscriptText(text) {
        var el = getEl('vrTranscript');
        if (!el) return;
        el.textContent = text || '';
        el.classList.toggle('is-hidden', !state.showTranscript || !text);
    }

    /* ---------- Female Voice Selection (Tamil + Indian English) ---------- */
    function loadVoices() {
        if (window.speechSynthesis && typeof window.speechSynthesis.getVoices === 'function') {
            state.voices = window.speechSynthesis.getVoices() || [];
        }
    }

    if (window.speechSynthesis) {
        loadVoices();
        window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
    }

    var FEMALE_HINTS = [
        'female', 'woman', 'priya', 'pallavi', 'valluvar', 'heera', 'neerja',
        'swara', 'kavya', 'divya', 'aditi', 'raveena', 'veena', 'kalpana',
        'lekha', 'samantha', 'zira', 'susan', 'aria', 'jenny', 'sonia',
        'libby', 'google हिन्दी', 'google uk english female', 'microsoft neerja',
        'microsoft pallavi', 'microsoft heera'
    ];

    function isLikelyFemale(voice) {
        var name = String(voice.name || '').toLowerCase();
        return FEMALE_HINTS.some(function (hint) { return name.indexOf(hint) !== -1; });
    }

    function selectPreferredFemaleVoice(langCode) {
        if (!state.voices.length) loadVoices();
        var target = langCode === 'ta' ? 'ta' : 'en';
        var preferredLocale = langCode === 'ta' ? 'ta-in' : 'en-in';

        var sameLang = state.voices.filter(function (v) {
            return String(v.lang || '').toLowerCase().indexOf(target) === 0;
        });
        if (!sameLang.length) return { voice: null, exactLang: false, female: false };

        var exactFemale = sameLang.filter(function (v) {
            return String(v.lang || '').toLowerCase().indexOf(preferredLocale) === 0 && isLikelyFemale(v);
        });
        if (exactFemale.length) return { voice: exactFemale[0], exactLang: true, female: true };

        var anyFemale = sameLang.filter(isLikelyFemale);
        if (anyFemale.length) return { voice: anyFemale[0], exactLang: true, female: true };

        var exactAny = sameLang.filter(function (v) {
            return String(v.lang || '').toLowerCase().indexOf(preferredLocale) === 0;
        });
        if (exactAny.length) return { voice: exactAny[0], exactLang: true, female: false };

        return { voice: sameLang[0], exactLang: true, female: false };
    }

    /* ---------- Audio / TTS Playback, Chunking & Interruption ---------- */
    function cleanTextForSpeech(text) {
        return String(text || '')
            .replace(/```[\s\S]*?```/g, ' ')
            .replace(/`[^`]*`/g, ' ')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\[(.*?)\]\(.*?\)/g, '$1')
            .replace(/https?:\/\/\S+/g, ' ')
            .replace(/[*_`#>|]/g, ' ')
            .replace(/[\u2022\u25CF\u25AA]/g, ', ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function splitIntoSentenceChunks(text) {
        var clean = cleanTextForSpeech(text);
        if (!clean) return [];
        var raw = clean.match(/[^.!?\u0964]+[.!?\u0964]*/g) || [clean];
        var chunks = [];
        for (var i = 0; i < raw.length; i++) {
            var s = raw[i].trim();
            if (!s) continue;
            if (s.length > 220) {
                var parts = s.split(/,\s+/);
                for (var j = 0; j < parts.length; j++) {
                    if (parts[j].trim()) chunks.push(parts[j].trim());
                }
            } else {
                chunks.push(s);
            }
        }
        return chunks;
    }

    function stopSpeaking() {
        state.turnId += 1;
        if (state.chunkTimer) {
            clearTimeout(state.chunkTimer);
            state.chunkTimer = null;
        }
        if (state.activeAudio) {
            try {
                state.activeAudio.onended = null;
                state.activeAudio.onerror = null;
                state.activeAudio.pause();
                state.activeAudio.src = '';
            } catch (e) {}
            state.activeAudio = null;
        }
        if (window.speechSynthesis) {
            try { window.speechSynthesis.cancel(); } catch (e) {}
        }
    }

    function speakReply(text, langCode, ttsPayload, onDone) {
        if (state.muted || !state.active) {
            if (typeof onDone === 'function') onDone();
            return;
        }
        // Cancel any other audio controller (chatbot.js / voice_booking.js) so nothing plays twice
        if (typeof window.stopAllHospitalAudio === 'function') {
            window.stopAllHospitalAudio('receptionist');
        }
        stopSpeaking();
        // Prevent microphone from hearing the receptionist's own voice
        stopRecognition();

        var myTurnId = state.turnId;
        function safeDone() {
            if (myTurnId !== state.turnId) return;
            // Echo tail guard so speaker output doesn't re-trigger recognition
            state.chunkTimer = setTimeout(function () {
                if (myTurnId === state.turnId && typeof onDone === 'function') onDone();
            }, 420);
        }

        // 1) Free neural server TTS (edge-tts: ta-IN-PallaviNeural / en-IN-NeerjaExpressiveNeural)
        if (ttsPayload && ttsPayload.ok && ttsPayload.audio_b64) {
            try {
                var mime = ttsPayload.mime || 'audio/mpeg';
                var audio = new Audio('data:' + mime + ';base64,' + ttsPayload.audio_b64);
                state.activeAudio = audio;
                var voiceLabel = ttsPayload.voice
                    ? ttsPayload.voice.replace('Neural', '').replace('Expressive', '').split('-').pop()
                    : 'Neural';
                setVoiceState(STATES.SPEAKING, 'Speaking (' + voiceLabel + ') · Tap orb to interrupt');
                audio.onended = function () {
                    if (state.activeAudio === audio) state.activeAudio = null;
                    safeDone();
                };
                audio.onerror = function () {
                    if (state.activeAudio === audio) state.activeAudio = null;
                    if (myTurnId === state.turnId) speakBrowserTTS(text, langCode, myTurnId, safeDone);
                };
                audio.play().catch(function () {
                    if (state.activeAudio === audio) state.activeAudio = null;
                    if (myTurnId === state.turnId) speakBrowserTTS(text, langCode, myTurnId, safeDone);
                });
                return;
            } catch (e) {}
        }

        // 2) Browser SpeechSynthesis fallback with sentence chunking & calm pauses
        speakBrowserTTS(text, langCode, myTurnId, safeDone);
    }

    function speakBrowserTTS(text, langCode, myTurnId, onDone) {
        if (!window.speechSynthesis || myTurnId !== state.turnId) {
            if (typeof onDone === 'function') onDone();
            return;
        }
        var chunks = splitIntoSentenceChunks(text);
        if (!chunks.length) {
            if (typeof onDone === 'function') onDone();
            return;
        }

        var chosenLang = langCode || detectScript(chunks[0]);
        var pick = selectPreferredFemaleVoice(chosenLang);

        if (chosenLang === 'ta' && !pick.exactLang) {
            if (!state.tamilVoiceWarned) {
                state.tamilVoiceWarned = true;
                toast('info', 'Tamil voice is not installed in this browser. Responses are shown in chat text.');
            }
            setVoiceState(STATES.SPEAKING, 'Tamil voice unavailable on device — text shown');
            state.chunkTimer = setTimeout(function () {
                if (myTurnId === state.turnId && typeof onDone === 'function') onDone();
            }, 900);
            return;
        }

        setVoiceState(STATES.SPEAKING, 'Tap orb to interrupt');
        var idx = 0;
        function speakNext() {
            if (myTurnId !== state.turnId || state.muted || !state.active) return;
            if (idx >= chunks.length) {
                if (typeof onDone === 'function') onDone();
                return;
            }
            var utter = new SpeechSynthesisUtterance(chunks[idx++]);
            if (pick.voice) utter.voice = pick.voice;
            utter.lang = (pick.voice && pick.voice.lang) || speechLocale(chosenLang);
            // Natural calm hospital receptionist delivery (no exaggerated pitch)
            utter.rate = 0.94;
            utter.pitch = 1.0;
            utter.volume = 1.0;

            var doneOne = false;
            function nextWithPause() {
                if (doneOne || myTurnId !== state.turnId) return;
                doneOne = true;
                if (idx < chunks.length) {
                    state.chunkTimer = setTimeout(speakNext, 180);
                } else if (typeof onDone === 'function') {
                    onDone();
                }
            }
            utter.onend = nextWithPause;
            utter.onerror = nextWithPause;
            try {
                window.speechSynthesis.speak(utter);
            } catch (e) {
                nextWithPause();
            }
        }
        speakNext();
    }

    /* ---------- Recognition lifecycle (prevents duplicate overlapping sessions) ---------- */
    function stopRecognition() {
        clearTimeout(state.restartTimer);
        state.restartTimer = null;
        if (state.silenceTimer) {
            clearTimeout(state.silenceTimer);
            state.silenceTimer = null;
        }
        if (state.recognition) {
            try {
                state.recognition.onresult = null;
                state.recognition.onerror = null;
                state.recognition.onend = null;
                state.recognition.stop();
            } catch (e) {}
            state.recognition = null;
        }
        if (state.mediaRecorder && state.mediaRecorder.state !== 'inactive') {
            try {
                state.mediaRecorder.onstop = null;
                state.mediaRecorder.stop();
            } catch (e) {}
            state.mediaRecorder = null;
        }
        releaseMicStream();
    }

    function releaseMicStream() {
        if (state.mediaStream) {
            try {
                state.mediaStream.getTracks().forEach(function (t) { t.stop(); });
            } catch (e) {}
            state.mediaStream = null;
        }
    }

    function startServerRecordingTurn() {
        if (!state.active || state.micPaused || state.sending) return;
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || typeof window.MediaRecorder === 'undefined') {
            setVoiceState(STATES.ERROR, 'Voice recognition unavailable — please type below');
            toast('info', 'Your browser does not support voice recognition. You can continue typing in chat.');
            return;
        }
        setVoiceState(STATES.LISTENING, 'Listening (server STT)...');
        navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
        }).then(function (stream) {
            if (!state.active || state.micPaused || state.sending) {
                stream.getTracks().forEach(function (t) { t.stop(); });
                return;
            }
            state.mediaStream = stream;
            state.audioChunks = [];
            var mime = MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
                ? 'audio/webm;codecs=opus' : '';
            var rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
            state.mediaRecorder = rec;
            rec.ondataavailable = function (e) {
                if (e.data && e.data.size > 0) state.audioChunks.push(e.data);
            };
            rec.onstop = function () {
                var outMime = (rec.mimeType || mime || 'audio/webm').split(';')[0];
                var blob = new Blob(state.audioChunks, { type: outMime });
                state.mediaRecorder = null;
                releaseMicStream();
                if (!state.active || state.micPaused || blob.size < 256) {
                    if (state.active && !state.micPaused) setVoiceState(STATES.LISTENING, 'Did not catch that — tap orb to speak');
                    return;
                }
                setVoiceState(STATES.PROCESSING, 'Transcribing your voice...');
                var reader = new FileReader();
                reader.onloadend = function () {
                    var b64 = String(reader.result || '').split(',')[1] || '';
                    if (!b64) {
                        setVoiceState(STATES.ERROR, 'Could not read audio');
                        return;
                    }
                    state.sending = true;
                    fetch('/chatbot/voice', {
                        method: 'POST',
                        credentials: 'same-origin',
                        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': getCsrfToken() },
                        body: JSON.stringify({ audio: b64, mime_type: outMime, language: selectedLangCode() || null })
                    })
                    .then(function (r) { return r.json(); })
                    .then(function (d) {
                        state.sending = false;
                        if (d && d.success && d.transcript) {
                            if (typeof window.addChatbotMessage === 'function') window.addChatbotMessage(d.transcript, 'user', false);
                            var reply = d.response || "Sorry, I couldn't process that.";
                            if (typeof window.addChatbotMessage === 'function') window.addChatbotMessage(reply, 'bot', false);
                            speakReply(reply, selectedLangCode() || 'en', null, function () {
                                if (state.active && !state.micPaused) startRecognitionTurn();
                            });
                        } else {
                            setVoiceState(STATES.LISTENING, (d && d.message) || 'Could not understand — tap orb to retry');
                        }
                    })
                    .catch(function () {
                        state.sending = false;
                        setVoiceState(STATES.ERROR, 'Network error — tap orb to retry');
                    });
                };
                reader.readAsDataURL(blob);
            };
            rec.start();
            // Auto-stop after 7s if user finishes speaking (or user can tap orb sooner)
            state.silenceTimer = setTimeout(function () {
                if (state.mediaRecorder && state.mediaRecorder.state !== 'inactive') {
                    try { state.mediaRecorder.stop(); } catch (e) {}
                }
            }, 7000);
        }).catch(function () {
            setVoiceState(STATES.ERROR, 'Microphone permission denied');
            toast('error', 'Please allow microphone access in your browser to use voice mode.');
            state.micPaused = true;
        });
    }

    function startRecognitionTurn() {
        if (!state.active || state.micPaused || state.sending) return;
        stopRecognition();

        if (!hasSpeechRecognition() || state.preferServerStt) {
            startServerRecordingTurn();
            return;
        }

        var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        var recog = new SR();
        // Use continuous = false for reliable cross-browser end-of-speech detection
        recog.continuous = false;
        recog.interimResults = true;
        recog.maxAlternatives = 1;
        recog.lang = speechLocale(selectedLangCode());

        var finalTranscript = '';
        var latestCombined = '';
        var submitted = false;
        state.speechFinalized = false;

        function commitTurn() {
            if (submitted) return;
            var spoken = (finalTranscript || latestCombined).trim();
            if (!spoken) return;
            submitted = true;
            state.speechFinalized = true;
            stopRecognition();
            sendVoiceTurn(spoken);
        }

        function resetSilenceTimer(delayMs) {
            if (state.silenceTimer) clearTimeout(state.silenceTimer);
            state.silenceTimer = setTimeout(function () {
                commitTurn();
            }, delayMs || 1400);
        }

        recog.onstart = function () {
            if (state.active) {
                setVoiceState(STATES.LISTENING, 'Listening (' + recog.lang + ')...');
                setTranscriptText('');
            }
        };

        recog.onresult = function (event) {
            // Interrupt AI playback immediately if user starts speaking
            if (state.voiceState === STATES.SPEAKING) {
                stopSpeaking();
                setVoiceState(STATES.INTERRUPTED);
            }
            var interim = '';
            var hasFinal = false;
            finalTranscript = '';
            for (var i = 0; i < event.results.length; i++) {
                var res = event.results[i];
                var piece = (res[0] && res[0].transcript) || '';
                if (res.isFinal) {
                    finalTranscript += piece + ' ';
                    hasFinal = true;
                } else {
                    interim += piece;
                }
            }
            latestCombined = (finalTranscript + interim).trim();
            setTranscriptText(latestCombined);
            if (latestCombined) {
                // Commit quickly after a final result, or wait briefly for a natural pause
                resetSilenceTimer(hasFinal ? 700 : 1600);
            }
        };

        recog.onerror = function (event) {
            var code = event && event.error;
            if (code === 'not-allowed' || code === 'service-not-allowed') {
                setVoiceState(STATES.ERROR, 'Microphone permission denied');
                toast('error', 'Please allow microphone access in your browser to use voice mode.');
                state.micPaused = true;
                return;
            }
            if (code === 'audio-capture') {
                setVoiceState(STATES.ERROR, 'No microphone detected');
                toast('error', 'No microphone detected on this device.');
                state.micPaused = true;
                return;
            }
            if (code === 'network' || code === 'language-not-supported' || code === 'service-not-allowed') {
                state.preferServerStt = true;
                stopRecognition();
                startServerRecordingTurn();
                return;
            }
            if (code === 'aborted') {
                return;
            }
            if (code === 'no-speech') {
                setVoiceState(STATES.LISTENING, 'Listening — speak closer to the mic');
            }
        };

        recog.onend = function () {
            state.recognition = null;
            if (state.silenceTimer) {
                clearTimeout(state.silenceTimer);
                state.silenceTimer = null;
            }
            if (submitted || state.speechFinalized) return;
            var spoken = (finalTranscript || latestCombined).trim();
            if (!state.active || state.micPaused) return;
            if (spoken) {
                submitted = true;
                sendVoiceTurn(spoken);
            } else {
                // Gentle auto-restart for turn-based conversation
                state.restartTimer = setTimeout(function () {
                    if (state.active && !state.micPaused && !state.sending) {
                        startRecognitionTurn();
                    }
                }, 400);
            }
        };

        state.recognition = recog;
        try {
            recog.start();
        } catch (e) {
            setVoiceState(STATES.ERROR, 'Could not start microphone');
        }
    }

    /* ---------- Shared Conversation API Call ---------- */
    function renderPendingConfirmation(containerEl, pendingAction) {
        if (!containerEl || !pendingAction) return;
        var summary = (state.language === 'ta' && pendingAction.summary_ta)
            ? pendingAction.summary_ta
            : (pendingAction.summary_en || 'Confirm this hospital action?');

        var card = document.createElement('div');
        card.className = 'vr-confirm-card';

        var text = document.createElement('div');
        text.className = 'vr-confirm-summary';
        text.textContent = summary;
        card.appendChild(text);

        var actions = document.createElement('div');
        actions.className = 'vr-confirm-actions';

        var yesBtn = document.createElement('button');
        yesBtn.type = 'button';
        yesBtn.className = 'vr-confirm-btn is-primary';
        yesBtn.textContent = state.language === 'ta' ? 'ஆம், உறுதி' : 'Yes, Confirm';

        var noBtn = document.createElement('button');
        noBtn.type = 'button';
        noBtn.className = 'vr-confirm-btn is-secondary';
        noBtn.textContent = state.language === 'ta' ? 'வேண்டாம்' : 'Cancel';

        function disableBoth() {
            yesBtn.disabled = true;
            noBtn.disabled = true;
        }

        yesBtn.addEventListener('click', function () {
            disableBoth();
            sendSharedMessage(state.language === 'ta' ? 'ஆம், உறுதி' : 'Yes, confirm', state.active ? 'voice' : 'text');
        });
        noBtn.addEventListener('click', function () {
            disableBoth();
            sendSharedMessage(state.language === 'ta' ? 'வேண்டாம், ரத்து' : 'Cancel', state.active ? 'voice' : 'text');
        });

        actions.appendChild(yesBtn);
        actions.appendChild(noBtn);
        card.appendChild(actions);

        var content = containerEl.querySelector('.message-content') || containerEl;
        content.appendChild(card);
    }

    function sendVoiceTurn(transcript) {
        sendSharedMessage(transcript, 'voice');
    }

    function sendSharedMessage(text, mode) {
        var msg = String(text || '').trim();
        if (!msg || state.sending) return;
        state.sending = true;

        var isVoice = mode === 'voice';
        if (isVoice) {
            stopRecognition();
            setVoiceState(STATES.PROCESSING, 'Understanding your request...');
        }

        if (typeof window.addChatbotMessage === 'function') {
            window.addChatbotMessage(msg, 'user', false);
        }
        if (typeof window.showChatbotTyping === 'function') {
            window.showChatbotTyping();
        }

        var langSel = getEl('chatbotLang');
        var langHint = langSel && langSel.value ? langSel.value : (state.language || null);
        var reqDone = false;
        var reqTimer = setTimeout(function () {
            if (reqDone) return;
            reqDone = true;
            state.sending = false;
            if (typeof window.removeChatbotTyping === 'function') window.removeChatbotTyping();
            if (isVoice && state.active) {
                setVoiceState(STATES.ERROR, 'Request timed out — tap orb to retry');
            }
        }, 25000);

        fetch('/api/voice/message', {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
                'Content-Type': 'application/json',
                'X-CSRF-Token': getCsrfToken()
            },
            body: JSON.stringify({
                message: msg,
                mode: isVoice ? 'voice' : 'text',
                language: langHint
            })
        })
        .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, status: r.status, data: d }; }); })
        .then(function (res) {
            if (reqDone) return;
            reqDone = true;
            clearTimeout(reqTimer);
            state.sending = false;
            if (typeof window.removeChatbotTyping === 'function') window.removeChatbotTyping();
            var d = res.data || {};
            if (d.language) state.language = d.language;
            var reply = d.response || d.message || "Sorry, I couldn't process that right now.";
            var msgNode = null;
            if (typeof window.addChatbotMessage === 'function') {
                msgNode = window.addChatbotMessage(reply, 'bot', false);
            }
            var pending = d.conversation && d.conversation.pending_action;
            if (msgNode && pending) {
                renderPendingConfirmation(msgNode, pending);
            }

            if (isVoice && state.active) {
                speakReply(reply, d.language, d.tts, function () {
                    if (state.active && !state.micPaused) {
                        startRecognitionTurn();
                    }
                });
            } else if (!isVoice && d.tts && d.tts.ok) {
                // Keep text mode quiet by default; user can click speaker button on bubble
            }
        })
        .catch(function () {
            if (reqDone) return;
            reqDone = true;
            clearTimeout(reqTimer);
            state.sending = false;
            if (typeof window.removeChatbotTyping === 'function') window.removeChatbotTyping();
            var fallback = "Sorry, I couldn't reach the server right now. Please try again.";
            if (typeof window.addChatbotMessage === 'function') {
                window.addChatbotMessage(fallback, 'bot', false);
            }
            if (isVoice && state.active) {
                setVoiceState(STATES.ERROR, 'Network interrupted — tap orb to retry');
            }
        });
    }

    /* ---------- Controls ---------- */
    function handleOrbClick() {
        if (!state.active) {
            startVoiceMode();
            return;
        }
        if (state.voiceState === STATES.SPEAKING) {
            // Immediate user interruption
            stopSpeaking();
            state.micPaused = false;
            setVoiceState(STATES.INTERRUPTED, 'Listening to your new request');
            startRecognitionTurn();
            return;
        }
        if (state.voiceState === STATES.ERROR || state.micPaused) {
            state.micPaused = false;
            startRecognitionTurn();
            return;
        }
        if (state.mediaRecorder && state.mediaRecorder.state !== 'inactive') {
            try { state.mediaRecorder.stop(); } catch (e) {}
            return;
        }
        stopRecognition();
        startRecognitionTurn();
    }

    function toggleMicPause() {
        if (!state.active) return;
        state.micPaused = !state.micPaused;
        var btn = getEl('vrMicToggleBtn');
        if (btn) {
            btn.classList.toggle('is-muted', state.micPaused);
            btn.innerHTML = state.micPaused ? VR_ICONS.micOff : VR_ICONS.mic;
        }
        if (state.micPaused) {
            stopRecognition();
            setVoiceState(STATES.IDLE, 'Microphone paused');
        } else {
            startRecognitionTurn();
        }
    }

    function toggleMute() {
        state.muted = !state.muted;
        var btn = getEl('vrMuteBtn');
        if (btn) {
            btn.classList.toggle('is-muted', state.muted);
            btn.innerHTML = state.muted ? VR_ICONS.volOff : VR_ICONS.volOn;
        }
        if (state.muted) stopSpeaking();
    }

    function toggleTranscript() {
        state.showTranscript = !state.showTranscript;
        var el = getEl('vrTranscript');
        if (el) el.classList.toggle('is-hidden', !state.showTranscript || !el.textContent);
    }

    function startVoiceMode() {
        var panel = getEl('chatbotPanel');
        if (panel && !panel.classList.contains('open')) {
            panel.classList.add('open');
            document.body.classList.add('chatbot-open');
        }

        ensureVoiceBar();
        state.active = true;
        state.micPaused = false;
        setVoiceState(STATES.CONNECTING, 'Checking your session...');

        fetch('/api/voice/session/start', {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
                'Content-Type': 'application/json',
                'X-CSRF-Token': getCsrfToken()
            },
            body: JSON.stringify({ language: selectedLangCode() || null })
        })
        .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, status: r.status, data: d }; }); })
        .then(function (res) {
            var d = res.data || {};
            if (!res.ok || !d.success) {
                state.active = false;
                setVoiceState(STATES.IDLE);
                var bar = getEl('vrVoiceBar');
                if (bar) bar.classList.remove('is-active');
                var msg = d.message || 'Please log in as a patient to start voice mode. You can continue typing below.';
                if (typeof window.addChatbotMessage === 'function') {
                    window.addChatbotMessage(msg, 'bot', false);
                } else {
                    toast('info', msg);
                }
                return;
            }
            if (d.csrf_token) state.csrfToken = d.csrf_token;
            if (!state.privacyShown && d.privacy_notice) {
                state.privacyShown = true;
                var pn = getEl('vrPrivacyNote');
                if (pn) {
                    var lang = selectedLangCode() || 'en';
                    pn.textContent = d.privacy_notice[lang] || d.privacy_notice.en;
                    pn.style.display = 'block';
                }
            }
            // Start SpeechRecognition directly so we don't contend with getUserMedia on the mic hardware
            startRecognitionTurn();
        })
        .catch(function () {
            state.active = false;
            setVoiceState(STATES.ERROR, 'Unable to connect to voice service');
            toast('error', 'Could not start voice mode right now. You can continue typing.');
        });
    }

    function endVoiceMode() {
        stopRecognition();
        stopSpeaking();
        releaseMicStream();
        state.active = false;
        state.micPaused = false;
        state.sending = false;
        setVoiceState(STATES.ENDED, 'Voice ended — chat preserved');
        var bar = getEl('vrVoiceBar');
        if (bar) bar.classList.remove('is-active');
        setTranscriptText('');
        fetch('/api/voice/session/end', {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
                'Content-Type': 'application/json',
                'X-CSRF-Token': getCsrfToken()
            }
        }).catch(function () {});
    }

    function toggleVoiceMode() {
        if (state.active) {
            endVoiceMode();
        } else {
            startVoiceMode();
        }
    }

    /* Clean up on page unload so mic never stays locked */
    window.addEventListener('beforeunload', function () {
        stopRecognition();
        stopSpeaking();
        releaseMicStream();
    });

    /* ---------- Expose public API for chatbot.js & HTML ---------- */
    window.MediCareVoice = {
        STATES: STATES,
        start: startVoiceMode,
        end: endVoiceMode,
        toggle: toggleVoiceMode,
        stopAudio: stopSpeaking,
        sendText: function (text) { sendSharedMessage(text, 'text'); },
        isActive: function () { return state.active; },
        getState: function () { return state.voiceState; },
        interrupt: function () {
            stopSpeaking();
            if (state.active && !state.micPaused) startRecognitionTurn();
        }
    };
})();
