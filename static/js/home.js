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

    /* ---------------- Pinned doctor showcase (circular reveal) ---------------- */
    var doctorSection = document.getElementById('doctors');

    function setupDoctorShowcase() {
        if (!doctorSection) return;

        var docs = Array.prototype.slice.call(doctorSection.querySelectorAll('.nh-doc'));
        if (!docs.length) return;

        var dots = Array.prototype.slice.call(doctorSection.querySelectorAll('.nh-doc-dot'));
        var counter = document.getElementById('nhDocCount');
        var total = (docs.length < 10 ? '0' : '') + docs.length;

        function markActive(index) {
            dots.forEach(function (dot, i) {
                dot.classList.toggle('is-on', i === index);
            });
            docs.forEach(function (doc, i) {
                doc.classList.toggle('is-active', i === index);
            });
            if (counter) {
                counter.textContent = ('0' + (index + 1)).slice(-2) + ' / ' + total;
            }
        }

        if (reduceMotion || !window.gsap || !window.ScrollTrigger) {
            doctorSection.classList.add('no-pin');
            markActive(0);
            return;
        }

        gsap.registerPlugin(ScrollTrigger);

        /* Pinned only on wide screens. GSAP reverts the tweens when the
           media query stops matching, so a rotate or resize stays correct. */
        var media = gsap.matchMedia();
        media.add('(min-width: 900px)', buildPinned);
        media.add('(max-width: 899px)', function () {
            doctorSection.classList.add('no-pin');
            markActive(0);
            return function () {
                doctorSection.classList.remove('no-pin');
            };
        });

        function buildPinned() {

        var masks = docs.map(function (d) { return d.querySelector('.nh-doc-mask'); });
        var images = docs.map(function (d) { return d.querySelector('.nh-doc-mask img'); });
        var lines = docs.map(function (d) {
            return Array.prototype.slice.call(d.querySelectorAll('.nh-doc-line'));
        });

        /* Doctor 1 opens from a small circle as the section scrolls into view.
           This runs before the pin, so the pinned view never looks empty. */
        gsap.set(docs, { autoAlpha: 0 });
        gsap.set(docs[0], { autoAlpha: 1 });

        gsap.fromTo(masks[0],
            { clipPath: 'circle(16% at 50% 50%)' },
            {
                clipPath: 'circle(150% at 50% 50%)',
                ease: 'none',
                scrollTrigger: {
                    trigger: doctorSection,
                    start: 'top bottom',
                    end: 'top top',
                    scrub: 0.4
                }
            });

        if (images[0]) {
            gsap.fromTo(images[0],
                { scale: 1.15 },
                {
                    scale: 1,
                    ease: 'none',
                    scrollTrigger: {
                        trigger: doctorSection,
                        start: 'top bottom',
                        end: 'top top',
                        scrub: 0.4
                    }
                });
        }

        /* The start time of each doctor, used to sync the dots. */
        var starts = [0];

        var timeline = gsap.timeline({
            defaults: { ease: 'power2.inOut' },
            scrollTrigger: {
                trigger: doctorSection,
                start: 'top top',
                end: '+=' + (docs.length * 120) + '%',
                pin: true,
                scrub: 0.7,
                anticipatePin: 1,
                invalidateOnRefresh: true,
                onUpdate: function (self) {
                    var time = timeline.duration() * self.progress;
                    var index = 0;
                    for (var k = 0; k < starts.length; k++) {
                        if (time >= starts[k] - 0.001) index = k;
                    }
                    markActive(index);
                }
            }
        });

        /* Doctor 1 keeps its text visible from the first frame, so the card
           is never empty while the circle opens. */

        var slot = 2.1;
        docs.forEach(function (doc, i) {
            if (i === 0) return;
            var at = 1.6 + (i - 1) * slot;
            starts.push(at);

            /* Old text leaves while the next circle starts to open, so the
               card is never empty during the wipe. */
            timeline.to(lines[i - 1], {
                y: -28, autoAlpha: 0, duration: 0.5, stagger: 0.05
            }, at + 0.75);

            /* The next portrait grows out of the centre as a circle. */
            timeline.set(doc, { autoAlpha: 1, immediateRender: false }, at + 0.25);
            timeline.fromTo(masks[i],
                { clipPath: 'circle(0% at 50% 50%)' },
                { clipPath: 'circle(150% at 50% 50%)', duration: 1.5, ease: 'power2.inOut' },
                at + 0.25);
            if (images[i]) {
                timeline.fromTo(images[i],
                    { scale: 1.18 },
                    { scale: 1, duration: 1.7, ease: 'power2.out' },
                    at + 0.25);
            }
            timeline.fromTo(lines[i],
                { y: 40, autoAlpha: 0 },
                { y: 0, autoAlpha: 1, duration: 0.8, stagger: 0.1, ease: 'power3.out' },
                at + 1.15);

            /* Hide the old frame once the new one covers it. */
            timeline.set(docs[i - 1], { autoAlpha: 0, immediateRender: false }, at + 1.85);
        });

            markActive(0);
        }

        window.addEventListener('load', function () {
            ScrollTrigger.refresh();
        });
    }

    setupDoctorShowcase();

    /* ---------------- Subtle parallax on section photos ---------------- */
    function setupParallax() {
        if (reduceMotion || !window.gsap || !window.ScrollTrigger) return;
        gsap.registerPlugin(ScrollTrigger);
        gsap.utils.toArray('.nh-split-media').forEach(function (media) {
            var img = media.querySelector('img');
            if (!img) return;
            gsap.fromTo(img,
                { yPercent: -5, scale: 1.08 },
                {
                    yPercent: 5,
                    scale: 1.08,
                    ease: 'none',
                    scrollTrigger: {
                        trigger: media,
                        start: 'top bottom',
                        end: 'bottom top',
                        scrub: true
                    }
                });
        });
    }

    setupParallax();

    /* ---------------- Doctor profile modal ---------------- */
    window.openDoctorProfile = function (button) {
        var doc = {};
        try {
            doc = JSON.parse(button.getAttribute('data-doctor') || '{}');
        } catch (err) {
            doc = {};
        }
        var modal = document.getElementById('doctorProfileModal');
        if (!modal) return;

        function setText(id, value) {
            var el = document.getElementById(id);
            if (el) el.textContent = value || 'Not available';
        }

        var avatar = document.getElementById('doctorModalAvatar');
        if (avatar) {
            if (doc.image) {
                avatar.src = '/static/uploads/' + doc.image;
                avatar.style.display = 'block';
            } else {
                avatar.removeAttribute('src');
                avatar.style.display = 'none';
            }
        }

        setText('doctorModalName', doc.name);
        setText('doctorModalSpec', doc.specialization);
        setText('doctorModalDays', doc.available_days);
        setText('doctorModalTime', doc.available_time);
        setText('doctorModalEmail', doc.email);
        setText('doctorModalPhone', doc.phone);
        modal.classList.add('active');
    };

    window.closeDoctorProfile = function () {
        var modal = document.getElementById('doctorProfileModal');
        if (modal) modal.classList.remove('active');
    };

    var profileModal = document.getElementById('doctorProfileModal');
    if (profileModal) {
        profileModal.addEventListener('click', function (e) {
            if (e.target === this) window.closeDoctorProfile();
        });
    }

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
            window.location.href = '/appointments';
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
        window.closeDoctorProfile();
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
