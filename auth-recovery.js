(() => {
  const config = window.SUPABASE_CONFIG;
  const form = document.querySelector('#auth-form');
  if (!config || !form) {
    throw new Error('AKSARA password recovery could not initialize.');
  }

  const emailInput = form.querySelector('[name="email"]');
  const passwordInput = form.querySelector('[name="password"]');
  const errorMessage = form.querySelector('#auth-error');
  const submitButton = form.querySelector('#auth-submit');
  const switchButton = form.querySelector('#auth-switch');
  const skipButton = form.querySelector('#auth-skip');
  const signupFields = form.querySelector('#signup-fields');
  const title = form.querySelector('#auth-title');
  const modeLabel = form.querySelector('#auth-mode-label');
  const description = form.querySelector('#auth-description');
  const passwordLabel = passwordInput.closest('label');
  const emailLabel = emailInput.closest('label');

  const forgotButton = document.createElement('button');
  forgotButton.type = 'button';
  forgotButton.className = 'auth-switch';
  forgotButton.textContent = 'Lupa kata sandi?';
  passwordLabel.after(forgotButton);

  const recoveryPanel = document.createElement('div');
  recoveryPanel.className = 'auth-extra';
  recoveryPanel.hidden = true;
  recoveryPanel.innerHTML = `
    <label>Kata sandi baru<input id="recovery-password" type="password" autocomplete="new-password" minlength="8" required /></label>
    <label>Ulangi kata sandi baru<input id="recovery-password-confirm" type="password" autocomplete="new-password" minlength="8" required /></label>
    <p class="auth-error" id="recovery-error" role="alert"></p>
    <button class="button button-primary auth-submit" id="recovery-submit" type="button">Simpan kata sandi baru</button>
  `;
  form.append(recoveryPanel);

  const recoveryPassword = recoveryPanel.querySelector('#recovery-password');
  const recoveryPasswordConfirm = recoveryPanel.querySelector('#recovery-password-confirm');
  const recoveryError = recoveryPanel.querySelector('#recovery-error');
  const recoverySubmit = recoveryPanel.querySelector('#recovery-submit');
  const authUrl = `${config.url.replace(/\/$/, '')}/auth/v1`;
  let recoveryToken = null;
  let recoveryViewObserver = null;

  function updateForgotVisibility() {
    forgotButton.hidden = !recoveryPanel.hidden || title.textContent !== 'Masuk ke AKSARA';
  }

  function setRecoveryView(enabled) {
    document.body.dataset.auth = 'login';
    recoveryPanel.hidden = !enabled;
    emailLabel.hidden = enabled;
    passwordLabel.hidden = enabled;
    submitButton.hidden = enabled;
    switchButton.hidden = enabled;
    skipButton.hidden = enabled;
    signupFields.hidden = true;
    updateForgotVisibility();

    if (enabled) {
      title.textContent = 'Atur kata sandi baru';
      modeLabel.textContent = 'PEMULIHAN AKUN';
      description.textContent = 'Buat kata sandi baru untuk akun AKSARA Anda.';
      recoveryViewObserver = new MutationObserver(() => {
        if (recoveryToken && document.body.dataset.auth !== 'login') document.body.dataset.auth = 'login';
      });
      recoveryViewObserver.observe(document.body, {
        attributes: true,
        attributeFilter: ['data-auth']
      });
    } else {
      if (recoveryViewObserver) recoveryViewObserver.disconnect();
      title.textContent = 'Masuk ke AKSARA';
      modeLabel.textContent = 'RUANG KERJA ORGANISASI';
      description.textContent = 'Gunakan akun organisasi Anda untuk melanjutkan.';
    }
  }

  function authError(result) {
    return result.msg || result.message || result.error_description || result.error || 'Permintaan gagal. Coba lagi.';
  }

  async function sendRecoveryEmail() {
    if (!emailInput.reportValidity()) return;

    forgotButton.disabled = true;
    errorMessage.textContent = 'Mengirim tautan pemulihan...';
    try {
      const redirectTo = `${window.location.origin}${window.location.pathname}`;
      const response = await fetch(
        `${authUrl}/recover?redirect_to=${encodeURIComponent(redirectTo)}`,
        {
          method: 'POST',
          headers: {
            apikey: config.anonKey,
            Authorization: `Bearer ${config.anonKey}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ email: emailInput.value.trim() })
        }
      );
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(authError(result));
      errorMessage.textContent = 'Jika email terdaftar, tautan pemulihan akan dikirim. Periksa kotak masuk dan folder spam.';
    } catch (error) {
      errorMessage.textContent = error.message;
    } finally {
      forgotButton.disabled = false;
    }
  }

  async function saveNewPassword() {
    if (!recoveryPassword.reportValidity() || !recoveryPasswordConfirm.reportValidity()) return;
    if (recoveryPassword.value !== recoveryPasswordConfirm.value) {
      recoveryError.textContent = 'Kedua kata sandi belum sama.';
      return;
    }

    recoverySubmit.disabled = true;
    recoveryError.textContent = 'Menyimpan kata sandi...';
    try {
      const response = await fetch(`${authUrl}/user`, {
        method: 'PUT',
        headers: {
          apikey: config.anonKey,
          Authorization: `Bearer ${recoveryToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ password: recoveryPassword.value })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(authError(result));

      recoveryToken = null;
      window.history.replaceState(null, document.title, `${window.location.pathname}${window.location.search}`);
      recoveryPassword.value = '';
      recoveryPasswordConfirm.value = '';
      setRecoveryView(false);
      if (result.email) emailInput.value = result.email;
      errorMessage.textContent = 'Kata sandi berhasil diperbarui. Silakan masuk dengan kata sandi baru.';
    } catch (error) {
      recoveryError.textContent = error.message;
    } finally {
      recoverySubmit.disabled = false;
    }
  }

  forgotButton.addEventListener('click', sendRecoveryEmail);
  recoverySubmit.addEventListener('click', saveNewPassword);

  const hash = new URLSearchParams(window.location.hash.slice(1));
  if (hash.get('type') === 'recovery' && hash.get('access_token')) {
    recoveryToken = hash.get('access_token');
    window.history.replaceState(null, document.title, `${window.location.pathname}${window.location.search}`);
    setRecoveryView(true);
  } else if (hash.get('error_description')) {
    document.body.dataset.auth = 'login';
    errorMessage.textContent = hash.get('error_description');
    window.history.replaceState(null, document.title, `${window.location.pathname}${window.location.search}`);
  }

  new MutationObserver(updateForgotVisibility).observe(title, {
    childList: true,
    characterData: true,
    subtree: true
  });
})();
