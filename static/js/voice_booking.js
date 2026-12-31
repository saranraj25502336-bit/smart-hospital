/* ============================================================
   MediCare Hospital - Voice Appointment Booking (public, patient)
   Records audio with MediaRecorder, sends it to
   /api/voice-booking/turn, plays the spoken reply.
   The normal text chatbot stays unchanged.
   ============================================================ */
(function () {
    'use strict';

    var MAX_RECORD_MS = 30000;
    var REQUEST_TIMEOUT_MS = 70000;

    var el = {};
    var state = {
        open: false,
        busy: false,        // a request is in flight
        recording: false,
        speaking: false,
        muted: false,
        done: false,
        autoListen: true,
        recorder: null,
        stream: null,
        chunks: [],
        audioCtx: null,
        analyser: null,
        levelRaf: null,
        recordTimer: null,
        recordStart: 0,
        currentAudio: null,
        currentAudioUrl: null,
        speakGen: 0,
        abort: null,
        replyLang: 'en',
        ttsProvider: '',
        browserStt: false,
        preferServer: false,
        sttChecked: false,
        recognition: null,
        silenceTimer: null,
        orbMode: 'ready'
    };

    function $(id) { return document.getElementById(id); }

    function paintIcons() {
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
            window.lucide.createIcons();
        }
    }

    function csrfToken() {
        var meta = document.querySelector('meta[name="csrf-token"]');
        return meta ? meta.getAttribute('content') : '';
    }

    function supportedMime() {
        if (!window.MediaRecorder || typeof window.MediaRecorder.isTypeSupported !== 'function') return '';
        var options = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/ogg'];
        for (var i = 0; i < options.length; i++) {
            if (window.MediaRecorder.isTypeSupported(options[i])) return options[i];
        }
        return '';
    }

    function micSupported() {
        return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
    }

    function browserSttSupported() {
        return !!(window.SpeechRecognition || window.webkitSpeechRecognition);
    }

    function canListen() {
        return micSupported() || browserSttSupported();
    }

    function checkLoginState() {
        fetch('/api/voice-booking/config', { credentials: 'same-origin', cache: 'no-store' })
            .then(function (r) { return r.json(); })
            .then(function (data) {
                var stateEl = $('vbLoginState');
                var link = $('vbLoginLink');
                if (!stateEl) return;
                if (data && data.patient_name) {
                    stateEl.textContent = ' Logged in as ' + data.patient_name + '.';
                    if (link) {
                        link.textContent = 'Patient Portal';
                        link.href = '/dashboard';
                        link.classList.add('vb-login-btn');
                    }
                } else if (link) {
                    link.classList.add('vb-login-btn');
                }
            })
            .catch(function () {});
    }

    function loadVoiceConfig() {
        if (state.sttChecked) return Promise.resolve();
        return fetch('/api/voice-booking/config', { credentials: 'same-origin', cache: 'no-store' })
            .then(function (r) { return r.json(); })
            .then(function (data) {
                state.sttChecked = true;
                state.browserStt = !!(data && data.stt_configured === false);
                if (state.browserStt && state.open && !canListen()) {
                    showError('This browser cannot record audio. You can still type in the box below.');
                }
            })
            .catch(function () { /* keep server mode */ });
    }

    /* ---------------- Status + transcript ---------------- */
    var STATUS_LABELS = {
        ready: 'Ready',
        listening: 'Listening',
        processing: 'Processing',
        patient: 'Checking patient details',
        department: 'Checking department',
        doctor: 'Checking doctor',
        date: 'Checking date',
        time: 'Checking doctor availability',
        confirm: 'Waiting for confirmation',
        booking: 'Booking',
        done: 'Booking completed',
        speaking: 'Speaking',
        error: 'Error',
        retry: 'Please repeat'
    };

    function setStatus(kind, text) {
        if (el.status) {
            el.status.className = 'vb-status vb-status--' + kind;
        }
        if (el.statusText) {
            el.statusText.textContent = text || STATUS_LABELS[kind] || kind;
        }
        state.orbMode = kind;
        if (el.orbStage) {
            el.orbStage.setAttribute('data-mode', kind);
        }
        if (el.orbLabel) {
            var orbLabels = {
                ready: 'Tap orb to speak',
                listening: 'Listening...',
                processing: 'Thinking...',
                booking: 'Confirming...',
                speaking: 'Speaking...',
                done: 'Booked!',
                error: 'Tap to retry'
            };
            el.orbLabel.textContent = orbLabels[kind] || (text || STATUS_LABELS[kind] || 'Ready');
        }
        if (el.orbSub) {
            el.orbSub.textContent = (kind === 'listening')
                ? 'Speak naturally — tap orb when done'
                : (kind === 'speaking' ? 'Tap orb to interrupt and speak' : (text || ''));
        }
        if (el.mic) {
            el.mic.classList.toggle('is-listening', kind === 'listening');
            el.mic.classList.toggle('is-speaking', kind === 'speaking');
            el.mic.classList.toggle('is-processing', kind === 'processing' || kind === 'booking');
        }
    }

    function setStageFromServer(stage) {
        var map = {
            patient: ['processing', 'Checking patient details'],
            department: ['processing', 'Checking department'],
            doctor: ['processing', 'Checking doctor'],
            date: ['processing', 'Checking date'],
            time: ['processing', 'Checking doctor availability'],
            confirm: ['booking', 'Ready for confirmation'],
            collect: ['ready', 'Ready'],
            done: ['done', 'Booking completed'],
            error: ['error', 'Error'],
            retry: ['error', 'Please repeat']
        };
        var item = map[stage] || ['ready', 'Ready'];
        setStatus(item[0], item[1]);
    }

    function showError(message) {
        if (!el.error) return;
        if (message) {
            el.error.textContent = message;
            el.error.hidden = false;
        } else {
            el.error.textContent = '';
            el.error.hidden = true;
        }
    }

    function emptyLogNotice() {
        el.log.textContent = '';
        var p = document.createElement('div');
        p.className = 'vb-log-empty';
        p.textContent = 'The conversation appears here. Tap the microphone and say, for example: I want to book an appointment in Cardiology tomorrow.';
        el.log.appendChild(p);
    }

    function addEntry(role, text, note) {
        if (!el.log) return;
        var empty = el.log.querySelector('.vb-log-empty');
        if (empty) empty.remove();
        var div = document.createElement('div');
        div.className = 'vb-entry vb-entry--' + role;
        var small = document.createElement('small');
        var labels = { staff: 'You', assistant: 'Assistant', system: 'Note' };
        small.textContent = labels[role] || role;
        div.appendChild(small);
        div.appendChild(document.createTextNode(text));
        if (note) {
            var n = document.createElement('small');
            n.style.marginTop = '3px';
            n.style.textTransform = 'none';
            n.style.letterSpacing = '0';
            n.textContent = note;
            div.appendChild(n);
        }
        el.log.appendChild(div);
        el.log.scrollTop = el.log.scrollHeight;
    }

    function langName(code) { return code === 'ta' ? 'Tamil' : 'English'; }

    function setVoiceTag(provider, ok, lang) {
        if (!el.voiceTag) return;
        if (provider === 'browser') {
            el.voiceTag.hidden = false;
            el.voiceTag.textContent = ok ? ('Device voice (' + langName(lang) + ')') : ('No ' + langName(lang) + ' device voice');
        } else if (provider) {
            el.voiceTag.hidden = false;
            el.voiceTag.textContent = (ok ? 'Assistant voice: ' : 'Server voice unavailable: ') + provider;
        } else {
            el.voiceTag.hidden = true;
        }
    }

    function setControls() {
        if (!el.mic) return;
        var disabled = state.busy || state.done;
        el.mic.disabled = disabled;
        if (el.textSend) el.textSend.disabled = state.busy;
        if (el.textInput) el.textInput.disabled = false;
        if (!canListen()) {
            el.mic.disabled = true;
        }
        el.mic.classList.toggle('is-listening', state.recording);
        el.mic.setAttribute('aria-label', state.recording ? 'Stop listening and send' : 'Voice input');
        el.mic.setAttribute('title', state.recording ? 'Stop and send' : 'Voice input');
    }

    /* ---------------- Audio output ---------------- */
    function stopSpeaking(silent) {
        state.speakGen += 1;
        if (state.currentAudio) {
            var oldAudio = state.currentAudio;
            state.currentAudio = null;
            try {
                oldAudio.onplay = null;
                oldAudio.onended = null;
                oldAudio.onerror = null;
                oldAudio.pause();
                oldAudio.src = '';
            } catch (e) {}
        }
        if (state.currentAudioUrl) {
            try { URL.revokeObjectURL(state.currentAudioUrl); } catch (e) {}
            state.currentAudioUrl = null;
        }
        if (window.speechSynthesis) {
            try { window.speechSynthesis.cancel(); } catch (e) {}
        }
        state.speaking = false;
        if (!silent && !state.recording && !state.busy) {
            setStatus('ready', 'Ready');
            setControls();
        }
    }

    function base64ToBlob(b64, mime) {
        var binary = atob(b64);
        var len = binary.length;
        var bytes = new Uint8Array(len);
        for (var i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i);
        return new Blob([bytes], { type: mime || 'audio/mpeg' });
    }

    function pickDeviceVoice(lang) {
        if (!window.speechSynthesis) return null;
        var voices = window.speechSynthesis.getVoices() || [];
        var want = lang === 'ta' ? 'ta' : 'en';
        var best = null;
        for (var i = 0; i < voices.length; i++) {
            var v = voices[i];
            var code = String(v.lang || '').toLowerCase().replace('_', '-');
            if (code === want || code.indexOf(want + '-') === 0) {
                // Prefer Indian English / Tamil (India) when present.
                if (code.indexOf('-in') !== -1) return v;
                if (!best) best = v;
            }
        }
        return best;
    }

    function speakViaDevice(text, lang, gen) {
        return new Promise(function (resolve) {
            if (state.muted || (typeof gen === 'number' && gen !== state.speakGen)) {
                resolve(false);
                return;
            }
            if (!window.speechSynthesis || typeof window.SpeechSynthesisUtterance === 'undefined') {
                setVoiceTag('browser', false, lang);
                showError('This browser has no speech output. Read the transcript below.');
                resolve(false);
                return;
            }
            var voice = pickDeviceVoice(lang);
            if (!voice) {
                setVoiceTag('browser', false, lang);
                showError('This device has no ' + langName(lang) + ' voice. The reply is shown in the transcript. Open the text chat or install a ' + langName(lang) + ' voice in the browser settings.');
                resolve(false);
                return;
            }
            setVoiceTag('browser', true, lang);
            var utter = new SpeechSynthesisUtterance(String(text || '').replace(/[*_`#>]/g, ' '));
            utter.voice = voice;
            utter.lang = voice.lang;
            utter.rate = 0.95;
            utter.pitch = 1;
            utter.volume = 1;
            var finished = false;
            var safety = null;
            function done(ok) {
                if (finished) return;
                finished = true;
                if (safety) { clearTimeout(safety); safety = null; }
                utter.onstart = null;
                utter.onend = null;
                utter.onerror = null;
                if (typeof gen !== 'number' || gen === state.speakGen) {
                    state.speaking = false;
                }
                resolve(ok);
            }
            utter.onstart = function () {
                if (typeof gen === 'number' && gen !== state.speakGen) { done(false); return; }
                setStatus('speaking', 'Speaking');
            };
            utter.onend = function () { done(true); };
            utter.onerror = function () {
                if (typeof gen === 'number' && gen !== state.speakGen) { done(false); return; }
                setVoiceTag('browser', false, lang);
                showError('The device voice could not speak. Read the transcript below.');
                done(false);
            };
            state.speaking = true;
            try { window.speechSynthesis.cancel(); } catch (e) {}
            if (typeof gen === 'number' && gen !== state.speakGen) {
                done(false);
                return;
            }
            window.speechSynthesis.speak(utter);
            // Safety timer in case onend never fires.
            safety = setTimeout(function () { done(true); }, Math.max(8000, String(text || '').length * 180));
        });
    }

    function speakReply(data) {
        return new Promise(function (resolve) {
            // Stop any other voice controller (chatbot.js / voice-receptionist.js) so nothing plays twice
            if (typeof window.stopAllHospitalAudio === 'function') {
                window.stopAllHospitalAudio('booking');
            }
            stopSpeaking(true);
            var myGen = state.speakGen;
            if (!data || state.muted || !String(data.reply || '').trim()) {
                resolve(false);
                return;
            }
            var lang = data.reply_lang || 'en';
            state.replyLang = lang;
            if (data.audio && data.audio.audio_b64) {
                var blob;
                try {
                    blob = base64ToBlob(data.audio.audio_b64, data.audio.mime);
                } catch (e) {
                    blob = null;
                }
                if (blob) {
                    var url = URL.createObjectURL(blob);
                    var audio = new Audio(url);
                    state.currentAudio = audio;
                    state.currentAudioUrl = url;
                    setVoiceTag((data.tts && data.tts.provider) || 'server', true, lang);
                    var settled = false;
                    var started = false;
                    var safety = null;
                    function finish(ok) {
                        if (settled) return;
                        settled = true;
                        if (safety) { clearTimeout(safety); safety = null; }
                        audio.onplay = null;
                        audio.onended = null;
                        audio.onerror = null;
                        if (myGen === state.speakGen) state.speaking = false;
                        if (state.currentAudio === audio) {
                            state.currentAudio = null;
                            try { URL.revokeObjectURL(url); } catch (e) {}
                            state.currentAudioUrl = null;
                        }
                        resolve(ok);
                    }
                    audio.onplay = function () {
                        if (myGen !== state.speakGen) { finish(false); return; }
                        started = true;
                        state.speaking = true;
                        setStatus('speaking', 'Speaking');
                        setControls();
                    };
                    audio.onended = function () { finish(true); };
                    audio.onerror = function () {
                        if (settled || myGen !== state.speakGen || started) {
                            finish(false);
                            return;
                        }
                        audio.onplay = null;
                        audio.onended = null;
                        audio.onerror = null;
                        if (state.currentAudio === audio) {
                            state.currentAudio = null;
                            try { URL.revokeObjectURL(url); } catch (e) {}
                            state.currentAudioUrl = null;
                        }
                        setVoiceTag((data.tts && data.tts.provider) || 'server', false, lang);
                        showError('The server voice could not play. Trying the device voice in the same language.');
                        speakViaDevice(data.reply, lang, myGen).then(finish);
                    };
                    var p = audio.play();
                    if (p && typeof p.catch === 'function') {
                        p.catch(function () {
                            if (myGen !== state.speakGen) { finish(false); return; }
                            // Autoplay blocked or blob unsupported: do not double-play.
                            setVoiceTag('browser', false, lang);
                            showError('Audio playback was blocked. Tap Start listening or read the transcript.');
                            finish(false);
                        });
                    }
                    safety = setTimeout(function () { finish(true); }, Math.max(10000, String(data.reply || '').length * 220));
                    return;
                }
            }
            // Server has no TTS key (or synthesis failed): use a same-language device voice ONCE.
            var serverProvider = (data.tts && data.tts.provider) || '';
            if (serverProvider && serverProvider !== 'browser') {
                setVoiceTag(serverProvider, false, lang);
            }
            speakViaDevice(data.reply, lang, myGen).then(function (ok) {
                if (myGen === state.speakGen) {
                    setVoiceTag('browser', ok, lang);
                }
                resolve(ok);
            });
        });
    }

    /* ---------------- Microphone recording ---------------- */
    function startLevelMeter(stream) {
        try {
            var AC = window.AudioContext || window.webkitAudioContext;
            if (!AC) return;
            state.audioCtx = new AC();
            var source = state.audioCtx.createMediaStreamSource(stream);
            state.analyser = state.audioCtx.createAnalyser();
            state.analyser.fftSize = 256;
            source.connect(state.analyser);
            var data = new Uint8Array(state.analyser.frequencyBinCount);
            var bars = el.level ? el.level.querySelectorAll('span') : [];
            if (el.level) el.level.classList.add('is-active');
            var heardSpeech = false;
            var lastVoiceAt = Date.now();
            function tick() {
                if (!state.recording || !state.analyser) return;
                state.analyser.getByteFrequencyData(data);
                var sum = 0;
                for (var i = 0; i < data.length; i++) sum += data[i];
                var avg = sum / data.length;
                if (avg > 12) {
                    heardSpeech = true;
                    lastVoiceAt = Date.now();
                } else if (heardSpeech && (Date.now() - lastVoiceAt) > 1600 && (Date.now() - state.recordStart) > 900) {
                    stopRecording(true);
                    return;
                }
                for (var b = 0; b < bars.length; b++) {
                    var h = 4 + Math.min(10, Math.round((avg / 80) * (4 + b)));
                    bars[b].style.height = h + 'px';
                }
                state.levelRaf = requestAnimationFrame(tick);
            }
            tick();
            // Voice activity: once the level has been very low for a while, show a hint.
        } catch (e) { /* level meter is optional */ }
    }

    function stopLevelMeter() {
        if (state.levelRaf) cancelAnimationFrame(state.levelRaf);
        state.levelRaf = null;
        if (state.audioCtx) {
            try { state.audioCtx.close(); } catch (e) {}
            state.audioCtx = null;
            state.analyser = null;
        }
        if (el.level) {
            el.level.classList.remove('is-active');
            var bars = el.level.querySelectorAll('span');
            for (var i = 0; i < bars.length; i++) bars[i].style.height = '4px';
        }
    }

    function cleanupRecording() {
        if (state.recordTimer) {
            clearInterval(state.recordTimer);
            state.recordTimer = null;
        }
        stopLevelMeter();
        if (state.stream) {
            try { state.stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
            state.stream = null;
        }
        state.recorder = null;
        state.recording = false;
    }

    function updateListeningHint() {
        var left = Math.max(0, Math.ceil((MAX_RECORD_MS - (Date.now() - state.recordStart)) / 1000));
        if (el.hint) el.hint.textContent = 'Listening... ' + left + 's left. Tap again to send, or Esc to cancel.';
    }

    function startBrowserListening() {
        if (state.busy || state.recording || state.done) return;
        var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SR) {
            showError('This browser has no speech recognition. Use the text box below, or open the site in Chrome or Edge.');
            setStatus('error', 'Voice not supported');
            setControls();
            return;
        }
        showError('');
        stopSpeaking(true);
        if (!window.isSecureContext && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
            showError('The microphone needs a secure HTTPS page. Open the site with https:// and try again.');
            setStatus('error', 'Microphone blocked');
            return;
        }
        var recog;
        try { recog = new SR(); } catch (e) {
            showError('Speech recognition could not start. Type in the box below.');
            setStatus('error', 'Voice not supported');
            setControls();
            return;
        }
        var choice = (el.lang && el.lang.value) || 'auto';
        recog.lang = choice === 'ta' ? 'ta-IN' : (choice === 'en' ? 'en-IN' : 'en-IN');
        recog.interimResults = true;
        // Use continuous = false for reliable cross-browser end-of-speech detection
        recog.continuous = false;
        recog.maxAlternatives = 1;
        var finalText = '';
        var latestText = '';
        var gotError = false;
        var committed = false;
        if (state.silenceTimer) { clearTimeout(state.silenceTimer); state.silenceTimer = null; }
        state.recognition = recog;
        state.recording = true;
        state.recordStart = Date.now();
        setStatus('listening', 'Listening');
        if (el.hint) {
            el.hint.hidden = false;
            el.hint.textContent = 'Listening... speak naturally.';
        }
        setControls();

        function commitSpeech() {
            if (committed) return;
            var text = (finalText || latestText || '').trim();
            if (!text) return;
            committed = true;
            if (state.silenceTimer) { clearTimeout(state.silenceTimer); state.silenceTimer = null; }
            state.recording = false;
            state.recognition = null;
            try { recog.onresult = null; recog.onend = null; recog.stop(); } catch (e) {}
            setControls();
            setStatus('processing', 'Processing');
            sendText(text);
        }

        recog.onresult = function (ev) {
            var interim = '';
            var hasFinal = false;
            finalText = '';
            for (var i = 0; i < ev.results.length; i++) {
                var txt = ev.results[i][0] ? ev.results[i][0].transcript : '';
                if (ev.results[i].isFinal) {
                    finalText += txt + ' ';
                    hasFinal = true;
                } else {
                    interim += txt;
                }
            }
            latestText = (finalText + interim).trim();
            if (el.hint) {
                el.hint.hidden = !latestText;
                el.hint.textContent = latestText ? ('Heard: "' + latestText + '"') : 'Listening...';
            }
            if (latestText) {
                if (state.silenceTimer) clearTimeout(state.silenceTimer);
                state.silenceTimer = setTimeout(commitSpeech, hasFinal ? 700 : 1600);
            }
        };
        recog.onerror = function (ev) {
            gotError = true;
            if (state.silenceTimer) { clearTimeout(state.silenceTimer); state.silenceTimer = null; }
            var code = ev && ev.error ? ev.error : '';
            state.recording = false;
            state.recognition = null;
            setControls();
            setStatus('error', 'Microphone error');
            if ((code === 'network' || code === 'service-not-allowed' || code === 'language-not-supported') && micSupported()) {
                // Browser speech needs internet. Use server speech recognition instead.
                state.preferServer = true;
                try { recog.onend = null; } catch (e) {}
                showError('');
                setStatus('processing', 'Processing');
                setTimeout(function () {
                    if (state.open && !state.done && !state.busy && !state.recording) startServerRecording();
                }, 150);
                return;
            }
            if (code === 'not-allowed' || code === 'service-not-allowed' || code === 'audio-capture') {
                showError('Microphone permission is blocked or no microphone was found. Allow the microphone, or type below.');
            } else if (code === 'no-speech') {
                showError('I did not hear anything. Tap the orb and speak again.');
            } else if (code === 'network') {
                showError('Browser speech recognition needs an internet connection. Check the connection, or type below.');
            } else {
                showError('Speech recognition failed. Tap the orb and try again, or type below.');
            }
        };
        recog.onend = function () {
            if (state.silenceTimer) { clearTimeout(state.silenceTimer); state.silenceTimer = null; }
            if (committed) return;
            state.recognition = null;
            state.recording = false;
            setControls();
            if (gotError) return;
            var text = (latestText || finalText || '').trim();
            if (!text) {
                setStatus('error', 'No speech heard');
                showError('I did not catch any words. Tap the orb and speak again, or type below.');
                return;
            }
            committed = true;
            setStatus('processing', 'Processing');
            sendText(text);
        };
        try {
            recog.start();
        } catch (e) {
            state.recording = false;
            state.recognition = null;
            setControls();
            showError('Speech recognition could not start. Tap the microphone again, or type below.');
        }
    }

    function startRecording() {
        if (state.busy || state.recording || state.done) return;
        // Use the same browser speech recognition as the normal chat first.
        if (state.browserStt || (browserSttSupported() && !state.preferServer)) {
            startBrowserListening();
            return;
        }
        startServerRecording();
    }

    function startServerRecording() {
        if (state.busy || state.recording || state.done) return;
        showError('');
        stopSpeaking(true);
        if (!window.isSecureContext && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
            showError('The microphone needs a secure HTTPS page. Open the site with https:// and try again.');
            setStatus('error', 'Microphone blocked');
            return;
        }
        if (!micSupported()) {
            if (browserSttSupported()) {
                state.browserStt = true;
                startBrowserListening();
                return;
            }
            showError('This browser cannot record audio. Use the text box below, or open the site in Chrome, Edge or Firefox.');
            setStatus('error', 'Voice not supported');
            setControls();
            return;
        }
        navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }
        }).then(function (stream) {
            if (state.busy || state.recording) {
                stream.getTracks().forEach(function (t) { t.stop(); });
                return;
            }
            state.stream = stream;
            var mime = supportedMime();
            var options = mime ? { mimeType: mime } : {};
            var rec;
            try {
                rec = new MediaRecorder(stream, options);
            } catch (e) {
                try { rec = new MediaRecorder(stream); } catch (e2) {
                    cleanupRecording();
                    showError('This browser cannot start recording. Use the text box below.');
                    setStatus('error', 'Recording failed');
                    return;
                }
            }
            state.recorder = rec;
            state.chunks = [];
            rec.ondataavailable = function (ev) {
                if (ev.data && ev.data.size > 0) state.chunks.push(ev.data);
            };
            rec.onerror = function () {
                cleanupRecording();
                setControls();
                setStatus('error', 'Recording error');
                showError('Recording stopped with an error. Please try again.');
            };
            rec.onstop = function () {
                var mimeOut = (rec.mimeType || mime || 'audio/webm').split(';')[0];
                var blob = new Blob(state.chunks, { type: mimeOut });
                var hadData = blob.size > 0;
                cleanupRecording();
                setControls();
                if (!hadData) {
                    setStatus('error', 'No audio recorded');
                    showError('No audio was captured. Check the microphone and try again.');
                    return;
                }
                sendAudio(blob, mimeOut);
            };
            rec.start(250);
            state.recording = true;
            state.recordStart = Date.now();
            startLevelMeter(stream);
            setStatus('listening', 'Listening');
            if (el.hint) el.hint.textContent = 'Listening...';
            updateListeningHint();
            state.recordTimer = setInterval(function () {
                var elapsed = Date.now() - state.recordStart;
                if (elapsed >= MAX_RECORD_MS) {
                    stopRecording(false);
                } else {
                    updateListeningHint();
                }
            }, 250);
            setControls();
        }).catch(function (err) {
            cleanupRecording();
            setControls();
            var name = err && err.name ? err.name : '';
            if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
                showError('Microphone permission was denied. Allow microphone access for this site in the browser address bar, then try again.');
            } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
                showError('No microphone was found. Connect a microphone or use the text box below.');
            } else if (name === 'NotReadableError' || name === 'TrackStartError') {
                showError('The microphone is busy in another application. Close it and try again.');
            } else {
                showError('The microphone could not start. Check the browser permissions, or use the text box below.');
            }
            setStatus('error', 'Microphone error');
        });
    }

    function stopRecording(cancel) {
        if (state.silenceTimer) {
            clearTimeout(state.silenceTimer);
            state.silenceTimer = null;
        }
        if (state.recognition) {
            var recog = state.recognition;
            state.recognition = null;
            state.recording = false;
            try {
                if (cancel) { recog.onend = null; recog.onerror = null; }
                recog.stop();
            } catch (e) {}
            cleanupRecording();
            setControls();
            if (cancel) {
                setStatus('ready', 'Ready');
                if (el.hint) el.hint.textContent = 'Recording cancelled. Tap the microphone to speak.';
            }
            return;
        }
        if (!state.recording || !state.recorder) return;
        state.recording = false;
        if (state.recordTimer) {
            clearInterval(state.recordTimer);
            state.recordTimer = null;
        }
        var rec = state.recorder;
        if (cancel) {
            state.chunks = [];
            try { rec.onstop = function () { cleanupRecording(); setControls(); setStatus('ready', 'Ready'); if (el.hint) el.hint.textContent = 'Recording cancelled. Tap the microphone to speak.'; }; } catch (e) {}
        }
        try { rec.stop(); } catch (e) { cleanupRecording(); setControls(); }
    }

    /* ---------------- Server calls ---------------- */
    function handleHttpError(status, payload) {
        var code = payload && payload.code ? payload.code : '';
        var message = (payload && payload.message) || '';
        if (status === 401 || code === 'login_required') {
            return 'Please register and login on the Patient Portal before booking by voice.';
        }
        if (status === 403 || code === 'csrf_failed' || code === 'csrf_missing') {
            return 'The page security token expired. Reload the page and try again.';
        }
        if (status === 413 || code === 'audio_too_large') {
            return message || 'The recording is too long or too large. Keep it under 30 seconds.';
        }
        if (status === 429) {
            return 'Too many requests. Wait a moment and try again.';
        }
        if (status === 415 || code === 'unsupported_audio') {
            return 'This browser recorded an audio format the server does not accept. Use the text box below or another browser.';
        }
        if (code === 'stt_timeout') return 'Speech recognition timed out. Press Start listening and try again.';
        if (code === 'stt_network') return 'Speech recognition is unreachable. Check the internet connection and try again.';
        if (code === 'stt_not_configured') return 'Speech recognition is not configured on the server (GROQ_API_KEY missing). You can type below.';
        return message || 'The request failed. Please try again.';
    }

    function sendForm(formData, isReset) {
        var controller = new AbortController();
        state.abort = controller;
        var timer = setTimeout(function () { controller.abort(); }, REQUEST_TIMEOUT_MS);
        return fetch(isReset ? '/api/voice-booking/reset' : '/api/voice-booking/turn', {
            method: 'POST',
            body: formData,
            credentials: 'same-origin',
            headers: { 'X-CSRF-Token': csrfToken() },
            signal: controller.signal,
            cache: 'no-store'
        }).then(function (res) {
            clearTimeout(timer);
            return res.json().catch(function () { return {}; }).then(function (data) {
                return { status: res.status, data: data };
            });
        }, function (err) {
            clearTimeout(timer);
            throw err;
        });
    }

    function afterReply(data) {
        var lang = data.reply_lang || 'en';
        addEntry('assistant', data.reply || '', 'Spoken in ' + langName(lang));
        if (data.code === 'booked' && data.booking) {
            state.done = true;
            el.result.hidden = false;
            el.result.textContent = '';
            var strong = document.createElement('strong');
            strong.textContent = 'Appointment saved - ID ' + data.booking.appointment_id;
            el.result.appendChild(strong);
            var line = document.createElement('div');
            line.textContent = (data.booking.patient_name || '') + ' (patient ID ' + data.booking.patient_id + ') | ' +
                (data.booking.department || '') + ' | ' + (data.booking.doctor_name || '') + ' | ' +
                (data.booking.date || '') + ' ' + (data.booking.time || '') + ' | status: ' + (data.booking.status || 'pending');
            el.result.appendChild(line);
            var again = document.createElement('button');
            again.type = 'button';
            again.className = 'vb-result-reset';
            again.textContent = 'Book another appointment';
            again.addEventListener('click', resetConversation);
            el.result.appendChild(again);
        }
        if (data.code === 'registration_required' || data.code === 'login_required') {
            addRegistrationNote();
        }
        setStageFromServer(data.stage || 'ready');
        setControls();
        return speakReply(data).then(function () {
            if (!state.recording && !state.busy && !state.done) {
                setStageFromServer(data.stage || 'ready');
            }
            setControls();
            if (state.autoListen && !state.done && canListen() &&
                data.stage !== 'done' && data.stage !== 'error') {
                setTimeout(function () {
                    if (state.open && state.autoListen && !state.done && !state.busy && !state.recording) {
                        startRecording();
                    }
                }, 350);
            }
        });
    }

    function sendAudio(blob, mime) {
        if (state.busy) return;
        state.busy = true;
        setControls();
        setStatus('processing', 'Processing');
        if (el.hint) el.hint.textContent = 'Sending ' + Math.max(1, Math.round(blob.size / 1024)) + ' KB of audio...';
        var fd = new FormData();
        var ext = mime.indexOf('mp4') !== -1 ? 'm4a' : (mime.indexOf('ogg') !== -1 ? 'ogg' : 'webm');
        fd.append('audio', blob, 'recording.' + ext);
        fd.append('language', el.lang.value || 'auto');
        fd.append('mute', state.muted ? '1' : '0');
        sendForm(fd, false).then(function (r) {
            state.busy = false;
            if (r.status !== 200 || !r.data.success) {
                if (r.data && r.data.code === 'stt_not_configured') {
                    state.browserStt = true;
                    if (browserSttSupported()) {
                        setStatus('ready', 'Ready');
                        if (el.hint) el.hint.textContent = 'Server speech recognition is off. Using browser speech recognition.';
                        setControls();
                        setTimeout(function () {
                            if (state.open && !state.done && !state.busy) startBrowserListening();
                        }, 350);
                        return;
                    }
                }
                showError(handleHttpError(r.status, r.data));
                setStatus('error', 'Error');
                if (el.hint) el.hint.textContent = 'Tap the microphone to try again, or type below.';
                setControls();
                return;
            }
            showError('');
            var data = r.data;
            if (data.transcript) {
                addEntry('staff', data.transcript, data.uncertain ? 'Unclear transcription - not used. Please repeat.' : null);
            }
            if (el.hint) el.hint.textContent = 'Tap the microphone to speak again.';
            afterReply(data);
        }).catch(function (err) {
            state.busy = false;
            setControls();
            setStatus('error', 'Connection error');
            var aborted = err && err.name === 'AbortError';
            showError(aborted
                ? 'The request timed out. If you were confirming a booking, say yes again: the server will not create a duplicate.'
                : 'Connection interrupted. Check the internet and try again. If you were confirming, say yes again; duplicate bookings are prevented.');
            if (el.hint) el.hint.textContent = 'Tap the microphone to retry, or type below.';
        });
    }

    function sendText(text) {
        text = (text || '').trim();
        if (!text || state.busy) return;
        if (state.done) {
            addEntry('system', 'This booking is complete.  Click Book another appointment to start again.');
            return;
        }
        showError('');
        stopSpeaking(true);
        addEntry('staff', text);
        state.busy = true;
        setControls();
        setStatus('processing', 'Processing');
        var fd = new FormData();
        fd.append('text', text);
        fd.append('language', el.lang.value || 'auto');
        fd.append('mute', state.muted ? '1' : '0');
        sendForm(fd, false).then(function (r) {
            state.busy = false;
            if (r.status !== 200 || !r.data.success) {
                showError(handleHttpError(r.status, r.data));
                setStatus('error', 'Error');
                setControls();
                return;
            }
            afterReply(r.data);
        }).catch(function () {
            state.busy = false;
            setControls();
            setStatus('error', 'Connection error');
            showError('Connection interrupted. Your details stay on the server; send the message again.');
        });
    }

    function resetConversation() {
        stopSpeaking(true);
        if (state.recording) stopRecording(true);
        state.done = false;
        state.busy = true;
        el.result.hidden = true;
        showError('');
        setControls();
        setStatus('processing', 'Starting');
        var fd = new FormData();
        fd.append('language', el.lang.value || 'auto');
        fd.append('mute', state.muted ? '1' : '0');
        sendForm(fd, true).then(function (r) {
            state.busy = false;
            setControls();
            if (r.status !== 200 || !r.data.success) {
                showError(handleHttpError(r.status, r.data));
                setStatus('error', 'Error');
                return;
            }
            addEntry('assistant', r.data.reply, 'Spoken in ' + langName(r.data.reply_lang || 'en'));
            setStageFromServer(r.data.stage || 'patient');
            if (el.hint) el.hint.textContent = 'Tap the microphone and speak. The assistant answers aloud.';
            speakReply(r.data).then(function () {
                setControls();
            });
        }).catch(function () {
            state.busy = false;
            setControls();
            setStatus('error', 'Connection error');
            showError('The server did not answer. Check the internet connection, then click Book Appointment again.');
        });
    }

    /* ---------------- Open / close ---------------- */
    function addRegistrationNote() {
        if (!el.log) return;
        var empty = el.log.querySelector('.vb-log-empty');
        if (empty) empty.remove();
        var p = document.createElement('div');
        p.className = 'vb-entry vb-entry--system';
        p.appendChild(document.createTextNode('New patient? '));
        var a = document.createElement('a');
        a.href = '/register';
        a.textContent = 'Register on the hospital website';
        a.style.textDecoration = 'underline';
        p.appendChild(a);
        p.appendChild(document.createTextNode(' and then come back to book.'));
        el.log.appendChild(p);
        el.log.scrollTop = el.log.scrollHeight;
    }

    function openPanel() {
        if (!el.panel) return;
        // Open the existing chatbot panel first.
        if (el.chatPanel && !el.chatPanel.classList.contains('open')) {
            if (typeof window.toggleChatbot === 'function') window.toggleChatbot();
            else { el.chatPanel.classList.add('open'); document.body.classList.add('chatbot-open'); }
        }
        if (el.chatPanel) el.chatPanel.classList.add('vb-open');
        el.panel.hidden = false;
        state.open = true;
        paintIcons();
        emptyLogNotice();
        el.result.hidden = true;
        showError('');
        if (el.voiceTag) el.voiceTag.hidden = true;
        if (!canListen()) {
            showError('This browser cannot record audio. You can still type in the box below, or use Chrome, Edge or Firefox.');
        } else if (!window.isSecureContext && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
            showError('The microphone needs an HTTPS page. Open the site with https:// to use voice.');
        }
        if (el.hint) el.hint.textContent = 'Tap the microphone and speak. The assistant answers aloud.';
        loadVoiceConfig();
        checkLoginState();
        resetConversation();
    }

    function closePanel() {
        if (state.recording) stopRecording(true);
        stopSpeaking(true);
        state.open = false;
        if (el.chatPanel) el.chatPanel.classList.remove('vb-open');
        if (el.panel) el.panel.hidden = true;
        state.done = false;
        setStatus('ready', 'Ready');
    }

    /* ---------------- Init ---------------- */
    function init() {
        el.panel = $('vbPanel');
        el.openBtn = $('vbOpenBtn');
        if (!el.panel || !el.openBtn) return;
        el.chatPanel = $('chatbotPanel');
        el.lang = $('vbLang');
        el.close = $('vbClose');
        el.body = $('vbBody');
        el.status = $('vbStatus');
        el.statusText = $('vbStatusText');
        el.voiceTag = $('vbVoiceTag');
        el.mic = $('vbMic');
        el.level = $('vbLevel');
        el.hint = $('vbHint');
        el.error = $('vbError');
        el.log = $('vbLog');
        el.result = $('vbResult');
        el.textForm = $('vbTextForm');
        el.textInput = $('vbText');
        el.textSend = el.textForm ? el.textForm.querySelector('button[type="submit"]') : null;
        el.orbStage = $('vbOrbStage');
        el.orbBtn = $('vbOrbBtn');
        el.orbLabel = $('vbOrbLabel');
        el.orbSub = $('vbOrbSub');
        el.muteBtn = $('vbMuteBtn');

        el.openBtn.addEventListener('click', openPanel);
        if (el.close) el.close.addEventListener('click', closePanel);

        function toggleVoiceTurn() {
            if (state.recording) { stopRecording(false); return; }
            if (state.speaking) {
                stopSpeaking(true);
                startRecording();
                return;
            }
            startRecording();
        }

        if (el.mic) el.mic.addEventListener('click', toggleVoiceTurn);
        if (el.orbBtn) el.orbBtn.addEventListener('click', toggleVoiceTurn);
        if (el.muteBtn) {
            el.muteBtn.addEventListener('click', function () {
                state.muted = !state.muted;
                el.muteBtn.classList.toggle('is-muted', state.muted);
                el.muteBtn.setAttribute('title', state.muted ? 'Unmute assistant voice' : 'Mute assistant voice');
                el.muteBtn.setAttribute('aria-label', state.muted ? 'Unmute assistant voice' : 'Mute assistant voice');
                el.muteBtn.innerHTML = state.muted
                    ? '<i data-lucide="volume-x" aria-hidden="true"></i>'
                    : '<i data-lucide="volume-2" aria-hidden="true"></i>';
                paintIcons();
                if (state.muted) stopSpeaking(false);
            });
        }
        el.lang.addEventListener('change', function () {
            // A new language starts a fresh briefing in that language.
            if (state.open && !state.busy && !state.recording) resetConversation();
        });
        if (el.textForm) {
            el.textForm.addEventListener('submit', function (ev) {
                ev.preventDefault();
                var value = el.textInput.value;
                el.textInput.value = '';
                sendText(value);
            });
        }
        document.addEventListener('keydown', function (ev) {
            if (ev.key === 'Escape' && state.open && state.recording) {
                stopRecording(true);
                if (el.hint) el.hint.textContent = 'Recording cancelled.';
            }
        });
        el.log.addEventListener('click', function () {
            if (state.speaking) stopSpeaking();
        });
        if (window.speechSynthesis) {
            // Trigger voice list loading on Chromium.
            window.speechSynthesis.getVoices();
        }
        setControls();
        paintIcons();
        loadVoiceConfig();
        try {
            // Only open when the user clicked the "Voice Receptionist" link.
            // The flag is used once, so a normal home page visit never auto-opens
            // the assistant and a reload does not open it again.
            if (window.sessionStorage && window.sessionStorage.getItem('openVoiceBooking') === '1') {
                window.sessionStorage.removeItem('openVoiceBooking');
                openPanel();
            }
        } catch (e) { /* ignore */ }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }

    window.VoiceBooking = {
        open: openPanel,
        close: closePanel,
        stopAudio: function () { stopSpeaking(true); }
    };
})();
