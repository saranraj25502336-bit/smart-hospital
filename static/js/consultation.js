/* Doctor consultation + medicine prescription builder */
(function () {
    'use strict';

    var ctxEl = document.getElementById('consultContext');
    if (!ctxEl) return;
    var ctx = JSON.parse(ctxEl.textContent);
    var CSRF = (document.querySelector('meta[name="csrf-token"]') || {}).content || '';
    var state = {
        rxId: ctx.prescription_id,
        rxNo: ctx.prescription_no,
        finalized: false,
        saving: false
    };

    var body = document.getElementById('rxItemBody');
    var empty = document.getElementById('rxEmpty');
    var countEl = document.getElementById('itemCount');

    function esc(value) {
        return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
        });
    }

    function toast(kind, message) {
        var box = document.getElementById('rxToast');
        if (!box) {
            box = document.createElement('div');
            box.id = 'rxToast';
            box.className = 'rx-toast';
            document.body.appendChild(box);
        }
        box.className = 'rx-toast show ' + kind;
        box.innerHTML = '<i class="fas ' + (kind === 'error' ? 'fa-circle-exclamation' : 'fa-circle-check') + '"></i> ' + esc(message);
        clearTimeout(box._t);
        box._t = setTimeout(function () { box.className = 'rx-toast'; }, 4200);
    }

    function rowHtml(item) {
        return '' +
            '<td><input class="rx-cell med-name" value="' + esc(item.medicine_name) + '" placeholder="Medicine">' +
            '<input type="hidden" class="med-id" value="' + esc(item.medicine_id || '') + '"></td>' +
            '<td><input class="rx-cell w-80 strength" value="' + esc(item.strength) + '" placeholder="500 mg"></td>' +
            '<td><input class="rx-cell w-90 dosage" value="' + esc(item.dosage) + '" placeholder="1 tablet"></td>' +
            '<td><input class="rx-cell w-80 route" value="' + esc(item.route || 'Oral') + '" placeholder="Oral"></td>' +
            '<td><input class="rx-cell w-100 frequency" value="' + esc(item.frequency) + '" placeholder="1-0-1"></td>' +
            '<td><input class="rx-cell w-60 duration" type="number" min="1" max="180" value="' + esc(item.duration_days || '') + '"></td>' +
            '<td><input class="rx-cell w-60 qty" type="number" min="1" max="999" value="' + esc(item.quantity || '') + '"></td>' +
            '<td><input class="rx-cell instructions" value="' + esc(item.instructions) + '" placeholder="After food"></td>' +
            '<td><button type="button" class="rx-remove" title="Remove"><i class="fas fa-trash"></i></button></td>';
    }

    function addRow(item) {
        var tr = document.createElement('tr');
        tr.className = 'rx-item';
        tr.innerHTML = rowHtml(item || {});
        body.appendChild(tr);
        tr.querySelector('.rx-remove').addEventListener('click', function () { tr.remove(); refresh(); });
        refresh();
    }

    function refresh() {
        var rows = body.querySelectorAll('tr.rx-item').length;
        countEl.textContent = rows + (rows === 1 ? ' medicine' : ' medicines');
        empty.style.display = rows ? 'none' : '';
    }

    function collect() {
        var items = [];
        body.querySelectorAll('tr.rx-item').forEach(function (tr) {
            var val = function (cls) { return (tr.querySelector('.' + cls) || {}).value || ''; };
            items.push({
                medicine_id: val('med-id') || null,
                medicine_name: val('med-name').trim(),
                strength: val('strength').trim(),
                dosage: val('dosage').trim(),
                route: val('route').trim(),
                frequency: val('frequency').trim(),
                duration_days: val('duration').trim(),
                quantity: val('qty').trim(),
                instructions: val('instructions').trim()
            });
        });
        return items;
    }

    function payload() {
        return {
            csrf_token: CSRF,
            prescription_id: state.rxId,
            patient_id: ctx.patient_id,
            appointment_id: ctx.appointment_id,
            chief_complaint: document.getElementById('rxComplaint').value.trim(),
            symptoms: document.getElementById('rxSymptoms').value.trim(),
            diagnosis: document.getElementById('rxDiagnosis').value.trim(),
            clinical_notes: document.getElementById('rxNotes').value.trim(),
            follow_up_date: document.getElementById('rxFollowUp').value || null,
            vitals: {
                bp: document.getElementById('vBp').value.trim(),
                pulse: document.getElementById('vPulse').value.trim(),
                temp: document.getElementById('vTemp').value.trim(),
                spo2: document.getElementById('vSpo2').value.trim(),
                weight: document.getElementById('vWeight').value.trim()
            },
            items: collect()
        };
    }

    function validate(requireItems) {
        if (!document.getElementById('rxComplaint').value.trim()) { toast('error', 'Enter the chief complaint.'); return false; }
        if (!document.getElementById('rxDiagnosis').value.trim()) { toast('error', 'Enter the diagnosis.'); return false; }
        var items = collect();
        if (requireItems && !items.length) { toast('error', 'Add at least one medicine.'); return false; }
        for (var i = 0; i < items.length; i++) {
            var it = items[i];
            if (!it.medicine_name) { toast('error', 'Row ' + (i + 1) + ': enter the medicine name.'); return false; }
            if (!it.dosage || !it.frequency) { toast('error', 'Row ' + (i + 1) + ': dosage and frequency are required.'); return false; }
            if (!(parseInt(it.duration_days, 10) > 0) || !(parseInt(it.quantity, 10) > 0)) {
                toast('error', 'Row ' + (i + 1) + ': confirm duration and quantity.');
                return false;
            }
        }
        return true;
    }

    function post(url, data) {
        return fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
        }).then(function (r) { return r.json(); });
    }

    function save(payloadData) {
        state.saving = true;
        document.getElementById('rxSaveState').textContent = 'Saving…';
        return post('/api/doctor/prescriptions', payloadData).then(function (result) {
            state.saving = false;
            if (!result.success) {
                document.getElementById('rxSaveState').textContent = '';
                throw new Error(result.message || 'Could not save.');
            }
            state.rxId = result.prescription_id;
            state.rxNo = result.prescription_no;
            document.getElementById('rxSaveState').textContent = 'Draft saved · ' + result.prescription_no;
            return result;
        });
    }

    document.getElementById('saveDraftBtn').addEventListener('click', function () {
        if (state.finalized) return;
        if (!validate(false)) return;
        save(payload()).then(function () { toast('success', 'Draft saved. You can close the page safely.'); })
            .catch(function (err) { toast('error', err.message); });
    });

    document.getElementById('finalizeBtn').addEventListener('click', function () {
        if (state.finalized) return;
        if (!validate(true)) return;
        var btn = this;
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Sending…';
        save(payload()).then(function (saved) {
            return post('/api/doctor/prescriptions/' + saved.prescription_id + '/finalize', {
                csrf_token: CSRF,
                idempotency_key: 'finalize-' + saved.prescription_id
            });
        }).then(function (result) {
            if (!result.success) throw new Error(result.message || 'Could not finalize.');
            state.finalized = true;
            document.getElementById('rxSaveState').textContent = 'Sent to pharmacy · ' + result.prescription_no;
            document.getElementById('saveDraftBtn').disabled = true;
            btn.innerHTML = '<i class="fas fa-check"></i> Sent to pharmacy';
            toast('success', result.message || 'Prescription sent to pharmacy.');
            setTimeout(function () { window.location.href = '/doctor'; }, 2200);
        }).catch(function (err) {
            btn.disabled = false;
            btn.innerHTML = '<i class="fas fa-paper-plane"></i> Finalize prescription';
            toast('error', err.message);
        });
    });

    /* -------- medicine catalogue search -------- */
    var search = document.getElementById('medSearch');
    var results = document.getElementById('medResults');
    var timer = null;

    function hideResults() { results.innerHTML = ''; results.classList.remove('open'); }

    function searchMeds(term) {
        fetch('/api/pharmacy/medicines?q=' + encodeURIComponent(term))
            .then(function (r) { return r.json(); })
            .then(function (data) {
                if (!data.success) return;
                if (!data.medicines.length) {
                    results.innerHTML = '<div class="rx-search-empty">No medicine found. Add it in the pharmacy inventory first.</div>';
                    results.classList.add('open');
                    return;
                }
                results.innerHTML = data.medicines.map(function (m, i) {
                    return '<button type="button" class="rx-search-item" data-i="' + i + '">' +
                        '<strong>' + esc(m.name) + '</strong> ' + esc(m.strength || '') +
                        '<span>' + esc(m.dosage_form || '') + ' · stock ' + (m.stock || 0) +
                        (m.generic_name ? ' · ' + esc(m.generic_name) : '') + '</span></button>';
                }).join('');
                results.classList.add('open');
                Array.prototype.forEach.call(results.querySelectorAll('.rx-search-item'), function (btn) {
                    btn.addEventListener('click', function () {
                        var m = data.medicines[+btn.getAttribute('data-i')];
                        addRow({
                            medicine_id: m.medicine_id,
                            medicine_name: m.name,
                            strength: m.strength,
                            route: 'Oral'
                        });
                        search.value = '';
                        hideResults();
                        search.focus();
                    });
                });
            });
    }

    search.addEventListener('input', function () {
        clearTimeout(timer);
        var term = search.value.trim();
        if (term.length < 1) { hideResults(); return; }
        timer = setTimeout(function () { searchMeds(term); }, 220);
    });
    search.addEventListener('focus', function () { if (search.value.trim()) searchMeds(search.value.trim()); });
    document.addEventListener('click', function (e) {
        if (!e.target.closest('.rx-search-wrap')) hideResults();
    });

    /* -------- preload draft -------- */
    (ctx.items || []).forEach(addRow);
    refresh();
})();
