/* ============================================================
   SM Smart Hospital — Next-Level Motion & Micro-interactions v2
   GSAP 3.12+ ScrollTrigger choreography, 3D perspective card
   tilt, pointer spotlight glow, magnetic CTAs, KPI counters.
   ============================================================ */
(function () {
    'use strict';

    var reduceMotion = !!(window.matchMedia &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    var finePointer = !!(window.matchMedia &&
        window.matchMedia('(hover: hover) and (pointer: fine)').matches);

    /* ---------- 0. White ECG Heartbeat Preloader Intro ---------- */
    var preloader = document.getElementById('nhPreloader');
    if (preloader) {
        var bpmEl = document.getElementById('nhPreBpm');
        if (bpmEl && !reduceMotion) {
            var bpms = [68, 71, 74, 72];
            var bi = 0;
            var bpmTimer = window.setInterval(function () {
                bi = (bi + 1) % bpms.length;
                bpmEl.textContent = String(bpms[bi]);
            }, 450);
            window.setTimeout(function () { window.clearInterval(bpmTimer); }, 3100);
        }
        var dismissPreloader = function () {
            if (preloader.classList.contains('is-done')) return;
            preloader.classList.add('is-done');
            window.setTimeout(function () {
                if (preloader.parentNode) preloader.parentNode.removeChild(preloader);
            }, 750);
        };
        var delayMs = reduceMotion ? 220 : 3000;
        window.setTimeout(dismissPreloader, delayMs);
        window.setTimeout(dismissPreloader, 4500);
    }

    /* ---------- 0b. Interactive Symptom-to-Department Quick Triage ---------- */
    var triage = document.getElementById('nhTriage');
    if (triage) {
        var triageChips = Array.prototype.slice.call(triage.querySelectorAll('.nh-triage-chip'));
        var triageResult = document.getElementById('nhTriageResult');
        var tDept = document.getElementById('nhTriageDept');
        var tDesc = document.getElementById('nhTriageDesc');
        var tWait = document.getElementById('nhTriageWait');
        var tUrg = document.getElementById('nhTriageUrgency');
        var tCta = document.getElementById('nhTriageCta');

        triageChips.forEach(function (chip) {
            chip.addEventListener('click', function () {
                if (chip.classList.contains('is-active')) return;
                triageChips.forEach(function (c) {
                    var on = c === chip;
                    c.classList.toggle('is-active', on);
                    c.setAttribute('aria-selected', on ? 'true' : 'false');
                });
                var dept = chip.getAttribute('data-dept') || 'Consultation';
                var desc = chip.getAttribute('data-desc') || '';
                var wait = chip.getAttribute('data-wait') || '~15 min';
                var urg = chip.getAttribute('data-urgency') || 'Standard';
                var href = chip.getAttribute('data-action') || '/appointments';

                if (triageResult) triageResult.classList.add('is-swap');
                window.setTimeout(function () {
                    if (tDept) tDept.textContent = dept;
                    if (tDesc) tDesc.textContent = desc;
                    if (tWait) tWait.textContent = wait;
                    if (tUrg) {
                        tUrg.textContent = urg;
                        tUrg.setAttribute('data-urgency', urg);
                    }
                    if (tCta) {
                        tCta.setAttribute('href', href);
                        tCta.innerHTML = '<i data-lucide="calendar-plus" aria-hidden="true"></i> Book ' + dept;
                        if (window.lucide && typeof window.lucide.createIcons === 'function') {
                            window.lucide.createIcons();
                        }
                    }
                    if (triageResult) triageResult.classList.remove('is-swap');
                }, 130);
            });
        });
    }

    /* ---------- 0c. Tactile Button Click Ripple ---------- */
    if (!reduceMotion) {
        document.addEventListener('click', function (e) {
            var btn = e.target && e.target.closest ? e.target.closest('.nh-btn--primary, .nh-triage-chip, .btn-gold') : null;
            if (!btn) return;
            var rect = btn.getBoundingClientRect();
            var size = Math.max(rect.width, rect.height);
            var ripple = document.createElement('span');
            ripple.className = 'nh-ripple';
            ripple.style.width = size + 'px';
            ripple.style.height = size + 'px';
            ripple.style.left = (e.clientX - rect.left - size / 2) + 'px';
            ripple.style.top = (e.clientY - rect.top - size / 2) + 'px';
            if (window.getComputedStyle(btn).position === 'static') btn.style.position = 'relative';
            btn.style.overflow = 'hidden';
            btn.appendChild(ripple);
            window.setTimeout(function () { ripple.remove(); }, 600);
        });
    }

    /* ---------- 1. Pointer Spotlight Tracking ---------- */
    if (finePointer && !reduceMotion) {
        var spotlightSelector = '.nh-svc, .nh-pack, .nh-contact-card, .stat-card, .ph-stat';
        document.addEventListener('pointermove', function (e) {
            var card = e.target && e.target.closest ? e.target.closest(spotlightSelector) : null;
            if (!card) return;
            var rect = card.getBoundingClientRect();
            card.style.setProperty('--mx', (e.clientX - rect.left) + 'px');
            card.style.setProperty('--my', (e.clientY - rect.top) + 'px');
        }, { passive: true });
    }

    /* ---------- 2. Scroll Progress Bar, Navbar-Synced Marquee, Scroll-Spy & Back-to-Top ---------- */
    var progressBar = document.getElementById('nhScrollProgress');
    var navEl = document.getElementById('nhNav');
    var marqueeEl = document.getElementById('nhMarquee');
    var doctorsSection = document.getElementById('doctors');
    var backTopBtn = document.getElementById('nhBackTop');
    var navLinks = Array.prototype.slice.call(document.querySelectorAll('.nh-nav-links a[href^="#"]'));
    var spySections = navLinks.map(function (a) {
        var id = a.getAttribute('href').slice(1);
        return { link: a, el: id ? document.getElementById(id) : null };
    }).filter(function (s) { return !!s.el; });

    function syncNavHeight() {
        if (!navEl) return;
        /* While the header is sliding away it is rotated, so its bounding box
           is not the real height. Use the layout height in that state. */
        var h = document.body.classList.contains('is-doctors-focus')
            ? navEl.offsetHeight
            : Math.round(navEl.getBoundingClientRect().bottom);
        if (h > 0) document.documentElement.style.setProperty('--nh-nav-h', h + 'px');
    }

    /* The header pair (navbar + marquee) splits away while the specialists
       section sits under it: navbar slides left, marquee slides right.
       They return with the same transition when the section moves out. */
    var headerReturnTimer = null;
    function syncDoctorsHeader() {
        if (!doctorsSection) return;
        var desktop = !window.matchMedia || window.matchMedia('(min-width: 961px)').matches;
        var hide = false;
        if (desktop) {
            var pad = parseFloat(window.getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
            if (!(pad > 0)) pad = (navEl ? navEl.offsetHeight : 66) + 56;
            var band = pad + 8;
            var rect = doctorsSection.getBoundingClientRect();
            /* Small hysteresis so a tiny scroll near the edge does not blink. */
            var wasHidden = document.body.classList.contains('is-doctors-focus');
            var topLine = wasHidden ? band + 90 : band;
            hide = rect.top <= topLine && rect.bottom > band;
        }
        if (hide === document.body.classList.contains('is-doctors-focus')) return;

        /* Mark the way back so the fancy spring return runs only then. */
        if (!hide) {
            document.body.classList.add('is-header-return');
            window.clearTimeout(headerReturnTimer);
            headerReturnTimer = window.setTimeout(function () {
                document.body.classList.remove('is-header-return');
            }, 1200);
        } else {
            window.clearTimeout(headerReturnTimer);
            document.body.classList.remove('is-header-return');
        }
        document.body.classList.toggle('is-doctors-focus', hide);
    }

    /* Interactive ticker bar controls (prev / pause-play / next) */
    var tickerToggle = document.getElementById('nhTickerToggle');
    var tickerPrev = document.getElementById('nhTickerPrev');
    var tickerNext = document.getElementById('nhTickerNext');
    var tickerTrack = document.getElementById('nhMarqueeTrack');
    if (marqueeEl && tickerToggle) {
        tickerToggle.addEventListener('click', function () {
            var paused = marqueeEl.classList.toggle('is-paused');
            tickerToggle.setAttribute('aria-pressed', paused ? 'true' : 'false');
            tickerToggle.setAttribute('aria-label', paused ? 'Play ticker' : 'Pause ticker');
            tickerToggle.innerHTML = '<i data-lucide="' + (paused ? 'play' : 'pause') + '" aria-hidden="true"></i>';
            if (window.lucide && typeof window.lucide.createIcons === 'function') {
                window.lucide.createIcons();
            }
        });
    }
    var tickerNudge = 0;
    function nudgeTicker(delta) {
        if (!tickerTrack) return;
        tickerNudge = Math.max(-220, Math.min(220, tickerNudge + delta));
        if (tickerTrack.getAnimations) {
            var anims = tickerTrack.getAnimations();
            if (anims.length) {
                var t = Number(anims[0].currentTime) || 0;
                var nextT = t + (delta > 0 ? 4500 : -4500);
                if (nextT < 0) nextT = 34000;
                anims[0].currentTime = nextT;
            }
        }
    }
    if (tickerPrev) tickerPrev.addEventListener('click', function () { nudgeTicker(-1); });
    if (tickerNext) tickerNext.addEventListener('click', function () { nudgeTicker(1); });

    function syncScrollUI() {
        var y = window.scrollY;
        var stuck = y > 24;

        document.body.classList.toggle('is-nav-stuck', stuck);
        if (marqueeEl) marqueeEl.setAttribute('aria-hidden', stuck ? 'false' : 'true');
        if (backTopBtn) backTopBtn.classList.toggle('is-visible', y > 480);

        syncDoctorsHeader();
        syncNavHeight();

        if (progressBar && !reduceMotion) {
            var doc = document.documentElement;
            var max = doc.scrollHeight - window.innerHeight;
            var ratio = max > 0 ? Math.min(1, Math.max(0, y / max)) : 0;
            progressBar.style.transform = 'scaleX(' + ratio.toFixed(4) + ')';
        }

        if (spySections.length) {
            var probe = y + (navEl ? navEl.getBoundingClientRect().height : 66) + 96;
            var current = spySections[0];
            for (var i = 0; i < spySections.length; i++) {
                if (spySections[i].el.offsetTop <= probe) current = spySections[i];
            }
            spySections.forEach(function (s) {
                s.link.classList.toggle('is-current', s === current);
            });
        }
    }

    if (backTopBtn) {
        backTopBtn.addEventListener('click', function () {
            window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
        });
    }

    var scrollTicking = false;
    window.addEventListener('scroll', function () {
        if (scrollTicking) return;
        scrollTicking = true;
        var run = function () {
            scrollTicking = false;
            syncScrollUI();
        };
        /* rAF pauses in a hidden tab, so use a short timer there. */
        if (window.requestAnimationFrame && !document.hidden) {
            window.requestAnimationFrame(run);
        } else {
            window.setTimeout(run, 60);
        }
    }, { passive: true });
    window.addEventListener('resize', function () {
        syncScrollUI();
    }, { passive: true });
    window.addEventListener('load', syncScrollUI);
    syncScrollUI();

    /* ---------- 3. GSAP Choreography ---------- */
    function initMotion() {
        if (!window.gsap) return;
        var gsap = window.gsap;
        var hasST = !!window.ScrollTrigger;
        if (hasST) gsap.registerPlugin(window.ScrollTrigger);

        var mm = gsap.matchMedia();

        mm.add('(prefers-reduced-motion: no-preference)', function () {
            /* --- A. Public Homepage Choreography --- */
            if (document.body.classList.contains('nh-site')) {
                // Hero live pill & chips entrance
                gsap.from('.nh-live-pill, .nh-hero-chip', {
                    opacity: 0,
                    y: 14,
                    duration: 0.55,
                    stagger: 0.07,
                    delay: 0.12,
                    ease: 'power3.out',
                    clearProps: 'transform,opacity'
                });

                // Keep hero video playing smoothly with zero scroll-transform stutter
                var heroMedia = document.querySelector('.nh-hero-media video');
                if (heroMedia) {
                    heroMedia.addEventListener('pause', function () {
                        if (window.scrollY < window.innerHeight && !document.hidden) {
                            heroMedia.play().catch(function () {});
                        }
                    });
                }

                // Section heads reveal
                if (hasST) {
                    gsap.utils.toArray('.nh-section-head').forEach(function (head) {
                        if (head.getBoundingClientRect().top < window.innerHeight * 0.9) return;
                        gsap.from(head.children, {
                            opacity: 0,
                            y: 22,
                            duration: 0.6,
                            stagger: 0.08,
                            ease: 'power3.out',
                            clearProps: 'transform,opacity',
                            scrollTrigger: {
                                trigger: head,
                                start: 'top 86%',
                                once: true
                            }
                        });
                    });

                    // Split section media dramatic scale-in
                    gsap.utils.toArray('.nh-media-framed').forEach(function (frame) {
                        if (frame.getBoundingClientRect().top < window.innerHeight * 0.9) return;
                        gsap.from(frame, {
                            opacity: 0,
                            y: 28,
                            scale: 0.96,
                            duration: 0.72,
                            ease: 'power3.out',
                            clearProps: 'transform,opacity',
                            scrollTrigger: {
                                trigger: frame,
                                start: 'top 85%',
                                once: true
                            }
                        });
                    });

                    // FAQ & Stats cards stagger
                    var batchTargets = gsap.utils.toArray('.nh-faq details, .nh-stats--cinematic .nh-stat').filter(function (el) {
                        return el.getBoundingClientRect().top >= window.innerHeight * 0.92;
                    });
                    if (batchTargets.length) {
                        gsap.set(batchTargets, { opacity: 0, y: 20 });
                        window.ScrollTrigger.batch(batchTargets, {
                            start: 'top 88%',
                            once: true,
                            onEnter: function (batch) {
                                gsap.to(batch, {
                                    opacity: 1,
                                    y: 0,
                                    duration: 0.55,
                                    stagger: 0.07,
                                    ease: 'power3.out',
                                    clearProps: 'transform,opacity'
                                });
                            }
                        });
                    }
                }

                // 3D Perspective Tilt on Service / Package / Contact Cards (desktop only)
                if (finePointer) {
                    var tiltCards = document.querySelectorAll('.nh-svc, .nh-pack, .nh-contact-card');
                    tiltCards.forEach(function (card) {
                        var rxTo = gsap.quickTo(card, 'rotationX', { duration: 0.28, ease: 'power2.out' });
                        var ryTo = gsap.quickTo(card, 'rotationY', { duration: 0.28, ease: 'power2.out' });
                        var yTo = gsap.quickTo(card, 'y', { duration: 0.28, ease: 'power2.out' });
                        card.style.transformPerspective = '900px';

                        card.addEventListener('pointermove', function (e) {
                            var r = card.getBoundingClientRect();
                            var px = (e.clientX - r.left) / r.width - 0.5;
                            var py = (e.clientY - r.top) / r.height - 0.5;
                            rxTo(-py * 7);
                            ryTo(px * 7);
                            yTo(-6);
                        });
                        card.addEventListener('pointerleave', function () {
                            rxTo(0);
                            ryTo(0);
                            yTo(0);
                        });
                    });

                    // Magnetic primary CTAs (desktop pointer only)
                    var magneticTargets = document.querySelectorAll('.nh-hero-actions .nh-btn--primary, #nhTeamBook, .nh-cta-card .nh-btn--primary');
                    magneticTargets.forEach(function (btn) {
                        var xTo = gsap.quickTo(btn, 'x', { duration: 0.35, ease: 'power3.out' });
                        var yTo = gsap.quickTo(btn, 'y', { duration: 0.35, ease: 'power3.out' });
                        btn.addEventListener('pointermove', function (e) {
                            var r = btn.getBoundingClientRect();
                            xTo((e.clientX - r.left - r.width / 2) * 0.22);
                            yTo((e.clientY - r.top - r.height / 2) * 0.22);
                        });
                        btn.addEventListener('pointerleave', function () {
                            xTo(0);
                            yTo(0);
                        });
                    });
                }
            }

            /* --- B. Portal Pages Choreography --- */
            if (document.body.classList.contains('portal-body')) {
                var head = document.querySelector('.portal-page-head, .ph-head');
                if (head) {
                    gsap.from(head, {
                        opacity: 0,
                        y: 16,
                        duration: 0.5,
                        ease: 'power3.out',
                        clearProps: 'transform,opacity'
                    });
                }

                var stats = gsap.utils.toArray('.stat-card, .ph-stat');
                if (stats.length) {
                    gsap.from(stats, {
                        opacity: 0,
                        y: 20,
                        scale: 0.97,
                        duration: 0.5,
                        stagger: 0.06,
                        ease: 'power3.out',
                        clearProps: 'transform,opacity'
                    });
                }

                var journeySteps = gsap.utils.toArray('.journey-step');
                if (journeySteps.length) {
                    gsap.from(journeySteps, {
                        opacity: 0,
                        y: 14,
                        duration: 0.42,
                        stagger: 0.05,
                        delay: 0.1,
                        ease: 'power2.out',
                        clearProps: 'transform,opacity'
                    });
                }

                var panels = gsap.utils.toArray('.portal-panel, .ph-panel, .rx-card');
                if (panels.length) {
                    gsap.from(panels, {
                        opacity: 0,
                        y: 20,
                        duration: 0.52,
                        stagger: 0.07,
                        delay: 0.12,
                        ease: 'power3.out',
                        clearProps: 'transform,opacity'
                    });
                }

                // Animate pure-integer KPI counters in portals
                var kpis = document.querySelectorAll('.stat-info h4, .ph-stat .n, .metric .n');
                kpis.forEach(function (el) {
                    var raw = (el.textContent || '').trim();
                    if (!/^\d[\d,]*$/.test(raw)) return;
                    var target = parseInt(raw.replace(/,/g, ''), 10);
                    if (!target || target <= 0) return;
                    var obj = { val: 0 };
                    gsap.to(obj, {
                        val: target,
                        duration: 0.9,
                        ease: 'power2.out',
                        onUpdate: function () {
                            el.textContent = Math.round(obj.val).toLocaleString();
                        }
                    });
                });
            }
        });
    }

    /* ---------- 4. Soft scroll reveal for portal cards and list rows ---------- */
    function initScrollReveal() {
        if (reduceMotion || !('IntersectionObserver' in window)) return;

        var animated = ['animate-fadeInUp', 'animate-fadeInDown', 'animate-fadeInLeft', 'animate-fadeInRight', 'animate-scaleIn'];
        var selector = '.portal-body .card, .portal-body .rx-row, .portal-body .rx-history-item, ' +
            '.portal-body .apt-item, .portal-body .portal-card';

        var nodes = Array.prototype.slice.call(document.querySelectorAll(selector)).filter(function (el) {
            for (var i = 0; i < animated.length; i++) {
                if (el.classList.contains(animated[i])) return false;
            }
            var rect = el.getBoundingClientRect();
            return rect.height > 0 && rect.top >= window.innerHeight * 0.96;
        });
        if (!nodes.length) return;

        nodes.forEach(function (el) { el.classList.add('sr-reveal'); });

        var observer = null;
        var finish = function (el) {
            el.classList.add('sr-in');
            if (observer) observer.unobserve(el);
        };

        observer = new IntersectionObserver(function (entries) {
            entries.forEach(function (entry) {
                if (entry.isIntersecting) finish(entry.target);
            });
        }, { threshold: 0.06, rootMargin: '0px 0px -4% 0px' });

        nodes.forEach(function (el) { observer.observe(el); });

        // Safety net: never leave content hidden if the observer does not fire.
        window.setTimeout(function () {
            nodes.forEach(function (el) { finish(el); });
            if (observer) observer.disconnect();
            observer = null;
        }, 8000);
    }

    function initAll() {
        initScrollReveal();
        initMotion();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initAll);
    } else {
        initAll();
    }
})();
