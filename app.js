/* STUDING — 화면 전환 · 로그인 · 4탭 렌더링 */
(function () {
  'use strict';

  /* ---------------- 상태 ---------------- */
  var state = { name: '', birth: '' };

  var screens = {
    splash: document.getElementById('screen-splash'),
    login: document.getElementById('screen-login'),
    home: document.getElementById('screen-home')
  };
  var current = 'splash';

  function show(name) {
    if (!screens[name] || current === name) return;
    screens[current].classList.remove('active');
    screens[name].classList.add('active');
    current = name;
    if (name === 'home') screens.home.scrollTop = 0;
  }

  function setText(id, text) {
    var el = document.getElementById(id);
    if (el) el.textContent = text;
  }

  /* ---------------- 스플래시 ---------------- */
  var splashTimer = null;
  if (!window.__HOLD_SPLASH) {
    splashTimer = setTimeout(function () { show('login'); }, 2200);
  }
  screens.splash.addEventListener('click', function () {
    clearTimeout(splashTimer);
    show('login');
  });

  /* ---------------- 로그인 ---------------- */
  var form = document.getElementById('login-form');
  var nameInput = document.getElementById('name-input');
  var birthInput = document.getElementById('birth-input');
  var help = document.getElementById('login-help');
  var helpHTML = help ? help.innerHTML : '';

  function fail(msg) {
    if (!help) return;
    help.textContent = msg;
    help.classList.add('error');
    form.classList.remove('shake');
    void form.offsetWidth; /* reflow로 shake 재실행 */
    form.classList.add('shake');
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var name = (nameInput.value || '').trim();
    var birth = (birthInput.value || '').replace(/\D/g, '');

    if (Array.from(name).length !== 2) {
      fail('학습번호는 2글자로 입력해주세요.');
      nameInput.focus();
      return;
    }
    if (birth.length < 4 || birth.length > 8) {
      fail('생년월일은 숫자 4~8자리로 입력해주세요.');
      birthInput.focus();
      return;
    }

    state.name = name;
    state.birth = birth;
    applyUser();
    renderAssignments();
    showTab('home');
    show('home');
  });

  [nameInput, birthInput].forEach(function (el) {
    el.addEventListener('input', function () {
      if (help && help.classList.contains('error')) {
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

  /* ---------------- 사용자 정보 반영 ---------------- */
  function formatBirth(b) {
    if (/^\d{4}$/.test(b)) return b.slice(0, 2) + '월 ' + b.slice(2) + '일';
    return b;
  }

  function applyUser() {
    setText('hero-greet', state.name + '님, 반가워요!');
    setText('profile-name', state.name + '님');
    setText('info-name', state.name);
    setText('info-birth', formatBirth(state.birth));
  }

  /* ---------------- 과제 데이터 (추후 DB/채점 알고리즘 연동 지점) ---------------- */
  var assignments = [
    { id: 'a1', title: '사각형의 성질 TEST 03', due: '12월 9일',  status: '미제출',    dueToday: true },
    { id: 'a2', title: '방정식의 풀이 TEST 02', due: '12월 13일', status: '미제출' },
    { id: 'a3', title: '함수의 그래프 TEST 01', due: '12월 2일',  status: '제출 완료' },
    { id: 'a4', title: '데이터의 분석 TEST 04', due: '11월 28일', status: '채점 전' }
  ];

  function escapeHTML(s) {
    var d = document.createElement('div');
    d.textContent = s;
    return d.innerHTML;
  }

  function rowHTML(a) {
    var badge = a.dueToday ? '<span class="badge">오늘 마감</span>' : '';
    return '<div class="list-row">' +
             '<div class="row-main">' +
               '<p class="row-title">' + escapeHTML(a.title) + '</p>' +
               '<p class="row-sub">' + escapeHTML(a.due) + ' 마감 · ' + escapeHTML(a.status) + '</p>' +
             '</div>' +
             badge +
           '</div>';
  }

  function emptyRowHTML() {
    return '<div class="list-row"><p class="row-sub">아직 등록된 과제가 없습니다.</p></div>';
  }

  function renderAssignments() {
    var pending = assignments.filter(function (a) { return a.status === '미제출'; });

    var homeList = document.getElementById('home-task-list');
    if (homeList) {
      homeList.innerHTML = pending.length ? pending.map(rowHTML).join('') : emptyRowHTML();
    }
    var allList = document.getElementById('all-task-list');
    if (allList) {
      allList.innerHTML = assignments.length ? assignments.map(rowHTML).join('') : emptyRowHTML();
    }
    var stat = document.getElementById('stat-pending');
    if (stat) stat.innerHTML = pending.length + '<span>개</span>';
  }

  /* ---------------- 탭 전환 ---------------- */
  var panels = {
    home: 'panel-home',
    assignments: 'panel-assignments',
    grades: 'panel-grades',
    profile: 'panel-profile'
  };

  function showTab(tab) {
    if (!panels[tab]) tab = 'home';
    Object.keys(panels).forEach(function (key) {
      var p = document.getElementById(panels[key]);
      if (p) p.hidden = (key !== tab);
    });
    document.querySelectorAll('.nav-btn').forEach(function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-tab') === tab);
    });
    if (screens.home) screens.home.scrollTop = 0;
  }

  document.querySelectorAll('[data-tab]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      showTab(btn.getAttribute('data-tab'));
    });
  });
  document.querySelectorAll('[data-goto]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      showTab(btn.getAttribute('data-goto'));
    });
  });

  /* ---------------- 내 정보: 알림 스위치 ---------------- */
  var notifSwitch = document.getElementById('notif-switch');
  if (notifSwitch) {
    notifSwitch.addEventListener('click', function () {
      var on = notifSwitch.getAttribute('aria-checked') === 'true';
      notifSwitch.setAttribute('aria-checked', on ? 'false' : 'true');
    });
  }

  /* ---------------- 로그아웃 ---------------- */
  var logoutBtn = document.getElementById('logout-btn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', function () {
      state.name = '';
      state.birth = '';
      nameInput.value = '';
      birthInput.value = '';
      if (help) {
        help.classList.remove('error');
        help.innerHTML = helpHTML;
      }
      showTab('home');
      show('login');
    });
  }

  /* ---------------- 초기화 ---------------- */
  renderAssignments();
  showTab('home');
})();
