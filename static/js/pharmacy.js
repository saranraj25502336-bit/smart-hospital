/* Pharmacy portal: collection, dispensing and stock helpers */
(function () {
    'use strict';

    var CSRF = (document.querySelector('meta[name="csrf-token"]') || {}).content || '';

    function esc(v) {
        return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    function show(el, kind, text) {
        if (!el) return;
        el.className = 'ph-status-banner ' + (kind || '');
        el.innerHTML = '<i class="fas ' + (kind === 'ok' ? 'fa-circle-check' : kind === 'err' ? 'fa-circle-exclamation' : 'fa-circle-info') + '"></i> ' + esc(text);
        el.style.display = 'block';
    }

    function api(url, body) {
        var opts = { headers: { 'Content-Type': 'application/json' } };
        if (body) { opts.method = 'POST'; opts.body = JSON.stringify(body); }
        return fetch(url, opts).then(function (r) { return r.json(); });
    }

    /* ---------------- Prescription detail page ---------------- */
    var verifyMsg = document.getElementById('verifyMsg');
    window.verifyFromPage = function () {
        var form = document.getElementById('dispenseForm');
        if (!form) return;
        var patientId = form.getAttribute('data-patient');
        var value = (document.getElementById('verifyValue') || {}).value || '';
        if (!patientId) { show(verifyMsg, 'err', 'Patient reference missing — reload the page.'); return; }
        api('/api/pharmacy/verify', { csrf_token: CSRF, patient_id: patientId, value: value })
            .then(function (d) {
                if (d.success) {
                    show(verifyMsg, 'ok', 'Patient verified. Reloading the handover form…');
                    setTimeout(function () { window.location.reload(); }, 900);
                } else {
                    show(verifyMsg, 'err', d.message || 'Verification failed.');
                }
            }).catch(function () { show(verifyMsg, 'err', 'Connection error.'); });
    };

    var dispenseForm = document.getElementById('dispenseForm');
    if (dispenseForm) {
        dispenseForm.addEventListener('submit', function (e) {
            e.preventDefault();
            var msg = document.getElementById('dispenseMsg');
            if (dispenseForm.getAttribute('data-verified') !== '1') {
                show(msg, 'err', 'Verify the patient identity before dispensing.');
                return;
            }
            var lines = [];
            dispenseForm.querySelectorAll('.ph-dispense-line').forEach(function (line) {
                var select = line.querySelector('.batch-select');
                var qtyEl = line.querySelector('.qty-input');
                if (!select || !qtyEl) return;
                var qty = parseInt(qtyEl.value, 10) || 0;
                if (qty > 0) {
                    lines.push({
                        item_id: parseInt(line.getAttribute('data-item'), 10),
                        batch_id: parseInt(select.value, 10),
                        quantity: qty
                    });
                }
            });
            if (!lines.length) { show(msg, 'err', 'Enter the quantity handed over for at least one medicine.'); return; }
            var btn = dispenseForm.querySelector('button[type="submit"]');
            btn.disabled = true;
            api('/api/pharmacy/dispense', {
                csrf_token: CSRF,
                prescription_id: parseInt(dispenseForm.getAttribute('data-rx'), 10),
                items: lines,
                notes: (document.getElementById('dispenseNotes') || {}).value || '',
                idempotency_key: 'rx-' + dispenseForm.getAttribute('data-rx') + '-' + lines.map(function (l) {
                    return l.item_id + ':' + l.quantity + ':' + l.batch_id;
                }).join('|')
            }).then(function (d) {
                if (d.success) {
                    show(msg, 'ok', d.message + (d.complete ? ' Prescription cleared from the active queue.' : ' Remaining items stay pending.'));
                    setTimeout(function () { window.location.reload(); }, 1600);
                } else {
                    show(msg, 'err', d.message || 'Dispensing failed.');
                    btn.disabled = false;
                }
            }).catch(function () { show(msg, 'err', 'Connection error.'); btn.disabled = false; });
        });
    }

    window.setRxStatus = function (status) {
        var form = document.getElementById('dispenseForm');
        if (!form) return;
        api('/api/pharmacy/prescription/' + form.getAttribute('data-rx') + '/status', {
            csrf_token: CSRF, status: status.toUpperCase()
        }).then(function (d) {
            var msg = document.getElementById('dispenseMsg');
            show(msg, d.success ? 'ok' : 'err', d.message);
            if (d.success) setTimeout(function () { window.location.reload(); }, 1000);
        });
    };

    window.cancelRx = function () {
        var form = document.getElementById('dispenseForm');
        if (!form) return;
        var reason = window.prompt('Reason for cancelling this prescription (required, audited):');
        if (!reason) return;
        api('/api/pharmacy/prescription/' + form.getAttribute('data-rx') + '/cancel', {
            csrf_token: CSRF, reason: reason
        }).then(function (d) {
            show(document.getElementById('dispenseMsg'), d.success ? 'ok' : 'err', d.message);
            if (d.success) setTimeout(function () { window.location.reload(); }, 1000);
        });
    };

    /* ---------------- Patient collection ---------------- */
    var phState = { patient: null, stream: null };
    var idMsg = document.getElementById('phIdMsg');
    var verifyMsgC = document.getElementById('phVerifyMsg');
    var patientBox = document.getElementById('phPatientBox');
    var rxList = document.getElementById('phRxList');

    function showPatient(p) {
        phState.patient = p;
        patientBox.style.display = 'block';
        document.getElementById('phPatientName').textContent = p.name;
        document.getElementById('phPatientId').textContent = '#' + p.patient_id;
        document.getElementById('phVerifyValue').value = '';
        document.getElementById('phVerifyValue').focus();
        show(idMsg, 'ok', 'Patient found: ' + p.name + ' (#' + p.patient_id + '). Confirm the second identifier.');
    }

    window.identifyPatient = function () {
        var value = (document.getElementById('phIdValue') || {}).value || '';
        var method = (document.getElementById('phIdMethod') || {}).value || 'id';
        if (!value.trim()) { show(idMsg, 'err', 'Enter a patient ID, phone number or QR token.'); return; }
        show(idMsg, '', 'Searching…');
        api('/api/pharmacy/identify?method=' + encodeURIComponent(method) + '&value=' + encodeURIComponent(value.trim()))
            .then(function (d) {
                if (d.success) showPatient(d.patient);
                else show(idMsg, 'err', d.message || 'Patient not found.');
            }).catch(function () { show(idMsg, 'err', 'Connection error.'); });
    };

    window.startPharmacyCam = function () {
        if (!navigator.mediaDevices) { show(idMsg, 'err', 'Camera is not available in this browser.'); return; }
        navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: 'user' } })
            .then(function (stream) {
                if (phState.stream) phState.stream.getTracks().forEach(function (t) { t.stop(); });
                phState.stream = stream;
                document.getElementById('phCam').srcObject = stream;
            }).catch(function () { show(idMsg, 'err', 'Camera permission denied. Use the patient ID instead.'); });
    };

    window.scanPharmacyFace = function () {
        var video = document.getElementById('phCam');
        if (!video || !video.srcObject) { show(idMsg, 'err', 'Start the camera first.'); return; }
        var canvas = document.createElement('canvas');
        canvas.width = video.videoWidth || 640;
        canvas.height = video.videoHeight || 480;
        canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
        show(idMsg, '', 'Scanning face…');
        api('/api/pharmacy/face', { csrf_token: CSRF, image: canvas.toDataURL('image/jpeg', 0.9) })
            .then(function (d) {
                if (d.success) {
                    showPatient(d.patient);
                    show(idMsg, 'ok', 'Face matched: ' + d.patient.name + '. A second identifier is still required.');
                } else {
                    show(idMsg, 'err', d.message || 'Face not recognised.');
                }
            }).catch(function () { show(idMsg, 'err', 'Connection error.'); });
    };

    window.verifyPatient = function () {
        if (!phState.patient) { show(verifyMsgC, 'err', 'Find the patient first.'); return; }
        var value = (document.getElementById('phVerifyValue') || {}).value || '';
        api('/api/pharmacy/verify', { csrf_token: CSRF, patient_id: phState.patient.patient_id, value: value })
            .then(function (d) {
                if (!d.success) { show(verifyMsgC, 'err', d.message || 'Verification failed.'); return; }
                show(verifyMsgC, 'ok', 'Identity verified. Loading prescriptions…');
                loadPatientRx(phState.patient.patient_id);
            }).catch(function () { show(verifyMsgC, 'err', 'Connection error.'); });
    };

    function loadPatientRx(patientId) {
        api('/api/pharmacy/prescriptions').then(function (d) {
            if (!d.success) { rxList.innerHTML = '<div class="ph-empty">Could not load prescriptions.</div>'; return; }
            var rows = (d.prescriptions || []).filter(function (r) { return r.patient_id === patientId; });
            if (!rows.length) {
                rxList.innerHTML = '<div class="ph-empty"><i class="fas fa-check-circle"></i> No active prescription for this patient.</div>';
                return;
            }
            rxList.innerHTML = rows.map(function (rx) {
                var meds = (rx.items || []).map(function (i) {
                    return '<li>' + esc(i.medicine_name) + ' ' + esc(i.strength || '') + ' — ' +
                        esc(i.dosage || '') + ', ' + esc(i.frequency || '') + ' (x' + i.quantity + ')</li>';
                }).join('');
                return '<div class="rx-row">' +
                    '<div class="rx-row-top"><b class="mono">' + esc(rx.prescription_no) + '</b>' +
                    '<span class="ph-pill ' + (rx.status === 'READY_FOR_COLLECTION' ? 'ready' : 'partial') + '">' + esc(rx.status_label) + '</span></div>' +
                    '<div class="rx-row-sub">Dr. ' + esc(rx.doctor_name || '—') + ' · ' + esc(rx.created_at) + '</div>' +
                    '<ul class="rx-med-inline">' + meds + '</ul>' +
                    '<div class="rx-row-actions"><a class="ph-btn gold" href="/pharmacy/prescription/' + rx.prescription_id + '">Open &amp; hand over</a></div></div>';
            }).join('');
        });
    }

    /* ---------------- Inventory ---------------- */
    var invMsg = document.getElementById('invMsg');
    var receiveForm = document.getElementById('receiveForm');
    if (receiveForm) {
        receiveForm.addEventListener('submit', function (e) {
            e.preventDefault();
            var data = Object.fromEntries(new FormData(receiveForm).entries());
            api('/api/pharmacy/stock/receive', Object.assign({ csrf_token: CSRF }, data)).then(function (d) {
                show(invMsg, d.success ? 'ok' : 'err', d.message);
                if (d.success) setTimeout(function () { window.location.reload(); }, 1000);
            });
        });
    }
    var medicineForm = document.getElementById('medicineForm');
    if (medicineForm) {
        medicineForm.addEventListener('submit', function (e) {
            e.preventDefault();
            var data = Object.fromEntries(new FormData(medicineForm).entries());
            api('/api/pharmacy/medicines', Object.assign({ csrf_token: CSRF }, data)).then(function (d) {
                show(invMsg, d.success ? 'ok' : 'err', d.message);
                if (d.success) setTimeout(function () { window.location.reload(); }, 1000);
            });
        });
    }
    window.adjustStock = function (batchId) {
        var change = window.prompt('Stock change (use a minus sign to remove), e.g. -5 or 20:');
        if (!change) return;
        var note = window.prompt('Reason for this adjustment (required):');
        if (!note) return;
        api('/api/pharmacy/stock/adjust', {
            csrf_token: CSRF, batch_id: batchId, change_qty: parseInt(change, 10), note: note
        }).then(function (d) {
            show(invMsg, d.success ? 'ok' : 'err', d.message);
            if (d.success) setTimeout(function () { window.location.reload(); }, 900);
        });
    };

    /* ---------------- Admin: pharmacist accounts ---------------- */
    var phAddForm = document.getElementById('pharmacistForm');
    if (phAddForm) {
        phAddForm.addEventListener('submit', function (e) {
            e.preventDefault();
            var data = Object.fromEntries(new FormData(phAddForm).entries());
            api('/api/admin/pharmacists', Object.assign({ csrf_token: CSRF }, data)).then(function (d) {
                show(document.getElementById('adminPhMsg'), d.success ? 'ok' : 'err', d.message);
                if (d.success) setTimeout(function () { window.location.reload(); }, 1000);
            });
        });
    }
    window.togglePharmacist = function (id, active) {
        api('/api/admin/pharmacists/' + id + '/status', { csrf_token: CSRF, is_active: active })
            .then(function (d) { show(document.getElementById('adminPhMsg'), d.success ? 'ok' : 'err', d.message); });
    };
})();
