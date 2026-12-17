/* Shows the new MediCare AI simulation inside the "Getting there" card.
 * The 2D and 3D views share one card, and the 3D view is the same
 * /simulation page used by staff (no second 3D implementation).
 */
(function () {
    'use strict';

    var root = document.getElementById('hospitalMap');
    if (!root) return;

    var sceneEl = root.querySelector('.mm-scene');
    var viewBtns = root.querySelectorAll('.mm-view-btn');
    if (!sceneEl || !viewBtns.length) return;

    var toolsEl = root.querySelector('.mm-scene-tools');
    var deptId = root.getAttribute('data-dept') || '';
    var iframe = null;

    function simulationUrl() {
        return '/simulation?embed=1' + (deptId ? '&dept=' + encodeURIComponent(deptId) : '');
    }

    function ensureFrame() {
        if (iframe) return iframe;
        iframe = document.createElement('iframe');
        iframe.title = 'Live 3D hospital simulation';
        iframe.setAttribute('allow', 'fullscreen');
        iframe.style.cssText = 'width:100%;height:100%;border:0;display:block;';
        iframe.src = simulationUrl();
        sceneEl.appendChild(iframe);
        return iframe;
    }

    function setView(view) {
        Array.prototype.forEach.call(viewBtns, function (b) {
            var on = b.getAttribute('data-view') === view;
            b.classList.toggle('is-active', on);
            b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });

        if (view === '3d') {
            ensureFrame();
            root.classList.add('is-3d');
            sceneEl.hidden = false;
            // The simulation page has its own camera controls.
            if (toolsEl) toolsEl.hidden = true;
        } else {
            root.classList.remove('is-3d');
            sceneEl.hidden = true;
            document.dispatchEvent(new CustomEvent('mm:view', { detail: { view: '2d' } }));
        }
    }

    Array.prototype.forEach.call(viewBtns, function (btn) {
        btn.addEventListener('click', function () {
            setView(btn.getAttribute('data-view'));
        });
    });

    // Another part of the page changed the selected department: reload the
    // frame so the 3D view focuses the same room.
    document.addEventListener('mm:dept', function (event) {
        var next = event.detail && event.detail.deptId;
        if (!next || String(next) === String(deptId)) return;
        deptId = String(next);
        if (iframe) iframe.src = simulationUrl();
    });
})();
