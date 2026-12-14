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

    /* ---------------- Cinematic specialist stage ---------------- */
    function setupTeamStage() {
        var stage = document.getElementById('nhTeamStage');
        if (!stage) return;

        var figures = Array.prototype.slice.call(stage.querySelectorAll('.nh-team-figure'));
        if (!figures.length) return;

        var total = figures.length;
        var current = 0;
        var first = true;
        var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

        var counter = document.getElementById('nhTeamCounter');
        var nameEl = document.getElementById('nhTeamName');
        var specEl = document.getElementById('nhTeamSpec');
        var deptEl = document.getElementById('nhTeamDept');
        var deptValue = document.getElementById('nhTeamDeptValue');
        var daysEl = document.getElementById('nhTeamDays');
        var timeEl = document.getElementById('nhTeamTime');
        var bioEl = document.getElementById('nhTeamBio');

        function pad(n) {
            return (n < 10 ? '0' : '') + n;
        }

        function data(fig) {
            return {
                id: fig.getAttribute('data-doctor-id') || '',
                name: fig.getAttribute('data-name') || '',
                spec: fig.getAttribute('data-spec') || '',
                dept: fig.getAttribute('data-dept') || '',
                days: fig.getAttribute('data-days') || '',
                time: fig.getAttribute('data-time') || ''
            };
        }

        function paint(fig) {
            var d = data(fig);
            if (nameEl) nameEl.textContent = d.name;
            if (specEl) specEl.textContent = d.spec || 'Medical specialist';
            if (deptEl) deptEl.textContent = d.dept || 'Specialist';
            if (deptValue) deptValue.textContent = d.dept || 'Not listed';
            if (daysEl) daysEl.textContent = d.days || 'Ask at reception';
            if (timeEl) timeEl.textContent = d.time || 'Ask at reception';
            if (bioEl) {
                /* Only facts that exist in the database. */
                bioEl.textContent = d.dept
                    ? d.dept + ' specialist at MediCare AI.' + (d.days ? ' Consulting on ' + d.days + '.' : '')
                    : 'Medical specialist at MediCare AI.';
            }

            if (window.gsap && !reduceMotion) {
                gsap.fromTo([nameEl, specEl, bioEl],
                    { y: 10, opacity: 0 },
                    { y: 0, opacity: 1, duration: 0.55, stagger: 0.05, ease: 'power2.out', overwrite: true });
            }
        }

        function layout() {
            var width = stage.clientWidth || 900;
            var unit = Math.max(110, Math.min(290, width * 0.235));
            if (width < 640) unit = Math.max(88, width * 0.3);

            figures.forEach(function (fig, i) {
                var off = i - current;
                if (off > total / 2) off -= total;
                if (off < -total / 2) off += total;
                var abs = Math.abs(off);
                var dir = off === 0 ? 0 : (off > 0 ? 1 : -1);
                var x = dir * (abs === 1 ? unit : unit * 1.7);
                var scale = abs === 0 ? 1 : abs === 1 ? 0.72 : 0.54;
                var y = abs === 0 ? 0 : -6;
                var hidden = abs > 2 || (width < 640 && abs > 1);

                fig.classList.toggle('is-current', abs === 0);
                fig.classList.toggle('is-side', abs === 1);
                fig.classList.toggle('is-far', abs === 2);
                fig.classList.toggle('is-off', hidden);
                fig.style.zIndex = String(20 - abs);
                fig.setAttribute('aria-pressed', abs === 0 ? 'true' : 'false');

                if (window.gsap && !reduceMotion) {
                    if (first) {
                        gsap.set(fig, { xPercent: -50, x: x, y: y, scale: scale });
                    } else {
                        gsap.to(fig, {
                            x: x,
                            y: y,
                            scale: scale,
                            duration: 0.85,
                            ease: 'power3.out',
                            overwrite: 'auto'
                        });
                    }
                } else {
                    fig.style.transform = 'translateX(-50%) translateX(' + x + 'px) translateY(' + y + 'px) scale(' + scale + ')';
                }
            });

            if (counter) counter.textContent = pad(current + 1) + ' / ' + pad(total);
            first = false;
        }

        /* Auto advance: one smooth step every 3 seconds, paused when the
           section is off screen, the tab is hidden or the user is hovering. */
        var AUTO_MS = 3000;
        var autoTimer = null;
        var autoPaused = false;

        function scheduleAuto() {
            clearTimeout(autoTimer);
            autoTimer = setTimeout(function () {
                if (inView && !autoPaused && !document.hidden) select(current + 1);
                else scheduleAuto();
            }, AUTO_MS);
        }

        function select(index) {
            current = ((index % total) + total) % total;
            layout();
            paint(figures[current]);
            scheduleAuto();
        }

        figures.forEach(function (fig, i) {
            fig.addEventListener('click', function () {
                if (i !== current) select(i);
            });
        });

        var prev = document.getElementById('nhTeamPrev');
        var next = document.getElementById('nhTeamNext');
        if (prev) prev.addEventListener('click', function () { select(current - 1); });
        if (next) next.addEventListener('click', function () { select(current + 1); });

        var inView = false;
        if ('IntersectionObserver' in window) {
            new IntersectionObserver(function (entries) {
                inView = !!entries[0].isIntersecting;
            }, { threshold: 0.3 }).observe(stage);
        } else {
            inView = true;
        }

        document.addEventListener('keydown', function (e) {
            if (!inView) return;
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

        stage.addEventListener('pointerenter', function () {
            autoPaused = true;
            clearTimeout(autoTimer);
        });
        stage.addEventListener('pointerleave', function () {
            autoPaused = false;
            scheduleAuto();
        });

        var bookBtn = document.getElementById('nhTeamBook');
        if (bookBtn) {
            bookBtn.addEventListener('click', function () {
                var d = data(figures[current]);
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
            });
        }

        layout();
        paint(figures[0]);
        scheduleAuto();

        var resizeTimer = null;
        window.addEventListener('resize', function () {
            clearTimeout(resizeTimer);
            resizeTimer = setTimeout(layout, 150);
        });
    }

    setupTeamStage();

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
