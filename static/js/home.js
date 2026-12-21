/* ============================================================
   MediCare Hospital — public homepage behaviour
   Navigation dropdowns, mobile menu, reveal, counters,
   specialist stage, modals, patient login, hero video
   ============================================================ */
(function () {
    'use strict';

    var reduceMotion = !!(window.matchMedia &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches);

    function paintIcons() {
        if (window.lucide && typeof window.lucide.createIcons === 'function') {
            window.lucide.createIcons();
        }
    }
    paintIcons();

    /* ---------------- Toast ---------------- */
    window.showToast = function (type, message) {
        var box = document.getElementById('toastContainer');
        if (!box) {
            window.alert(message);
            return;
        }
        var icons = {
            success: 'circle-check',
            error: 'circle-x',
            warning: 'triangle-alert',
            info: 'info'
        };
        var toast = document.createElement('div');
        toast.className = 'toast toast-' + type;

        var icon = document.createElement('i');
        icon.setAttribute('data-lucide', icons[type] || icons.info);
        icon.setAttribute('aria-hidden', 'true');
        toast.appendChild(icon);
        toast.appendChild(document.createTextNode(' ' + message));

        toast.onclick = function () { toast.remove(); };
        box.appendChild(toast);
        paintIcons();
        setTimeout(function () {
            toast.style.opacity = '0';
            toast.style.transform = 'translateX(100%)';
            setTimeout(function () { toast.remove(); }, 300);
        }, 5000);
    };

    /* ---------------- Navbar scroll state ---------------- */
    var nav = document.getElementById('nhNav');
    var navToggle = document.getElementById('nhNavToggle');

    function syncNav() {
        if (nav) nav.classList.toggle('is-stuck', window.scrollY > 24);
    }
    window.addEventListener('scroll', syncNav, { passive: true });
    syncNav();

    /* ---------------- Desktop dropdowns ---------------- */
    var dropdowns = Array.prototype.slice.call(document.querySelectorAll('[data-dd]'));

    function closeDropdown(dd, returnFocus) {
        if (!dd) return;
        dd.classList.remove('is-open');
        var btn = dd.querySelector('.nh-dd-btn');
        if (btn) {
            btn.setAttribute('aria-expanded', 'false');
            if (returnFocus) btn.focus();
        }
    }

    function closeAllDropdowns(except, returnFocus) {
        dropdowns.forEach(function (dd) {
            if (dd !== except) closeDropdown(dd, returnFocus && dd.contains(document.activeElement));
        });
    }

    function openDropdown(dd) {
        closeAllDropdowns(dd, false);
        dd.classList.add('is-open');
        var btn = dd.querySelector('.nh-dd-btn');
        if (btn) btn.setAttribute('aria-expanded', 'true');
    }

    var hoverQuery = window.matchMedia ? window.matchMedia('(hover: hover) and (pointer: fine)') : null;

    dropdowns.forEach(function (dd) {
        var btn = dd.querySelector('.nh-dd-btn');
        var menu = dd.querySelector('.nh-dd-menu');
        if (!btn || !menu) return;

        var items = function () {
            return Array.prototype.slice.call(menu.querySelectorAll('a'));
        };

        btn.addEventListener('click', function (e) {
            e.preventDefault();
            if (dd.classList.contains('is-open')) {
                closeDropdown(dd, false);
            } else {
                openDropdown(dd);
            }
        });

        btn.addEventListener('keydown', function (e) {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                openDropdown(dd);
                var list = items();
                if (list.length) {
                    (e.key === 'ArrowDown' ? list[0] : list[list.length - 1]).focus();
                }
            }
        });

        menu.addEventListener('keydown', function (e) {
            var list = items();
            var idx = list.indexOf(document.activeElement);
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                list[(idx + 1) % list.length].focus();
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                list[(idx - 1 + list.length) % list.length].focus();
            } else if (e.key === 'Home') {
                e.preventDefault();
                list[0].focus();
            } else if (e.key === 'End') {
                e.preventDefault();
                list[list.length - 1].focus();
            } else if (e.key === 'Escape') {
                e.preventDefault();
                closeDropdown(dd, true);
            }
        });

        /* Hover open only on devices with a real pointer. */
        if (hoverQuery && hoverQuery.matches) {
            var hoverTimer = null;
            dd.addEventListener('mouseenter', function () {
                clearTimeout(hoverTimer);
                hoverTimer = setTimeout(function () { openDropdown(dd); }, 40);
            });
            dd.addEventListener('mouseleave', function () {
                clearTimeout(hoverTimer);
                if (!dd.contains(document.activeElement)) closeDropdown(dd, false);
            });
        }

        /* Close when focus moves outside the dropdown. */
        dd.addEventListener('focusout', function (e) {
            if (!dd.contains(e.relatedTarget)) closeDropdown(dd, false);
        });
    });

    document.addEventListener('click', function (e) {
        if (!e.target.closest('[data-dd]')) closeAllDropdowns(null, false);
    });

    /* ---------------- Mobile slide-out menu ---------------- */
    var mobileMenu = document.getElementById('nhMobileMenu');
    var mobileBackdrop = document.getElementById('nhMobileBackdrop');
    var mobileClose = document.getElementById('nhMobileClose');
    var lastFocused = null;

    function focusablesInMenu() {
        if (!mobileMenu) return [];
        return Array.prototype.slice.call(
            mobileMenu.querySelectorAll('a[href], button:not([disabled])')
        ).filter(function (el) {
            return el.offsetParent !== null;
        });
    }

    function openMobileMenu() {
        if (!mobileMenu) return;
        lastFocused = document.activeElement;
        mobileMenu.classList.add('is-open');
        mobileMenu.setAttribute('aria-hidden', 'false');
        if (mobileBackdrop) {
            mobileBackdrop.hidden = false;
            requestAnimationFrame(function () { mobileBackdrop.classList.add('is-open'); });
        }
        document.body.classList.add('nh-menu-open');
        if (navToggle) {
            navToggle.setAttribute('aria-expanded', 'true');
            navToggle.setAttribute('aria-label', 'Close menu');
        }
        if (mobileClose) mobileClose.focus();
    }

    function closeMobileMenu(returnFocus) {
        if (!mobileMenu) return;
        var wasOpen = mobileMenu.classList.contains('is-open');
        mobileMenu.classList.remove('is-open');
        mobileMenu.setAttribute('aria-hidden', 'true');
        if (mobileBackdrop) {
            mobileBackdrop.classList.remove('is-open');
            setTimeout(function () { mobileBackdrop.hidden = true; }, 210);
        }
        document.body.classList.remove('nh-menu-open');
        if (navToggle) {
            navToggle.setAttribute('aria-expanded', 'false');
            navToggle.setAttribute('aria-label', 'Open menu');
        }
        if (wasOpen && returnFocus && lastFocused && typeof lastFocused.focus === 'function') {
            lastFocused.focus();
        }
    }

    if (navToggle) {
        navToggle.addEventListener('click', function () {
            if (mobileMenu && mobileMenu.classList.contains('is-open')) closeMobileMenu(true);
            else openMobileMenu();
        });
    }
    if (mobileClose) mobileClose.addEventListener('click', function () { closeMobileMenu(true); });
    if (mobileBackdrop) mobileBackdrop.addEventListener('click', function () { closeMobileMenu(true); });

    if (mobileMenu) {
        /* Accordion sections inside the mobile menu. */
        Array.prototype.slice.call(mobileMenu.querySelectorAll('.nh-m-acc-btn')).forEach(function (btn) {
            btn.addEventListener('click', function () {
                var panel = document.getElementById(btn.getAttribute('aria-controls'));
                var isOpen = btn.getAttribute('aria-expanded') === 'true';
                btn.setAttribute('aria-expanded', isOpen ? 'false' : 'true');
                if (panel) panel.hidden = isOpen;
            });
        });

        /* Close after a navigation choice. Accordion buttons are not links. */
        mobileMenu.addEventListener('click', function (e) {
            var link = e.target.closest('a[href]');
            if (link) closeMobileMenu(false);
        });

        /* Keep keyboard focus inside the open panel. */
        mobileMenu.addEventListener('keydown', function (e) {
            if (e.key !== 'Tab') return;
            var list = focusablesInMenu();
            if (!list.length) return;
            var first = list[0];
            var last = list[list.length - 1];
            if (e.shiftKey && document.activeElement === first) {
                e.preventDefault();
                last.focus();
            } else if (!e.shiftKey && document.activeElement === last) {
                e.preventDefault();
                first.focus();
            }
        });
    }

    /* ---------------- Open patient login from any [data-open-login] ---------------- */
    document.addEventListener('click', function (e) {
        var trigger = e.target.closest('[data-open-login]');
        if (!trigger) return;
        e.preventDefault();
        closeAllDropdowns(null, false);
        closeMobileMenu(false);
        if (typeof window.openLogin === 'function') window.openLogin(trigger.getAttribute('data-open-login') || 'patient');
    });

    /* ---------------- Hero subtle entrance (GSAP, respects reduced-motion) ---------------- */
    if (!reduceMotion && window.gsap) {
        window.gsap.from('.nh-hero-copy > *', {
            opacity: 0,
            y: 18,
            duration: 0.65,
            stagger: 0.08,
            ease: 'power3.out',
            clearProps: 'transform,opacity'
        });
        window.gsap.from('.nh-hero-card', {
            opacity: 0,
            y: 22,
            duration: 0.7,
            delay: 0.18,
            ease: 'power3.out',
            clearProps: 'transform,opacity'
        });
    }

    /* ---------------- Reveal (staggered below-the-fold cards + .nh-reveal) ---------------- */
    var cardRevealTargets = Array.prototype.slice.call(
        document.querySelectorAll('.nh-spec, .nh-svc, .nh-pack, .nh-contact-card')
    ).filter(function (el) {
        return el.getBoundingClientRect().top >= window.innerHeight * 0.92;
    });
    cardRevealTargets.forEach(function (el, idx) {
        if (!reduceMotion && 'IntersectionObserver' in window) {
            el.classList.add('nh-reveal');
            el.style.transitionDelay = ((idx % 4) * 55) + 'ms';
        }
    });

    var revealItems = Array.prototype.slice.call(document.querySelectorAll('.nh-reveal'));
    if (revealItems.length && 'IntersectionObserver' in window && !reduceMotion) {
        var revealObserver = new IntersectionObserver(function (entries) {
            entries.forEach(function (entry) {
                if (entry.isIntersecting) {
                    entry.target.classList.add('is-visible');
                    revealObserver.unobserve(entry.target);
                }
            });
        }, { threshold: 0.08, rootMargin: '0px 0px -4% 0px' });
        revealItems.forEach(function (el) { revealObserver.observe(el); });
    } else {
        revealItems.forEach(function (el) { el.classList.add('is-visible'); });
    }

    /* ---------------- Statistics (real counts) ---------------- */
    var counters = Array.prototype.slice.call(document.querySelectorAll('.nh-count'));
    var countersDone = false;

    function showCounters() {
        counters.forEach(function (el) {
            var target = parseInt(el.getAttribute('data-target'), 10) || 0;
            el.textContent = target.toLocaleString();
        });
    }

    function runCounters() {
        if (countersDone) return;
        countersDone = true;
        if (reduceMotion) {
            showCounters();
            return;
        }
        counters.forEach(function (el) {
            var target = parseInt(el.getAttribute('data-target'), 10) || 0;
            var started = null;
            var duration = 1200;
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
            showCounters();
        }
    }

    /* ---------------- Specialist stage ---------------- */
    function setupTeamStage() {
        var stage = document.getElementById('nhTeamStage');
        if (!stage) return;

        var figures = Array.prototype.slice.call(stage.querySelectorAll('.nh-team-figure'));
        if (!figures.length) return;

        var total = figures.length;
        var current = 0;
        var first = true;

        var counter = document.getElementById('nhTeamCounter');
        var progressBar = document.getElementById('nhTeamProgress');
        var nameEl = document.getElementById('nhTeamName');
        var specEl = document.getElementById('nhTeamSpec');
        var deptEl = document.getElementById('nhTeamDept');
        var deptValue = document.getElementById('nhTeamDeptValue');
        var daysEl = document.getElementById('nhTeamDays');
        var timeEl = document.getElementById('nhTeamTime');
        var bioEl = document.getElementById('nhTeamBio');
        var floatDeptEl = document.getElementById('nhTeamFloatDept');
        var floatTimeEl = document.getElementById('nhTeamFloatTime');
        var teamSection = document.getElementById('doctors');
        var teamInfo = teamSection ? teamSection.querySelector('.nh-team-info') : null;
        var scrollPinned = false;
        var pinTrigger = null;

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
            if (floatDeptEl) floatDeptEl.textContent = d.dept || 'Specialist';
            if (floatTimeEl) floatTimeEl.textContent = d.time || 'By appointment';
            if (bioEl) {
                /* Only facts that exist in the database. */
                bioEl.textContent = d.dept
                    ? d.dept + ' specialist at SM Smart Hospital.' + (d.days ? ' Consulting on ' + d.days + '.' : '')
                    : 'Medical specialist at SM Smart Hospital.';
            }
        }

        function layout() {
            var width = stage.clientWidth || 900;
            var unit = Math.max(125, Math.min(275, width * 0.23));
            if (width < 640) unit = Math.max(92, width * 0.3);

            var dockBtns = document.querySelectorAll('#nhTeamDock .nh-team-dock-btn');
            dockBtns.forEach(function (btn, idx) {
                var active = idx === current;
                btn.classList.toggle('is-active', active);
                btn.setAttribute('aria-selected', active ? 'true' : 'false');
            });

            figures.forEach(function (fig, i) {
                var off = i - current;
                if (off > total / 2) off -= total;
                if (off < -total / 2) off += total;
                var abs = Math.abs(off);
                var dir = off === 0 ? 0 : (off > 0 ? 1 : -1);
                var x = dir * (abs === 1 ? unit : unit * 1.62);
                var z = abs === 0 ? 140 : abs === 1 ? -45 : -210;
                var rotY = dir * (abs === 0 ? 0 : abs === 1 ? -22 : -36);
                var scale = abs === 0 ? 1.04 : abs === 1 ? 0.8 : 0.6;
                var y = abs === 0 ? 0 : abs === 1 ? 6 : 14;
                var hidden = abs > 2 || (width < 640 && abs > 1);

                fig.classList.toggle('is-current', abs === 0);
                fig.classList.toggle('is-side', abs === 1);
                fig.classList.toggle('is-far', abs === 2);
                fig.classList.toggle('is-off', hidden);
                fig.style.zIndex = String(30 - abs * 6);
                fig.setAttribute('aria-pressed', abs === 0 ? 'true' : 'false');
                fig.style.transform =
                    'translateX(-50%) translate3d(' + x + 'px, ' + y + 'px, ' + z + 'px) ' +
                    'rotateY(' + rotY + 'deg) scale(' + scale + ')';
            });

            if (counter) counter.textContent = pad(current + 1) + ' / ' + pad(total);
            if (progressBar) {
                progressBar.style.width = (((current + 1) / total) * 100).toFixed(1) + '%';
            }

            if (first) {
                first = false;
                /* Enable 3D transform transitions after the first placement. */
                requestAnimationFrame(function () {
                    figures.forEach(function (fig) { fig.classList.add('is-ready'); });
                });
            }
        }

        /* Auto advance every 2 seconds, paused off screen, on hover or hidden tab. */
        var AUTO_MS = 2000;
        var autoTimer = null;
        var autoPaused = false;
        var inView = false;

        function scheduleAuto() {
            clearTimeout(autoTimer);
            autoTimer = setTimeout(function () {
                if (inView && !autoPaused && !document.hidden) select(current + 1);
                else scheduleAuto();
            }, AUTO_MS);
        }

        function preloadAdjacent(index) {
            var nextFig = figures[(index + 1) % total];
            if (!nextFig) return;
            var img = nextFig.querySelector('img');
            if (img && img.getAttribute('src')) {
                var pre = new Image();
                pre.src = img.getAttribute('src');
            }
        }

        function animateInfoIn() {
            if (reduceMotion || !window.gsap || !teamInfo) return;
            window.gsap.fromTo(
                teamInfo.querySelectorAll('.nh-team-kicker, .nh-team-name, .nh-team-role, .nh-team-bio, .nh-team-facts'),
                { opacity: 0, y: 14, rotateX: -12, transformPerspective: 800 },
                { opacity: 1, y: 0, rotateX: 0, duration: 0.44, stagger: 0.045, ease: 'power3.out', overwrite: true, clearProps: 'transform,opacity' }
            );
        }

        function select(index) {
            var nextIdx = ((index % total) + total) % total;
            if (nextIdx === current && !first) return;
            current = nextIdx;
            layout();
            paint(figures[current]);
            preloadAdjacent(current);
            if (!first) animateInfoIn();
            scheduleAuto();
        }

        figures.forEach(function (fig, i) {
            fig.addEventListener('click', function () {
                if (i !== current) select(i);
            });
        });

        var dockBtns = Array.prototype.slice.call(document.querySelectorAll('#nhTeamDock .nh-team-dock-btn'));
        dockBtns.forEach(function (btn) {
            btn.addEventListener('click', function () {
                var idx = parseInt(btn.getAttribute('data-index'), 10);
                if (!isNaN(idx) && idx !== current) select(idx);
            });
        });

        var prev = document.getElementById('nhTeamPrev');
        var next = document.getElementById('nhTeamNext');
        if (prev) prev.addEventListener('click', function () { select(current - 1); });
        if (next) next.addEventListener('click', function () { select(current + 1); });

        if ('IntersectionObserver' in window) {
            new IntersectionObserver(function (entries) {
                inView = !!entries[0].isIntersecting;
            }, { threshold: 0.25 }).observe(stage);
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

    window.openLogin = function (type) {
        var loginType = type || 'patient';
        var overlay = document.getElementById('loginOverlay');
        if (!overlay) return;
        overlay.classList.add('active');

        setLoginMessage('');

        var title = document.getElementById('loginModalTitle');
        var faceTab = document.getElementById('faceTab');
        var manualTab = document.getElementById('manualTab');
        var doctorTab = document.getElementById('doctorTab');

        if (loginType === 'doctor') {
            if (title) title.textContent = 'Staff Login';
            if (faceTab) faceTab.style.display = 'none';
            if (manualTab) manualTab.style.display = 'none';
            if (doctorTab) doctorTab.style.display = 'inline-flex';
            window.showLoginTab('doctor');
        } else {
            if (title) title.textContent = 'Patient Login';
            if (faceTab) faceTab.style.display = 'inline-flex';
            if (manualTab) manualTab.style.display = 'inline-flex';
            if (doctorTab) doctorTab.style.display = 'none';
            window.showLoginTab('face');
            startLoginCamera();
        }

        if (document.body) document.body.style.overflow = 'hidden';
        if (title && title.parentNode) {
            title.insertAdjacentHTML('afterbegin', '<i data-lucide="log-in" aria-hidden="true"></i> ');
            paintIcons();
        }
    };

    function setLoginMessage(text, ok) {
        var el = document.getElementById('loginMessage');
        if (!el) return;
        el.textContent = text || '';
        el.className = 'nh-login-message' + (text ? (ok ? ' is-ok' : ' is-err') : '');
    }
    window.setLoginMessage = setLoginMessage;

    window.closeLogin = function () {
        var overlay = document.getElementById('loginOverlay');
        if (overlay) overlay.classList.remove('active');
        stopLoginCamera();
        setLoginMessage('');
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
            if (status) status.textContent = 'Camera not supported on this browser';
            return;
        }
        stopLoginCamera();
        navigator.mediaDevices.getUserMedia({ video: { width: 320, height: 240, facingMode: 'user' } })
            .then(function (stream) {
                loginStream = stream;
                video.srcObject = stream;
            })
            .catch(function () {
                if (status) status.textContent = 'Camera access denied. Use ID or email.';
            });
    }

    function stopLoginCamera() {
        if (loginStream) {
            loginStream.getTracks().forEach(function (track) { track.stop(); });
            loginStream = null;
        }
    }

    function goAfterLogin() {
        /* Every patient login goes to the patient dashboard. */
        window.pendingAppointmentRedirect = false;
        window.pendingDoctorId = '';
        window.location.href = '/dashboard';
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
        if (status) status.textContent = 'Recognizing face...';
        setLoginMessage('');

        fetch('/face-login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ image: imageData })
        })
            .then(function (r) { return r.json(); })
            .then(function (result) {
                if (result.success) {
                    var okName = result.name ? ', ' + result.name : '';
                    if (status) status.textContent = 'Welcome back' + okName + '.';
                    stopLoginCamera();
                    window.showPatientLoginSuccess(result.name, goAfterLogin, document.querySelector('#loginOverlay .login-modal'));
                } else {
                    if (status) status.textContent = result.message || 'Face not recognized';
                    setLoginMessage(result.message || 'Face not recognized', false);
                }
            })
            .catch(function () {
                if (status) status.textContent = 'Connection error';
                setLoginMessage('Connection error. Please try again.', false);
            });
    };

    window.manualLogin = function (event) {
        event.preventDefault();
        var input = document.getElementById('loginPatientId');
        var value = input ? input.value.trim() : '';
        if (!value) {
            setLoginMessage('Please enter your patient ID or email.', false);
            return;
        }
        var btn = document.querySelector('#manualLogin button[type="submit"]');
        if (btn) btn.disabled = true;
        setLoginMessage('');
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
                    window.showPatientLoginSuccess(result.name, goAfterLogin, document.querySelector('#loginOverlay .login-modal'));
                } else {
                    if (btn) btn.disabled = false;
                    setLoginMessage(result.message || 'Patient not found', false);
                }
            })
            .catch(function () {
                if (btn) btn.disabled = false;
                setLoginMessage('Connection error. Please try again.', false);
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
        closeAllDropdowns(null, false);
        if (mobileMenu && mobileMenu.classList.contains('is-open')) {
            closeMobileMenu(true);
            return;
        }
        window.closeLogin();
        window.closeBookOptionsModal();
    });

    /* ---------------- Hero video ---------------- */
    var heroVideo = document.getElementById('nhHeroVideo');
    if (heroVideo) {
        if (reduceMotion) {
            /* Keep the poster image; do not autoplay. */
            heroVideo.removeAttribute('autoplay');
            heroVideo.style.display = 'none';
        } else {
            var playAttempt = heroVideo.play();
            if (playAttempt && typeof playAttempt.catch === 'function') {
                playAttempt.catch(function () { /* poster image stays visible */ });
            }
            heroVideo.addEventListener('error', function () {
                heroVideo.style.display = 'none';
            });
            var lastSource = heroVideo.querySelector('source:last-of-type');
            if (lastSource) {
                lastSource.addEventListener('error', function () {
                    heroVideo.style.display = 'none';
                });
            }
        }
    }

    /* ---------------- Departments showcase video ---------------- */
    var dshow = document.getElementById('nhDshow');
    if (dshow) {
        var dshowVideo = document.getElementById('nhDshowVideo');
        var dshowCopy = document.getElementById('nhDshowCopy');
        var dshowName = document.getElementById('nhDshowName');
        var dshowText = document.getElementById('nhDshowText');
        var dshowIndex = document.getElementById('nhDshowIndex');
        var dshowCta = document.getElementById('nhDshowCta');
        var dshowStepEls = Array.prototype.slice.call(dshow.querySelectorAll('.nh-dshow-step'));
        var dshowScenes = dshowStepEls.map(function (btn) {
            var startRaw = btn.getAttribute('data-start');
            return {
                el: btn,
                start: startRaw === null || startRaw === '' ? null : parseFloat(startRaw),
                slug: btn.getAttribute('data-slug') || '',
                name: btn.getAttribute('data-name') || '',
                text: btn.getAttribute('data-text') || '',
                img: btn.getAttribute('data-img') || ''
            };
        });

        /* Scenes that are inside the video, in play order. */
        var dshowVideoScenes = dshowScenes.filter(function (scene) {
            return typeof scene.start === 'number' && isFinite(scene.start);
        }).sort(function (a, b) { return a.start - b.start; });

        /* Extra scenes (no video part, e.g. dermatology) go before orthopaedics. */
        var dshowOrder = dshowVideoScenes.slice();
        dshowScenes.forEach(function (scene) {
            if (scene.start !== null) return;
            var at = dshowOrder.length;
            for (var i = 0; i < dshowOrder.length; i++) {
                if (dshowOrder[i].slug === 'orthopaedics') { at = i; break; }
            }
            dshowOrder.splice(at, 0, scene);
        });

        /* Two image layers cover a video seek, and stand in when video cannot run. */
        var dshowImgEls = [
            document.getElementById('nhDshowImgA'),
            document.getElementById('nhDshowImgB')
        ].filter(Boolean);
        var dshowImgIndex = 1;
        var dshowImgUrl = '';

        function dshowSetImage(url) {
            if (!url || !dshowImgEls.length || url === dshowImgUrl) return;
            dshowImgUrl = url;
            var nextIdx = dshowImgIndex === 0 ? 1 : 0;
            var next = dshowImgEls[nextIdx];
            var prev = dshowImgEls[dshowImgIndex];
            if (!next) { next = dshowImgEls[0]; nextIdx = 0; prev = null; }
            next.src = url;
            next.classList.add('is-active');
            if (prev && prev !== next) prev.classList.remove('is-active');
            dshowImgIndex = nextIdx;
        }

        var dshowPreloaded = false;
        function dshowPreloadImages() {
            if (dshowPreloaded) return;
            dshowPreloaded = true;
            dshowScenes.forEach(function (scene) {
                if (!scene.img) return;
                var im = new Image();
                im.src = scene.img;
            });
        }

        var dshowCurrent = null;
        var dshowPinned = null;
        var dshowSeeking = false;
        var dshowHoldTimer = null;
        var dshowTimer = null;
        var dshowTimerIndex = 0;

        function dshowNumber(scene) {
            for (var i = 0; i < dshowOrder.length; i++) {
                if (dshowOrder[i] === scene) return i + 1;
            }
            return 1;
        }

        function dshowRender(scene, force) {
            if (!scene) return;
            if (!force && scene === dshowCurrent) return;
            dshowCurrent = scene;
            dshowSetImage(scene.img);
            if (dshowName) dshowName.textContent = scene.name;
            if (dshowText) dshowText.textContent = scene.text;
            if (dshowIndex) dshowIndex.textContent = ('0' + dshowNumber(scene)).slice(-2);
            if (dshowCta) {
                var isPharmacy = scene.slug === 'pharmacy';
                dshowCta.setAttribute('href', isPharmacy ? '/pharmacy-login' : '#appointment');
                dshowCta.textContent = isPharmacy ? 'Open pharmacy' : 'Book a consultation';
            }
            dshowStepEls.forEach(function (btn) {
                var on = btn === scene.el;
                btn.classList.toggle('is-active', on);
                if (on) btn.setAttribute('aria-current', 'true');
                else btn.removeAttribute('aria-current');
            });
            if (dshowCopy && !reduceMotion) {
                dshowCopy.classList.remove('is-enter');
                void dshowCopy.offsetWidth;
                dshowCopy.classList.add('is-enter');
            }
        }

        function dshowRestartFill(scene) {
            if (!scene || !scene.el) return;
            scene.el.classList.remove('is-active');
            void scene.el.offsetWidth;
            scene.el.classList.add('is-active');
        }

        function dshowSceneAt(t) {
            var found = dshowVideoScenes.length ? dshowVideoScenes[0] : null;
            for (var i = 0; i < dshowVideoScenes.length; i++) {
                if (t >= dshowVideoScenes[i].start) found = dshowVideoScenes[i];
            }
            return found;
        }

        function dshowVideoReady() {
            return !!(dshowVideo && !dshowVideo.error && dshowVideo.querySelector('source'));
        }

        function dshowHold() {
            dshow.classList.add('is-hold');
            if (dshowHoldTimer) window.clearTimeout(dshowHoldTimer);
        }

        function dshowReleaseHold() {
            dshowSeeking = false;
            if (dshowHoldTimer) {
                window.clearTimeout(dshowHoldTimer);
                dshowHoldTimer = null;
            }
            if (!dshowPinned) dshow.classList.remove('is-hold');
        }

        function dshowSync() {
            if (!dshowVideo || dshowVideo.error || dshowPinned || dshowSeeking) return;
            /* The film is running: drop the still picture that covered a seek. */
            if (!dshowVideo.paused && dshowVideo.currentTime > 0 && dshow.classList.contains('is-hold')) {
                dshowReleaseHold();
            }
            dshowRender(dshowSceneAt(dshowVideo.currentTime || 0));
        }

        function dshowStopTimer() {
            if (dshowTimer) {
                window.clearInterval(dshowTimer);
                dshowTimer = null;
            }
        }

        function dshowStartInterval(index) {
            dshowStopTimer();
            if (!dshowOrder.length) return;
            dshowTimerIndex = index;
            dshowTimer = window.setInterval(function () {
                dshowTimerIndex = (dshowTimerIndex + 1) % dshowOrder.length;
                dshowRender(dshowOrder[dshowTimerIndex], true);
            }, 2500);
        }

        function dshowStartTimer() {
            if (dshowTimer || !dshowOrder.length) return;
            dshowPreloadImages();
            dshowRender(dshowOrder[0], true);
            dshowStartInterval(0);
        }

        function dshowPlay() {
            if (!dshow || reduceMotion) return;
            if (!dshowVideoReady()) {
                dshow.classList.add('is-fallback');
                dshowStartTimer();
                return;
            }
            if (dshowPinned) return;
            if (!dshowVideo.dataset.started) {
                dshowVideo.dataset.started = '1';
                try { dshowVideo.currentTime = dshowOrder[0].start + 0.2; } catch (err) { /* ignore */ }
            }
            dshow.classList.remove('is-fallback');
            dshowStopTimer();
            dshowAttemptPlay();
        }

        function dshowAttemptPlay() {
            var attempt = dshowVideo.play();
            if (attempt && typeof attempt.catch === 'function') {
                attempt.catch(function (err) {
                    /* Only a blocked autoplay falls back; a pause or seek abort does not. */
                    if (err && err.name === 'NotAllowedError') {
                        dshow.classList.add('is-fallback');
                        dshowStartTimer();
                    }
                });
            }
        }

        function dshowSelect(scene) {
            if (!scene) return;
            dshowRender(scene, true);
            dshowRestartFill(scene);
            if (!dshowVideoReady()) {
                dshow.classList.add('is-fallback');
                dshowStartInterval(Math.max(0, dshowOrder.indexOf(scene)));
                return;
            }
            /* No video part (dermatology): pause the film and keep the picture. */
            if (scene.start === null) {
                dshowPinned = scene;
                dshow.classList.add('is-image');
                dshowHold();
                dshowStopTimer();
                if (!dshowVideo.paused) dshowVideo.pause();
                return;
            }
            dshowPinned = null;
            dshow.classList.remove('is-image');
            dshowSeeking = true;
            dshowHold();
            try { dshowVideo.currentTime = scene.start + 0.2; } catch (err) { /* ignore */ }
            dshowHoldTimer = window.setTimeout(dshowReleaseHold, 1400);
            if (dshowVideo.paused) dshowAttemptPlay();
        }

        dshowPreloadImages();

        if (reduceMotion) {
            dshow.classList.add('is-static');
            dshowRender(dshowOrder[0] || dshowScenes[0], true);
        } else if (!dshowVideo) {
            dshow.classList.add('is-fallback');
            dshowRender(dshowOrder[0] || dshowScenes[0], true);
            if ('IntersectionObserver' in window) {
                var dshowStillObserver = new IntersectionObserver(function (entries) {
                    entries.forEach(function (entry) {
                        if (entry.isIntersecting) dshowStartTimer();
                        else dshowStopTimer();
                    });
                }, { threshold: 0.25 });
                dshowStillObserver.observe(dshow);
            } else {
                dshowStartTimer();
            }
        } else {
            dshowRender(dshowSceneAt(dshowOrder.length ? dshowOrder[0].start : 0), true);
            dshowVideo.addEventListener('timeupdate', dshowSync);
            dshowVideo.addEventListener('seeked', function () {
                if (dshowSeeking) window.setTimeout(dshowReleaseHold, 140);
            });
            dshowVideo.addEventListener('playing', function () {
                dshow.classList.remove('is-fallback');
                dshowStopTimer();
                if (dshowHoldTimer) {
                    window.clearTimeout(dshowHoldTimer);
                    dshowHoldTimer = null;
                }
                window.setTimeout(function () {
                    if (!dshowSeeking) dshowReleaseHold();
                }, 160);
            });
            dshowVideo.addEventListener('play', dshowStopTimer);
            dshowVideo.addEventListener('error', function () {
                dshow.classList.add('is-fallback');
                dshowStartTimer();
            });
            var dshowSource = dshowVideo.querySelector('source');
            if (dshowSource) {
                dshowSource.addEventListener('error', function () {
                    dshow.classList.add('is-fallback');
                    dshowStartTimer();
                });
            }
            if ('IntersectionObserver' in window) {
                var dshowObserver = new IntersectionObserver(function (entries) {
                    entries.forEach(function (entry) {
                        if (entry.isIntersecting) {
                            dshowPlay();
                        } else if (!dshowVideo.paused && !dshowPinned) {
                            dshowVideo.pause();
                        }
                    });
                }, { threshold: 0.25 });
                dshowObserver.observe(dshow);
            } else {
                dshowPlay();
            }
        }

        dshowStepEls.forEach(function (btn) {
            btn.addEventListener('click', function () {
                var scene = null;
                for (var i = 0; i < dshowScenes.length; i++) {
                    if (dshowScenes[i].el === btn) { scene = dshowScenes[i]; break; }
                }
                dshowSelect(scene);
            });
        });
    }

    /* ---------------- Scroll progress line ---------------- */
    var progressBar = document.getElementById('nhScrollProgress');
    function updateScrollProgress() {
        if (!progressBar) return;
        var doc = document.documentElement;
        var max = Math.max(1, doc.scrollHeight - window.innerHeight);
        var p = Math.max(0, Math.min(1, window.scrollY / max));
        progressBar.style.transform = 'scaleX(' + p.toFixed(4) + ')';
    }
    var progressFrame = 0;
    window.addEventListener('scroll', function () {
        if (progressFrame) return;
        progressFrame = window.requestAnimationFrame(function () {
            progressFrame = 0;
            updateScrollProgress();
        });
    }, { passive: true });
    window.addEventListener('resize', updateScrollProgress);
    updateScrollProgress();

    /* ---------------- Section paging on wheel ---------------- */
    var pager = { locked: false, animating: false, accum: 0, idleTimer: null, animToken: 0 };

    function pagerYield(target) {
        if (document.body.classList.contains('nh-menu-open')) return true;
        if (document.body.style.overflow === 'hidden') return true;
        var overlay = document.getElementById('loginOverlay');
        if (overlay && overlay.classList.contains('active')) return true;
        if (target && target.closest && target.closest('.chatbot-panel, .login-modal, #nhMobileMenu, .nh-dd-menu, input, textarea, select')) return true;
        return false;
    }

    function pagerStops() {
        var vh = window.innerHeight;
        var maxScroll = Math.max(0, document.documentElement.scrollHeight - vh);
        var nav = document.getElementById('nhNav');
        var navH = nav ? nav.getBoundingClientRect().height : 64;
        var offset = navH + 20;
        var avail = vh - offset;
        var els = document.querySelectorAll('body > header.nh-hero, body > section, body > footer');
        var stops = [0];
        Array.prototype.forEach.call(els, function (el) {
            var cs = window.getComputedStyle(el);
            if (cs.display === 'none' || cs.position === 'fixed') return;
            var rect = el.getBoundingClientRect();
            var h = rect.height;
            if (h < 100) return;
            var top = rect.top + window.scrollY;
            var bottom = top + h;
            if (el.classList.contains('nh-hero')) { stops.push(0); return; }
            if (h <= avail + 16) {
                stops.push(top - offset);
            } else if (h <= vh + 8) {
                /* Full-screen sections align with the top of the screen. */
                stops.push(top);
            } else {
                /* Tall sections get one full screen at a time. */
                var p = top - offset;
                stops.push(p);
                var step = Math.max(220, avail - 16);
                var guard = 0;
                while (p + vh < bottom - 16 && guard < 12) {
                    p += step;
                    stops.push(p);
                    guard++;
                }
            }
        });
        stops.push(maxScroll);
        stops = stops.map(function (s) {
            return Math.max(0, Math.min(maxScroll, Math.round(s)));
        });
        stops.sort(function (a, b) { return a - b; });
        var out = [];
        stops.forEach(function (s) {
            if (!out.length || s - out[out.length - 1] > 48) out.push(s);
            else if (s === maxScroll) out[out.length - 1] = s;
        });
        if (out.length && out[out.length - 1] !== maxScroll) out.push(maxScroll);
        return out;
    }

    function pagerEase(t) {
        return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    }

    function pagerScrollTo(target) {
        var startY = window.scrollY;
        var dist = target - startY;
        if (Math.abs(dist) < 2) return;
        var duration = Math.max(420, Math.min(900, Math.abs(dist) * 0.45 + 280));
        var token = ++pager.animToken;
        var startTime = null;
        pager.animating = true;
        function frame(now) {
            if (token !== pager.animToken) return;
            if (startTime === null) startTime = now;
            var t = Math.min(1, (now - startTime) / duration);
            window.scrollTo({ top: Math.round(startY + dist * pagerEase(t)), behavior: 'instant' });
            if (t < 1) {
                window.requestAnimationFrame(frame);
            } else if (token === pager.animToken) {
                pager.animating = false;
            }
        }
        window.requestAnimationFrame(frame);
    }

    function pagerMove(dir) {
        var stops = pagerStops();
        var y = window.scrollY;
        var target = null;
        var i;
        if (dir > 0) {
            for (i = 0; i < stops.length; i++) {
                if (stops[i] > y + 8) { target = stops[i]; break; }
            }
            if (target === null) target = stops[stops.length - 1];
        } else {
            for (i = stops.length - 1; i >= 0; i--) {
                if (stops[i] < y - 8) { target = stops[i]; break; }
            }
            if (target === null) target = 0;
        }
        if (target !== null && Math.abs(target - y) >= 2) pagerScrollTo(target);
    }

    function pagerCancel() {
        pager.animToken++;
        pager.animating = false;
        pager.locked = false;
        pager.accum = 0;
        if (pager.idleTimer) {
            window.clearTimeout(pager.idleTimer);
            pager.idleTimer = null;
        }
    }

    function pagerTouchIdle() {
        if (pager.idleTimer) window.clearTimeout(pager.idleTimer);
        pager.idleTimer = window.setTimeout(function () {
            pager.locked = false;
            pager.accum = 0;
            pager.idleTimer = null;
        }, 160);
    }

})();
