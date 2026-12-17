/* Indoor hospital minimap: Leaflet + schematic floor plans, Google-Maps style. */
(function () {
    'use strict';

    var root = document.getElementById('hospitalMap');
    if (!root) return;

    var mapEl = root.querySelector('.mm-map');
    var summaryEl = root.querySelector('.mm-summary');
    var floorsEl = root.querySelector('.mm-floors');
    var stepsEl = root.querySelector('.mm-steps');
    var startSel = root.querySelector('.mm-start');
    var expandBtn = root.querySelector('.mm-expand');
    var closeBtn = root.querySelector('.mm-close');

    if (!window.L) {
        mapEl.innerHTML = '<div style="padding:24px;color:#64748b;font-size:.85rem">' +
            'The map library could not load. Check the internet connection and refresh.</div>';
        return;
    }

    var deptId = root.getAttribute('data-dept');
    if (!deptId || deptId === 'None' || deptId === 'null') {
        var deptSel = document.querySelector('select[name="dept"]');
        if (deptSel && deptSel.value) deptId = deptSel.value;
    }
    var map = L.map(mapEl, {
        crs: L.CRS.Simple,
        zoomControl: false,
        attributionControl: false,
        minZoom: -2,
        maxZoom: 3,
        zoomSnap: 0.25,
        zoomDelta: 0.5
    });
    L.control.zoom({ position: 'topright' }).addTo(map);

    var group = L.layerGroup().addTo(map);
    var data = null;
    var currentFloor = null;
    var backdrop = null;

    function latLng(floor, x, y) { return [floor.height - y, x]; }

    function el(tag, cls, text) {
        var node = document.createElement(tag);
        if (cls) node.className = cls;
        if (text !== undefined && text !== null) node.textContent = text;
        return node;
    }

    function floorById(id) {
        for (var i = 0; i < data.floors.length; i++) {
            if (data.floors[i].id === id) return data.floors[i];
        }
        return null;
    }

    function draw(floorId) {
        if (!data || !data.floors || !data.floors.length) return;
        currentFloor = floorById(floorId) || data.floors[0];
        if (!currentFloor) return;
        group.clearLayers();

        var bounds = L.latLngBounds([[0, 0], [currentFloor.height, currentFloor.width]]);
        L.imageOverlay(currentFloor.image, bounds, { interactive: false }).addTo(group);

        var segment = null;
        (data.route || []).forEach(function (seg) {
            if (seg.floor === currentFloor.id) segment = seg;
        });
        if (segment && segment.points.length > 1) {
            var pts = segment.points.map(function (p) { return latLng(currentFloor, p[0], p[1]); });
            L.polyline(pts, { color: '#ffffff', weight: 12, opacity: 0.95, lineCap: 'round', lineJoin: 'round' }).addTo(group);
            L.polyline(pts, { color: '#1a73e8', weight: 6, opacity: 1, lineCap: 'round', lineJoin: 'round' }).addTo(group);
        }

        (data.markers || []).forEach(function (m) {
            if (m.floor !== currentFloor.id) return;
            var html = m.destination
                ? '<div class="mm-pin"><b>' + m.room + '</b></div>'
                : '<div class="mm-dot"><b>' + m.room + '</b></div>';
            var size = m.destination ? [30, 30] : [18, 18];
            var icon = L.divIcon({ className: '', html: html, iconSize: size, iconAnchor: [size[0] / 2, size[0] / 2] });
            var marker = L.marker(latLng(currentFloor, m.x, m.y), { icon: icon, zIndexOffset: m.destination ? 600 : 100 })
                .addTo(group)
                .bindTooltip(m.name + ' · Room ' + m.room + ' · ' + m.wing,
                             { className: 'mm-tip', direction: 'top', offset: [0, -12] });
            if (m.destination) {
                marker.bindTooltip(m.name + ' · ' + m.room,
                                   { permanent: true, className: 'mm-tip', direction: 'top', offset: [0, -14] });
            } else {
                marker.on('click', function () {
                    deptId = String(m.department_id);
                    root.setAttribute('data-dept', deptId);
                    document.dispatchEvent(new CustomEvent('mm:dept', { detail: { deptId: deptId } }));
                    load(startSel.value);
                });
            }
        });

        var start = null;
        (data.facilities || []).forEach(function (f) {
            if (f.id === data.start.id) start = f;
        });
        if (start && start.floor === currentFloor.id) {
            var sIcon = L.divIcon({ className: '', html: '<div class="mm-start-dot"></div>',
                                    iconSize: [20, 20], iconAnchor: [10, 10] });
            L.marker(latLng(currentFloor, start.x, start.y), { icon: sIcon, zIndexOffset: 700 })
                .addTo(group)
                .bindTooltip('You are here', { permanent: true, className: 'mm-tip',
                                               direction: 'bottom', offset: [0, 12] });
        }

        map.fitBounds(bounds, { padding: [4, 4] });
        map.setMaxBounds(bounds.pad(0.2));

        Array.prototype.forEach.call(floorsEl.children, function (btn) {
            btn.classList.toggle('active', btn.getAttribute('data-floor') === currentFloor.id);
        });
        Array.prototype.forEach.call(stepsEl.children, function (li) {
            li.classList.toggle('done', li.getAttribute('data-floor') === currentFloor.id);
        });
    }

    function renderSummary() {
        summaryEl.innerHTML = '';
        var d = data.destination;
        var left = el('div');
        left.appendChild(el('div', 'mm-dest', d.department + ' — Room ' + d.room));
        left.appendChild(el('div', 'mm-meta', d.wing + ' · ' + d.floor_name + (d.doctor ? ' · ' + d.doctor : '')));
        var eta = el('div', 'mm-eta', data.minutes + ' min');
        eta.appendChild(el('span', null, data.distance_m + ' m walk'));
        summaryEl.appendChild(left);
        summaryEl.appendChild(eta);
    }

    function renderSteps() {
        stepsEl.innerHTML = '';
        (data.steps || []).forEach(function (s) {
            var li = el('li');
            li.setAttribute('data-floor', s.floor || 'G');
            var iconName = s.icon === 'lift' ? 'fa-elevator' : (s.icon === 'pin' ? 'fa-location-dot' : 'fa-person-walking');
            var dot = el('span', 'dot');
            var i = el('i', 'fas ' + iconName);
            dot.appendChild(i);
            li.appendChild(dot);
            li.appendChild(el('span', null, s.text));
            li.addEventListener('click', function () { draw(s.floor); });
            stepsEl.appendChild(li);
        });
        var note = el('p', 'mm-note', 'Schematic plan for wayfinding. Ask at reception if you are unsure.');
        stepsEl.appendChild(note);
    }

    function renderFloors() {
        floorsEl.innerHTML = '';
        if (!data.floors || data.floors.length < 2) return;  // single-floor building
        data.floors.forEach(function (f) {
            var btn = el('button', 'mm-floor', f.name);
            btn.type = 'button';
            btn.setAttribute('data-floor', f.id);
            btn.addEventListener('click', function () { draw(f.id); });
            floorsEl.appendChild(btn);
        });
    }

    function renderStarts() {
        startSel.innerHTML = '';
        (data.starts || []).forEach(function (s) {
            var opt = document.createElement('option');
            opt.value = s.id;
            opt.textContent = 'Start at ' + s.label;
            if (s.id === data.start.id) opt.selected = true;
            startSel.appendChild(opt);
        });
        startSel.style.display = (data.starts || []).length ? '' : 'none';
    }

    function load(start, _fallbackTried) {
        if (!deptId || deptId === 'None' || deptId === 'null') {
            var deptSel = document.querySelector('select[name="dept"]');
            if (deptSel && deptSel.value) deptId = deptSel.value;
        }
        // Fallback for setups where department table is missing/empty.
        if (!deptId || deptId === 'None' || deptId === 'null') deptId = '1';

        var url = '/api/map/' + encodeURIComponent(deptId) + (start ? '?from=' + encodeURIComponent(start) : '');
        fetch(url, { headers: { Accept: 'application/json' }, credentials: 'same-origin' })
            .then(function (r) {
                if (!r.ok) {
                    return r.text().then(function (t) {
                        throw new Error('HTTP ' + r.status + ': ' + (t || '').slice(0, 120));
                    });
                }
                return r.json();
            })
            .then(function (payload) {
                if (!payload || !payload.success) {
                    // If selected dept has no map data, retry with default dept 1.
                    if (!_fallbackTried && String(deptId) !== '1') {
                        deptId = '1';
                        load(start, true);
                        return;
                    }
                    summaryEl.innerHTML = '<div style="padding:8px 0;color:#64748b;font-size:.85rem">' +
                        ((payload && payload.message) || 'Map is not available for this department yet.') + '</div>';
                    return;
                }
                data = payload;
                try {
                    renderSummary();
                    renderSteps();
                    renderFloors();
                    renderStarts();
                    draw(payload.active_floor);
                } catch (renderErr) {
                    console.error('Map render error:', renderErr);
                    summaryEl.innerHTML = '<div style="padding:8px 0;color:#b91c1c;font-size:.85rem">Map loaded but could not be displayed. Please refresh (Ctrl+F5).</div>';
                    return;
                }
                // Leaflet needs a size nudge after layout/images settle.
                setTimeout(function () { try { map.invalidateSize(); } catch (e) {} }, 80);
                setTimeout(function () { try { map.invalidateSize(); } catch (e) {} }, 250);
                setTimeout(function () { try { map.invalidateSize(); } catch (e) {} }, 800);
            })
            .catch(function (err) {
                console.error('Map load error:', err);
                if (!_fallbackTried && String(deptId) !== '1') {
                    deptId = '1';
                    load(start, true);
                    return;
                }
                var detail = (err && err.message) ? String(err.message).replace(/[<>]/g, '') : 'Network error';
                summaryEl.innerHTML = '<div style="padding:8px 0;color:#64748b;font-size:.85rem">' +
                    'Could not load the map right now. Please refresh (Ctrl+F5).' +
                    '<div style="margin-top:6px;color:#94a3b8;font-size:.72rem">Details: ' + detail + '</div></div>';
            });
    }

    startSel.addEventListener('change', function () { load(startSel.value); });

    function openExpanded() {
        root.classList.add('is-expanded');
        backdrop = el('div', 'mm-backdrop');
        document.body.appendChild(backdrop);
        backdrop.addEventListener('click', closeExpanded);
        setTimeout(function () { map.invalidateSize(); }, 200);
    }
    function closeExpanded() {
        root.classList.remove('is-expanded');
        if (backdrop && backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
        backdrop = null;
        setTimeout(function () { map.invalidateSize(); }, 200);
    }
    if (expandBtn) expandBtn.addEventListener('click', openExpanded);
    if (closeBtn) closeBtn.addEventListener('click', closeExpanded);
    document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape' && root.classList.contains('is-expanded')) closeExpanded();
    });

    // When 3D view hides/shows the map, Leaflet must recalculate size.
    document.addEventListener('mm:view', function (e) {
        if (e.detail && e.detail.view === '2d') {
            setTimeout(function () { map.invalidateSize(); }, 60);
            setTimeout(function () { map.invalidateSize(); }, 260);
        }
    });
    window.addEventListener('resize', function () {
        if (!root.classList.contains('is-3d')) map.invalidateSize();
    });
    window.addEventListener('load', function () {
        if (!root.classList.contains('is-3d')) setTimeout(function () { map.invalidateSize(); }, 100);
    });

    load();
})();
