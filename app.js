/* STUDING — 화면 전환 · 로그인(멘토/멘티) · 4탭 · 진도 저장
 * ---------------------------------------------------------------
 * 저장 구조 (안정성 우선, 관심사 분리):
 *   · 기기(localStorage) : 오직 로그인 세션 정보 → 자동 로그인
 *   · 서버(Supabase REST) : 계정/권한(멘토·멘티 id) + 사용자별 진도
 *   · 로그아웃            : 기기 세션 삭제(서버 계정·진도는 유지)
 */
(function () {
  'use strict';

  /* ================= 설정 ================= */
  var SERVER = {
    url: 'https://ygsyljbitjnrjcamkobw.supabase.co',
    key: 'sb_publishable_aRFDFtxTmaiSo5Ire1cuBg_RhoCAGE0'
  };
  var SESSION_KEY = 'studing_session_v1';

  /* ---------------- 상태 ---------------- */
  var state = { id: '', name: '', birth: '', role: '' };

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

  function escapeHTML(s) {
    var d = document.createElement('div');
    d.textContent = s;
    return d.innerHTML;
  }

  /* ================= 기기 세션 (자동 로그인) =================
     로컬에 남기는 정보는 오직 로그인용 세션 JSON뿐 */
  function getSession() {
    try {
      var s = JSON.parse(localStorage.getItem(SESSION_KEY));
      return (s && s.id && s.name &&
        (s.role === 'mentor' || s.role === 'mentee')) ? s : null;
    } catch (e) { return null; }
  }
  function setSession() {
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify({
        id: state.id, name: state.name, birth: state.birth,
        role: state.role, saved_at: Date.now()
      }));
    } catch (e) { /* 저장 불가 시 다음 로그인에 재시도 */ }
  }
  function clearSession() {
    try { localStorage.removeItem(SESSION_KEY); } catch (e) {}
  }

  /* ================= 서버 API (Supabase REST) =================
     계정(권한 부여 확인용 고유 id) · 사용자별 진도 저장 */
  function rest(path, opts) {
    opts = opts || {};
    var headers = {
      'apikey': SERVER.key,
      'Authorization': 'Bearer ' + SERVER.key,
      'Content-Type': 'application/json'
    };
    if (opts.headers) {
      Object.keys(opts.headers).forEach(function (k) { headers[k] = opts.headers[k]; });
    }
    var controller = window.AbortController ? new AbortController() : null;
    var timeoutId = controller ? setTimeout(function () { controller.abort(); }, 12000) : null;
    var request = {
      method: opts.method || 'GET',
      headers: headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
    };
    if (controller) request.signal = controller.signal;
    return fetch(SERVER.url + '/rest/v1/' + path, request)
      .then(function (res) {
        if (!res.ok) {
          var err = new Error('HTTP ' + res.status);
          err.status = res.status;
          return res.text().then(function () { throw err; });
        }
        if (res.status === 204) return null;
        return res.json();
      })
      .catch(function (err) {
        if (err && err.name === 'AbortError') throw new Error('요청 시간이 초과됐어요.');
        throw err;
      })
      .then(function (result) {
        if (timeoutId) clearTimeout(timeoutId);
        return result;
      }, function (err) {
        if (timeoutId) clearTimeout(timeoutId);
        throw err;
      });
  }

  var ServerAPI = {
    /* 로그인: 이름+생일 계정 조회 (활성 계정만) */
    findAccount: function (name, birth) {
      return rest('accounts?select=id,name,birth,role' +
        '&name=eq.' + encodeURIComponent(name) +
        '&birth=eq.' + encodeURIComponent(birth) +
        '&active=eq.true');
    },
    findAccountRecord: function (name, birth) {
      return rest('accounts?select=id,name,birth,role,active,created_by' +
        '&name=eq.' + encodeURIComponent(name) +
        '&birth=eq.' + encodeURIComponent(birth));
    },
    reactivateMentee: function (id, mentorId) {
      return rest('accounts?id=eq.' + encodeURIComponent(id), {
        method: 'PATCH',
        body: { active: true, created_by: mentorId }
      });
    },
    /* 관리자(멘토): 멘티 등록 */
    addMentee: function (name, birth, mentorId) {
      return rest('accounts', {
        method: 'POST',
        headers: { 'Prefer': 'return=representation' },
        body: { name: name, birth: birth, role: 'mentee', created_by: mentorId }
      });
    },
    /* 관리자(멘토): 멘티 비활성화(삭제) */
    removeMentee: function (id) {
      return rest('accounts?id=eq.' + id, {
        method: 'PATCH',
        body: { active: false }
      });
    },
    listMentees: function (mentorId) {
      return rest('accounts?select=id,name,birth,created_by' +
        '&role=eq.mentee&active=eq.true&created_by=eq.' + encodeURIComponent(mentorId) + '&order=name.asc');
    },
    /* 사용자별 진도 */
    getProgress: function (accountId) {
      return rest('progress?select=data&account_id=eq.' + accountId);
    },
    putProgress: function (accountId, data) {
      return rest('progress', {
        method: 'POST',
        headers: { 'Prefer': 'resolution=merge-duplicates' },
        body: { account_id: accountId, data: data }
      });
    }
  };

  /* ================= 스플래시 · PWA 설치 안내 ================= */
  var splashHasContinued = false;
  var pwaInstallPrompt = null;
  var pwaGuideModal = document.getElementById('pwa-guide-modal');
  var pwaGuideSteps = document.getElementById('pwa-guide-steps');
  var pwaGuideNote = document.getElementById('pwa-guide-note');
  var pwaInstallButton = document.getElementById('pwa-install-button');
  var pwaGuideClose = document.getElementById('pwa-guide-close');
  var pwaGuideDismiss = document.getElementById('pwa-guide-dismiss');
  var pwaGuideOpenButton = document.getElementById('pwa-guide-open');
  var pwaGuideReturnFocus = null;
  var PWA_GUIDE_SEEN_KEY = 'studing_pwa_install_guide_seen_v1';

  function leaveSplash() {
    if (splashHasContinued) return;
    splashHasContinued = true;
    var session = getSession();
    if (session) restoreSession(session);
    else {
      show('login');
      window.setTimeout(function () { nameInput.focus(); }, 0);
    }
  }

  function isStandalonePwa() {
    var mode = window.matchMedia && (
      window.matchMedia('(display-mode: standalone)').matches ||
      window.matchMedia('(display-mode: minimal-ui)').matches ||
      window.matchMedia('(display-mode: fullscreen)').matches
    );
    return !!mode || navigator.standalone === true;
  }

  function hasSeenPwaGuide() {
    try { return localStorage.getItem(PWA_GUIDE_SEEN_KEY) === '1'; }
    catch (error) { return false; }
  }

  function markPwaGuideSeen() {
    try { localStorage.setItem(PWA_GUIDE_SEEN_KEY, '1'); }
    catch (error) { /* continue even if storage is unavailable */ }
  }

  function pwaInstallSteps() {
    var ua = navigator.userAgent || '';
    var isIOS = /iPhone|iPad|iPod/i.test(ua) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    var isAndroid = /Android/i.test(ua);
    if (window.isSecureContext === false) return [
      '설치하려면 HTTPS 보안 연결로 이 페이지를 열어야 합니다.',
      '배포 주소가 HTTPS인지 확인한 뒤 브라우저 메뉴에서 앱 설치를 선택하세요.'
    ];
    if (isIOS) return [
      'Safari에서 이 페이지를 열고 공유 버튼을 눌러주세요.',
      '“홈 화면에 추가”를 선택하세요. “웹 앱으로 열기”가 보이면 켜고 오른쪽 위 “추가”를 눌러주세요.',
      '홈 화면의 STUDING 아이콘을 눌러 실행하세요.'
    ];
    if (isAndroid) return [
      'Chrome에서 이 페이지를 열고 오른쪽 위 메뉴(⋮)를 눌러주세요.',
      '“앱 설치” 또는 “홈 화면에 추가”를 선택하세요.',
      '팝업이 뜨면 “설치”를 눌러주세요.',
      '홈 화면의 STUDING 아이콘을 눌러 실행하세요.'
    ];
    return [
      pwaInstallPrompt ? '아래 “앱 설치하기”를 누르세요.' : '주소창의 설치 아이콘 또는 브라우저 메뉴에서 “STUDING 설치”를 선택하세요.',
      '설치 확인 창에서 설치를 완료하세요.',
      '설치 후 앱 목록이나 작업 표시줄에서 STUDING을 실행할 수 있어요.'
    ];
  }

  function updatePwaGuide() {
    if (pwaGuideSteps) {
      while (pwaGuideSteps.firstChild) pwaGuideSteps.removeChild(pwaGuideSteps.firstChild);
      pwaInstallSteps().forEach(function (text) {
        var item = document.createElement('li');
        item.textContent = text;
        pwaGuideSteps.appendChild(item);
      });
    }
    if (pwaInstallButton) pwaInstallButton.hidden = !pwaInstallPrompt;
    if (pwaGuideOpenButton) pwaGuideOpenButton.hidden = isStandalonePwa();
    if (pwaGuideNote) pwaGuideNote.textContent = pwaInstallPrompt
      ? '이 브라우저에서 바로 설치할 수 있습니다.'
      : '브라우저 또는 운영체제 버전에 따라 메뉴 이름이 다를 수 있습니다.';
  }

  function openPwaGuide(returnFocus) {
    if (!pwaGuideModal) return;
    pwaGuideReturnFocus = returnFocus || null;
    updatePwaGuide();
    pwaGuideModal.hidden = false;
    if (pwaInstallButton && !pwaInstallButton.hidden) pwaInstallButton.focus();
    else if (pwaGuideDismiss) pwaGuideDismiss.focus();
  }

  function closePwaGuide() {
    if (pwaGuideModal) pwaGuideModal.hidden = true;
    markPwaGuideSeen();
    if (splashHasContinued) {
      if (pwaGuideReturnFocus && document.contains(pwaGuideReturnFocus)) pwaGuideReturnFocus.focus();
    } else {
      leaveSplash();
    }
    pwaGuideReturnFocus = null;
  }

  function showPwaGuideIfNeeded() {
    if (!pwaGuideModal || isStandalonePwa() || hasSeenPwaGuide()) {
      leaveSplash();
      return;
    }
    openPwaGuide(null);
  }

  window.addEventListener('beforeinstallprompt', function (event) {
    event.preventDefault();
    pwaInstallPrompt = event;
    updatePwaGuide();
  });
  window.addEventListener('appinstalled', function () {
    pwaInstallPrompt = null;
    markPwaGuideSeen();
    updatePwaGuide();
    if (pwaGuideModal && !pwaGuideModal.hidden) closePwaGuide();
  });
  if (pwaInstallButton) pwaInstallButton.addEventListener('click', function () {
    if (!pwaInstallPrompt) return;
    var installEvent = pwaInstallPrompt;
    pwaInstallPrompt = null;
    updatePwaGuide();
    try {
      installEvent.prompt();
      Promise.resolve(installEvent.userChoice).then(function (choice) {
        if (choice && choice.outcome === 'accepted') closePwaGuide();
        else if (pwaGuideNote) pwaGuideNote.textContent = '설치를 취소했어요. 위 안내에 따라 브라우저 메뉴에서 나중에 설치할 수 있습니다.';
      }).catch(function () {
        if (pwaGuideNote) pwaGuideNote.textContent = '브라우저 메뉴의 “앱 설치”에서 설치를 이어갈 수 있습니다.';
      });
    } catch (error) {
      if (pwaGuideNote) pwaGuideNote.textContent = '브라우저 메뉴의 “앱 설치”에서 설치를 이어갈 수 있습니다.';
    }
  });
  if (pwaGuideClose) pwaGuideClose.addEventListener('click', closePwaGuide);
  if (pwaGuideDismiss) pwaGuideDismiss.addEventListener('click', closePwaGuide);
  if (pwaGuideOpenButton) pwaGuideOpenButton.addEventListener('click', function () {
    if (!isStandalonePwa()) openPwaGuide(pwaGuideOpenButton);
  });
  if (pwaGuideModal) pwaGuideModal.addEventListener('click', function (event) {
    if (event.target === pwaGuideModal) closePwaGuide();
  });

  updatePwaGuide();

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('./service-worker.js', { scope: './' }).catch(function (error) {
        if (window.console && console.warn) console.warn('PWA service worker registration failed:', error);
      });
    });
  }

  /* ================= 로그인 ================= */
  var form = document.getElementById('login-form');
  var nameInput = document.getElementById('name-input');
  var birthInput = document.getElementById('birth-input');
  var help = document.getElementById('login-help');

  function fail(msg, target) {
    if (!help) return;
    help.textContent = msg;
    help.classList.add('error');
    if (target) target.setAttribute('aria-invalid', 'true');
    form.classList.remove('shake');
    void form.offsetWidth; /* reflow로 shake 재실행 */
    form.classList.add('shake');
  }

  var loginBusy = false;
  function setBusy(busy) {
    loginBusy = busy;
    var btn = form.querySelector('.submit-btn');
    if (btn) {
      btn.disabled = busy;
      btn.setAttribute('aria-busy', busy ? 'true' : 'false');
      var label = btn.querySelector('span');
      if (label) label.textContent = busy ? '확인 중…' : '로그인';
    }
  }

  function isValidBirth(value) {
    if (!/^\d{4}$/.test(value)) return false;
    var month = Number(value.slice(0, 2));
    var day = Number(value.slice(2, 4));
    var maxDay = new Date(Date.UTC(2000, month, 0)).getUTCDate();
    return month >= 1 && month <= 12 && day >= 1 && day <= maxDay;
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (loginBusy) return;
    var name = (nameInput.value || '').trim();
    var birth = (birthInput.value || '').replace(/\D/g, '').slice(0, 4);

    if (Array.from(name).length !== 2) {
      fail('이름을 두 글자로 입력해주세요.', nameInput);
      nameInput.focus();
      return;
    }
    if (!isValidBirth(birth)) {
      fail('생일을 올바른 월일 4자리로 입력해주세요. 예: 0315', birthInput);
      birthInput.focus();
      return;
    }

    setBusy(true);
    ServerAPI.findAccount(name, birth)
      .then(function (rows) {
        if (!Array.isArray(rows) || !rows.length) {
          setBusy(false);
          fail('등록된 계정을 찾지 못했어요. 멘토에게 계정 등록을 요청해주세요.');
          return;
        }
        if (rows.length > 1) {
          setBusy(false);
          fail('같은 정보의 계정이 여러 개예요. 멘토에게 확인을 요청해주세요.');
          return;
        }
        var acc = rows[0];
        if (!acc || !acc.id || !acc.name ||
            (acc.role !== 'mentor' && acc.role !== 'mentee')) {
          setBusy(false);
          fail('계정 정보를 확인할 수 없어요. 멘토에게 확인을 요청해주세요.');
          return;
        }
        setBusy(false);
        state.id = acc.id;
        state.name = acc.name;
        state.birth = acc.birth;
        state.role = acc.role;
        setSession(); /* 기기에 로그인 세션 저장 → 다음부터 자동 로그인 */
        applyUser();
        applyRoleUI();
        loadProgress(function () { renderAssignments(); });
        showTab('home');
        show('home');
        var greeting = document.getElementById('hero-greet');
        if (greeting) greeting.focus();
      })
      .catch(function () {
        setBusy(false);
        fail('서버에 연결할 수 없어요. 인터넷을 확인한 뒤 다시 시도해주세요.');
      });
  });

  [nameInput, birthInput].forEach(function (el) {
    el.addEventListener('input', function () {
      el.removeAttribute('aria-invalid');
      if (help && help.classList.contains('error')) {
        help.classList.remove('error');
        help.textContent = '';
      }
    });
  });

  /* 이름 2글자 제한 / 생일은 숫자 4자리(출생년도 제외) */
  nameInput.addEventListener('input', function () {
    var chars = Array.from(nameInput.value);
    if (chars.length > 2) nameInput.value = chars.slice(0, 2).join('');
  });
  birthInput.addEventListener('input', function () {
    birthInput.value = birthInput.value.replace(/\D/g, '').slice(0, 4);
  });

  /* ================= 자동 로그인 복원 ================= */
  function restoreSession(session) {
    state.id = session.id;
    state.name = session.name;
    state.birth = session.birth;
    state.role = session.role;
    applyUser();
    applyRoleUI();
    loadProgress(function () { renderAssignments(); });
    showTab('home');
    show('home');
    var greeting = document.getElementById('hero-greet');
    if (greeting) greeting.focus();
  }

  /* ================= 사용자 정보 반영 ================= */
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

  /* ================= 권한 UI (멘토/멘티) ================= */
  var adminOpen = document.getElementById('admin-open');
  var roleBadge = document.getElementById('role-badge');
  var menteeList = document.getElementById('mentee-list');
  var mentees = [];

  function clearMenteeList() {
    if (menteeList) menteeList.innerHTML = '';
    refreshMenteeSelectors();
  }

  function applyRoleUI() {
    var isMentor = state.role === 'mentor';
    if (roleBadge) {
      roleBadge.hidden = false;
      roleBadge.textContent = isMentor ? '멘토' : '멘티';
    }
    if (adminOpen) adminOpen.hidden = !isMentor;
    if (isMentor) loadMentees();
    else {
      clearMenteeList();
      mentees = [];
    }
  }

  /* ================= 진도 (서버 저장) ================= */
  var notifSwitch = document.getElementById('notif-switch');

  var progressSaveVersion = 0;
  var progressLoadVersion = 0;
  var progressSnapshot = {};
  var submittedAnswers = [];
  var activeTask = null;
  var answerSelections = {};
  var answerReadOnly = false;
  function setSyncStatus(message) {
    var el = document.getElementById('sync-status');
    if (!el) return;
    el.textContent = message || '';
    el.hidden = !message;
  }

  var LOCAL_LEARNING_KEY = 'studing_learning_v1';
  function readLocalLearning(accountId) {
    try {
      var all = JSON.parse(localStorage.getItem(LOCAL_LEARNING_KEY) || '{}');
      var record = all && all[accountId];
      return {
        tasks: normalizeTasks(record && record.tasks),
        answers: normalizeAnswers(record && record.answers)
      };
    } catch (e) { return { tasks: [], answers: [] }; }
  }

  function writeLocalLearning(accountId, record) {
    if (!accountId) throw new Error('계정이 선택되지 않았어요.');
    var all = {};
    try {
      var saved = JSON.parse(localStorage.getItem(LOCAL_LEARNING_KEY) || '{}');
      if (saved && typeof saved === 'object' && !Array.isArray(saved)) all = saved;
    } catch (e) { all = {}; }
    all[accountId] = {
      tasks: normalizeTasks(record.tasks),
      answers: normalizeAnswers(record.answers)
    };
    localStorage.setItem(LOCAL_LEARNING_KEY, JSON.stringify(all));
  }

  function currentProgressData() {
    var data = Object.assign({}, progressSnapshot);
    delete data.assignments; /* task records use the dedicated assignment store */
    delete data.answerSubmitted; /* do not restore the legacy completion shortcut */
    delete data.assignedTasks;
    delete data.answers;
    data.notify = notifSwitch ? notifSwitch.getAttribute('aria-checked') === 'true' : true;
    return data;
  }

  function loadProgress(done) {
    if (!state.id) { if (done) done(); return; }
    var accountId = state.id;
    var version = ++progressLoadVersion;
    var localLearning = readLocalLearning(accountId);
    assignments = localLearning.tasks;
    submittedAnswers = localLearning.answers;
    renderAssignments();
    setSyncStatus('학습 정보를 불러오는 중…');
    if (notifSwitch) notifSwitch.disabled = true;
    ServerAPI.getProgress(accountId)
      .then(function (rows) {
        if (version !== progressLoadVersion || state.id !== accountId) return;
        var data = rows && rows[0] && rows[0].data;
        progressSnapshot = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
        if (typeof progressSnapshot.notify === 'boolean' && notifSwitch) {
          notifSwitch.setAttribute('aria-checked', progressSnapshot.notify ? 'true' : 'false');
        } else if (notifSwitch) {
          notifSwitch.setAttribute('aria-checked', 'true');
        }
        if (!data) return ServerAPI.putProgress(accountId, currentProgressData());
      })
      .then(function () {
        if (version === progressLoadVersion && state.id === accountId) setSyncStatus('');
      }, function () {
        if (version === progressLoadVersion && state.id === accountId) {
          setSyncStatus('학습 정보를 불러오지 못했어요. 연결을 확인해주세요.');
        }
      })
      .then(function () {
        if (version !== progressLoadVersion || state.id !== accountId) return;
        if (notifSwitch) notifSwitch.disabled = false;
        if (done) done();
      });
  }

  function saveProgress() {
    if (!state.id) return Promise.reject(new Error('로그인 후 저장할 수 있어요.'));
    var version = ++progressSaveVersion;
    setSyncStatus('변경사항을 저장하는 중…');
    return ServerAPI.putProgress(state.id, currentProgressData())
      .then(function () {
        if (version === progressSaveVersion) setSyncStatus('');
        return true;
      })
      .catch(function (err) {
        if (version === progressSaveVersion) setSyncStatus('변경사항을 저장하지 못했어요. 연결을 확인하고 다시 시도해주세요.');
        throw err;
      });
  }

  /* ================= 관리자 기능: 멘티 등록/삭제 ================= */
  var menteeForm = document.getElementById('mentee-form');
  var menteeName = document.getElementById('mentee-name');
  var menteeBirth = document.getElementById('mentee-birth');
  var adminMsg = document.getElementById('admin-msg');
  var adminBusy = false;

  function setAdminMsg(text, kind) {
    if (!adminMsg) return;
    adminMsg.textContent = text || '';
    adminMsg.classList.remove('error', 'ok');
    if (kind) adminMsg.classList.add(kind);
  }

  function populateMenteeSelect(select) {
    if (!select) return;
    var selected = select.value;
    select.innerHTML = '<option value="">멘티를 선택해주세요</option>' + mentees.map(function (m) {
      return '<option value="' + escapeHTML(String(m.id)) + '">' + escapeHTML(String(m.name || '이름 없음')) + ' · ' + escapeHTML(formatBirth(String(m.birth || ''))) + '</option>';
    }).join('');
    if (mentees.some(function (m) { return String(m.id) === selected; })) select.value = selected;
    else if (mentees.length) select.value = String(mentees[0].id);
  }

  function refreshMenteeSelectors() {
    populateMenteeSelect(document.getElementById('results-mentee'));
    populateMenteeSelect(document.getElementById('task-mentee'));
  }

  function renderMenteeList(rows) {
    mentees = Array.isArray(rows) ? rows.filter(function (m) { return m && m.id; }) : [];
    refreshMenteeSelectors();
    if (!menteeList) return;
    if (!Array.isArray(rows)) {
      menteeList.innerHTML = '<li class="mentee-empty">서버에 연결할 수 없어요.</li>';
      return;
    }
    if (!rows.length) {
      menteeList.innerHTML = '<li class="mentee-empty">등록된 멘티가 없어요.</li>';
      return;
    }
    menteeList.innerHTML = rows.map(function (m) {
      var safeId = escapeHTML(String(m.id));
      var safeName = escapeHTML(String(m.name || '이름 없음'));
      return '<li class="mentee-row" data-id="' + safeId + '">' +
        '<span class="mentee-info">' +
          '<span class="mentee-name">' + safeName + '</span>' +
          '<span class="mentee-birth">' + escapeHTML(formatBirth(String(m.birth || ''))) + '</span>' +
        '</span>' +
        '<button class="mentee-del" type="button" data-del="' + safeId + '" aria-label="' + safeName + ' 비활성화">비활성화</button>' +
      '</li>';
    }).join('');
  }

  function loadMentees() {
    var mentorId = state.id;
    if (!mentorId || state.role !== 'mentor') { renderMenteeList([]); return; }
    ServerAPI.listMentees(mentorId)
      .then(function (rows) { if (state.id === mentorId) renderMenteeList(rows); })
      .catch(function () { if (state.id === mentorId) renderMenteeList(null); });
  }

  if (menteeForm) {
    menteeForm.addEventListener('submit', function (e) {
      e.preventDefault();
      if (adminBusy) return;
      var name = (menteeName.value || '').trim();
      var birth = (menteeBirth.value || '').replace(/\D/g, '');

      if (Array.from(name).length !== 2 || !isValidBirth(birth)) {
        setAdminMsg('이름 2글자, 올바른 생일(MMDD)을 입력해주세요.', 'error');
        return;
      }
      adminBusy = true;
      var addButton = menteeForm.querySelector('[type="submit"]');
      if (addButton) { addButton.disabled = true; addButton.textContent = '등록 중…'; }
      setAdminMsg('등록 중…');
      ServerAPI.findAccountRecord(name, birth)
        .then(function (rows) {
          if (!Array.isArray(rows)) throw new Error('invalid-response');
          if (rows.length > 1) throw new Error('ambiguous-account');
          if (rows.length === 1) {
            var existing = rows[0];
            if (existing.active) throw new Error('already-active');
            if (existing.role !== 'mentee') throw new Error('not-a-mentee');
            if (existing.created_by && existing.created_by !== state.id) throw new Error('different-mentor');
            return ServerAPI.reactivateMentee(existing.id, state.id).then(function () { return 'reactivated'; });
          }
          return ServerAPI.addMentee(name, birth, state.id).then(function () { return 'created'; });
        })
        .then(function (result) {
          setAdminMsg(result === 'reactivated' ? '기존 멘티 계정을 다시 활성화했어요.' : '멘티로 등록했어요!', 'ok');
          menteeName.value = '';
          menteeBirth.value = '';
          loadMentees();
        })
        .catch(function (err) {
          if (err && err.message === 'already-active') setAdminMsg('이미 활성화된 멘티 계정이에요.', 'error');
          else if (err && err.message === 'different-mentor') setAdminMsg('다른 멘토가 관리하던 계정이라 다시 연결할 수 없어요.', 'error');
          else if (err && err.message === 'not-a-mentee') setAdminMsg('멘토 계정과 같은 정보예요. 다른 정보를 확인해주세요.', 'error');
          else if (err && (err.status === 409 || err.message === 'ambiguous-account')) setAdminMsg('같은 이름과 생일의 계정이 여러 개예요. 관리자에게 확인해주세요.', 'error');
          else setAdminMsg('등록하지 못했어요. 연결을 확인하고 다시 시도해주세요.', 'error');
        })
        .then(function () {
          adminBusy = false;
          if (addButton) { addButton.disabled = false; addButton.textContent = '등록'; }
        });
    });

    menteeName.addEventListener('input', function () {
      var chars = Array.from(menteeName.value);
      if (chars.length > 2) menteeName.value = chars.slice(0, 2).join('');
    });
    menteeBirth.addEventListener('input', function () {
      menteeBirth.value = menteeBirth.value.replace(/\D/g, '').slice(0, 4);
    });
  }

  var deleteModal = document.getElementById('delete-modal');
  var deleteModalName = document.getElementById('delete-modal-name');
  var deleteError = document.getElementById('delete-error');
  var deleteCancel = document.getElementById('delete-cancel');
  var deleteConfirm = document.getElementById('delete-confirm');
  var deleteTarget = null;
  var deleteTargetId = '';
  var deleteReturnToAdmin = false;

  function closeDeleteModal(restoreFocus) {
    if (deleteModal) deleteModal.hidden = true;
    if (deleteReturnToAdmin && adminModal) {
      adminModal.hidden = false;
      if (restoreFocus && deleteTarget && document.contains(deleteTarget)) deleteTarget.focus();
      else if (menteeList) menteeList.focus();
    } else if (restoreFocus && deleteTarget && document.contains(deleteTarget)) {
      deleteTarget.focus();
    }
    deleteTarget = null;
    deleteTargetId = '';
    deleteReturnToAdmin = false;
  }

  if (menteeList) {
    menteeList.addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('[data-del]') : null;
      if (!btn) return;
      deleteTarget = btn;
      deleteTargetId = btn.getAttribute('data-del') || '';
      deleteReturnToAdmin = !!(adminModal && !adminModal.hidden);
      if (deleteReturnToAdmin) adminModal.hidden = true;
      var row = btn.closest ? btn.closest('.mentee-row') : btn.parentNode;
      var nameEl = row && row.querySelector('.mentee-name');
      var name = nameEl ? nameEl.textContent : '선택한 멘티';
      if (deleteModalName) deleteModalName.textContent = name + ' 계정을 비활성화합니다. 기존 진도 기록은 유지됩니다.';
      if (deleteError) deleteError.textContent = '';
      if (deleteModal) deleteModal.hidden = false;
      if (deleteCancel) deleteCancel.focus();
    });
  }

  if (deleteCancel) deleteCancel.addEventListener('click', function () { closeDeleteModal(true); });
  if (deleteModal) {
    deleteModal.addEventListener('click', function (e) {
      if (e.target === deleteModal) closeDeleteModal(true);
    });
  }
  if (deleteConfirm) {
    deleteConfirm.addEventListener('click', function () {
      if (!deleteTargetId || deleteConfirm.disabled) return;
      deleteConfirm.disabled = true;
      deleteConfirm.textContent = '처리 중…';
      if (deleteError) deleteError.textContent = '';
      ServerAPI.removeMentee(encodeURIComponent(deleteTargetId))
        .then(function () {
          closeDeleteModal(false);
          setAdminMsg('계정을 비활성화했어요.', 'ok');
          loadMentees();
          if (menteeList) menteeList.focus();
        })
        .catch(function () {
          if (deleteError) deleteError.textContent = '비활성화하지 못했어요. 연결을 확인하고 다시 시도해주세요.';
        })
        .then(function () {
          deleteConfirm.disabled = false;
          deleteConfirm.textContent = '비활성화';
        });
    });
  }

  /* ================= 과제 · 답안 ================= */
  var assignments = [];
  var answerModal = document.getElementById('answer-modal');
  var answerTitle = document.getElementById('answer-title');
  var answerDescription = document.getElementById('answer-description');
  var answerMessage = document.getElementById('answer-message');
  var answerList = document.getElementById('answer-list');
  var answerSave = document.getElementById('answer-save');
  var answerClose = document.getElementById('answer-close');
  var answerCancel = document.getElementById('answer-cancel');
  var answerOpen = document.getElementById('answer-open');
  var qrModal = document.getElementById('qr-modal');
  var qrClose = document.getElementById('qr-close');
  var qrCameraPanel = document.getElementById('qr-camera-panel');
  var qrManualPanel = document.getElementById('qr-manual-panel');
  var qrCameraMessage = document.getElementById('qr-camera-message');
  var qrVideo = document.getElementById('qr-video');
  var qrPlaceholder = document.getElementById('qr-placeholder');
  var qrCodeForm = document.getElementById('qr-code-form');
  var qrCodeInput = document.getElementById('qr-code-input');
  var qrMessage = document.getElementById('qr-message');
  var qrRetry = document.getElementById('qr-retry');
  var qrStream = null;
  var qrDetector = null;
  var qrScanInterval = null;
  var qrScanRun = 0;
  var qrScanBusy = false;
  var qrTrigger = null;
  var answerReturnToAdmin = false;
  var answerReturnFocus = null;
  var answerTrigger = null;

  function normalizeTasks(items) {
    if (!Array.isArray(items)) return [];
    return items.filter(function (task) {
      return task && typeof task.id === 'string' && typeof task.title === 'string';
    }).map(function (task) {
      return {
        id: task.id.slice(0, 100),
        qrToken: typeof task.qrToken === 'string' ? task.qrToken.slice(0, 100) : task.id.slice(0, 100),
        title: task.title.slice(0, 120),
        dueDate: typeof task.dueDate === 'string' ? task.dueDate.slice(0, 10) : '',
        questionCount: Math.max(1, Math.min(50, parseInt(task.questionCount, 10) || 20)),
        createdAt: typeof task.createdAt === 'string' ? task.createdAt : '',
        createdBy: typeof task.createdBy === 'string' ? task.createdBy : ''
      };
    });
  }

  function normalizeAnswers(items) {
    if (!Array.isArray(items)) return [];
    return items.filter(function (record) {
      return record && typeof (record.assignmentId || record.taskId) === 'string' && Array.isArray(record.selectedAnswers);
    }).map(function (record) {
      var assignmentId = record.assignmentId || record.taskId;
      return {
        assignmentId: assignmentId,
        taskId: assignmentId,
        selectedAnswers: record.selectedAnswers.slice(0, 50).map(function (value) {
          return /^[1-5]$/.test(String(value)) ? String(value) : '';
        }),
        status: record.status === 'submitted' ? 'submitted' : 'draft',
        savedAt: typeof record.savedAt === 'string' ? record.savedAt : ''
      };
    });
  }

  function findAnswer(taskId, records) {
    return (records || submittedAnswers).find(function (record) { return (record.assignmentId || record.taskId) === taskId; }) || null;
  }

  function formatTaskDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return '마감일 미정';
    var parts = value.split('-');
    return Number(parts[1]) + '월 ' + Number(parts[2]) + '일 마감';
  }

  function taskCardHTML(task) {
    var answer = findAnswer(task.id);
    var status = answer && answer.status === 'submitted' ? '답안 저장됨' : '답안 입력';
    return '<button class="task-card" type="button" data-open-task="' + escapeHTML(task.id) + '">' +
      '<span><span class="task-card-title">' + escapeHTML(task.title) + '</span>' +
      '<span class="task-card-meta">' + escapeHTML(formatTaskDate(task.dueDate)) + ' · ' + task.questionCount + '문항</span></span>' +
      '<span class="task-card-status">' + status + '</span></button>';
  }

  function renderAssignments() {
    var allList = document.getElementById('all-task-list');
    var empty = document.getElementById('assignment-empty');
    if (allList) allList.innerHTML = assignments.length ? assignments.map(taskCardHTML).join('') : '';
    if (empty) empty.hidden = assignments.length > 0;
    var pending = assignments.filter(function (task) {
      var answer = findAnswer(task.id);
      return !answer || answer.status !== 'submitted';
    }).length;
    var saved = assignments.length - pending;
    var pendingStat = document.getElementById('stat-pending');
    var completeStat = document.getElementById('stat-complete');
    if (pendingStat) pendingStat.innerHTML = pending + '<span>개</span>';
    if (completeStat) completeStat.innerHTML = saved + '<span>개</span>';
  }

  function renderAnswerRows(task, selections) {
    var count = Math.max(1, Math.min(50, parseInt(task.questionCount, 10) || 20));
    var taskSlug = String(task.id).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'answer';
    var html = '';
    for (var question = 1; question <= count; question += 1) {
      html += '<fieldset class="answer-question"><legend>' + question + '</legend><div class="answer-options">';
      for (var option = 1; option <= 5; option += 1) {
        var inputId = 'answer-' + taskSlug + '-' + question + '-' + option;
        var checked = String(selections[question] || '') === String(option) ? ' checked' : '';
        html += '<label class="answer-choice" for="' + inputId + '">' +
          '<input id="' + inputId + '" type="radio" name="answer-' + taskSlug + '-' + question + '" value="' + option + '" data-question="' + question + '" aria-label="문항 ' + question + ', 답 ' + option + '"' + (answerReadOnly ? ' disabled' : '') + checked + '>' +
          '<span aria-hidden="true">' + option + '</span></label>';
      }
      html += '</div></fieldset>';
    }
    return html;
  }

  function stopQrScanner() {
    qrScanRun += 1;
    if (qrScanInterval) window.clearInterval(qrScanInterval);
    qrScanInterval = null;
    qrScanBusy = false;
    qrDetector = null;
    if (qrStream) qrStream.getTracks().forEach(function (track) { track.stop(); });
    qrStream = null;
    if (qrVideo) {
      qrVideo.pause();
      qrVideo.srcObject = null;
      qrVideo.hidden = true;
    }
    if (qrPlaceholder) qrPlaceholder.hidden = false;
  }

  function setQrMessage(message, isError) {
    if (!qrMessage) return;
    qrMessage.textContent = message || '';
    qrMessage.classList.toggle('error', !!isError);
  }

  function setQrCameraMessage(message, isError) {
    if (!qrCameraMessage) return;
    qrCameraMessage.textContent = message || '';
    qrCameraMessage.classList.toggle('error', !!isError);
  }

  function focusQrCodeInput() {
    if (!qrCodeInput) return;
    window.setTimeout(function () {
      if (qrModal && !qrModal.hidden && qrManualPanel && !qrManualPanel.hidden) qrCodeInput.focus();
    }, 0);
  }

  function showQrManual(message, isError) {
    stopQrScanner();
    if (qrCameraPanel) qrCameraPanel.hidden = true;
    if (qrManualPanel) qrManualPanel.hidden = false;
    setQrMessage(message || 'QR 코드의 과제 고유 코드를 입력해주세요.', !!isError);
    focusQrCodeInput();
  }

  function extractQrToken(rawValue) {
    var value = String(rawValue || '').trim();
    if (!value || value.length > 1000) return '';
    if (value.charAt(0) === '{') {
      try {
        var payload = JSON.parse(value);
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return '';
        if (payload.type && payload.type !== 'studing.assignment' && payload.type !== 'studing-assignment') return '';
        value = payload.qr_token || payload.qrToken || payload.assignment_id || payload.assignmentId || payload.id || '';
      } catch (error) { return ''; }
    } else if (/^https?:\/\//i.test(value)) {
      try {
        var url = new URL(value);
        value = url.searchParams.get('qr_token') || url.searchParams.get('assignment_id') || url.searchParams.get('assignment') || url.pathname.split('/').filter(Boolean).pop() || '';
      } catch (error) { return ''; }
    }
    var match = String(value).trim().match(/^(?:studing(?:[-_:\/]assignment)?[:\/#-])?([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i);
    return match ? match[1].toLowerCase() : '';
  }

  function resolveQrAssignment(rawValue, fromCamera) {
    var token = extractQrToken(rawValue);
    var setMessage = fromCamera ? setQrCameraMessage : setQrMessage;
    if (!token) {
      setMessage('유효한 과제 고유 코드가 아닙니다. 코드를 확인해주세요.', true);
      if (!fromCamera && qrCodeInput) qrCodeInput.focus();
      return false;
    }
    var task = assignments.find(function (item) {
      return String(item.qrToken || item.id).toLowerCase() === token || String(item.id).toLowerCase() === token;
    });
    if (!task) {
      setMessage('이 계정에 배정된 과제와 연결되지 않은 코드입니다.', true);
      if (!fromCamera && qrCodeInput) qrCodeInput.focus();
      return false;
    }
    var trigger = qrTrigger || answerOpen;
    closeQrModal(false);
    qrTrigger = null;
    answerTrigger = trigger;
    openAnswerSheet(task);
    return true;
  }

  function startQrScanner() {
    stopQrScanner();
    if (qrCameraPanel) qrCameraPanel.hidden = false;
    if (qrManualPanel) qrManualPanel.hidden = true;
    if (qrCodeInput) qrCodeInput.value = '';
    setQrCameraMessage('카메라 권한을 요청하고 있어요…');

    if (window.isSecureContext === false) {
      showQrManual('보안 연결이 아니라 카메라를 열 수 없습니다. 과제 고유 코드를 입력해주세요.', true);
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showQrManual('이 브라우저에서는 카메라를 사용할 수 없습니다. 과제 고유 코드를 입력해주세요.', true);
      return;
    }

    var run = qrScanRun;
    navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
      .then(function (stream) {
        if (run !== qrScanRun || !qrModal || qrModal.hidden || !qrCameraPanel || qrCameraPanel.hidden) {
          stream.getTracks().forEach(function (track) { track.stop(); });
          return;
        }
        if (!window.BarcodeDetector) {
          stream.getTracks().forEach(function (track) { track.stop(); });
          showQrManual('카메라 QR 인식을 지원하지 않아 과제 고유 코드를 입력해주세요.', true);
          return;
        }
        try { qrDetector = new window.BarcodeDetector({ formats: ['qr_code'] }); }
        catch (error) {
          stream.getTracks().forEach(function (track) { track.stop(); });
          showQrManual('QR 인식을 시작할 수 없습니다. 과제 고유 코드를 입력해주세요.', true);
          return;
        }
        qrStream = stream;
        qrVideo.srcObject = stream;
        qrVideo.hidden = false;
        if (qrPlaceholder) qrPlaceholder.hidden = true;
        return qrVideo.play().then(function () {
          if (run !== qrScanRun) return;
          setQrCameraMessage('QR 코드를 화면 안에 맞춰주세요.');
          qrScanInterval = window.setInterval(function () {
            if (qrScanBusy || !qrDetector || !qrVideo.videoWidth) return;
            qrScanBusy = true;
            qrDetector.detect(qrVideo).then(function (codes) {
              if (run !== qrScanRun) return;
              if (codes && codes.length && codes[0].rawValue) resolveQrAssignment(codes[0].rawValue, true);
            }).catch(function () {
              if (run === qrScanRun) showQrManual('QR 인식에 문제가 생겼어요. 과제 고유 코드를 직접 입력해주세요.', true);
            }).then(function () { qrScanBusy = false; });
          }, 280);
        });
      }).catch(function (error) {
        if (run !== qrScanRun) return;
        var message = error && (error.name === 'NotAllowedError' || error.name === 'PermissionDeniedError')
          ? '카메라 권한이 차단되었거나 거부되었습니다. 브라우저 설정에서 허용하거나 고유 코드를 입력해주세요.'
          : '카메라를 열지 못했습니다. 고유 코드를 입력하거나 카메라를 다시 시도해주세요.';
        showQrManual(message, true);
      });
  }

  function openQrLookup(trigger) {
    if (!qrModal) return;
    qrTrigger = trigger || answerOpen;
    if (qrCameraPanel) qrCameraPanel.hidden = false;
    if (qrManualPanel) qrManualPanel.hidden = true;
    if (qrCodeInput) qrCodeInput.value = '';
    setQrMessage('');
    setQrCameraMessage('카메라를 여는 중…');
    qrModal.hidden = false;
    if (qrClose) qrClose.focus();
    startQrScanner();
  }

  function closeQrModal(restoreFocus) {
    if (!qrModal || qrModal.hidden) return;
    stopQrScanner();
    qrModal.hidden = true;
    if (restoreFocus) {
      if (qrTrigger && document.contains(qrTrigger)) qrTrigger.focus();
      else if (answerOpen) answerOpen.focus();
    }
    qrTrigger = null;
  }

  function openAnswerSheet(task, options) {
    options = options || {};
    if (!answerModal || !task || !task.id) return;
    activeTask = task;
    answerReadOnly = !!options.readOnly;
    answerSelections = {};
    var record = options.answers || findAnswer(task.id);
    if (record && Array.isArray(record.selectedAnswers)) {
      record.selectedAnswers.forEach(function (value, index) {
        if (value) answerSelections[index + 1] = String(value);
      });
    }
    if (answerTitle) answerTitle.textContent = task.title;
    if (answerDescription) answerDescription.textContent = formatTaskDate(task.dueDate) + ' · 문항별 답 하나를 선택해주세요.';
    if (answerMessage) answerMessage.textContent = options.readOnly
      ? (options.answers && options.answers.status === 'submitted' ? '저장된 답안 · 채점 전' : '작성 중인 답안')
      : '과제가 확인되었습니다. 답안을 선택해주세요.';
    if (answerList) answerList.innerHTML = renderAnswerRows(task, answerSelections);
    if (answerSave) {
      answerSave.hidden = !!options.readOnly;
      answerSave.disabled = !!options.readOnly;
    }
    if (answerCancel) answerCancel.textContent = '닫기';
    answerReturnToAdmin = !!options.returnToAdmin;
    answerReturnFocus = options.returnFocus || null;
    answerModal.hidden = false;
    if (answerClose) answerClose.focus();
  }

  function closeAnswerSheet(restoreFocus) {
    if (!answerModal || answerModal.hidden) return;
    answerModal.hidden = true;
    if (answerReturnToAdmin && adminModal) {
      adminModal.hidden = false;
      if (answerReturnFocus && document.contains(answerReturnFocus)) answerReturnFocus.focus();
      else if (adminOpen) adminOpen.focus();
    } else if (restoreFocus) {
      if (answerTrigger && document.contains(answerTrigger)) answerTrigger.focus();
      else if (answerOpen) answerOpen.focus();
    }
    answerReturnToAdmin = false;
    answerReturnFocus = null;
    answerTrigger = null;
    activeTask = null;
  }

  if (answerList) {
    answerList.addEventListener('change', function (event) {
      var input = event.target;
      if (!input || !input.matches('input[data-question]')) return;
      answerSelections[input.getAttribute('data-question')] = input.value;
      if (answerMessage) answerMessage.textContent = '';
    });
  }

  function persistAnswer() {
    if (!activeTask || answerReadOnly) return;
    var count = activeTask.questionCount;
    var values = [];
    for (var i = 1; i <= count; i += 1) values.push(answerSelections[i] || '');
    var answered = values.filter(Boolean).length;
    var record = {
      assignmentId: activeTask.id,
      taskId: activeTask.id,
      selectedAnswers: values,
      status: answered === count ? 'submitted' : 'draft',
      savedAt: new Date().toISOString()
    };
    var previousAnswers = submittedAnswers.slice();
    var existingIndex = submittedAnswers.findIndex(function (item) { return item.taskId === record.taskId; });
    if (existingIndex >= 0) submittedAnswers[existingIndex] = record;
    else submittedAnswers.push(record);
    try {
      writeLocalLearning(state.id, { tasks: assignments, answers: submittedAnswers });
      if (answerMessage) answerMessage.textContent = answered === count
        ? '모든 답안을 저장했어요. 채점 전 상태입니다.'
        : answered + ' / ' + count + '문항을 저장했어요. 이어서 답을 입력할 수 있어요.';
      renderAssignments();
    } catch (err) {
      submittedAnswers = previousAnswers;
      if (answerMessage) answerMessage.textContent = '답안을 저장하지 못했어요. 다시 시도해주세요.';
    }
  }

  if (answerSave) answerSave.addEventListener('click', persistAnswer);
  if (answerOpen) answerOpen.addEventListener('click', function () { openQrLookup(answerOpen); });
  if (qrClose) qrClose.addEventListener('click', function () { closeQrModal(true); });
  if (qrRetry) qrRetry.addEventListener('click', startQrScanner);
  if (qrCodeForm) qrCodeForm.addEventListener('submit', function (event) {
    event.preventDefault();
    if (!qrCodeInput || !qrCodeInput.value.trim()) {
      setQrMessage('과제 고유 코드를 입력해주세요.', true);
      if (qrCodeInput) qrCodeInput.focus();
      return;
    }
    resolveQrAssignment(qrCodeInput.value, false);
  });
  if (qrModal) qrModal.addEventListener('click', function (event) {
    if (event.target === qrModal) closeQrModal(true);
  });
  if (answerClose) answerClose.addEventListener('click', function () { closeAnswerSheet(true); });
  if (answerCancel) answerCancel.addEventListener('click', function () { closeAnswerSheet(true); });
  if (answerModal) answerModal.addEventListener('click', function (event) {
    if (event.target === answerModal) closeAnswerSheet(true);
  });
  var assignmentList = document.getElementById('all-task-list');
  if (assignmentList) assignmentList.addEventListener('click', function (event) {
    var button = event.target.closest ? event.target.closest('[data-open-task]') : null;
    if (!button) return;
    var task = assignments.find(function (item) { return item.id === button.getAttribute('data-open-task'); });
    if (task) { answerTrigger = button; openAnswerSheet(task); }
  });

  /* ================= 멘토 관리센터 ================= */
  var adminModal = document.getElementById('admin-modal');
  var adminClose = document.getElementById('admin-close');
  var resultsMentee = document.getElementById('results-mentee');
  var resultsList = document.getElementById('results-list');

  function setAdminTab(tab) {
    document.querySelectorAll('[data-admin-tab]').forEach(function (button) {
      var active = button.getAttribute('data-admin-tab') === tab;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', active ? 'true' : 'false');
      var panel = document.getElementById('admin-panel-' + button.getAttribute('data-admin-tab'));
      if (panel) panel.hidden = !active;
    });
    if (tab === 'results' && resultsMentee) {
      if (mentees.length && !resultsMentee.value) resultsMentee.value = String(mentees[0].id);
      loadMenteeResults(resultsMentee.value);
    }
  }

  document.querySelectorAll('[data-admin-tab]').forEach(function (button) {
    button.addEventListener('click', function () { setAdminTab(button.getAttribute('data-admin-tab')); });
  });
  if (adminOpen && adminModal) adminOpen.addEventListener('click', function () {
    adminModal.hidden = false;
    setAdminTab('mentees');
    loadMentees();
    var firstTab = document.getElementById('admin-tab-mentees');
    if (firstTab) firstTab.focus();
  });
  function closeAdminModal(restoreFocus) {
    if (adminModal) adminModal.hidden = true;
    if (restoreFocus && adminOpen) adminOpen.focus();
  }
  if (adminClose) adminClose.addEventListener('click', function () { closeAdminModal(true); });
  if (adminModal) adminModal.addEventListener('click', function (event) {
    if (event.target === adminModal) closeAdminModal(true);
  });

  function readLocalMenteeLearning(accountId) {
    return Promise.resolve(readLocalLearning(accountId));
  }

  function renderMenteeResults(data) {
    if (!resultsList) return;
    var tasks = normalizeTasks(data.tasks);
    var answers = normalizeAnswers(data.answers);
    if (!tasks.length) {
      resultsList.innerHTML = '<div class="results-empty">아직 부여된 과제가 없어요.</div>';
      return;
    }
    resultsList.innerHTML = tasks.map(function (task) {
      var answer = findAnswer(task.id, answers);
      var status = answer ? (answer.status === 'submitted' ? '답안 작성 완료 · 채점 전' : '작성 중') : '답안 대기 중';
      return '<article class="result-task"><h4>' + escapeHTML(task.title) + '</h4>' +
        '<p class="row-sub">' + escapeHTML(formatTaskDate(task.dueDate)) + ' · ' + status + '</p>' +
        (answer ? '<button class="result-answer-open" type="button" data-result-task="' + escapeHTML(task.id) + '">답안 확인</button>' : '') +
        '</article>';
    }).join('');
  }

  function loadMenteeResults(menteeId) {
    if (!resultsList) return;
    if (!menteeId) { resultsList.innerHTML = '<div class="results-empty">멘티를 선택하면 과제와 답안 상태를 볼 수 있어요.</div>'; return; }
    resultsList.innerHTML = '<div class="results-empty">학습 정보를 불러오는 중…</div>';
    readLocalMenteeLearning(menteeId).then(renderMenteeResults).catch(function () {
      resultsList.innerHTML = '<div class="results-empty">학습 정보를 불러오지 못했어요.</div>';
    });
  }

  if (resultsMentee) resultsMentee.addEventListener('change', function () { loadMenteeResults(resultsMentee.value); });
  if (resultsList) resultsList.addEventListener('click', function (event) {
    var button = event.target.closest ? event.target.closest('[data-result-task]') : null;
    if (!button) return;
    var menteeId = resultsMentee ? resultsMentee.value : '';
    var taskId = button.getAttribute('data-result-task');
    readLocalMenteeLearning(menteeId).then(function (data) {
      var task = normalizeTasks(data.tasks).find(function (item) { return item.id === taskId; });
      var answer = findAnswer(taskId, normalizeAnswers(data.answers));
      if (task && answer) {
        answerReturnFocus = button;
        closeAdminModal(false);
        openAnswerSheet(task, { readOnly: true, answers: answer, returnToAdmin: true, returnFocus: button });
      }
    }).catch(function () { setTaskMessage('답안을 불러오지 못했어요.'); });
  });

  /* ================= 탭 전환 ================= */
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
      var active = btn.getAttribute('data-tab') === tab;
      btn.classList.toggle('active', active);
      if (active) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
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

  /* ================= 내 정보: 알림 스위치 (진도 저장) ================= */
  if (notifSwitch) {
    notifSwitch.addEventListener('click', function () {
      var on = notifSwitch.getAttribute('aria-checked') === 'true';
      notifSwitch.setAttribute('aria-checked', on ? 'false' : 'true');
      saveProgress().catch(function () { /* status banner explains the save failure */ });
    });
  }

  /* ================= 내 정보 팝업 · 로그아웃 ================= */
  var profileModal = document.getElementById('profile-modal');
  var profileSettingsOpen = document.getElementById('profile-settings-open');
  var profileClose = document.getElementById('profile-close');
  var profileSettingsView = document.getElementById('profile-settings-view');
  var logoutConfirmView = document.getElementById('logout-confirm-view');
  var logoutBtn = document.getElementById('logout-btn');
  var logoutCancel = document.getElementById('logout-cancel');
  var logoutConfirm = document.getElementById('logout-confirm');
  var profileTrigger = null;

  function closeProfileModal(restoreFocus) {
    if (profileModal) profileModal.hidden = true;
    if (logoutConfirmView) logoutConfirmView.hidden = true;
    if (profileSettingsView) profileSettingsView.hidden = false;
    if (restoreFocus && profileTrigger && document.contains(profileTrigger)) profileTrigger.focus();
    profileTrigger = null;
  }

  if (profileSettingsOpen && profileModal) profileSettingsOpen.addEventListener('click', function () {
    profileTrigger = profileSettingsOpen;
    if (profileSettingsView) profileSettingsView.hidden = false;
    if (logoutConfirmView) logoutConfirmView.hidden = true;
    profileModal.hidden = false;
    if (profileClose) profileClose.focus();
  });
  if (profileClose) profileClose.addEventListener('click', function () { closeProfileModal(true); });
  if (profileModal) profileModal.addEventListener('click', function (event) {
    if (event.target === profileModal) closeProfileModal(true);
  });
  if (logoutBtn) logoutBtn.addEventListener('click', function () {
    if (profileSettingsView) profileSettingsView.hidden = true;
    if (logoutConfirmView) logoutConfirmView.hidden = false;
    if (logoutCancel) logoutCancel.focus();
  });
  if (logoutCancel) logoutCancel.addEventListener('click', function () {
    if (logoutConfirmView) logoutConfirmView.hidden = true;
    if (profileSettingsView) profileSettingsView.hidden = false;
    if (logoutBtn) logoutBtn.focus();
  });
  if (logoutConfirm) logoutConfirm.addEventListener('click', function () {
    clearSession();
    progressLoadVersion += 1;
    progressSaveVersion += 1;
    state.id = '';
    state.name = '';
    state.birth = '';
    state.role = '';
    progressSnapshot = {};
    assignments = [];
    submittedAnswers = [];
    renderAssignments();
    nameInput.value = '';
    birthInput.value = '';
    if (help) { help.classList.remove('error'); help.textContent = ''; }
    if (roleBadge) { roleBadge.hidden = true; roleBadge.textContent = ''; }
    if (adminOpen) adminOpen.hidden = true;
    if (adminModal) adminModal.hidden = true;
    if (answerModal) answerModal.hidden = true;
    if (qrModal) qrModal.hidden = true;
    qrTrigger = null;
    stopQrScanner();
    activeTask = null;
    answerReturnToAdmin = false;
    answerReturnFocus = null;
    mentees = [];
    clearMenteeList();
    if (adminMsg) setAdminMsg('');
    if (notifSwitch) { notifSwitch.setAttribute('aria-checked', 'true'); notifSwitch.disabled = false; }
    closeProfileModal(false);
    setBusy(false);
    setSyncStatus('');
    showTab('home');
    show('login');
    nameInput.focus();
  });

  /* ================= 모달 키보드 접근성 ================= */
  function activeModalOverlay() {
    return [pwaGuideModal, qrModal, answerModal, adminModal, profileModal, deleteModal].filter(Boolean).find(function (modal) {
      return !modal.hidden;
    }) || null;
  }

  document.addEventListener('keydown', function (e) {
    var overlay = activeModalOverlay();
    if (!overlay) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      if (overlay === pwaGuideModal) closePwaGuide();
      else if (overlay === qrModal) closeQrModal(true);
      else if (overlay === answerModal) closeAnswerSheet(true);
      else if (overlay === adminModal) closeAdminModal(true);
      else if (overlay === profileModal) closeProfileModal(true);
      else if (overlay === deleteModal) closeDeleteModal(true);
      return;
    }
    if (e.key !== 'Tab') return;
    var focusable = Array.prototype.slice.call(overlay.querySelectorAll(
      'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'
    )).filter(function (el) { return !el.hidden && el.getClientRects().length > 0; });
    if (!focusable.length) { e.preventDefault(); return; }
    var first = focusable[0];
    var last = focusable[focusable.length - 1];
    if (e.shiftKey && (document.activeElement === first || !overlay.contains(document.activeElement))) {
      e.preventDefault(); last.focus();
    } else if (!e.shiftKey && (document.activeElement === last || !overlay.contains(document.activeElement))) {
      e.preventDefault(); first.focus();
    }
  });

  /* ================= 초기화 ================= */
  renderAssignments();
  showTab('home');
  window.setTimeout(showPwaGuideIfNeeded, 1000);
})();
