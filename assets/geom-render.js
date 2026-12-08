/*!
 * GeomRender — 수학 도형 렌더링 엔진 (Drop-in / Stateless)
 * -----------------------------------------------------------
 * 설계서: 수학-도형-렌더링-엔진-아키텍처-및-기술-스택-설계서.md
 *   · API 계약(§4 POST /v1/render)과 동일한 페이로드를 받아 SVG 반환
 *   · 무상태: 어떤 페이지에 <script>로 넣기만 하면 동작
 *   · 레이어 순서(§ renderer): 배경/면 → 보조선 → 실선 → 기호 → 라벨
 *   · 라벨 배치(§ 반박3): 앵커 기반 후보 평가(16방향 × 거리/내부/겹침 비용)
 *   · 제약 해결(§ 반박1): 자유도 검사 + 수치 솔버(Levenberg-Marquardt lite),
 *     잔차 초과 시 부분 결과 + 구조화된 warnings 반환
 *   · 시맨틱 보존(§ 반박4): <g data-semantic-id data-latex> 로 원본 메타데이터 유지
 *
 * 사용법:
 *   1) <script src="assets/geom-render.js"></script>
 *   2a) <div data-geom='{"spec":{...},"output":{...}}'></div>  → 자동 렌더
 *   2b) GeomRender.renderInto(el, payload)                      → 직접 렌더
 *   2c) var res = GeomRender.render(payload); res.content       → SVG 문자열
 *
 * payload 예시(설계서 §4와 동일):
 *   { spec:{ entities:[...], constraints:[...], annotations:[...] },
 *     output:{ format:"svg", theme:"korean_exam", width:320, include_metadata:true } }
 *   → { status, format, content, metadata:{ resolved_coordinates, overlap_score, warnings } }
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.GeomRender = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var EPS = 1e-6;
  var SOLVER_EPS = 1e-6;      // 잔차 허용 오차 (설계서 §반박1)
  var MAX_ITER = 400;

  /* ==========================================================
     테마 (renderer/themes)
     ========================================================== */
  var THEMES = {
    korean_exam: {
      stroke: '#1A1A1A',
      guide: '#1A1A1A',
      pointFill: '#1A1A1A',
      polyFill: 'rgba(26,26,26,0.05)',
      labelFill: '#1A1A1A',
      labelWeight: 600,
      font: "'SUITE','Fredoka',system-ui,sans-serif",
      axis: '#1A1A1A',
      palette: null
    },
    textbook: {
      stroke: '#3D6FB8',
      guide: '#7A8CA3',
      pointFill: '#2B2B2B',
      polyFill: 'rgba(76,123,217,0.12)',
      labelFill: '#2B2B2B',
      labelWeight: 700,
      font: "'SUITE','Fredoka',system-ui,sans-serif",
      axis: '#555F6E',
      palette: ['#4C7BD9', '#E2574C', '#43A047', '#F39C12', '#9B59B6', '#16A085'],
      polyPalette: ['rgba(76,123,217,0.14)', 'rgba(226,87,76,0.13)',
                    'rgba(67,160,71,0.13)', 'rgba(243,156,18,0.15)',
                    'rgba(155,89,182,0.13)', 'rgba(22,160,133,0.13)']
    }
  };

  /* ==========================================================
     유틸
     ========================================================== */
  function now() { return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now(); }
  function num(v) { return typeof v === 'number' && isFinite(v); }
  function err(msg) { return { status: 'error', format: 'svg', content: '', message: msg, metadata: { warnings: [msg] } }; }
  function deepCopy(o) { return JSON.parse(JSON.stringify(o)); }

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  var _canvas = null;
  function textWidth(text, fs, weight) {
    try {
      if (!_canvas) _canvas = document.createElement('canvas');
      var c = _canvas.getContext('2d');
      c.font = (weight || 600) + ' ' + fs + "px 'SUITE', 'Fredoka', sans-serif";
      return c.measureText(String(text)).width;
    } catch (e) {
      var w = 0, arr = Array.from(String(text));
      for (var i = 0; i < arr.length; i++) w += arr[i].charCodeAt(0) > 0x1100 ? fs : fs * 0.55;
      return w;
    }
  }

  function dist(a, b) { var dx = b.x - a.x, dy = b.y - a.y; return Math.sqrt(dx * dx + dy * dy); }
  function mid(a, b) { return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }
  function add(a, b) { return { x: a.x + b.x, y: a.y + b.y }; }
  function sub(a, b) { return { x: a.x - b.x, y: a.y - b.y }; }
  function mul(a, k) { return { x: a.x * k, y: a.y * k }; }
  function norm(a) { var l = Math.sqrt(a.x * a.x + a.y * a.y) || 1; return { x: a.x / l, y: a.y / l }; }
  function dot(a, b) { return a.x * b.x + a.y * b.y; }
  function cross(a, b) { return a.x * b.y - a.y * b.x; }

  /* ==========================================================
     제약 솔버 (core/solver — 수치 최적화, SciPy least_squares 대응)
     ========================================================== */

  // 가우스 소거 (소규모 정규방정식)
  function solveLinear(A, b) {
    var n = b.length, i, j, k;
    for (i = 0; i < n; i++) {
      // 피벗 선택
      var p = i;
      for (k = i + 1; k < n; k++) if (Math.abs(A[k][i]) > Math.abs(A[p][i])) p = k;
      if (Math.abs(A[p][i]) < 1e-12) return null;
      if (p !== i) { var t = A[p]; A[p] = A[i]; A[i] = t; var tb = b[p]; b[p] = b[i]; b[i] = tb; }
      for (k = i + 1; k < n; k++) {
        var f = A[k][i] / A[i][i];
        if (!f) continue;
        for (j = i; j < n; j++) A[k][j] -= f * A[i][j];
        b[k] -= f * b[i];
      }
    }
    var x = new Array(n);
    for (i = n - 1; i >= 0; i--) {
      var s = b[i];
      for (j = i + 1; j < n; j++) s -= A[i][j] * x[j];
      x[i] = s / A[i][i];
    }
    return x;
  }

  function buildSolver(points, constraints, warnings) {
    // 고정점 제외 미지수 수집
    var free = [];
    var idxOf = {};
    for (var i = 0; i < points.length; i++) {
      if (!points[i].fixed) { idxOf[points[i].id] = free.length; free.push(points[i]); }
    }
    var n = free.length * 2;
    if (n === 0) return { ok: true };

    // 잔차 함수들
    var P = {};
    function snapshot() {
      P = {};
      for (var i = 0; i < points.length; i++) P[points[i].id] = { x: points[i].x, y: points[i].y };
    }
    function get(id) { return P[id]; }

    function residuals() {
      var r = [];
      for (var ci = 0; ci < constraints.length; ci++) {
        var c = constraints[ci], t = c.target || [], a, b, v;
        try {
          switch (c.type) {
            case 'length': case 'radius':
              a = get(t[0]); b = get(t[1]);
              if (a && b) r.push(dist(a, b) - c.value);
              break;
            case 'angle': {
              var p1 = get(t[0]), p2 = get(t[1]), p3 = get(t[2]);
              if (p1 && p2 && p3) {
                var u = sub(p1, p2), w = sub(p3, p2);
                var ang = Math.atan2(Math.abs(cross(u, w)), dot(u, w)); // unsigned 0..π
                r.push(ang - c.degrees * Math.PI / 180);
              }
              break;
            }
            case 'perpendicular': {
              var A1 = get(t[0]), B1 = get(t[1]), A2 = get(t[2]), B2 = get(t[3]);
              if (A1 && B1 && A2 && B2) {
                var d1 = sub(B1, A1), d2 = sub(B2, A2);
                var den = (Math.sqrt(dot(d1, d1)) * Math.sqrt(dot(d2, d2))) || 1;
                r.push(dot(d1, d2) / den);
              }
              break;
            }
            case 'parallel': {
              var A3 = get(t[0]), B3 = get(t[1]), A4 = get(t[2]), B4 = get(t[3]);
              if (A3 && B3 && A4 && B4) {
                var e1 = sub(B3, A3), e2 = sub(B4, A4);
                var den2 = (Math.sqrt(dot(e1, e1)) * Math.sqrt(dot(e2, e2))) || 1;
                r.push(cross(e1, e2) / den2);
              }
              break;
            }
            case 'midpoint': {
              var m1 = get(t[0]), m2 = get(t[1]), m3 = get(t[2]);
              if (m1 && m2 && m3) { var mm = mid(m1, m2); r.push(mm.x - m3.x, mm.y - m3.y); }
              break;
            }
            case 'collinear': {
              var c1 = get(t[0]), c2 = get(t[1]), c3 = get(t[2]);
              if (c1 && c2 && c3) {
                var ab = sub(c2, c1), len = Math.sqrt(dot(ab, ab)) || 1;
                r.push(cross(ab, sub(c3, c1)) / len);
              }
              break;
            }
            case 'horizontal':
              v = get(t[0]); var h = get(t[1]);
              if (v && h) r.push(v.y - h.y);
              break;
            case 'vertical':
              v = get(t[0]); var vv = get(t[1]);
              if (v && vv) r.push(v.x - vv.x);
              break;
            case 'equal_length': {
              var q1 = get(t[0]), q2 = get(t[1]), q3 = get(t[2]), q4 = get(t[3]);
              if (q1 && q2 && q3 && q4) r.push(dist(q1, q2) - dist(q3, q4));
              break;
            }
          }
        } catch (e) { /* 해당 잔차 생략 */ }
      }
      return r;
    }

    function applyDelta(d) {
      for (var i = 0; i < free.length; i++) { free[i].x += d[i * 2]; free[i].y += d[i * 2 + 1]; }
    }

    // 삼각부등식 등 명백한 모순 사전 검사 (설계서 §반박1)
    function precheck() {
      var lens = constraints.filter(function (c) { return c.type === 'length'; });
      // 같은3점 삼각형의 변 길이 검사
      for (var i = 0; i < lens.length; i++) {
        for (var j = i + 1; j < lens.length; j++) {
          for (var k = j + 1; k < lens.length; k++) {
            var ids = {};
            var groups = [lens[i], lens[j], lens[k]];
            var ok = true, allPairs = {};
            groups.forEach(function (g) {
              var t = g.target;
              if (t.length !== 2) { ok = false; return; }
              allPairs[t[0] + '|' + t[1]] = g.value;
              allPairs[t[1] + '|' + t[0]] = g.value;
              ids[t[0]] = 1; ids[t[1]] = 1;
            });
            if (!ok) continue;
            var vids = Object.keys(ids);
            if (vids.length !== 3) continue;
            // 3변 모두 연결 확인: 임의 점에서 두 변이 만나는지
            var edges = groups.map(function (g) { return g.target.slice(); });
            var counts = {};
            edges.forEach(function (e) { counts[e[0]] = (counts[e[0]] || 0) + 1; counts[e[1]] = (counts[e[1]] || 0) + 1; });
            var degs = Object.keys(counts).map(function (k2) { return counts[k2]; }).sort();
            if (degs.length !== 3 || degs[0] !== 2 || degs[2] !== 2) continue; // 삼각형(정점 차수 2,2,2) 아니면 패스
            // 길이 a,b,c 삼각부등식
            var vals = groups.map(function (g) { return g.value; }).sort(function (a, b) { return a - b; });
            if (vals[0] + vals[1] <= vals[2] + EPS) {
              warnings.push('불가능한 기하 제약: 삼각부등식 위배 (' +
                vals.map(function (v) { return v; }).join(', ') + ')');
              return false;
            }
          }
        }
      }
      return true;
    }

    if (!precheck()) return { ok: false }; // 부분 결과: 좌표는 현재값 유지

    // 초기값: 제약이 적으면 앵커 주입(설계서: 밑변 x축 수평 배치)
    snapshot();
    var r0 = residuals();
    if (r0.length < n / 2) {
      // 자유도 여유 → 기본 제약 주입: 첫 free 점 원점 고정, 두 번째 점 y=0 고정
      if (free.length >= 1 && !free[0].anchored) {
        // 원점 고정은 좌표계 결정용 — 렌더에는 영향 없음(뷰핏이 처리)
      }
      if (free.length >= 2) {
        var horizontalDone = false;
        for (var hi = 0; hi < constraints.length; hi++) {
          if (constraints[hi].type === 'horizontal') { horizontalDone = true; break; }
        }
        if (!horizontalDone) {
          constraints = constraints.concat([{
            type: 'horizontal',
            target: [free[0].id, free[1].id],
            _implicit: true
          }]);
        }
      }
    }

    // Levenberg–Marquardt lite
    var lambda = 1e-3;
    snapshot();
    var r = residuals();
    var cost = r.reduce(function (s, v) { return s + v * v; }, 0);

    for (var iter = 0; iter < MAX_ITER; iter++) {
      if (r.length === 0) break;
      // 수치 Jacobian
      var m = r.length;
      var J = [];
      for (var row = 0; row < m; row++) J.push(new Array(n).fill(0));
      var h = 1e-6;
      for (var p2 = 0; p2 < n; p2++) {
        var pi = free[Math.floor(p2 / 2)];
        var prop = p2 % 2;
        var old = prop === 0 ? pi.x : pi.y;
        if (prop === 0) pi.x += h; else pi.y += h;
        snapshot();
        var r2 = residuals();
        if (prop === 0) pi.x = old; else pi.y = old;
        snapshot();
        for (var rr = 0; rr < m; rr++) J[rr][p2] = (r2[rr] - r[rr]) / h;
      }
      // (JtJ + λ diag) δ = -Jt r
      var A = [];
      for (var a1 = 0; a1 < n; a1++) {
        A.push(new Array(n).fill(0));
        for (var a2 = 0; a2 < n; a2++) {
          var s2 = 0;
          for (var k3 = 0; k3 < m; k3++) s2 += J[k3][a1] * J[k3][a2];
          A[a1][a2] = s2;
        }
        A[a1][a1] += lambda * (1 + Math.abs(A[a1][a1]));
      }
      var bvec = new Array(n).fill(0);
      for (var b1 = 0; b1 < n; b1++) {
        var sb = 0;
        for (var k4 = 0; k4 < m; k4++) sb += J[k4][b1] * r[k4];
        bvec[b1] = -sb;
      }
      var delta = solveLinear(A, bvec);
      if (!delta) { lambda *= 10; if (lambda > 1e8) break; continue; }

      applyDelta(delta);
      snapshot();
      var rNew = residuals();
      var costNew = rNew.reduce(function (s, v) { return s + v * v; }, 0);
      if (costNew < cost) {
        r = rNew; cost = costNew; lambda = Math.max(lambda / 3, 1e-9);
        if (cost < SOLVER_EPS * SOLVER_EPS) break;
      } else {
        applyDelta(delta.map(function (d) { return -d; }));
        snapshot();
        lambda *= 10;
        if (lambda > 1e8) break;
      }
    }

    var finalRes = residuals();
    var maxRes = finalRes.reduce(function (s, v) { return Math.max(s, Math.abs(v)); }, 0);
    if (finalRes.length && maxRes > 1e-3) {
      warnings.push('제약을 완전히 만족하지 못했습니다 (잔차 ' + maxRes.toPrecision(2) + '). 부분 결과를 표시합니다.');
      return { ok: false };
    }
    return { ok: true };
  }

  /* ==========================================================
     world 구축 (entities + constraints → 좌표/도형)
     ========================================================== */
  function buildWorld(spec, warnings) {
    var ents = spec.entities || [];
    var cons = spec.constraints || [];
    var points = [], shapes = [], functions = [], pointMap = {}, hasAxes = false;
    var i;

    for (i = 0; i < ents.length; i++) {
      var e = ents[i];
      if (!e || !e.type) { warnings.push('알 수 없는 entity 항목이 있어 건너뜁니다.'); continue; }
      if (e.type === 'point') {
        if (!e.id) { warnings.push('point에 id가 없습니다. 건너뜁니다.'); continue; }
        if (pointMap[e.id]) { warnings.push('중복 point id: ' + e.id); continue; }
        var pt = { id: e.id, x: num(e.x) ? e.x : 0, y: num(e.y) ? e.y : 0,
                   fixed: num(e.x) && num(e.y) };
        points.push(pt); pointMap[e.id] = pt;
      } else if (e.type === 'function') {
        if (typeof e.expr !== 'string') { warnings.push('function에 expr가 없습니다. 건너뜁니다.'); continue; }
        functions.push(e);
      } else if (e.type === 'axes') {
        hasAxes = true;
      } else if (['segment', 'line', 'ray', 'circle', 'polygon'].indexOf(e.type) >= 0) {
        shapes.push(e);
      } else {
        warnings.push('알 수 없는 entity 타입: ' + e.type);
      }
    }

    // 참조 무결성
    function refPoint(id) {
      if (pointMap[id]) return pointMap[id];
      if (typeof id === 'number') return points[id];
      warnings.push('존재하지 않는 점 참조: ' + id);
      return null;
    }
    var refIds = {};
    function collectRefs(arr) {
      (arr || []).forEach(function (t) {
        if (typeof t === 'string') refIds[t] = 1;
        else if (Array.isArray(t)) collectRefs(t);
      });
    }
    shapes.forEach(function (s) {
      collectRefs(s.vertices); if (s.from) refIds[s.from] = 1; if (s.to) refIds[s.to] = 1;
      if (s.center) refIds[s.center] = 1;
      (s.through || []).forEach(function (t) { refIds[t] = 1; });
    });
    cons.forEach(function (c) { collectRefs(c.target); });
    Object.keys(refIds).forEach(function (id) {
      if (!pointMap[id]) {
        warnings.push('제약/도형이 참조하지만 정의되지 않은 점: ' + id + ' (자동 생성)');
        var np = { id: id, x: 0, y: 0, fixed: false };
        points.push(np); pointMap[id] = np;
      }
    });

    // 원: through3점/2점 → 반지름 계산은 렌더 시
    // 제약 솔버 실행
    if (points.length) {
      var res = buildSolver(points, cons, warnings);
      // 실패 시에도 부분 결과 유지 (설계서 §반박1)
    }

    // 좌표 스냅: NaN 방지
    points.forEach(function (p) {
      if (!num(p.x)) p.x = 0;
      if (!num(p.y)) p.y = 0;
    });

    return {
      points: points, pointMap: pointMap, shapes: shapes,
      functions: functions, hasAxes: hasAxes, spec: spec
    };
  }

  /* ==========================================================
     함수 곡선 색인 (geometry2d/functions 대응)
     ========================================================== */
  function safeEval(expr) {
    var src = String(expr).replace(/\s+/g, '');
    if (!/^[0-9a-zA-Z_+\-*/().^%]*$/.test(src)) return null;
    if (/(constructor|prototype|window|document|eval|function|__)/.test(src)) return null;
    // 허용 토큰 검사 (사용자 정의 함수명 차단)
    var tokens = src.match(/[a-zA-Z_]+/g) || [];
    var allowed = { x: 1, sin: 1, cos: 1, tan: 1, asin: 1, acos: 1, atan: 1, sqrt: 1,
                    abs: 1, log: 1, ln: 1, exp: 1, min: 1, max: 1, pi: 1, e: 1, pow: 1 };
    for (var i = 0; i < tokens.length; i++) {
      if (!allowed[tokens[i]]) return null;
    }
    try {
      var fn = new Function('x',
        'var pi=Math.PI, e=Math.E, ln=Math.log, log=Math.log10||Math.log,' +
        'sin=Math.sin, cos=Math.cos, tan=Math.tan, asin=Math.asin, acos=Math.acos,' +
        'atan=Math.atan, sqrt=Math.sqrt, abs=Math.abs, exp=Math.exp,' +
        'min=Math.min, max=Math.max, pow=Math.pow;' +
        'return (' + src.replace(/\^/g, '**') + ');');
      if (typeof fn(1) !== 'number') return null;
      return fn;
    } catch (e2) { return null; }
  }

  function sampleFunction(fn, domain, warnings, id) {
    var a = num(domain && domain[0]) ? domain[0] : -8;
    var b = num(domain && domain[1]) ? domain[1] : 8;
    var N = 480, pts = [];
    for (var i = 0; i <= N; i++) {
      var x = a + (b - a) * i / N;
      var y;
      try { y = fn(x); } catch (e) { y = NaN; }
      if (!isFinite(y)) y = NaN;
      if (num(y) && Math.abs(y) > 1e4) y = NaN; // 발산 억제
      pts.push({ x: x, y: y });
    }
    // 끊김(점근선/부정) 분리: |Δy|가 임계 초과 시 split
    var runs = [], cur = [];
    for (var j = 0; j < pts.length; j++) {
      var p = pts[j];
      if (!num(p.y)) { if (cur.length > 1) runs.push(cur); cur = []; continue; }
      if (cur.length) {
        var prev = cur[cur.length - 1];
        var span = (b - a) / N;
        if (Math.abs(p.y - prev.y) > Math.max(4, Math.abs(prev.y) * 3) && Math.abs(p.x - prev.x) <= span * 1.5) {
          runs.push(cur); cur = [p]; continue;
        }
      }
      cur.push(p);
    }
    if (cur.length > 1) runs.push(cur);
    if (!runs.length) warnings.push('함수 ' + (id || '') + '의 샘플링 결과가 비어 있습니다.');
    return runs;
  }

  /* ==========================================================
     뷰포트 (layout/viewport: bbox → 패딩 → 스케일)
     ========================================================== */
  function fitView(world, out, warnings) {
    var W = num(out.width) ? Math.max(80, out.width) : 320;
    var pad = num(out.padding) ? out.padding : 26;

    var minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
    function span(x, y) {
      if (!num(x) || !num(y)) return;
      if (x < minx) minx = x; if (x > maxx) maxx = x;
      if (y < miny) miny = y; if (y > maxy) maxy = y;
    }
    world.points.forEach(function (p) { span(p.x, p.y); });
    world.shapes.forEach(function (s) {
      if (s.type === 'circle') {
        var c = world.pointMap[s.center];
        var r = num(s.radius) ? s.radius : null;
        if (!r && s.through && s.through.length && c) {
          var p0 = world.pointMap[s.through[0]];
          if (p0) r = dist(c, p0);
        }
        if (c && num(r)) { span(c.x - r, c.y - r); span(c.x + r, c.y + r); }
        else if (c) span(c.x, c.y);
      } else if (s.type === 'polygon' && s.vertices) {
        s.vertices.forEach(function (v) { var p = world.pointMap[v]; if (p) span(p.x, p.y); });
      } else {
        (s.vertices || []).forEach(function (v) { var p = world.pointMap[v]; if (p) span(p.x, p.y); });
        if (s.from) { var a = world.pointMap[s.from]; if (a) span(a.x, a.y); }
        if (s.to) { var b = world.pointMap[s.to]; if (b) span(b.x, b.y); }
      }
    });
    var fRuns = [];
    world.functions.forEach(function (f, fi) {
      var fn = safeEval(f.expr);
      if (!fn) { warnings.push('함수식을 해석할 수 없습니다: ' + f.expr); return; }
      var runs = sampleFunction(fn, f.domain, warnings, f.id);
      fRuns.push({ ent: f, runs: runs });
      runs.forEach(function (run) {
        run.forEach(function (p) {
          if (num(p.y) && p.y > -500 && p.y < 500) span(p.x, p.y);
        });
      });
    });
    world.fRuns = fRuns;

    if (!isFinite(minx)) { minx = -5; maxx = 5; miny = -4; maxy = 4; }
    if (maxx - minx < EPS) { minx -= 2; maxx += 2; }
    if (maxy - miny < EPS) { miny -= 2; maxy += 2; }

    var bw = maxx - minx, bh = maxy - miny;
    var s = (W - 2 * pad) / bw;
    var H = bh * s + 2 * pad;
    if (H < 140) { H = 140; s = Math.min(s, (H - 2 * pad) / bh); }
    if (H > 900) { H = 900; s = (H - 2 * pad) / bh; }
    // 종횡비 극단 완화: 가로는 W 고정
    s = Math.min((W - 2 * pad) / bw, (H - 2 * pad) / bh);
    var offX = (W - bw * s) / 2, offY = (H - bh * s) / 2;

    return {
      W: Math.round(W), H: Math.round(H), s: s,
      minx: minx, maxy: maxy, offX: offX, offY: offY,
      toScreen: function (wx, wy) {
        return { x: (wx - minx) * s + offX, y: (maxy - wy) * s + offY };
      },
      pad: pad
    };
  }

  /* ==========================================================
     기하 프리미티브 → SVG 스트링 (renderer/svg_builder)
     ========================================================== */
  function lineClip(p1, p2, W, H) {
    // Cohen–Sutherland
    function code(p) {
      var c = 0;
      if (p.x < 0) c |= 1; else if (p.x > W) c |= 2;
      if (p.y < 0) c |= 4; else if (p.y > H) c |= 8;
      return c;
    }
    var x1 = p1.x, y1 = p1.y, x2 = p2.x, y2 = p2.y;
    var c1 = code(p1), c2 = code(p2);
    for (var guard = 0; guard < 8; guard++) {
      if (!(c1 | c2)) return { x1: x1, y1: y1, x2: x2, y2: y2 };
      var c = c1 || c2, x, y;
      if (c & 8) { x = x1 + (x2 - x1) * (H - y1) / (y2 - y1); y = H; }
      else if (c & 4) { x = x1 + (x2 - x1) * (0 - y1) / (y2 - y1); y = 0; }
      else if (c & 2) { y = y1 + (y2 - y1) * (W - x1) / (x2 - x1); x = W; }
      else { y = y1 + (y2 - y1) * (0 - x1) / (x2 - x1); x = 0; }
      if (c === c1) { x1 = x; y1 = y; c1 = code({ x: x1, y: y1 }); }
      else { x2 = x; y2 = y; c2 = code({ x: x2, y: y2 }); }
    }
    return null;
  }

  function arrowHead(x, y, ang, size, fill) {
    var p1 = { x: x, y: y };
    var p2 = { x: x - size * Math.cos(ang - 0.42), y: y - size * Math.sin(ang - 0.42) };
    var p3 = { x: x - size * Math.cos(ang + 0.42), y: y - size * Math.sin(ang + 0.42) };
    return '<polygon points="' + p1.x.toFixed(1) + ',' + p1.y.toFixed(1) + ' ' +
      p2.x.toFixed(1) + ',' + p2.y.toFixed(1) + ' ' + p3.x.toFixed(1) + ',' + p3.y.toFixed(1) +
      '" fill="' + fill + '"/>';
  }

  /* ==========================================================
     라벨 배치 (layout/label_placer — 앵커 기반 후보 평가)
     ========================================================== */
  function pointInPoly(pt, poly) {
    var inside = false;
    for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      var xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
      if (((yi > pt.y) !== (yj > pt.y)) &&
          (pt.x < (xj - xi) * (pt.y - yi) / ((yj - yi) || EPS) + xi)) inside = !inside;
    }
    return inside;
  }

  function boxesOverlap(a, b) {
    return !(a.x + a.w < b.x || b.x + b.w < a.x || a.y + a.h < b.y || b.y + b.h < a.y);
  }

  function makeBox(cx, cy, w, h) { return { x: cx - w / 2, y: cy - h / 2, w: w, h: h }; }

  function LabelPlacer(theme) {
    this.boxes = [];
    this.theme = theme;
  }
  LabelPlacer.prototype.collide = function (box) {
    var n = 0;
    for (var i = 0; i < this.boxes.length; i++) if (boxesOverlap(box, this.boxes[i])) n++;
    return n;
  };
  LabelPlacer.prototype.add = function (box) { this.boxes.push(box); };
  LabelPlacer.prototype.overlapScore = function () {
    if (this.boxes.length < 2) return 0;
    var hits = 0;
    for (var i = 0; i < this.boxes.length; i++)
      for (var j = i + 1; j < this.boxes.length; j++)
        if (boxesOverlap(this.boxes[i], this.boxes[j])) hits++;
    return hits / (this.boxes.length * (this.boxes.length - 1) / 2);
  };

  // 꼭짓점 라벨: r ∈ [12,24]px, 16방향, 거리+내부+겹침 비용 (설계서 §반박3)
  LabelPlacer.prototype.placePointLabel = function (anchor, text, fs, polys, centroid) {
    var w = textWidth(text, fs, 700) + 4, h = fs + 6;
    var dirs = 16, best = null;
    var radii = [fs * 0.9 + 6, fs * 0.9 + 12, fs * 0.9 + 18];
    for (var ri = 0; ri < radii.length; ri++) {
      var r = Math.min(Math.max(radii[ri], 12), 24);
      for (var k = 0; k < dirs; k++) {
        var ang = (k / dirs) * Math.PI * 2;
        var cx = anchor.x + Math.cos(ang) * r;
        var cy = anchor.y + Math.sin(ang) * r;
        var box = makeBox(cx, cy, w, h);
        var overlap = this.collide(box);
        var inside = 0;
        for (var pi = 0; pi < polys.length; pi++) if (pointInPoly({ x: cx, y: cy }, polys[pi])) inside++;
        var d = Math.sqrt((cx - anchor.x) * (cx - anchor.x) + (cy - anchor.y) * (cy - anchor.y));
        var cost = 1.0 * d + 6.0 * inside + 9.0 * overlap;
        // 중심에서 바깥으로 살짝 선호
        if (centroid) {
          var outward = (cx - centroid.x) * (cx - anchor.x) + (cy - centroid.y) * (cy - anchor.y);
          if (outward < 0) cost += 2.5;
        }
        if (!best || cost < best.cost) best = { cost: cost, cx: cx, cy: cy, box: box };
      }
      if (best && best.cost < 18) break; // 충분히 좋으면 조기 종료
    }
    this.add(best.box);
    return { x: best.cx, y: best.cy };
  };

  /* ==========================================================
     메인 렌더 파이프라인
     ========================================================== */
  function render(payload) {
    var t0 = now();
    try {
      if (!payload || typeof payload !== 'object') return err('페이로드는 객체여야 합니다.');
      var spec = payload.spec || payload;
      var out = payload.output || {};
      if (!spec || !Array.isArray(spec.entities) || !spec.entities.length) {
        return err('spec.entities가 비어 있습니다.');
      }
      var warnings = [];
      var themeName = out.theme || 'korean_exam';
      var theme = THEMES[themeName];
      if (!theme) { warnings.push('알 수 없는 테마: ' + themeName + ' (korean_exam으로 렌더)'); theme = THEMES.korean_exam; }
      if (out.format && out.format !== 'svg') {
        warnings.push('드롭인 렌더러는 svg만 지원합니다 (PNG/PDF는 서버 사이드 rasterizer 사용 — 설계서 §래스터 변환).');
      }

      var world = buildWorld(spec, warnings);
      var view = fitView(world, out, warnings);
      var includeMeta = out.include_metadata !== false;

      var polys = [];
      var svg = buildSvg(world, view, spec, theme, warnings, polys);

      var coords = {};
      world.points.forEach(function (p) {
        coords[p.id] = [Math.round(p.x * 1e4) / 1e4, Math.round(p.y * 1e4) / 1e4];
      });

      var meta = {
        resolved_coordinates: coords,
        overlap_score: Math.round((view.overlapScore || 0) * 1000) / 1000,
        warnings: warnings,
        render_ms: Math.round((now() - t0) * 10) / 10
      };
      return { status: 'success', format: 'svg', content: svg, metadata: includeMeta ? meta : { warnings: warnings } };
    } catch (e) {
      return err('렌더 실패: ' + (e && e.message ? e.message : e));
    }
  }

  function buildSvg(world, view, spec, theme, warnings, polysOut) {
    var W = view.W, H = view.S || view.H;
    H = view.H;
    var S = view.s;
    var layerFill = [], layerGuide = [], layerStroke = [], layerMark = [], layerPoint = [], layerLabel = [];
    var placer = new LabelPlacer(theme);
    var polys = [];
    var i, j;

    function sp(wx, wy) { return view.toScreen(wx, wy); }
    function colorFor(idx) {
      return theme.palette ? theme.palette[idx % theme.palette.length] : theme.stroke;
    }
    function polyFillFor(idx) {
      if (theme.polyPalette) return theme.polyPalette[idx % theme.polyPalette.length];
      return theme.polyFill;
    }

    /* ---- 뷰 배경 (선택) ---- */
    if (spec.background) {
      layerFill.push('<rect x="0" y="0" width="' + W + '" height="' + H + '" fill="' + esc(spec.background) + '"/>');
    }

    /* ---- 축 (axes) ---- */
    if (world.hasAxes) {
      var o = sp(0, 0);
      var xs = lineClip({ x: -1e5, y: o.y }, { x: 1e5, y: o.y }, W, H);
      var ys = lineClip({ x: o.x, y: -1e5 }, { x: o.x, y: 1e5 }, W, H);
      if (xs) {
        layerGuide.push('<line x1="' + xs.x1.toFixed(1) + '" y1="' + xs.y1.toFixed(1) +
          '" x2="' + xs.x2.toFixed(1) + '" y2="' + xs.y2.toFixed(1) +
          '" stroke="' + theme.axis + '" stroke-width="1.6"/>');
        layerGuide.push(arrowHead(xs.x2, xs.y2, Math.atan2(xs.y2 - xs.y1, xs.x2 - xs.x1), 9, theme.axis));
        layerGuide.push(arrowHead(xs.x1, xs.y1, Math.atan2(xs.y1 - xs.y2, xs.x1 - xs.x2), 9, theme.axis));
      }
      if (ys) {
        layerGuide.push('<line x1="' + ys.x1.toFixed(1) + '" y1="' + ys.y1.toFixed(1) +
          '" x2="' + ys.x2.toFixed(1) + '" y2="' + ys.y2.toFixed(1) +
          '" stroke="' + theme.axis + '" stroke-width="1.6"/>');
        layerGuide.push(arrowHead(ys.x2, ys.y2, Math.atan2(ys.y2 - ys.y1, ys.x2 - ys.x1), 9, theme.axis));
        layerGuide.push(arrowHead(ys.x1, ys.y1, Math.atan2(ys.y1 - ys.y2, ys.x1 - ys.x2), 9, theme.axis));
      }
      // 눈금:1 단위
      var step = 1;
      var approxPerPx = 1 / S;
      while (step * S < 26) step *= 2;
      var tx;
      for (tx = Math.ceil(view.minx / step) * step; (view.minx + tx * 0) <= 0 + 1e9; tx += step) {
        var wx = tx;
        if (wx > view.minx + (W - view.offX) / S) break;
        if (Math.abs(wx) < EPS) continue;
        var ptx = sp(wx, 0);
        if (ptx.x < 4 || ptx.x > W - 4) continue;
        layerGuide.push('<line x1="' + ptx.x.toFixed(1) + '" y1="' + (ptx.y - 4).toFixed(1) +
          '" x2="' + ptx.x.toFixed(1) + '" y2="' + (ptx.y + 4).toFixed(1) + '" stroke="' + theme.axis + '" stroke-width="1.4"/>');
        var lbl = String(Math.round(wx * 100) / 100);
        layerLabel.push('<text x="' + ptx.x.toFixed(1) + '" y="' + (ptx.y + 16).toFixed(1) +
          '" font-size="10.5" fill="' + theme.axis + '" text-anchor="middle" font-family="' + esc(theme.font) + '">' + esc(lbl) + '</text>');
      }
      var topY = view.maxy;
      var maxYlabel = Math.ceil((H - view.offY) / S + view.minx * 0);
      var yMaxWorld = (H - view.offY) / S * 1; // 최대 world y
      var yMinWorld = view.miny !== undefined ? view.miny : 0;
      var wy2;
      var yTop = view.maxy, yBot = view.maxy - (H - 0) / S;
      for (wy2 = Math.ceil(yBot / step) * step; wy2 <= yTop; wy2 += step) {
        if (Math.abs(wy2) < EPS) continue;
        var pty = sp(0, wy2);
        if (pty.y < 8 || pty.y > H - 4) continue;
        layerGuide.push('<line x1="' + (pty.x - 4).toFixed(1) + '" y1="' + pty.y.toFixed(1) +
          '" x2="' + (pty.x + 4).toFixed(1) + '" y2="' + pty.y.toFixed(1) + '" stroke="' + theme.axis + '" stroke-width="1.4"/>');
        layerLabel.push('<text x="' + (pty.x - 8).toFixed(1) + '" y="' + (pty.y + 3.5).toFixed(1) +
          '" font-size="10.5" fill="' + theme.axis + '" text-anchor="end" font-family="' + esc(theme.font) + '">' +
          esc(String(Math.round(wy2 * 100) / 100)) + '</text>');
      }
    }

    /* ---- 함수 곡선 ---- */
    (world.fRuns || []).forEach(function (fr, fi) {
      var col = colorFor(fi);
      fr.runs.forEach(function (run) {
        var d = '';
        for (var k = 0; k < run.length; k++) {
          var p = sp(run[k].x, run[k].y);
          if (p.y < -H || p.y > H * 2) { d += ''; continue; }
          d += (k === 0 ? 'M' : 'L') + p.x.toFixed(1) + ' ' + p.y.toFixed(1);
        }
        if (d) {
          layerStroke.push('<path d="' + d + '" fill="none" stroke="' + col +
            '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>');
        }
      });
      if (fr.ent.id) {
        var mid2 = fr.runs[0] && fr.runs[0][Math.floor(fr.runs[0].length * 0.75)];
        if (mid2) {
          var lp = sp(mid2.x, mid2.y);
          var t2 = fr.ent.id;
          var w2 = textWidth(t2, 13, 700);
          var bx = makeBox(lp.x + 16, lp.y - 12, w2 + 6, 17);
          placer.add(bx);
          layerLabel.push('<g data-semantic-id="label-' + esc(t2) + '" data-latex="' + esc(t2) + '">' +
            '<rect x="' + bx.x.toFixed(1) + '" y="' + bx.y.toFixed(1) + '" width="' + bx.w.toFixed(1) +
            '" height="' + bx.h.toFixed(1) + '" fill="none"/>' +
            '<text x="' + (lp.x + 16).toFixed(1) + '" y="' + (lp.y - 8).toFixed(1) +
            '" font-size="13" font-weight="700" fill="' + col + '" font-style="italic" font-family="' +
            esc(theme.font) + '">' + esc(t2) + '</text></g>');
        }
      }
    });

    /* ---- 도형 (segment/line/ray/circle/polygon) ---- */
    world.shapes.forEach(function (sh, si) {
      var col = colorFor(si);
      var pts = (sh.vertices || []).map(function (v) { return world.pointMap[v]; }).filter(Boolean);

      if (sh.type === 'polygon' && pts.length >= 2) {
        var scr = pts.map(function (p) { return sp(p.x, p.y); });
        var dpath = scr.map(function (p, k) { return (k ? 'L' : 'M') + p.x.toFixed(1) + ' ' + p.y.toFixed(1); }).join('') + 'Z';
        polys.push(scr);
        if (pts.length >= 3) {
          layerFill.push('<path d="' + dpath + '" fill="' + polyFillFor(si) + '" stroke="none"/>');
        }
        layerStroke.push('<path d="' + dpath + '" fill="none" stroke="' + col +
          '" stroke-width="2" stroke-linejoin="round"/>');
        return;
      }

      if (sh.type === 'circle') {
        var c = world.pointMap[sh.center];
        if (!c) { warnings.push('circle의 center 점이 없습니다: ' + sh.center); return; }
        var r = num(sh.radius) ? sh.radius : null;
        if (!r && sh.through && sh.through.length) {
          var tp = world.pointMap[sh.through[0]];
          if (tp) r = dist(c, tp);
        }
        if (!num(r) || r <= 0) { warnings.push('circle 반지름을 계산할 수 없습니다 (' + (sh.id || sh.center) + ').'); return; }
        var cs = sp(c.x, c.y);
        layerFill.push('<circle cx="' + cs.x.toFixed(1) + '" cy="' + cs.y.toFixed(1) + '" r="' +
          (r * S).toFixed(1) + '" fill="' + polyFillFor(si) + '" stroke="none"/>');
        layerStroke.push('<circle cx="' + cs.x.toFixed(1) + '" cy="' + cs.y.toFixed(1) + '" r="' +
          (r * S).toFixed(1) + '" fill="none" stroke="' + col + '" stroke-width="2"/>');
        return;
      }

      // segment / line / ray
      var a = world.pointMap[sh.from], b = world.pointMap[sh.to];
      if (!a || !b) { warnings.push((sh.type || 'shape') + '의 from/to 점이 없습니다.'); return; }
      var pa = sp(a.x, a.y), pb = sp(b.x, b.y);

      if (sh.type === 'segment') {
        layerStroke.push('<line x1="' + pa.x.toFixed(1) + '" y1="' + pa.y.toFixed(1) +
          '" x2="' + pb.x.toFixed(1) + '" y2="' + pb.y.toFixed(1) +
          '" stroke="' + col + '" stroke-width="2" stroke-linecap="round"/>');
      } else if (sh.type === 'ray') {
        var vx = pb.x - pa.x, vy = pb.y - pa.y;
        var far = { x: pa.x + vx * 100, y: pa.y + vy * 100 };
        var rc = lineClip(pa, far, W, H);
        if (rc) {
          layerStroke.push('<line x1="' + rc.x1.toFixed(1) + '" y1="' + rc.y1.toFixed(1) +
            '" x2="' + rc.x2.toFixed(1) + '" y2="' + rc.y2.toFixed(1) +
            '" stroke="' + col + '" stroke-width="2" stroke-linecap="round"/>');
          layerMark.push(arrowHead(rc.x2, rc.y2, Math.atan2(rc.y2 - rc.y1, rc.x2 - rc.x1), 9, col));
        }
      } else { // line
        var lc = lineClip(pa, pb, W, H);
        if (lc) {
          layerStroke.push('<line x1="' + lc.x1.toFixed(1) + '" y1="' + lc.y1.toFixed(1) +
            '" x2="' + lc.x2.toFixed(1) + '" y2="' + lc.y2.toFixed(1) +
            '" stroke="' + col + '" stroke-width="2" stroke-linecap="round"/>');
        }
      }
    });

    /* ---- 점 + 라벨 (annotation: label) ---- */
    var centroid = null;
    if (polys.length) {
      var sx = 0, sy = 0, n = 0;
      polys.forEach(function (poly) { poly.forEach(function (p) { sx += p.x; sy += p.y; n++; }); });
      if (n) centroid = { x: sx / n, y: sy / n };
    }

    var anns = spec.annotations || [];
    var labelsByTarget = {};
    anns.forEach(function (an) {
      if (an.type === 'label' && typeof an.target === 'string') labelsByTarget[an.target] = an;
    });

    world.points.forEach(function (p) {
      var s2 = sp(p.x, p.y);
      layerPoint.push('<circle cx="' + s2.x.toFixed(1) + '" cy="' + s2.y.toFixed(1) +
        '" r="3.6" fill="' + theme.pointFill + '"/>');
      var an = labelsByTarget[p.id];
      if (!an) return;
      var text = an.text != null ? String(an.text) : p.id;
      var fs = 15;
      var pos;
      if (Array.isArray(an.at)) {
        var wp = sp(p.x + an.at[0], p.y + an.at[1]);
        var bw = textWidth(text, fs, 700) + 4;
        pos = { x: wp.x, y: wp.y };
        placer.add(makeBox(pos.x, pos.y, bw, fs + 6));
      } else {
        pos = placer.placePointLabel(s2, text, fs, polys, centroid);
      }
      var w = textWidth(text, fs, 700);
      layerLabel.push('<g data-semantic-id="label-' + esc(p.id) + '" data-latex="' + esc(text) + '">' +
        '<text x="' + pos.x.toFixed(1) + '" y="' + (pos.y + fs * 0.36).toFixed(1) +
        '" font-size="' + fs + '" font-weight="700" fill="' + theme.labelFill +
        '" text-anchor="middle" font-family="' + esc(theme.font) + '">' + esc(text) + '</text></g>');
    });

    /* ---- 주석: length_label / angle_mark / right_angle / tick ---- */
    anns.forEach(function (an) {
      try {
        if (an.type === 'length_label') {
          var t = an.target || [];
          var pa2 = world.pointMap[t[0]], pb2 = world.pointMap[t[1]];
          if (!pa2 || !pb2) { warnings.push('length_label 대상 점 없음'); return; }
          var A = sp(pa2.x, pa2.y), B = sp(pb2.x, pb2.y);
          var M = mid(A, B);
          var dir = norm(sub(B, A));
          var nrm = { x: -dir.y, y: dir.x };
          var side = an.side || 'auto';
          var sgn = 1;
          if (side === 'left') sgn = -1;
          else if (side === 'right') sgn = 1;
          else {
            // 중심에서 반대쪽(바깥) 선호
            if (centroid) {
              var toC = sub(centroid, M);
              sgn = dot(nrm, toC) > 0 ? -1 : 1;
            }
          }
          var off = 13 * sgn;
          var lx = M.x + nrm.x * off, ly = M.y + nrm.y * off;
          var ltext = an.text != null ? String(an.text) : '';
          var lw = textWidth(ltext, 13.5, 700) + 4;
          var lbox = makeBox(lx, ly, lw, 17);
          var ov = placer.collide(lbox);
          if (ov) { // 반대쪽 시도
            lx = M.x - nrm.x * off; ly = M.y - nrm.y * off;
            lbox = makeBox(lx, ly, lw, 17);
          }
          placer.add(lbox);
          layerLabel.push('<g data-semantic-id="length-' + esc(t.join('')) + '" data-latex="' + esc(ltext) + '">' +
            '<text x="' + lx.toFixed(1) + '" y="' + (ly + 4.5).toFixed(1) +
            '" font-size="13.5" font-weight="700" fill="' + theme.labelFill +
            '" text-anchor="middle" font-family="' + esc(theme.font) + '">' + esc(ltext) + '</text></g>');

        } else if (an.type === 'angle_mark') {
          var tt = an.target || [];
          var p1 = world.pointMap[tt[0]], p2 = world.pointMap[tt[1]], p3 = world.pointMap[tt[2]];
          if (!p1 || !p2 || !p3) { warnings.push('angle_mark 대상 점 없음'); return; }
          var V = sp(p2.x, p2.y);
          var U1 = norm(sub(sp(p1.x, p1.y), V));
          var U2 = norm(sub(sp(p3.x, p3.y), V));
          var r = an.radius || 17;
          var a1 = Math.atan2(U1.y, U1.x), a2 = Math.atan2(U2.y, U2.x);
          // 최소 각도 호 (부호 = cross 방향)
          var da = a2 - a1;
          while (da > Math.PI) da -= Math.PI * 2;
          while (da < -Math.PI) da += Math.PI * 2;
          var sweep = da > 0 ? 1 : 0;
          var sx1 = V.x + U1.x * r, sy1 = V.y + U1.y * r;
          var sx2 = V.x + U2.x * r, sy2 = V.y + U2.y * r;
          layerMark.push('<path d="M' + sx1.toFixed(1) + ' ' + sy1.toFixed(1) +
            ' A' + r + ' ' + r + ' 0 0 ' + sweep + ' ' + sx2.toFixed(1) + ' ' + sy2.toFixed(1) +
            '" fill="none" stroke="' + theme.stroke + '" stroke-width="1.7"/>');
          var bis = norm(add(U1, U2));
          if (!isFinite(bis.x)) bis = U1;
          var tx2 = V.x + bis.x * (r + 13), ty2 = V.y + bis.y * (r + 13);
          var atext = an.text != null ? String(an.text) : '';
          if (atext) {
            var aw = textWidth(atext, 13, 700) + 4;
            var abox = makeBox(tx2, ty2, aw, 17);
            placer.add(abox);
            layerLabel.push('<g data-semantic-id="angle-' + esc(tt.join('')) + '" data-latex="' + esc(atext) + '">' +
              '<text x="' + tx2.toFixed(1) + '" y="' + (ty2 + 4.5).toFixed(1) +
              '" font-size="13" font-weight="700" fill="' + theme.labelFill +
              '" text-anchor="middle" font-family="' + esc(theme.font) + '">' + esc(atext) + '</text></g>');
          }

        } else if (an.type === 'right_angle') {
          var rt = an.target || [];
          var r1 = world.pointMap[rt[0]], r2 = world.pointMap[rt[1]], r3 = world.pointMap[rt[2]];
          if (!r1 || !r2 || !r3) { warnings.push('right_angle 대상 점 없음'); return; }
          var V2 = sp(r2.x, r2.y);
          var d1 = norm(sub(sp(r1.x, r1.y), V2));
          var d2 = norm(sub(sp(r3.x, r3.y), V2));
          var sz = 9;
          var q1 = { x: V2.x + d1.x * sz, y: V2.y + d1.y * sz };
          var q2 = { x: V2.x + d2.x * sz, y: V2.y + d2.y * sz };
          var q3 = { x: q1.x + d2.x * sz, y: q1.y + d2.y * sz };
          layerMark.push('<path d="M' + q1.x.toFixed(1) + ' ' + q1.y.toFixed(1) +
            ' L' + q3.x.toFixed(1) + ' ' + q3.y.toFixed(1) +
            ' L' + q2.x.toFixed(1) + ' ' + q2.y.toFixed(1) +
            '" fill="none" stroke="' + theme.stroke + '" stroke-width="1.7" stroke-linejoin="round"/>');

        } else if (an.type === 'tick') {
          var kt = an.target || [];
          var k1 = world.pointMap[kt[0]], k2 = world.pointMap[kt[1]];
          if (!k1 || !k2) { warnings.push('tick 대상 점 없음'); return; }
          var K1 = sp(k1.x, k1.y), K2 = sp(k2.x, k2.y);
          var Km = mid(K1, K2);
          var kd = norm(sub(K2, K1));
          var kn = { x: -kd.y, y: kd.x };
          var count = an.count || 1;
          var gap = 6;
          for (var ti = 0; ti < count; ti++) {
            var shift = (ti - (count - 1) / 2) * gap;
            var c1 = { x: Km.x + kd.x * shift + kn.x * 6, y: Km.y + kd.y * shift + kn.y * 6 };
            var c2 = { x: Km.x + kd.x * shift - kn.x * 6, y: Km.y + kd.y * shift - kn.y * 6 };
            layerMark.push('<line x1="' + c1.x.toFixed(1) + '" y1="' + c1.y.toFixed(1) +
              '" x2="' + c2.x.toFixed(1) + '" y2="' + c2.y.toFixed(1) +
              '" stroke="' + theme.stroke + '" stroke-width="1.7" stroke-linecap="round"/>');
          }

        } else if (an.type === 'label') {
          // 점 라벨은 위에서 일괄 처리
        } else {
          warnings.push('알 수 없는 annotation 타입: ' + an.type);
        }
      } catch (eAn) {
        warnings.push('annotation 처리 중 오류 (' + an.type + '): ' + (eAn && eAn.message));
      }
    });

    /* ---- 조립: 레이어 순서 (배경 → 면 → 보조선 → 실선 → 기호 → 점 → 라벨) ---- */
    var overlap = placer.overlapScore();
    view.overlapScore = overlap;

    var body = layerFill.join('') + layerGuide.join('') + layerStroke.join('') +
      layerMark.join('') + layerPoint.join('') + layerLabel.join('');

    var svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H +
      '" width="' + W + '" height="' + H + '" role="img" aria-label="수학 도형">' +
      '<g data-layer="geometry">' + body + '</g></svg>';
    return svg;
  }

  /* ==========================================================
     부가 API
     ========================================================== */
  function renderInto(el, payload) {
    if (!el) return err('대상 요소가 없습니다.');
    var res = render(payload);
    if (res.status === 'success') el.innerHTML = res.content;
    else el.innerHTML = '';
    return res;
  }

  function parseSpecFrom(el) {
    var json = null;
    var script = el.querySelector ? el.querySelector('script[type="application/json"]') : null;
    if (script) json = script.textContent;
    else json = el.getAttribute('data-geom');
    if (!json) return null;
    try { return JSON.parse(json); }
    catch (e) { return { __parseError: String(e.message || e) }; }
  }

  function autoScan(root) {
    var scope = root || document;
    if (!scope.querySelectorAll) return [];
    var nodes = scope.querySelectorAll('[data-geom]');
    var results = [];
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (el.getAttribute('data-geom-done') === '1') continue;
      var payload = parseSpecFrom(el);
      if (!payload) continue;
      if (payload.__parseError) {
        results.push({ status: 'error', message: 'JSON 파싱 실패: ' + payload.__parseError });
        el.setAttribute('data-geom-done', '1');
        continue;
      }
      var res = renderInto(el, payload);
      el.setAttribute('data-geom-done', '1');
      results.push(res);
      // warnings를 data 속성으로 노출 (디버깅)
      if (res.metadata && res.metadata.warnings && res.metadata.warnings.length) {
        el.setAttribute('data-geom-warnings', JSON.stringify(res.metadata.warnings));
      }
    }
    return results;
  }

  // 넣기만 하면 동작: DOM 준비 후 자동 스캔
  function boot() {
    if (typeof document === 'undefined') return;
    autoScan(document);
    document.addEventListener('DOMContentLoaded', function () { autoScan(document); });
  }
  boot();

  return {
    version: '1.0.0',
    render: render,
    renderInto: renderInto,
    autoScan: autoScan,
    themes: Object.keys(THEMES)
  };
});
