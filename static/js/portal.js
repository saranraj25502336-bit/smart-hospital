/* Shared portal helpers — routing decision card renderer (Slide 4/5 demo) */
(function () {
    'use strict';

    function esc(value) {
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function isEmergency(decision) {
        if (!decision) return false;
        var cat = String(decision.queue_category || '').toLowerCase();
        return cat === 'priority' ||
            cat === 'clinically prioritized' ||
            cat.indexOf('emergency') !== -1 ||
            decision.emergency_hint === true;
    }

    function priorityLabel(decision) {
        return isEmergency(decision) ? 'Emergency Priority' : 'Regular Priority';
    }

    function cell(k, v, cls) {
        return '<div class="decision-cell ' + (cls || '') + '">' +
            '<div class="k">' + esc(k) + '</div>' +
            '<div class="v">' + v + '</div>' +
            '</div>';
    }

    /**
     * Render the rule-based routing decision produced by /api/checkin.
     * target: element or selector; data: the JSON result of the check-in call.
     */
    window.renderDecisionCard = function (target, data) {
        var el = typeof target === 'string' ? document.querySelector(target) : target;
        if (!el) return;
        if (!data) { el.innerHTML = ''; return; }

        var decision = data.decision || {};
        var token = data.token || {};
        var blocked = !data.success || decision.blocked;
        var emergency = isEmergency(decision);

        var ruleCode = decision.applied_rule || data.applied_rule || '—';
        var dept = data.department || data.department_name ||
            (decision.department_name || '') ||
            (data.department_id ? ('Department #' + data.department_id) : '—');
        var tokenCode = token.token_code || data.token_code || '—';
        var reason = decision.decision_reason || data.reason || data.message || '';

        var head = blocked
            ? '<i class="fas fa-ban"></i> Routing decision — check-in blocked'
            : '<i class="fas fa-diagram-project"></i> Rule-based routing decision';

        var cells = [
            cell('Matched rule', '<span class="rule-chip">' + esc(ruleCode) + '</span>', 'gold'),
            cell('Assigned department', esc(dept)),
            cell('Priority', esc(priorityLabel(decision)), emergency ? 'emergency' : ''),
            cell('Queue token', esc(tokenCode), 'token')
        ];

        if (!blocked) {
            var wait = data.est_wait_min != null ? data.est_wait_min : token.est_wait_min;
            if (wait != null) cells.push(cell('Estimated wait', '~' + esc(wait) + ' min'));
        }

        var note = '';
        if (blocked) {
            note = '<div class="decision-reason"><b>Check-in blocked.</b> ' + esc(reason) + '</div>';
        } else if (reason || data.duplicate) {
            note = '<div class="decision-reason">' +
                (data.duplicate ? '<b>Already checked in today —</b> existing token returned. ' : '<b>Why:</b> ') +
                esc(reason) + '</div>';
        }

        el.innerHTML = '<div class="decision-card ' + (blocked ? 'blocked' : '') + '">' +
            '<div class="decision-title"><span class="dot"></span>' + head + '</div>' +
            '<div class="decision-grid">' + cells.join('') + '</div>' +
            note +
            '</div>';
    };
})();
