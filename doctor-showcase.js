/* Load after gsap.min.js and ScrollTrigger.min.js. Reads doctor details from your existing HTML. */
(() => {
  const section = document.querySelector('[data-doctor-showcase]');
  if (!section || !window.gsap || !window.ScrollTrigger) return; // page stays as a normal list
  gsap.registerPlugin(ScrollTrigger);

  const slides = gsap.utils.toArray('[data-doctor]', section);
  if (slides.length < 2) return;

  const preload = i => {
    const img = slides[i] && slides[i].querySelector('img');
    if (img) img.loading = 'eager';
  };

  // Desktop only, and only if the visitor has not asked for reduced motion.
  // matchMedia reverts tweens and triggers when the conditions stop matching.
  gsap.matchMedia().add(
    '(min-width: 992px) and (min-height: 600px) and (prefers-reduced-motion: no-preference)',
    () => {
      section.classList.add('ds-pinned');
      const counter = document.createElement('div');
      counter.className = 'ds-progress';
      counter.setAttribute('aria-hidden', 'true');
      section.appendChild(counter);
      let current = -1;
      const show = i => {
        if (i === current) return;
        current = i;
        counter.textContent = `${i + 1} / ${slides.length}`;
        slides.forEach((s, n) => { s.inert = n !== i; });
        preload(i + 1);
      };

      gsap.set(slides.slice(1), { autoAlpha: 0 });
      show(0);

      const tl = gsap.timeline({
        defaults: { ease: 'power2.inOut' },
        scrollTrigger: {
          trigger: section,
          start: 'top top',
          end: () => '+=' + slides.length * window.innerHeight * 0.8,
          pin: true,
          scrub: 0.6,
          snap: { snapTo: 'labelsDirectional', duration: { min: 0.2, max: 0.6 }, delay: 0.1 },
          anticipatePin: 1,
          invalidateOnRefresh: true,
          onUpdate: self => show(Math.min(slides.length - 1, Math.round(self.progress * tl.duration())))
        }
      });

      tl.addLabel('d0', 0);
      slides.slice(1).forEach((next, k) => {
        const prev = slides[k];
        const at = k + 0.2;
        tl.to(prev, { autoAlpha: 0, x: -60, duration: 0.35 }, at)
          .fromTo(next, { autoAlpha: 0 }, { autoAlpha: 1, duration: 0.45 }, at + 0.25)
          .fromTo(next.querySelector('img'),
            { x: 80, scale: 1.05, clipPath: 'inset(0 0 0 100%)' },
            { x: 0, scale: 1, clipPath: 'inset(0 0 0 0%)', duration: 0.55 }, at + 0.25)
          .fromTo(next.querySelectorAll('[data-doctor-text] > *'),
            { y: 30, opacity: 0 },
            { y: 0, opacity: 1, duration: 0.3, stagger: 0.05 }, at + 0.35)
          .addLabel('d' + (k + 1), k + 1);
      });
      tl.to({}, { duration: 0.4 }).addLabel('end'); // short hold on the last doctor

      return () => {
        section.classList.remove('ds-pinned');
        counter.remove();
        slides.forEach(s => { s.inert = false; });
      };
    }
  );

  window.addEventListener('load', () => ScrollTrigger.refresh());
})();
