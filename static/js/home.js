/* ============================================================
   MediCare AI — public homepage behaviour
   Navbar, reveal, counters, pinned doctor showcase, login
   ============================================================ */
(function () {
    'use strict';

    var reduceMotion = !!(window.matchMedia &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches);

    /* ---------------- Toast ---------------- */
    window.showToast = function (type, message) {
        var box = document.getElementById('toastContainer');
        if (!box) {
            window.alert(message);
            return;
        }
        var icons = {
            success: 'fa-check-circle',
            error: 'fa-times-circle',
            warning: 'fa-exclamation-triangle',
            info: 'fa-info-circle'
        };
        var toast = document.createElement('div');
        toast.className = 'toast toast-' + type;
        toast.innerHTML = '<i class="fas ' + (icons[type] || icons.info) + '"></i> ' + message;
        toast.onclick = function () { toast.remove(); };
        box.appendChild(toast);
        setTimeout(function () {
            toast.style.opacity = '0';
            toast.style.transform = 'translateX(100%)';
            setTimeout(function () { toast.remove(); }, 300);
        }, 5000);
    };

    /* ---------------- Navbar ---------------- */
    var nav = document.getElementById('nhNav');
    var navToggle = document.getElementById('nhNavToggle');
    var navLinks = document.getElementById('nhNavLinks');

    function syncNav() {
        if (nav) nav.classList.toggle('is-stuck', window.scrollY > 24);
    }
    window.addEventListener('scroll', syncNav, { passive: true });
    syncNav();

    if (navToggle && nav) {
        navToggle.addEventListener('click', function () {
            var open = nav.classList.toggle('nh-open');
            navToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
            navToggle.innerHTML = open ? '<i class="fas fa-times"></i>' : '<i class="fas fa-bars"></i>';
        });
    }

    if (navLinks) {
        navLinks.addEventListener('click', function (e) {
            if (e.target.closest('a') && nav) {
                nav.classList.remove('nh-open');
                if (navToggle) {
                    navToggle.setAttribute('aria-expanded', 'false');
                    navToggle.innerHTML = '<i class="fas fa-bars"></i>';
                }
            }
        });
    }

    /* ---------------- Reveal on scroll ---------------- */
    var revealItems = Array.prototype.slice.call(document.querySelectorAll('.nh-reveal'));
    if (revealItems.length && 'IntersectionObserver' in window && !reduceMotion) {
        var revealObserver = new IntersectionObserver(function (entries) {
            entries.forEach(function (entry) {
                if (entry.isIntersecting) {
                    entry.target.classList.add('is-visible');
                    revealObserver.unobserve(entry.target);
                }
            });
        }, { threshold: 0.12, rootMargin: '0px 0px -5% 0px' });
        revealItems.forEach(function (el) { revealObserver.observe(el); });
    } else {
        revealItems.forEach(function (el) { el.classList.add('is-visible'); });
    }

    /* ---------------- Count-up statistics ---------------- */
    var counters = Array.prototype.slice.call(document.querySelectorAll('.nh-count'));
    var countersDone = false;

    function runCounters() {
        if (countersDone) return;
        countersDone = true;
        counters.forEach(function (el) {
            var target = parseInt(el.getAttribute('data-target'), 10) || 0;
            var started = null;
            var duration = 1500;
            if (reduceMotion) {
                el.textContent = target.toLocaleString();
                return;
            }
            function step(now) {
                if (started === null) started = now;
                var progress = Math.min((now - started) / duration, 1);
                var eased = 1 - Math.pow(1 - progress, 3);
                el.textContent = Math.round(target * eased).toLocaleString();
                if (progress < 1) window.requestAnimationFrame(step);
            }
            window.requestAnimationFrame(step);
        });
    }

    if (counters.length) {
        if ('IntersectionObserver' in window) {
            var counterObserver = new IntersectionObserver(function (entries) {
                entries.forEach(function (entry) {
                    if (entry.isIntersecting) {
                        runCounters();
                        counterObserver.disconnect();
                    }
                });
            }, { threshold: 0.4 });
            counterObserver.observe(counters[0].closest('.nh-stats') || counters[0]);
        } else {
            runCounters();
        }
    }

    /* ---------------- Interactive specialist stage ---------------- */
    function setupSpecialistStage() {
        var stage = document.getElementById('nhStage');
        if (!stage) return;

        var cards = Array.prototype.slice.call(stage.querySelectorAll('.nh-doctor-card'));
        if (!cards.length) return;

        var total = cards.length;
        var current = 0;
        var counter = document.getElementById('nhStageCounter');
        var infoRoot = document.getElementById('nhDoctorInfo');
        var infoDept = document.getElementById('nhInfoDept');
        var infoName = document.getElementById('nhInfoName');
        var infoSpec = document.getElementById('nhInfoSpec');
        var infoDays = document.getElementById('nhInfoDays');
        var infoTime = document.getElementById('nhInfoTime');

        function pad(n) {
            return (n < 10 ? '0' : '') + n;
        }

        function cardData(card) {
            return {
                id: card.getAttribute('data-doctor-id') || '',
                name: card.getAttribute('data-name') || '',
                spec: card.getAttribute('data-spec') || '',
                dept: card.getAttribute('data-dept') || '',
                days: card.getAttribute('data-days') || '',
                time: card.getAttribute('data-time') || '',
                image: card.getAttribute('data-image') || ''
            };
        }

        function setFact(element, value, fallback) {
            if (!element) return;
            var em = element.querySelector('em');
            var text = value || fallback;
            if (em) {
                em.textContent = text;
            } else {
                element.textContent = text;
            }
        }

        function paintInfo(card) {
            var d = cardData(card);
            if (infoDept) infoDept.textContent = d.dept || 'Specialist';
            if (infoName) infoName.textContent = d.name;
            if (infoSpec) infoSpec.textContent = d.spec || 'Medical specialist';
            setFact(infoDays, d.days, 'Ask at reception');
            setFact(infoTime, d.time, 'Ask at reception');

            if (window.gsap && !reduceMotion && infoRoot) {
                gsap.fromTo(infoRoot.querySelectorAll('.nh-anim'),
                    { y: 12 },
                    { y: 0, duration: 0.45, stagger: 0.05, ease: 'power2.out', overwrite: true });
            }
        }

        var firstLayout = true;

        function layout() {
            var width = stage.clientWidth || 1000;
            var unit = Math.max(120, Math.min(250, width * 0.24));
            var baseScale = width < 700 ? 0.82 : 1;

            cards.forEach(function (card, i) {
                var off = i - current;
                /* Wrap around, so the last doctor stands to the left of the first. */
                if (off > total / 2) off -= total;
                if (off < -total / 2) off += total;
                var abs = Math.abs(off);
                var dir = off === 0 ? 0 : (off > 0 ? 1 : -1);
                var x = dir * (abs === 1 ? unit : abs === 2 ? unit * 1.75 : unit * 2.4);
                var scale = (abs === 0 ? 1.06 : abs === 1 ? 0.84 : abs === 2 ? 0.66 : 0.52) * baseScale;
                var opacity = abs === 0 ? 1 : abs === 1 ? 0.92 : abs === 2 ? 0.5 : 0;
                var rotate = dir * (abs === 1 ? 9 : 14);
                var depth = -abs * 80;

                card.classList.toggle('is-current', abs === 0);
                card.style.zIndex = String(20 - abs);
                card.style.pointerEvents = abs > 2 ? 'none' : '';
                card.setAttribute('aria-pressed', abs === 0 ? 'true' : 'false');

                if (window.gsap && !reduceMotion) {
                    var state = {
                        x: x,
                        y: 0,
                        scale: scale,
                        rotationY: rotate,
                        z: depth,
                        opacity: opacity
                    };
                    if (firstLayout) {
                        /* Place the cards at once, before the first animation tick. */
                        gsap.set(card, state);
                    } else {
                        gsap.to(card, {
                            x: x,
                            y: 0,
                            scale: scale,
                            rotationY: rotate,
                            z: depth,
                            opacity: opacity,
                            duration: 0.7,
                            ease: 'power3.out',
                            overwrite: 'auto'
                        });
                    }
                } else {
                    card.style.transform = 'translateX(' + x + 'px) scale(' + scale + ')';
                    card.style.opacity = String(opacity);
                }
            });

            if (counter) {
                counter.textContent = pad(current + 1) + ' / ' + pad(total);
            }

            firstLayout = false;
        }

        function select(index, moveFocus) {
            current = ((index % total) + total) % total;
            layout();
            paintInfo(cards[current]);
            if (moveFocus) {
                cards[current].focus({ preventScroll: true });
            }
        }

        cards.forEach(function (card, i) {
            card.addEventListener('click', function () {
                if (i !== current) select(i);
            });
        });

        var prev = document.getElementById('nhStagePrev');
        var next = document.getElementById('nhStageNext');
        if (prev) prev.addEventListener('click', function () { select(current - 1); });
        if (next) next.addEventListener('click', function () { select(current + 1); });

        /* Arrow keys while the stage is in view. */
        var stageVisible = false;
        if ('IntersectionObserver' in window) {
            new IntersectionObserver(function (entries) {
                stageVisible = !!entries[0].isIntersecting;
            }, { threshold: 0.35 }).observe(stage);
        } else {
            stageVisible = true;
        }

        document.addEventListener('keydown', function (e) {
            if (!stageVisible) return;
            var tag = (e.target.tagName || '').toLowerCase();
            if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
            if (e.key === 'ArrowLeft') {
                e.preventDefault();
                select(current - 1);
            } else if (e.key === 'ArrowRight') {
                e.preventDefault();
                select(current + 1);
            }
        });

        /* Touch and mouse swipe. */
        var startX = null;
        stage.addEventListener('pointerdown', function (e) { startX = e.clientX; });
        stage.addEventListener('pointerup', function (e) {
            if (startX === null) return;
            var dx = e.clientX - startX;
            startX = null;
            if (Math.abs(dx) < 40) return;
            select(current + (dx < 0 ? 1 : -1));
        });
        stage.addEventListener('pointercancel', function () { startX = null; });

        /* Profile drawer */
        var drawer = document.getElementById('nhDrawer');
        var drawerPhoto = document.getElementById('nhDrawerPhoto');
        var drawerPhotoWrap = document.getElementById('nhDrawerPhotoWrap');
        var drawerInitial = document.getElementById('nhDrawerInitial');
        var drawerDept = document.getElementById('nhDrawerDept');
        var drawerDeptValue = document.getElementById('nhDrawerDeptValue');
        var drawerName = document.getElementById('nhDrawerName');
        var drawerSpec = document.getElementById('nhDrawerSpec');
        var drawerDays = document.getElementById('nhDrawerDays');
        var drawerTime = document.getElementById('nhDrawerTime');
        var lastFocus = null;

        window.openDoctorPanel = function () {
            if (!drawer) return;
            var d = cardData(cards[current]);
            lastFocus = document.activeElement;

            if (drawerName) drawerName.textContent = d.name;
            if (drawerSpec) drawerSpec.textContent = d.spec || 'Medical specialist';
            if (drawerDept) drawerDept.textContent = d.dept || 'Specialist';
            if (drawerDeptValue) drawerDeptValue.textContent = d.dept || 'Not listed';
            if (drawerDays) drawerDays.textContent = d.days || 'Ask at reception';
            if (drawerTime) drawerTime.textContent = d.time || 'Ask at reception';

            if (drawerPhoto && drawerPhotoWrap) {
                if (d.image) {
                    drawerPhoto.src = d.image;
                    drawerPhoto.alt = d.name;
                    drawerPhoto.classList.add('is-on');
                    drawerPhotoWrap.classList.remove('no-photo');
                } else {
                    drawerPhoto.removeAttribute('src');
                    drawerPhoto.classList.remove('is-on');
                    drawerPhotoWrap.classList.add('no-photo');
                }
            }
            if (drawerInitial) {
                drawerInitial.textContent = (d.name.replace(/^Dr\.?\s*/i, '').charAt(0) || 'D').toUpperCase();
            }

            drawer.classList.add('is-open');
            drawer.setAttribute('aria-hidden', 'false');
            document.body.style.overflow = 'hidden';

            var closeBtn = drawer.querySelector('.nh-drawer-close');
            if (closeBtn) closeBtn.focus({ preventScroll: true });
        };

        window.closeDoctorPanel = function () {
            if (!drawer || !drawer.classList.contains('is-open')) return;
            drawer.classList.remove('is-open');
            drawer.setAttribute('aria-hidden', 'true');
            document.body.style.overflow = '';
            if (lastFocus && lastFocus.focus) {
                lastFocus.focus({ preventScroll: true });
            }
        };

        Array.prototype.forEach.call(document.querySelectorAll('[data-close-drawer]'), function (el) {
            el.addEventListener('click', window.closeDoctorPanel);
        });

        var profileBtn = document.getElementById('nhProfileBtn');
        if (profileBtn) profileBtn.addEventListener('click', window.openDoctorPanel);

        /* Booking keeps the chosen doctor when the visitor signs in. */
        function bookCurrent() {
            var d = cardData(cards[current]);
            window.pendingDoctorId = d.id || '';
            var target = '/appointments' + (d.id ? '?doctor_id=' + encodeURIComponent(d.id) : '');

            if (!d.id) {
                window.startAppointment();
                return;
            }

            fetch('/api/check-session', { credentials: 'same-origin' })
                .then(function (r) { return r.json(); })
                .then(function (res) {
                    if (res && res.logged_in) {
                        window.location.href = target;
                    } else {
                        window.pendingAppointmentRedirect = true;
                        window.openLogin('patient');
                        window.showToast('info', 'Please sign in first to book an appointment');
                    }
                })
                .catch(function () {
                    window.location.href = target;
                });
        }

        var bookBtn = document.getElementById('nhBookBtn');
        if (bookBtn) bookBtn.addEventListener('click', bookCurrent);
        var drawerBook = document.getElementById('nhDrawerBook');
        if (drawerBook) {
            drawerBook.addEventListener('click', function () {
                window.closeDoctorPanel();
                bookCurrent();
            });
        }

        layout();
        paintInfo(cards[0]);

        var resizeTimer = null;
        window.addEventListener('resize', function () {
            clearTimeout(resizeTimer);
            resizeTimer = setTimeout(layout, 150);
        });
    }

    setupSpecialistStage();

    /* ---------------- Appointment start ---------------- */
    window.startAppointment = function () {
        fetch('/api/check-session', { credentials: 'same-origin' })
            .then(function (r) { return r.json(); })
            .then(function (data) {
                if (data && data.logged_in) {
                    window.location.href = '/appointments';
                } else {
                    window.pendingAppointmentRedirect = true;
                    window.openLogin('patient');
                    window.showToast('info', 'Please sign in first to book an appointment');
                }
            })
            .catch(function () {
                window.location.href = '/register';
            });
    };

    /* ---------------- Book options modal ---------------- */
    window.showBookAppointmentOptions = function () {
        var modal = document.getElementById('bookOptionsModal');
        if (modal) modal.classList.add('active');
    };

    window.closeBookOptionsModal = function () {
        var modal = document.getElementById('bookOptionsModal');
        if (modal) modal.classList.remove('active');
    };

    window.openBookLogin = function () {
        window.closeBookOptionsModal();
        window.pendingAppointmentRedirect = true;
        window.openLogin('patient');
    };

    var bookModal = document.getElementById('bookOptionsModal');
    if (bookModal) {
        bookModal.addEventListener('click', function (e) {
            if (e.target === this) window.closeBookOptionsModal();
        });
    }

    /* ---------------- Patient login ---------------- */
    var loginStream = null;
    var loginType = 'patient';

    window.openLogin = function (type) {
        loginType = type || 'patient';
        var overlay = document.getElementById('loginOverlay');
        if (!overlay) return;
        overlay.classList.add('active');

        var title = document.getElementById('loginModalTitle');
        var faceTab = document.getElementById('faceTab');
        var manualTab = document.getElementById('manualTab');
        var doctorTab = document.getElementById('doctorTab');

        if (loginType === 'doctor') {
            if (title) title.innerHTML = '<i class="fas fa-user-md"></i> Staff Login';
            if (faceTab) faceTab.style.display = 'none';
            if (manualTab) manualTab.style.display = 'none';
            if (doctorTab) doctorTab.style.display = 'inline-flex';
            window.showLoginTab('doctor');
        } else {
            if (title) title.innerHTML = '<i class="fas fa-right-to-bracket"></i> Patient Login';
            if (faceTab) faceTab.style.display = 'inline-flex';
            if (manualTab) manualTab.style.display = 'inline-flex';
            if (doctorTab) doctorTab.style.display = 'none';
            window.showLoginTab('face');
            startLoginCamera();
        }

        if (document.body) document.body.style.overflow = 'hidden';
    };

    window.closeLogin = function () {
        var overlay = document.getElementById('loginOverlay');
        if (overlay) overlay.classList.remove('active');
        stopLoginCamera();
        if (document.body) document.body.style.overflow = '';
    };

    window.showLoginTab = function (tab) {
        var panels = {
            face: document.getElementById('faceLogin'),
            manual: document.getElementById('manualLogin'),
            doctor: document.getElementById('doctorLogin')
        };
        Object.keys(panels).forEach(function (key) {
            if (panels[key]) panels[key].style.display = (key === tab) ? 'block' : 'none';
        });

        var tabs = {
            face: document.getElementById('faceTab'),
            manual: document.getElementById('manualTab'),
            doctor: document.getElementById('doctorTab')
        };
        Object.keys(tabs).forEach(function (key) {
            if (tabs[key]) tabs[key].classList.toggle('active', key === tab);
        });

        if (tab === 'face') {
            startLoginCamera();
        } else {
            stopLoginCamera();
        }
    };

    function startLoginCamera() {
        var video = document.getElementById('loginVideo');
        var status = document.getElementById('loginStatus');
        if (!video) return;
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            if (status) status.innerHTML = '<i class="fas fa-exclamation-triangle"></i> Camera not supported on this browser';
            return;
        }
        stopLoginCamera();
        navigator.mediaDevices.getUserMedia({ video: { width: 320, height: 240, facingMode: 'user' } })
            .then(function (stream) {
                loginStream = stream;
                video.srcObject = stream;
            })
            .catch(function () {
                if (status) status.innerHTML = '<i class="fas fa-exclamation-triangle"></i> Camera access denied. Use ID or email.';
            });
    }

    function stopLoginCamera() {
        if (loginStream) {
            loginStream.getTracks().forEach(function (track) { track.stop(); });
            loginStream = null;
        }
    }

    function goAfterLogin() {
        if (window.pendingAppointmentRedirect) {
            window.pendingAppointmentRedirect = false;
            var doctorId = window.pendingDoctorId;
            window.pendingDoctorId = '';
            window.location.href = '/appointments' +
                (doctorId ? '?doctor_id=' + encodeURIComponent(doctorId) : '');
        } else {
            window.location.href = '/dashboard';
        }
    }

    window.captureAndLogin = function () {
        var video = document.getElementById('loginVideo');
        var canvas = document.getElementById('loginCanvas');
        var status = document.getElementById('loginStatus');
        if (!video || !video.srcObject) {
            window.showToast('error', 'Camera not available. Use ID or email.');
            return;
        }
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
        var imageData = canvas.toDataURL('image/jpeg', 0.9);
        if (status) status.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Recognizing face...';

        fetch('/face-login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ image: imageData })
        })
            .then(function (r) { return r.json(); })
            .then(function (result) {
                if (result.success) {
                    window.showToast('success', 'Login successful. Redirecting...');
                    setTimeout(goAfterLogin, 1200);
                } else {
                    if (status) status.innerHTML = '<i class="fas fa-exclamation-circle"></i> ' + (result.message || 'Face not recognized');
                    window.showToast('error', result.message || 'Face not recognized');
                }
            })
            .catch(function () {
                if (status) status.innerHTML = '<i class="fas fa-exclamation-triangle"></i> Connection error';
                window.showToast('error', 'Connection error');
            });
    };

    window.manualLogin = function (event) {
        event.preventDefault();
        var input = document.getElementById('loginPatientId');
        var value = input ? input.value.trim() : '';
        if (!value) {
            window.showToast('error', 'Please enter your patient ID or email');
            return;
        }
        var numeric = /^\d+$/.test(value);
        fetch('/manual-login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                patient_id: numeric ? parseInt(value, 10) : null,
                email: numeric ? null : value
            })
        })
            .then(function (r) { return r.json(); })
            .then(function (result) {
                if (result.success) {
                    window.showToast('success', 'Login successful. Redirecting...');
                    setTimeout(goAfterLogin, 1000);
                } else {
                    window.showToast('error', result.message || 'Patient not found');
                }
            })
            .catch(function () {
                window.showToast('error', 'Connection error. Please try again.');
            });
    };

    var loginOverlay = document.getElementById('loginOverlay');
    if (loginOverlay) {
        loginOverlay.addEventListener('click', function (e) {
            if (e.target === this) window.closeLogin();
        });
    }

    document.addEventListener('keydown', function (e) {
        if (e.key !== 'Escape') return;
        window.closeLogin();
        if (window.closeDoctorPanel) window.closeDoctorPanel();
        window.closeBookOptionsModal();
    });

    /* ---------------- Video fallback ---------------- */
    var heroVideo = document.getElementById('nhHeroVideo');
    if (heroVideo) {
        var playAttempt = heroVideo.play();
        if (playAttempt && typeof playAttempt.catch === 'function') {
            playAttempt.catch(function () { /* poster image stays visible */ });
        }
        heroVideo.addEventListener('error', function () {
            heroVideo.style.display = 'none';
        });
    }
})();
