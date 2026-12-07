/* STUDING — 화면 전환 & 로그인 로직 */
(function () {
  'use strict';

  var screens = {
    splash: document.getElementById('screen-splash'),
    login: document.getElementById('screen-login'),
    home: document.getElementById('screen-home')
  };
  var current = 'splash';

  function show(name) {
    if (current === name) return;
    screens[current].classList.remove('active');
    screens[name].classList.add('active');
    current = name;
    if (name === 'home') screens.home.scrollTop = 0;
  }

  /* --- 스플래시: 2.2초 후 로그인으로 (화면 탭 시 즉시 이동) --- */
  var splashTimer = null;
  if (!window.__HOLD_SPLASH) {
    splashTimer = setTimeout(function () { show('login'); }, 2200);
  }
  screens.splash.addEventListener('click', function () {
    clearTimeout(splashTimer);
    show('login');
  });

  /* --- 로그인 검증 --- */
  var form = document.getElementById('login-form');
  var nameInput = document.getElementById('name-input');
  var birthInput = document.getElementById('birth-input');
  var help = document.getElementById('login-help');
  var helpHTML = help.innerHTML;

  function fail(msg) {
    help.textContent = msg;
    help.classList.add('error');
    form.classList.remove('shake');
    void form.offsetWidth; /* reflow로 shake 재실행 */
    form.classList.add('shake');
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var name = nameInput.value.trim();
    var birth = birthInput.value.replace(/\D/g, '');

    if (Array.from(name).length !== 2) {
      fail('이름은 2글자로 입력해주세요.');
      nameInput.focus();
      return;
    }
    if (birth.length < 4 || birth.length > 8) {
      fail('생일은 숫자 4~8자리로 입력해주세요.');
      birthInput.focus();
      return;
    }
    show('home');
  });

  /* 입력 시 안내문 원래대로 복구 */
  [nameInput, birthInput].forEach(function (el) {
    el.addEventListener('input', function () {
      if (help.classList.contains('error')) {
        help.classList.remove('error');
        help.innerHTML = helpHTML;
      }
    });
  });

  /* 이름 2글자 제한 / 생일은 숫자만 */
  nameInput.addEventListener('input', function () {
    var chars = Array.from(nameInput.value);
    if (chars.length > 2) nameInput.value = chars.slice(0, 2).join('');
  });
  birthInput.addEventListener('input', function () {
    birthInput.value = birthInput.value.replace(/\D/g, '').slice(0, 8);
  });

  /* --- 하단 탭 --- */
  document.querySelectorAll('.nav-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      document.querySelectorAll('.nav-btn').forEach(function (b) {
        b.classList.remove('active');
      });
      btn.classList.add('active');
    });
  });
})();
