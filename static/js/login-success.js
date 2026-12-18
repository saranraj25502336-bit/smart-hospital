(function () {
    window.showPatientLoginSuccess = function (name, onComplete, container) {
        if (!container) return;

        var overlay = document.createElement('div');
        overlay.className = 'login-success';
        overlay.setAttribute('role', 'status');
        overlay.setAttribute('aria-live', 'assertive');
        overlay.innerHTML =
            '<div class="login-success__content">' +
                '<svg class="login-success__icon" viewBox="0 0 140 140" aria-hidden="true">' +
                    '<circle class="login-success__circle" cx="70" cy="70" r="68" fill="#39a746"/>' +
                    '<path class="login-success__check" d="M37 70l22 22 45-47" fill="none" stroke="#fff" stroke-width="15" stroke-linecap="square" stroke-linejoin="miter"/>' +
                '</svg>' +
                '<h1 class="login-success__title">Login successful</h1>' +
                '<p class="login-success__message"></p>' +
            '</div>';

        var message = overlay.querySelector('.login-success__message');
        var patientName = typeof name === 'string' ? name.trim() : '';
        message.textContent = patientName ? 'Welcome back, ' + patientName + '!' : 'Welcome back!';
        container.appendChild(overlay);

        window.setTimeout(function () {
            if (typeof onComplete === 'function') onComplete();
        }, 1400);
    };
}());
