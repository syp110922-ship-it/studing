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
      return (s && s.id && s.name && s.role) ? s : null;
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
    return fetch(SERVER.url + '/rest/v1/' + path, {
      method: opts.method || 'GET',
      headers: headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
    }).then(function (res) {
      if (!res.ok) {
        var err = new Error('HTTP ' + res.status);
        err.status = res.status;
        return res.text().then(function () { throw err; });
      }
      if (res.status === 204) return null;
      return res.json();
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
    listMentees: function () {
      return rest('accounts?select=id,name,birth' +
        '&role=eq.mentee&active=eq.true&order=name.asc');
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

  /* ================= 스플래시 ================= */
  function leaveSplash() {
    var session = getSession();
    if (session) restoreSession(session);
    else show('login');
  }

  var splashTimer = null;
  if (!window.__HOLD_SPLASH) {
    splashTimer = setTimeout(leaveSplash, 2200);
  }
  screens.splash.addEventListener('click', function () {
    clearTimeout(splashTimer);
    leaveSplash();
  });

  /* ================= 로그인 ================= */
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

  function setBusy(busy) {
    var btn = form.querySelector('.submit-btn');
    if (btn) btn.disabled = busy;
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var name = (nameInput.value || '').trim();
    var birth = (birthInput.value || '').replace(/\D/g, '');

    if (Array.from(name).length !== 2) {
      fail('이름은 2글자로 입력해주세요.');
      nameInput.focus();
      return;
    }
    if (birth.length !== 4) {
      fail('생일은 숫자 4자리로 입력해주세요.');
      birthInput.focus();
      return;
    }

    setBusy(true);
    ServerAPI.findAccount(name, birth)
      .then(function (rows) {
        setBusy(false);
        if (!rows || !rows.length) {
          fail('등록되지 않은 계정이에요. 관리자에게 등록을 요청해주세요.');
          return;
        }
        var acc = rows[0];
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
      })
      .catch(function () {
        setBusy(false);
        fail('서버에 연결할 수 없어요. 인터넷을 확인한 뒤 다시 시도해주세요.');
      });
  });

  [nameInput, birthInput].forEach(function (el) {
    el.addEventListener('input', function () {
      if (help && help.classList.contains('error')) {
        help.classList.remove('error');
        help.innerHTML = helpHTML;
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
  var adminBlock = document.getElementById('admin-block');
  var roleBadge = document.getElementById('role-badge');
  var menteeList = document.getElementById('mentee-list');

  function clearMenteeList() {
    if (menteeList) menteeList.innerHTML = '';
  }

  function applyRoleUI() {
    var isMentor = state.role === 'mentor';
    if (roleBadge) {
      roleBadge.hidden = false;
      roleBadge.textContent = isMentor ? '멘토' : '멘티';
    }
    if (adminBlock) {
      adminBlock.hidden = !isMentor;
      if (isMentor) loadMentees();
      else clearMenteeList();
    }
  }

  /* ================= 진도 (서버 저장) ================= */
  var notifSwitch = document.getElementById('notif-switch');

  var answerSubmitted = null; /* 답안 제출 시각 (progress.answerSubmitted) */

  function currentProgressData() {
    return {
      assignments: assignments,
      notify: notifSwitch ? notifSwitch.getAttribute('aria-checked') === 'true' : true,
      answerSubmitted: answerSubmitted
    };
  }

  function showCtaStatus() {
    var el = document.getElementById('cta-status');
    if (el) el.hidden = !answerSubmitted;
  }

  function loadProgress(done) {
    if (!state.id) { if (done) done(); return; }
    ServerAPI.getProgress(state.id)
      .then(function (rows) {
        var data = rows && rows[0] && rows[0].data;
        if (data && data.assignments && data.assignments.length) {
          assignments = data.assignments;
        }
        if (data && typeof data.notify === 'boolean' && notifSwitch) {
          notifSwitch.setAttribute('aria-checked', data.notify ? 'true' : 'false');
        }
        if (data && data.answerSubmitted) {
          answerSubmitted = data.answerSubmitted;
          showCtaStatus();
        }
        if (!data) {
          /* 최초 방문: 기본 자료(로컬 index의 기록)를 서버에 저장 */
          return ServerAPI.putProgress(state.id, currentProgressData());
        }
      })
      .catch(function () { /* 서버 불가 시 기본 자료로 진행 (안정성) */ })
      .then(function () { if (done) done(); });
  }

  function saveProgress() {
    if (!state.id) return;
    ServerAPI.putProgress(state.id, currentProgressData())
      .catch(function () { /* 실패해도 UI는 계속 동작, 다음 변경 시 재시도 */ });
  }

  /* ================= 관리자 기능: 멘티 등록/삭제 ================= */
  var menteeForm = document.getElementById('mentee-form');
  var menteeName = document.getElementById('mentee-name');
  var menteeBirth = document.getElementById('mentee-birth');
  var adminMsg = document.getElementById('admin-msg');

  function setAdminMsg(text, kind) {
    if (!adminMsg) return;
    adminMsg.textContent = text || '';
    adminMsg.classList.remove('error', 'ok');
    if (kind) adminMsg.classList.add(kind);
  }

  function renderMenteeList(rows) {
    if (!menteeList) return;
    if (!rows) {
      menteeList.innerHTML = '<li class="mentee-empty">서버에 연결할 수 없어요.</li>';
      return;
    }
    if (!rows.length) {
      menteeList.innerHTML = '<li class="mentee-empty">등록된 멘티가 없어요.</li>';
      return;
    }
    menteeList.innerHTML = rows.map(function (m) {
      return '<li class="mentee-row" data-id="' + m.id + '">' +
        '<span class="mentee-info">' +
          '<span class="mentee-name">' + escapeHTML(m.name) + '</span>' +
          '<span class="mentee-birth">' + escapeHTML(formatBirth(m.birth)) + '</span>' +
        '</span>' +
        '<button class="mentee-del" type="button" data-del="' + m.id + '" aria-label="삭제">삭제</button>' +
      '</li>';
    }).join('');
  }

  function loadMentees() {
    ServerAPI.listMentees()
      .then(renderMenteeList)
      .catch(function () { renderMenteeList(null); });
  }

  if (menteeForm) {
    menteeForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var name = (menteeName.value || '').trim();
      var birth = (menteeBirth.value || '').replace(/\D/g, '');

      if (Array.from(name).length !== 2 || birth.length !== 4) {
        setAdminMsg('이름 2글자, 생일 숫자 4자리로 입력해주세요.', 'error');
        return;
      }
      setAdminMsg('등록 중…');
      ServerAPI.addMentee(name, birth, state.id)
        .then(function () {
          setAdminMsg('멘티로 등록했어요!', 'ok');
          menteeName.value = '';
          menteeBirth.value = '';
          loadMentees();
        })
        .catch(function (err) {
          if (err && err.status === 409) setAdminMsg('이미 등록된 계정이에요.', 'error');
          else setAdminMsg('서버에 연결할 수 없어요.', 'error');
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

  if (menteeList) {
    menteeList.addEventListener('click', function (e) {
      var btn = e.target.closest ? e.target.closest('[data-del]') : null;
      if (!btn) return;
      var id = btn.getAttribute('data-del');
      btn.disabled = true;
      ServerAPI.removeMentee(id)
        .then(function () { setAdminMsg('삭제했어요.'); loadMentees(); })
        .catch(function () {
          btn.disabled = false;
          setAdminMsg('서버에 연결할 수 없어요.', 'error');
        });
    });
  }

  /* ================= 답안 제출 (QR 카메라 · 직접 입력) =================
     같은 과제 그룹의 두 방법 — 제출 기록은 서버 progress에 저장 */
  var qrModal = document.getElementById('qr-modal');
  var qrVideo = document.getElementById('qr-video');
  var qrShot = document.getElementById('qr-shot');
  var qrMsg = document.getElementById('qr-msg');
  var qrDone = document.getElementById('qr-done');
  var qrShutter = document.getElementById('qr-shutter');
  var qrRetake = document.getElementById('qr-retake');
  var qrSubmitBtn = document.getElementById('qr-submit');
  var qrStream = null;

  function stopCamera() {
    if (qrStream) {
      qrStream.getTracks().forEach(function (t) { t.stop(); });
      qrStream = null;
    }
    if (qrVideo) qrVideo.srcObject = null;
  }

  function setQrMsg(text) {
    if (!qrMsg) return;
    qrMsg.hidden = !text;
    qrMsg.textContent = text || '';
  }

  function resetQrModal() {
    if (qrShot) { qrShot.hidden = true; qrShot.removeAttribute('src'); }
    if (qrVideo) qrVideo.hidden = false;
    if (qrDone) qrDone.hidden = true;
    if (qrShutter) qrShutter.hidden = false;
    if (qrRetake) qrRetake.hidden = true;
    if (qrSubmitBtn) qrSubmitBtn.hidden = true;
    setQrMsg('');
  }

  function startCamera() {
    resetQrModal();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setQrMsg('이 환경에서는 카메라를 사용할 수 없어요. 보안 연결(https)에서 열어주세요.');
      if (qrShutter) qrShutter.hidden = true;
      return;
    }
    navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } },
      audio: false
    }).then(function (stream) {
      if (!qrModal || qrModal.hidden) { /* 여는 도중 닫힌 경우 */
        stream.getTracks().forEach(function (t) { t.stop(); });
        return;
      }
      qrStream = stream;
      qrVideo.srcObject = stream;
      return qrVideo.play().catch(function () {});
    }).catch(function (err) {
      if (!qrModal || qrModal.hidden) return;
      if (qrShutter) qrShutter.hidden = true;
      if (err && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')) {
        setQrMsg('카메라 권한이 거부되었어요. 주소창의 자물쇠 아이콘 → 카메라에서 허용해주세요.');
      } else if (err && (err.name === 'NotFoundError' || err.name === 'OverconstrainedError')) {
        setQrMsg('사용할 수 있는 카메라를 찾지 못했어요.');
      } else {
        setQrMsg('카메라를 켤 수 없어요. 잠시 후 다시 시도해주세요.');
      }
    });
  }

  function openQrModal() {
    if (!qrModal) return;
    qrModal.hidden = false;
    startCamera(); /* 여기서 브라우저가 카메라 권한을 요청합니다 */
  }

  function closeQrModal() {
    if (!qrModal || qrModal.hidden) return;
    stopCamera();
    qrModal.hidden = true;
  }

  function submitAnswer() {
    answerSubmitted = Date.now();
    saveProgress(); /* 서버 progress에 제출 기록 저장 */
    showCtaStatus();
  }

  var qrBtn = document.getElementById('qr-btn');
  if (qrBtn) qrBtn.addEventListener('click', openQrModal);

  var qrClose = document.getElementById('qr-close');
  if (qrClose) qrClose.addEventListener('click', closeQrModal);
  var qrDoneClose = document.getElementById('qr-done-close');
  if (qrDoneClose) qrDoneClose.addEventListener('click', closeQrModal);
  if (qrModal) {
    qrModal.addEventListener('click', function (e) {
      if (e.target === qrModal) closeQrModal(); /* 오버레이 클릭 = 닫기 */
    });
  }

  if (qrShutter) {
    qrShutter.addEventListener('click', function () {
      if (!qrVideo || !qrVideo.videoWidth) {
        setQrMsg('카메라 준비 중이에요. 잠시만 기다려주세요.');
        return;
      }
      try {
        var canvas = document.createElement('canvas');
        canvas.width = qrVideo.videoWidth;
        canvas.height = qrVideo.videoHeight;
        canvas.getContext('2d').drawImage(qrVideo, 0, 0);
        qrShot.src = canvas.toDataURL('image/jpeg', 0.9);
        qrShot.hidden = false;
        qrVideo.hidden = true;
        qrShutter.hidden = true;
        if (qrRetake) qrRetake.hidden = false;
        if (qrSubmitBtn) qrSubmitBtn.hidden = false;
        setQrMsg('');
      } catch (e) {
        setQrMsg('촬영에 실패했어요. 다시 시도해주세요.');
      }
    });
  }

  if (qrRetake) {
    qrRetake.addEventListener('click', function () {
      if (qrShot) { qrShot.hidden = true; qrShot.removeAttribute('src'); }
      if (qrVideo) qrVideo.hidden = false;
      if (qrShutter) qrShutter.hidden = false;
      qrRetake.hidden = true;
      if (qrSubmitBtn) qrSubmitBtn.hidden = true;
    });
  }

  if (qrSubmitBtn) {
    qrSubmitBtn.addEventListener('click', function () {
      stopCamera();
      submitAnswer();
      if (qrDone) qrDone.hidden = false;
    });
  }

  /* ---- 답안 코드 직접 입력 (같은 그룹의 대안 방법) ---- */
  var manualBtn = document.getElementById('manual-btn');
  var manualModal = document.getElementById('manual-modal');
  var manualCode = document.getElementById('manual-code');
  var manualMsg = document.getElementById('manual-msg');
  var manualCancel = document.getElementById('manual-cancel');
  var manualSubmit = document.getElementById('manual-submit');

  function closeManualModal() {
    if (manualModal) manualModal.hidden = true;
    if (manualMsg) manualMsg.textContent = '';
  }

  if (manualBtn && manualModal) {
    manualBtn.addEventListener('click', function () {
      manualModal.hidden = false;
      if (manualCode) manualCode.value = '';
      if (manualMsg) manualMsg.textContent = '';
      if (manualCode) manualCode.focus();
    });
    if (manualCancel) manualCancel.addEventListener('click', closeManualModal);
    manualModal.addEventListener('click', function (e) {
      if (e.target === manualModal) closeManualModal();
    });
    if (manualSubmit) {
      manualSubmit.addEventListener('click', function () {
        var code = (manualCode.value || '').trim();
        if (!code) {
          if (manualMsg) manualMsg.textContent = '답안 코드를 입력해주세요.';
          manualCode.focus();
          return;
        }
        submitAnswer();
        closeManualModal();
      });
    }
    if (manualCode) {
      manualCode.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') manualSubmit.click();
      });
    }
  }

  /* ================= 과제 데이터 (추후 채점 알고리즘 연동 지점) ================= */
  var assignments = [
    { id: 'a1', title: '사각형의 성질 TEST 03', due: '12월 9일',  status: '미제출',    dueToday: true },
    { id: 'a2', title: '방정식의 풀이 TEST 02', due: '12월 13일', status: '미제출' },
    { id: 'a3', title: '함수의 그래프 TEST 01', due: '12월 2일',  status: '제출 완료' },
    { id: 'a4', title: '데이터의 분석 TEST 04', due: '11월 28일', status: '채점 전' }
  ];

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

  /* ================= 내 정보: 알림 스위치 (진도 저장) ================= */
  if (notifSwitch) {
    notifSwitch.addEventListener('click', function () {
      var on = notifSwitch.getAttribute('aria-checked') === 'true';
      notifSwitch.setAttribute('aria-checked', on ? 'false' : 'true');
      saveProgress();
    });
  }

  /* ================= 로그아웃 (확인 모달 → 기기 세션 삭제) ================= */
  var logoutBtn = document.getElementById('logout-btn');
  var logoutModal = document.getElementById('logout-modal');
  var logoutCancel = document.getElementById('logout-cancel');
  var logoutConfirm = document.getElementById('logout-confirm');

  function closeLogoutModal() {
    if (logoutModal) logoutModal.hidden = true;
  }

  if (logoutBtn && logoutModal) {
    logoutBtn.addEventListener('click', function () {
      logoutModal.hidden = false; /* "정말로 로그아웃 할건가요?" */
    });
    if (logoutCancel) logoutCancel.addEventListener('click', closeLogoutModal);
    logoutModal.addEventListener('click', function (e) {
      if (e.target === logoutModal) closeLogoutModal(); /* 오버레이 클릭 = 취소 */
    });
    if (logoutConfirm) {
      logoutConfirm.addEventListener('click', function () {
        clearSession(); /* 기기에 저장된 로그인 정보 삭제 (서버 계정·진도는 유지) */
        state.id = '';
        state.name = '';
        state.birth = '';
        state.role = '';
        nameInput.value = '';
        birthInput.value = '';
        if (help) {
          help.classList.remove('error');
          help.innerHTML = helpHTML;
        }
        if (roleBadge) { roleBadge.hidden = true; roleBadge.textContent = ''; }
        if (adminBlock) adminBlock.hidden = true;
        clearMenteeList();
        if (adminMsg) setAdminMsg('');
        if (notifSwitch) notifSwitch.setAttribute('aria-checked', 'true');
        answerSubmitted = null; /* 다음 사용자의 progress가 loadProgress에서 반영 */
        showCtaStatus();
        stopCamera();
        closeQrModal();
        closeManualModal();
        closeLogoutModal();
        showTab('home');
        show('login');
      });
    }
  }

  /* ================= 초기화 ================= */
  var bootSession = getSession();
  if (bootSession) {
    restoreSession(bootSession); /* 자동 로그인: 세션 정보로 바로 진입 */
  } else {
    renderAssignments();
    showTab('home');
  }
})();
