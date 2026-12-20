/* ==========================================================================
 * src/ui/views/data.js —— 页签④：数据（导出 / 导入 / 清空 / 载入示例）
 * 依赖：Core.IO（toJSON/fromJSON/toCSV/fromCSV/fingerprint）、Core.Seed.demo
 * 破坏性操作一律二次确认；导入失败不破坏现有数据。
 *
 * v2 改动（Dev-C）：
 *  1. 导入前把「当前 / 导入后」的统计摆在一起对比（题面要求导入后统计一致，不能只给哈希）；
 *  2. 导入完成后重新读回本地数据再算一次，明确给出「一致 / 不一致」的结论与差异项；
 *  3. 格式识别从「首字符猜」改为按 BOM/首行表头判断，带引号或空行的 CSV 不再误判；
 *  4. 空库导出给出提示，不生成只有表头的空文件；
 *  5. 数据概况增加「孤儿记录」检查（排程已删但记录还在），避免统计与条数对不上。
 * ========================================================================== */
(function (global) {
  'use strict';

  var h = global.DOM.h;
  var App = global.App;

  var ui = {
    pasteText: '',
    notice: null // { kind:'ok'|'warn'|'err', title, lines:[] }
  };

  function render(root, ctx) {
    if (ctx) ui.ctx = ctx;
    root.appendChild(h('div', { class: 'split' }, [
      h('div', { class: 'stack' }, [exportCard(), importCard()]),
      h('div', { class: 'stack' }, [overviewCard(), dangerCard()])
    ]));
  }

  /* ---------------- 导出 ---------------- */
  function exportCard() {
    return h('div', { class: 'card' }, [
      h('div', { class: 'card-h' }, [
        h('h2', {}, ['导出', h('span', { class: 'sub', text: '作为备份或交作业' })])
      ]),
      h('div', { class: 'card-b' }, [
        h('div', { class: 'row' }, [
          h('button', { class: 'btn primary', type: 'button', on: { click: exportJSON } }, '导出 JSON'),
          h('button', { class: 'btn', type: 'button', on: { click: exportCSV } }, '导出 CSV')
        ]),
        h('div', { class: 'muted', style: 'font-size:12.5px;margin-top:8px' },
          'CSV 含 UTF-8 BOM，Excel 直接打开不乱码；JSON 保留全部字段，可原样导入。')
      ])
    ]);
  }

  function fileName(ext) {
    var d = new Date();
    function p2(n) { return (n < 10 ? '0' : '') + n; }
    return 'evening-study-' + d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + '-' + p2(d.getHours()) + p2(d.getMinutes()) + '.' + ext;
  }

  function download(name, text, mime) {
    try {
      var blob = new Blob([text], { type: mime + ';charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = h('a', { href: url, download: name, style: 'display:none' });
      document.body.appendChild(a);
      a.click();
      setTimeout(function () {
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      }, 1500);
      return true;
    } catch (e) {
      return false;
    }
  }

  function isEmptyStore(store) {
    return !((store.tasks || []).length || (store.slots || []).length ||
      (store.plans || []).length || (store.records || []).length);
  }

  function exportJSON() {
    if (isEmptyStore(App.store())) {
      App.toast('当前没有可导出的数据（任务/时段/排程/记录都为空）', 'warn');
      return;
    }
    var text = Api.io.toJSON(App.store());
    if (download(fileName('json'), text, 'application/json')) {
      App.toast('JSON 已导出，请保存到安全位置');
    } else {
      App.toast('当前浏览器不支持直接下载，请改用导入框手动复制', 'err');
    }
  }

  function exportCSV() {
    if (isEmptyStore(App.store())) {
      App.toast('当前没有可导出的数据，CSV 未生成', 'warn');
      return;
    }
    var text = Api.io.toCSV(App.store());
    if (!text) {
      App.toast('CSV 导出失败：逻辑层未就绪', 'err');
      return;
    }
    if (download(fileName('csv'), text, 'text/csv')) {
      App.toast('CSV 已导出（含 BOM，Excel 可直开）');
    } else {
      App.toast('当前浏览器不支持直接下载，请改用 JSON 备份', 'err');
    }
  }

  /* ---------------- 导入 ---------------- */
  function importCard() {
    var fileInput = h('input', {
      type: 'file', accept: '.json,.csv,application/json,text/csv,text/plain',
      on: { change: onFilePicked }
    });

    var zone = h('label', {
      class: 'dropzone', id: 'dropzone', tabindex: '0',
      on: {
        keydown: function (e) {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); }
        },
        dragover: function (e) { e.preventDefault(); e.currentTarget.classList.add('over'); },
        dragleave: function (e) { e.currentTarget.classList.remove('over'); },
        drop: function (e) {
          e.preventDefault();
          e.currentTarget.classList.remove('over');
          var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
          if (f) readFile(f);
        }
      }
    }, [
      fileInput,
      h('div', { class: 'empty' }, [
        '把 .json / .csv 文件拖到这里，或 ',
        h('b', { text: '点击选择文件' })
      ])
    ]);

    var ta = h('textarea', {
      placeholder: '{"version":1,"tasks":[…]}  或  type,id,subject,… 的 CSV 文本',
      style: 'height:88px', id: 'paste-area',
      'aria-label': '粘贴要导入的 JSON 或 CSV 文本',
      on: { input: function (e) { ui.pasteText = e.target.value; } }
    });
    if (ui.pasteText) ta.value = ui.pasteText;

    var body = h('div', { class: 'card-b stack tight' }, [
      zone,
      h('div', {}, [
        h('div', { class: 'muted', style: 'font-size:12.5px;margin-bottom:6px', text: '或粘贴内容：' }),
        ta
      ]),
      h('div', { class: 'row' }, [
        h('button', { class: 'btn primary', type: 'button', on: { click: onPasteImport } }, '导入'),
        h('button', {
          class: 'btn', type: 'button', text: '清空输入',
          on: { click: function () { ui.pasteText = ''; App.refresh(); } }
        }),
        h('span', { class: 'muted', style: 'font-size:12.5px', text: '覆盖前会二次确认；失败不会改动现有数据' })
      ])
    ]);

    if (ui.notice) body.appendChild(noticeBlock(ui.notice));

    return h('div', { class: 'card' }, [
      h('div', { class: 'card-h' }, [
        h('h2', {}, ['导入', h('span', { class: 'sub', text: '覆盖当前数据，导入前会二次确认' })])
      ]),
      body
    ]);
  }

  function noticeBlock(n) {
    return h('div', { class: 'note ' + n.kind }, [
      h('span', { class: 'ico', text: n.kind === 'err' ? '✕' : n.kind === 'warn' ? '!' : '✓' }),
      h('div', { class: 'body' }, [
        h('b', { text: n.title }),
        n.lines && n.lines.length
          ? h('ul', { style: 'margin:4px 0 0;padding-left:18px' },
            n.lines.map(function (line) { return h('li', { text: line }); }))
          : null
      ])
    ]);
  }

  function setNotice(kind, title, lines) {
    ui.notice = { kind: kind, title: title, lines: lines || [] };
    App.refresh();
  }

  function onFilePicked(e) {
    var f = e.target.files && e.target.files[0];
    if (f) readFile(f);
    e.target.value = '';
  }

  function readFile(file) {
    if (!global.FileReader) {
      setNotice('err', '当前浏览器不支持文件读取', ['请把文件内容复制到下方文本框再导入。']);
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      var text = String(reader.result || '');
      ui.pasteText = text;
      attemptImport(text, file.name);
    };
    reader.onerror = function () {
      setNotice('err', '文件读取失败', ['请确认文件未被占用，或改用粘贴方式导入。']);
    };
    reader.readAsText(file, 'utf-8');
  }

  function onPasteImport() {
    var el = global.DOM.qs('#paste-area');
    var text = el ? el.value : ui.pasteText;
    if (!String(text || '').trim()) {
      setNotice('warn', '还没有内容', ['请先选择文件，或把 JSON / CSV 文本粘贴到上方文本框。']);
      return;
    }
    attemptImport(text, '粘贴内容');
  }

  /** 按 BOM 与首行表头识别格式，避免「以引号开头的 CSV」被当成 JSON */
  function detectFormat(text) {
    var t = String(text || '').replace(/^\uFEFF/, '').trim();
    if (!t) return '';
    var head = t.charAt(0);
    if (head === '{' || head === '[') return 'json';
    var firstLine = t.split(/\r?\n/)[0] || '';
    if (/^\s*"?type"?\s*,/.test(firstLine)) return 'csv';
    if (firstLine.indexOf(',') >= 0) return 'csv';
    return '';
  }

  /** 统计快照：用于「导入前 / 导入后」对照，字段与 Core.Stats 一一对应 */
  function snapshot(store) {
    var s = Api.stats(store || {});
    return {
      tasks: (store.tasks || []).length,
      slots: (store.slots || []).length,
      plans: (store.plans || []).length,
      records: (store.records || []).length,
      plannedCount: s.plannedCount,
      doneCount: s.doneCount,
      taskRate: Math.round(s.taskRate * 1000) / 10,
      planMin: s.planMin,
      actualMin: s.actualMin,
      subjects: s.subjects.length,
      fp: Api.io.fingerprint(store || {})
    };
  }

  function diffRows(before, after) {
    var rows = [
      ['任务 / 时段', before.tasks + ' / ' + before.slots, after.tasks + ' / ' + after.slots],
      ['排程 / 记录', before.plans + ' / ' + before.records, after.plans + ' / ' + after.records],
      ['计划完成率', before.taskRate + '%', after.taskRate + '%'],
      ['计划时长', App.fmt.hm(before.planMin), App.fmt.hm(after.planMin)],
      ['实际投入', App.fmt.hm(before.actualMin), App.fmt.hm(after.actualMin)],
      ['学科数', String(before.subjects), String(after.subjects)]
    ];
    return h('div', { class: 'table-wrap', style: 'margin-top:10px' }, [
      h('table', { class: 'kv' }, [
        h('thead', {}, [h('tr', {}, [
          h('th', { text: '' }), h('th', { text: '当前' }), h('th', { text: '导入后' })
        ])]),
        h('tbody', {}, rows.map(function (r) {
          return h('tr', {}, [
            h('td', { text: r[0] }),
            h('td', { class: 'num', text: r[1] }),
            h('td', { class: 'num', text: r[2] })
          ]);
        }))
      ])
    ]);
  }

  function attemptImport(text, source) {
    var trimmed = String(text || '').replace(/^\uFEFF/, '').trim();
    var format = detectFormat(trimmed);
    var res = null, errorCode = '';

    if (!format) {
      setNotice('err', '无法识别格式（' + source + '）', [
        '内容既不像 JSON（以 { 开头），也不像本软件导出的 CSV（首行以 type 开头）。',
        '请确认文件未被截断；现有数据未被修改。'
      ]);
      App.toast('导入失败：无法识别文件格式', 'err');
      return;
    }

    try {
      res = format === 'json' ? Api.io.fromJSON(trimmed) : Api.io.fromCSV(trimmed);
    } catch (err) {
      errorCode = err && err.message ? err.message : 'UNKNOWN';
    }

    if (errorCode || !res || !res.store) {
      var map = {
        JSON_PARSE: ['JSON 解析失败', ['文件内容不是合法 JSON，请检查是否被截断或改写。', '现有数据未被修改。']],
        SCHEMA: ['文件结构不符合契约', ['缺少 tasks / slots 等必需字段，或 CSV 表头不是 type 开头。', '现有数据未被修改。']],
        UNKNOWN: ['导入失败', ['无法解析该内容。现有数据未被修改。']]
      };
      var m = map[errorCode] || [errorCode, ['现有数据未被修改。']];
      setNotice('err', m[0] + '（' + source + '）', m[1]);
      App.toast('导入失败：' + m[0], 'err');
      return;
    }

    var issues = res.issues || [];
    var errs = issues.filter(function (i) { return i.severity === 'error'; });
    var warns = issues.filter(function (i) { return i.severity === 'warning'; });
    var incoming = res.store;
    var before = snapshot(App.store());
    var after = snapshot(incoming);

    // 硬校验：文件含 error 级问题（空学科、用时<=0 等）时直接拒绝覆盖，
    // 否则会把「脏数据」写进本地库，题面要求的「导入坏文件不破坏现有数据」就不成立。
    if (errs.length) {
      setNotice('err', '导入已取消：文件含 ' + errs.length + ' 个校验错误（' + source + '）',
        errs.slice(0, 5).map(function (i) {
          return (i.message || i.code) + (i.fix ? ' → ' + i.fix : '');
        }).concat([
          errs.length > 5 ? '……另有 ' + (errs.length - 5) + ' 条同类问题' : '',
          '现有数据未被修改。请修正文件后重新导入。'
        ].filter(Boolean)));
      App.toast('导入已取消：文件未通过校验', 'err');
      return;
    }

    var bodyNodes = [
      h('div', { text: '即将用「' + source + '」（' + (format === 'json' ? 'JSON' : 'CSV') + '）覆盖本机现有数据，此操作不可撤销。' }),
      diffRows(before, after)
    ];
    if (warns.length) {
      bodyNodes.push(h('div', {
        class: 'note warn',
        style: 'margin-top:10px'
      }, [
        h('span', { class: 'ico', text: '!' }),
        h('div', { class: 'body' }, [
          h('b', { text: '文件含 ' + warns.length + ' 条提醒' }),
          '：导入后可能在「② 自动排程」显示为冲突，需手动修正。'
        ])
      ]));
    }

    App.confirm({
      title: '确认覆盖当前数据？',
      okText: '覆盖导入',
      danger: true,
      body: bodyNodes
    }).then(function (ok) {
      if (!ok) return;
      var importOk = App.commit(incoming, '导入成功：任务 ' + (incoming.tasks || []).length +
        ' 项 / 时段 ' + (incoming.slots || []).length + ' 段');
      if (!importOk) return;

      // 落盘后重新读回再算一次，验证「导入后统计与导入前一致」
      var check = verifyAfterImport(after);
      ui.pasteText = '';
      var lines = [
        '任务 ' + after.tasks + ' · 时段 ' + after.slots + ' · 排程 ' + after.plans + ' · 记录 ' + after.records,
        '计划完成率 ' + after.taskRate + '% · 计划 ' + App.fmt.hm(after.planMin) + ' · 实际 ' + App.fmt.hm(after.actualMin),
        '数据指纹 ' + shortHash(after.fp)
      ].concat(check.lines);
      if (errs.length) lines.push('注意：文件本身含 ' + errs.length + ' 个校验错误，请到排程页查看。');
      setNotice(check.ok ? 'ok' : 'warn', check.ok ? '导入完成，统计校验一致（' + source + '）' : '导入完成，但统计校验不一致（' + source + '）', lines);
      App.toast(check.ok ? '导入成功，统计已校验一致' : '导入成功，但统计与预期不一致', check.ok ? 'ok' : 'warn');
    });
  }

  function verifyAfterImport(expected) {
    var actual = snapshot(App.store());
    var same = actual.taskRate === expected.taskRate &&
      actual.planMin === expected.planMin &&
      actual.actualMin === expected.actualMin &&
      actual.plannedCount === expected.plannedCount &&
      actual.doneCount === expected.doneCount;
    if (same) {
      return { ok: true, lines: ['✓ 复算一致：完成率 / 计划时长 / 实际投入 / 排程数 与导入文件完全相同'] };
    }
    var diff = [];
    if (actual.taskRate !== expected.taskRate) diff.push('完成率 ' + expected.taskRate + '% → ' + actual.taskRate + '%');
    if (actual.planMin !== expected.planMin) diff.push('计划时长 ' + expected.planMin + ' → ' + actual.planMin + ' 分钟');
    if (actual.actualMin !== expected.actualMin) diff.push('实际投入 ' + expected.actualMin + ' → ' + actual.actualMin + ' 分钟');
    if (actual.plannedCount !== expected.plannedCount) diff.push('排程数 ' + expected.plannedCount + ' → ' + actual.plannedCount);
    return { ok: false, lines: ['✗ 复算差异：' + diff.join('；') + '（可能被本地存储的修补逻辑丢弃了非法条目）'] };
  }

  /* ---------------- 数据概况 ---------------- */
  function orphanRecords(store) {
    var planIds = {};
    (store.plans || []).forEach(function (p) { planIds[p.id] = 1; });
    return (store.records || []).filter(function (r) { return !planIds[r.planId]; }).length;
  }

  function overviewCard() {
    var store = App.store();
    var fp = Api.io.fingerprint(store);
    var orphans = orphanRecords(store);
    var rows = [
      ['任务', (store.tasks || []).length + ' 项'],
      ['时段', (store.slots || []).length + ' 段'],
      ['排程', (store.plans || []).length + ' 条'],
      ['执行记录', (store.records || []).length + ' 条'],
      ['最近保存', App.fmt.savedAt(store.meta && store.meta.savedAt)],
      ['数据指纹', fp ? shortHash(fp) : '—']
    ];

    var body = h('div', { class: 'card-b tight' }, [
      h('div', { class: 'table-wrap' }, [
        h('table', { class: 'kv' }, [
          h('tbody', {}, rows.map(function (r) {
            return h('tr', {}, [
              h('td', { text: r[0] }),
              h('td', { class: 'num', text: r[1] })
            ]);
          }))
        ])
      ])
    ]);

    if (orphans > 0) {
      body.appendChild(h('div', { class: 'muted', style: 'font-size:12.5px;margin-top:8px;color:var(--amber,#8a5a00)' },
        '有 ' + orphans + ' 条记录的对应排程已被删除（孤儿记录），它们不参与统计，导出时仍会保留。到「② 自动排程」重新生成排程即可清掉。'));
    }

    return h('div', { class: 'card' }, [
      h('div', { class: 'card-h' }, [
        h('h2', {}, ['数据概况', h('span', { class: 'sub', text: '指纹用于校验导入前后一致' })])
      ]),
      body
    ]);
  }

  /* ---------------- 危险操作 ---------------- */
  /** 示例数据的规模从 Core.Seed 实时算，避免以后改种子数据后这里文案变旧 */
  function demoSummary() {
    var s = Api.demoStore();
    return (s.tasks || []).length + ' 任务 / ' + (s.slots || []).length + ' 时段 / ' +
      (s.plans || []).length + ' 排程 / ' + (s.records || []).length + ' 记录';
  }

  function dangerCard() {
    return h('div', { class: 'card', style: 'border-color:#E7C4C6' }, [
      h('div', { class: 'card-h' }, [h('h2', { style: 'color:var(--red)' }, ['危险操作'])]),
      h('div', { class: 'card-b stack tight' }, [
        h('div', { class: 'row' }, [
          h('button', { class: 'btn', type: 'button', on: { click: loadDemo } }, '载入示例数据'),
          h('span', { class: 'muted', style: 'font-size:12.5px' },
            demoSummary() + '· 周一至周五每晚 4 节（18:00-21:45），可直接演示')
        ]),
        h('div', { class: 'row' }, [
          h('button', { class: 'btn danger', type: 'button', on: { click: clearAll } }, '清空全部数据'),
          h('span', { class: 'muted', style: 'font-size:12.5px', text: '不可恢复，建议先导出 JSON' })
        ])
      ])
    ]);
  }

  function loadDemo() {
    App.confirm({
      title: '载入示例数据？',
      okText: '覆盖并载入',
      danger: true,
      body: [
        h('div', { text: '将用一份完整示例（' + demoSummary() + '）覆盖当前数据。' }),
        h('div', { class: 'muted', style: 'margin-top:6px', text: '示例为本周周一至周五、每晚 4 节 45 分钟的晚自习。当前数据会丢失，建议先导出 JSON 备份。' })
      ]
    }).then(function (ok) {
      if (!ok) return;
      App.commit(Api.demoStore(), '已载入示例数据');
    });
  }

  function clearAll() {
    var store = App.store();
    App.confirm({
      title: '清空全部数据？',
      okText: '彻底清空',
      danger: true,
      body: [
        h('div', { text: '将删除本机保存的全部任务、时段、排程与执行记录，且无法恢复。' }),
        h('ul', {}, [
          h('li', { text: '任务 ' + (store.tasks || []).length + ' 项' }),
          h('li', { text: '时段 ' + (store.slots || []).length + ' 段' }),
          h('li', { text: '排程 ' + (store.plans || []).length + ' 条' }),
          h('li', { text: '执行记录 ' + (store.records || []).length + ' 条' })
        ])
      ]
    }).then(function (ok) {
      if (!ok) return;
      Api.clearStorage();
      ui.pasteText = '';
      ui.notice = null;
      App.commit(Api.emptyStore(), '已清空全部数据');
    });
  }

  /* ---------------- 小工具 ---------------- */
  function shortHash(str) {
    var h1 = 5381, h2 = 52711;
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      h1 = (h1 * 33) ^ c;
      h2 = (h2 * 31) ^ c;
    }
    function hex(n) { return ('00000000' + (n >>> 0).toString(16)).slice(-8); }
    return hex(h1) + hex(h2);
  }

  global.Views = global.Views || {};
  global.Views.data = { render: render };
})(window);
