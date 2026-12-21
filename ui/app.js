const $ = (id) => document.getElementById(id);

const state = {
  hwp: null,
  session: null,
  codex: null,
  dock: { enabled: true, side: 'right', width: 440 },
  doc: null,
  requests: [],
  proposals: [],
  memos: [],
  attachments: [],
  selectedAids: new Set(),
  knownAids: new Set(),
  attachExtFilter: 'all',
  attachCollapsedDirs: new Set(),
  folderScan: null, // { rootPath, rootName, tree, totalFiles, folderCount, extCounts, truncated, filterExt, checkedPaths, collapsedDirs }
  editingProposal: null, // { pid, field: 'replace' | 'text', value: string }
  activity: [],
  filter: 'pending',
  scope: 'document', // 'document' | 'selection'
  selection: null,   // { text, matched, target, charCount, lineCount }
  busy: false,
};

let alertTimer = null;
function showAlert(msg, type = 'info', duration = 5500) {
  const box = $('alertBox');
  box.textContent = msg;
  box.className = `alert ${type === 'error' ? 'error' : type === 'success' ? 'success' : ''}`;
  box.classList.remove('hidden');
  clearTimeout(alertTimer);
  if (duration > 0) {
    alertTimer = setTimeout(() => box.classList.add('hidden'), duration);
  }
}

async function api(url, opts = {}) {
  const res = await fetch(url, opts);
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : await res.text();
  if (!res.ok || (data && data.ok === false)) {
    throw new Error((data && data.error) || `요청 실패 (${res.status})`);
  }
  return data;
}

const TYPE_LABELS = {
  replace: '문장 수정',
  insert: '문단 추가',
  delete: '문단 삭제',
  delete_paragraphs: '문단 삭제',
  move_paragraphs: '문단 이동',
  format: '서식 변경',
  restyle: '스타일/서식',
  table: '표 추가',
  table_edit: '표 편집',
  figure: '그림',
  toc: '차례',
  page_layout: '쪽 구성',
};

function fmtTime(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return '';
  }
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderHeader() {
  const inst = state.hwp?.instances?.[0];
  const dot = $('hwpDot');

  if (inst) {
    dot.className = 'brand-dot online';
    $('hwpDocTitle').textContent = `${inst.docName}${inst.isModified ? ' *' : ''}`;
    const ver = inst.version ? `한글 ${inst.version}` : inst.moniker;
    const pages = inst.pageCount ? ` · ${inst.pageCount}쪽` : '';
    $('hwpDocMeta').textContent = `${ver}${pages}${inst.docPath ? ` · ${inst.docPath}` : ' (저장 전 문서)'}`;
  } else if (state.hwp?.hangulInstalled === false) {
    dot.className = 'brand-dot error';
    $('hwpDocTitle').textContent = '한컴오피스 한글 미설치';
    $('hwpDocMeta').textContent = '로컬 .hwpx 직접 열기로 테스트할 수 있습니다';
  } else {
    dot.className = 'brand-dot warn';
    $('hwpDocTitle').textContent = '실행 중인 한글 창 없음';
    $('hwpDocMeta').textContent = '한글을 열면 자동으로 연결됩니다 (권한 동일 필요)';
  }

  // Codex chip
  const cx = state.codex;
  const cxDot = $('codexDot');
  if (cx?.status === 'running') {
    cxDot.className = 'chip-dot online';
    $('codexLabel').textContent = `Codex 실행 중`;
  } else if (cx?.status === 'starting') {
    cxDot.className = 'chip-dot warn';
    $('codexLabel').textContent = 'Codex 시작 중';
  } else if (cx?.status === 'error') {
    cxDot.className = 'chip-dot error';
    $('codexLabel').textContent = 'Codex 오류';
  } else {
    cxDot.className = 'chip-dot';
    $('codexLabel').textContent = 'Codex 중지됨';
  }

  // Dock button
  const dockBtn = $('dockToggleBtn');
  dockBtn.classList.toggle('active', Boolean(state.dock?.enabled));
  dockBtn.title = state.dock?.enabled ? '한글 창 도킹 켜짐 (클릭해 끄기)' : '한글 창 도킹 꺼짐 (클릭해 켜기)';

  // Security module hint
  const sec = state.hwp?.securityModule;
  $('securityModuleHint').textContent = sec
    ? `등록됨: ${sec} (${state.hwp.securityModulePath})`
    : '미등록 (한글 접근 시 보안 승인창이 뜰 수 있습니다. DLL을 등록하면 팝업 없이 동작합니다.)';

  // Codex log box
  if (cx?.logs?.length) {
    $('codexLogBox').textContent = cx.logs.map((l) => `[${fmtTime(l.at)}] ${l.text}`).join('\n');
  } else if (cx?.lastError) {
    $('codexLogBox').textContent = cx.lastError;
  }

  // Sync badge & selection capture button
  const capBtn = $('captureSelectionBtn');
  if (capBtn) {
    const hasHwpInst = Boolean(inst);
    const hwpHasSel = Boolean(inst?.hasSelection);
    capBtn.disabled = !hasHwpInst || state.busy;
    capBtn.classList.toggle('has-hwp-sel', hwpHasSel);
    capBtn.textContent = hwpHasSel ? '선택 감지됨 · 가져오기' : '선택 영역 가져오기';
  }

  if (state.session?.docId) {
    $('reviewBtn').disabled = state.busy || (state.scope === 'selection' && !state.selection?.text);
  } else {
    $('reviewBtn').disabled = true;
  }
  renderSelectionUI();
  renderAttachments();
}

function fmtSize(bytes) {
  const n = Number(bytes || 0);
  if (!n) return '';
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)}KB`;
  return `${(n / (1024 * 1024)).toFixed(1)}MB`;
}

function fileExtBadge(name) {
  const m = /\.([a-z0-9]{1,6})$/i.exec(String(name || ''));
  return m ? m[1].toUpperCase() : 'FILE';
}

function fileExtLower(name) {
  const m = /\.([a-z0-9]{1,6})$/i.exec(String(name || ''));
  return m ? `.${m[1].toLowerCase()}` : '';
}

// ── 폴더 트리 선택 패널 헬퍼 ──
function collectVisibleTreeFiles(node, filterExt, out = []) {
  if (!node) return out;
  if (node.kind === 'file') {
    if (filterExt === 'all' || node.ext === filterExt) out.push(node);
    return out;
  }
  for (const ch of node.children || []) {
    collectVisibleTreeFiles(ch, filterExt, out);
  }
  return out;
}

function renderFolderPickerNode(node, scan, depth = 0) {
  if (node.kind === 'file') {
    if (scan.filterExt !== 'all' && node.ext !== scan.filterExt) return '';
    const checked = scan.checkedPaths.has(node.fullPath) ? 'checked' : '';
    return `
      <div class="tree-row tree-file" style="--depth:${depth}" title="${escapeHtml(node.relPath)} (${fmtSize(node.size)})">
        <label class="attach-check-label">
          <input type="checkbox" class="fp-file-cb" data-path="${escapeHtml(node.fullPath)}" ${checked} />
          <span class="attach-ext">${escapeHtml(fileExtBadge(node.name))}</span>
          <span class="attach-name">${escapeHtml(node.name)}</span>
        </label>
        <span class="tree-size">${escapeHtml(fmtSize(node.size))}</span>
      </div>
    `;
  }

  const visibleFiles = collectVisibleTreeFiles(node, scan.filterExt, []);
  if (!visibleFiles.length) return '';

  const dirKey = node.relPath || '__root__';
  const collapsed = scan.collapsedDirs.has(dirKey);
  const checkedCount = visibleFiles.filter((f) => scan.checkedPaths.has(f.fullPath)).length;
  const allChecked = checkedCount === visibleFiles.length;
  const partial = checkedCount > 0 && checkedCount < visibleFiles.length;

  const childrenHtml = collapsed
    ? ''
    : (node.children || []).map((ch) => renderFolderPickerNode(ch, scan, depth + 1)).join('');

  return `
    <div class="tree-row tree-dir" style="--depth:${depth}">
      <button type="button" class="tree-caret fp-dir-toggle" data-dir="${escapeHtml(dirKey)}">${collapsed ? '▸' : '▾'}</button>
      <label class="attach-check-label">
        <input type="checkbox" class="fp-dir-cb" data-dir="${escapeHtml(dirKey)}" ${allChecked ? 'checked' : ''} data-indeterminate="${partial ? '1' : '0'}" />
        <span class="tree-folder-icon">📁</span>
        <span class="tree-folder-name">${escapeHtml(node.name)}</span>
      </label>
      <span class="tree-size">${checkedCount}/${visibleFiles.length}</span>
    </div>
    ${childrenHtml}
  `;
}

function findDirNode(node, dirKey) {
  if (!node || node.kind !== 'dir') return null;
  if ((node.relPath || '__root__') === dirKey) return node;
  for (const ch of node.children || []) {
    if (ch.kind === 'dir') {
      const found = findDirNode(ch, dirKey);
      if (found) return found;
    }
  }
  return null;
}

function renderFolderPicker() {
  const box = $('folderPickerBox');
  if (!box) return;
  const scan = state.folderScan;
  if (!scan) {
    box.classList.add('hidden');
    return;
  }

  box.classList.remove('hidden');
  const titleEl = $('folderPickerTitle');
  titleEl.textContent = `📁 ${scan.rootName}`;
  titleEl.title = scan.rootPath;

  // 파일 형식 필터 칩
  const extEntries = Object.entries(scan.extCounts || {}).sort((a, b) => b[1] - a[1]);
  const filterChips = [
    `<button type="button" class="ext-chip fp-ext-chip ${scan.filterExt === 'all' ? 'active' : ''}" data-ext="all">전체 ${scan.totalFiles}</button>`,
    ...extEntries.map(([ext, cnt]) => {
      const label = ext.replace(/^\./, '').toUpperCase();
      return `<button type="button" class="ext-chip fp-ext-chip ${scan.filterExt === ext ? 'active' : ''}" data-ext="${escapeHtml(ext)}">${escapeHtml(label)} ${cnt}</button>`;
    }),
  ];
  $('folderExtFilters').innerHTML = filterChips.join('');

  const visibleFiles = collectVisibleTreeFiles(scan.tree, scan.filterExt, []);
  $('folderVisibleHint').textContent = scan.filterExt === 'all'
    ? `하위 폴더 ${scan.folderCount}개 · 총 ${scan.totalFiles}개 파일`
    : `${scan.filterExt.replace(/^\./, '').toUpperCase()} 파일 ${visibleFiles.length}개 표시 중`;

  const treeEl = $('folderTreeList');
  treeEl.innerHTML = renderFolderPickerNode(scan.tree, scan, 0)
    || `<div class="hint" style="padding:8px;text-align:center;">표시할 파일이 없습니다.</div>`;

  treeEl.querySelectorAll('input[data-indeterminate="1"]').forEach((cb) => {
    cb.indeterminate = true;
  });

  const selCount = scan.checkedPaths.size;
  $('folderSelectedCount').textContent = `${selCount}개 선택됨`;
  $('confirmFolderFilesBtn').disabled = selCount === 0 || state.busy;
}

// ── 첨부 완료된 참고 자료 트리 렌더링 ──
function buildAttachedTree(items) {
  const root = { kind: 'dir', key: '__root__', name: '', children: new Map(), files: [] };

  for (const a of items) {
    const rel = String(a.relPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = [];
    if (a.rootName) parts.push(a.rootName);
    if (rel && rel.includes('/')) {
      parts.push(...rel.split('/').slice(0, -1));
    }

    if (!parts.length) {
      root.files.push(a);
      continue;
    }

    let cur = root;
    let acc = '';
    for (const seg of parts) {
      acc = acc ? `${acc}/${seg}` : seg;
      if (!cur.children.has(seg)) {
        cur.children.set(seg, { kind: 'dir', key: acc, name: seg, children: new Map(), files: [] });
      }
      cur = cur.children.get(seg);
    }
    cur.files.push(a);
  }
  return root;
}

function collectAttachedAids(dirNode, out = []) {
  for (const f of dirNode.files) out.push(f.aid);
  for (const sub of dirNode.children.values()) collectAttachedAids(sub, out);
  return out;
}

function renderAttachedFileRow(a, depth, dis) {
  const checked = state.selectedAids.has(a.aid) ? 'checked' : '';
  const displayTitle = a.origName || a.name;
  const ext = fileExtBadge(displayTitle);
  const tip = [a.name, a.sourcePath ? `경로: ${a.sourcePath}` : '', fmtSize(a.size)].filter(Boolean).join('\n');
  return `
    <div class="attach-item ${checked ? 'selected' : ''}" style="--depth:${depth}" title="${escapeHtml(tip)}">
      <label class="attach-check-label">
        <input type="checkbox" class="attach-toggle" data-aid="${escapeHtml(a.aid)}" ${checked} ${dis} />
        <span class="attach-ext">${escapeHtml(ext)}</span>
        <span class="attach-name">${escapeHtml(displayTitle)}</span>
      </label>
      <button class="attach-del-btn" data-aid="${escapeHtml(a.aid)}" title="참고 자료 삭제" ${dis}>✕</button>
    </div>
  `;
}

function renderAttachedDirNode(dirNode, depth, dis) {
  let html = '';
  const subDirs = [...dirNode.children.values()].sort((a, b) => a.name.localeCompare(b.name, 'ko'));

  for (const sub of subDirs) {
    const aids = collectAttachedAids(sub, []);
    if (!aids.length) continue;
    const collapsed = state.attachCollapsedDirs.has(sub.key);
    const selCount = aids.filter((id) => state.selectedAids.has(id)).length;
    const allSel = selCount === aids.length;
    const partial = selCount > 0 && selCount < aids.length;

    html += `
      <div class="tree-row tree-dir attach-dir-row" style="--depth:${depth}">
        <button type="button" class="tree-caret attach-dir-toggle" data-dir="${escapeHtml(sub.key)}">${collapsed ? '▸' : '▾'}</button>
        <label class="attach-check-label">
          <input type="checkbox" class="attach-dir-cb" data-aids="${escapeHtml(aids.join(','))}" ${allSel ? 'checked' : ''} data-indeterminate="${partial ? '1' : '0'}" ${dis} />
          <span class="tree-folder-icon">📁</span>
          <span class="tree-folder-name">${escapeHtml(sub.name)}</span>
        </label>
        <div class="attach-dir-right">
          <span class="tree-size">${selCount}/${aids.length}</span>
          <button type="button" class="attach-del-btn attach-dir-del-btn" data-aids="${escapeHtml(aids.join(','))}" data-dir-name="${escapeHtml(sub.name)}" title="이 폴더(경로)의 파일 ${aids.length}건 삭제" ${dis}>✕</button>
        </div>
      </div>
    `;
    if (!collapsed) {
      html += renderAttachedDirNode(sub, depth + 1, dis);
    }
  }

  for (const f of dirNode.files) {
    html += renderAttachedFileRow(f, depth, dis);
  }
  return html;
}

function renderAttachments() {
  renderFolderPicker();
  const list = state.attachments || [];
  const countEl = $('attachCount');
  const filterBar = $('attachFilterBar');
  const listEl = $('attachList');
  if (!countEl || !listEl) return;

  const activeIds = new Set(list.map((a) => a.aid));
  for (const aid of [...state.selectedAids]) {
    if (!activeIds.has(aid)) state.selectedAids.delete(aid);
  }
  for (const aid of [...state.knownAids]) {
    if (!activeIds.has(aid)) state.knownAids.delete(aid);
  }
  for (const a of list) {
    if (!state.knownAids.has(a.aid)) {
      state.knownAids.add(a.aid);
      state.selectedAids.add(a.aid);
    }
  }

  const selectedCount = state.selectedAids.size;
  countEl.textContent = list.length ? `${selectedCount}/${list.length}` : '0';
  countEl.classList.toggle('has-items', selectedCount > 0);

  const clearAllBtn = $('clearAllAttachBtn');
  if (clearAllBtn) {
    clearAllBtn.classList.toggle('hidden', list.length === 0);
    clearAllBtn.disabled = state.busy;
  }

  if (!list.length) {
    state.attachExtFilter = 'all';
    if (filterBar) {
      filterBar.classList.add('hidden');
      filterBar.innerHTML = '';
    }
    listEl.classList.add('hidden');
    listEl.innerHTML = '';
    return;
  }

  // 첨부 목록 형식별 카운트 및 필터 칩
  const extCounts = {};
  for (const a of list) {
    const ext = fileExtLower(a.origName || a.name) || '.etc';
    extCounts[ext] = (extCounts[ext] || 0) + 1;
  }
  const extEntries = Object.entries(extCounts).sort((a, b) => b[1] - a[1]);
  if (state.attachExtFilter !== 'all' && !extCounts[state.attachExtFilter]) {
    state.attachExtFilter = 'all';
  }

  if (filterBar) {
    if (extEntries.length >= 2) {
      filterBar.classList.remove('hidden');
      filterBar.innerHTML = [
        `<button type="button" class="ext-chip att-ext-chip ${state.attachExtFilter === 'all' ? 'active' : ''}" data-ext="all">전체 ${list.length}</button>`,
        ...extEntries.map(([ext, cnt]) => {
          const label = ext.replace(/^\./, '').toUpperCase();
          return `<button type="button" class="ext-chip att-ext-chip ${state.attachExtFilter === ext ? 'active' : ''}" data-ext="${escapeHtml(ext)}">${escapeHtml(label)} ${cnt}</button>`;
        }),
      ].join('');
    } else {
      filterBar.classList.add('hidden');
      filterBar.innerHTML = '';
    }
  }

  const filtered = state.attachExtFilter === 'all'
    ? list
    : list.filter((a) => (fileExtLower(a.origName || a.name) || '.etc') === state.attachExtFilter);

  listEl.classList.remove('hidden');
  const dis = state.busy ? 'disabled' : '';
  const tree = buildAttachedTree(filtered);
  listEl.innerHTML = renderAttachedDirNode(tree, 0, dis);
  listEl.querySelectorAll('input[data-indeterminate="1"]').forEach((cb) => {
    cb.indeterminate = true;
  });
}

function formatTargetRef(target) {
  if (!target?.ref) return '';
  const refs = Array.isArray(target.refs) && target.refs.length ? target.refs : [target.ref];
  if (refs.length > 1) return `${refs[0]}~${refs[refs.length - 1]} (${refs.length}문단)`;
  return target.start != null && target.end != null ? `${refs[0]} (${target.start}~${target.end})` : refs[0];
}

function renderSelectionUI() {
  document.querySelectorAll('#scopeToggle .scope-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.scope === state.scope);
  });

  const box = $('selectionBox');
  const reviewBtn = $('reviewBtn');
  if (!box) return;

  if (state.scope === 'selection') {
    box.classList.remove('hidden');
    reviewBtn.textContent = '선택 영역 검토 요청';
    const sel = state.selection;
    if (sel?.text) {
      $('selectionMetaBadge').textContent = `${sel.lineCount || 1}줄 · ${sel.charCount || sel.text.length}자`;
      const refBadge = $('selectionRefBadge');
      if (sel.matched && sel.target) {
        refBadge.textContent = formatTargetRef(sel.target);
        refBadge.classList.remove('hidden');
      } else {
        refBadge.textContent = '텍스트 기준';
        refBadge.classList.remove('hidden');
      }
      $('selectionPreview').textContent = sel.text;
      $('selectionPreview').classList.remove('empty');
      $('clearSelectionBtn').classList.remove('hidden');
    } else {
      $('selectionMetaBadge').textContent = '선택 영역 없음';
      $('selectionRefBadge').classList.add('hidden');
      $('selectionPreview').textContent = '한글에서 검토할 문장이나 문단을 드래그한 뒤 [선택 영역 가져오기]를 눌러 주세요.';
      $('selectionPreview').classList.add('empty');
      $('clearSelectionBtn').classList.add('hidden');
    }
  } else {
    box.classList.add('hidden');
    reviewBtn.textContent = 'Codex 검토 요청';
  }
}

let renderedQuestionId = null;

function getPendingQuestion(req) {
  if (!req) return null;
  if (Array.isArray(req.clarifications) && req.clarifications.length) {
    const open = [...req.clarifications].reverse().find((c) => c.answer == null);
    if (open) return open;
  }
  return req.question || null;
}

function renderActiveRequest() {
  const reqs = state.requests || [];
  const latest = reqs.length ? reqs[reqs.length - 1] : null;
  const activeCard = $('activeRequestCard');
  const summaryCard = $('summaryCard');

  if (!latest) {
    activeCard.classList.add('hidden');
    summaryCard.classList.add('hidden');
    renderedQuestionId = null;
    return;
  }

  const isAwaiting = latest.status === 'awaiting_answer' || latest.status === 'waiting';
  const isRunning = ['pending', 'working', 'waiting', 'awaiting_answer', 'queued'].includes(latest.status);
  if (isRunning) {
    activeCard.classList.remove('hidden');
    const badge = $('reqStatusBadge');
    if (isAwaiting) {
      badge.textContent = '답변 대기';
      badge.className = 'badge badge-pending';
      $('reqTitle').textContent = 'AI가 확인 질문을 보냈습니다';
    } else if (latest.status === 'pending' || latest.status === 'queued') {
      badge.textContent = '대기 중';
      badge.className = 'badge badge-pending';
      $('reqTitle').textContent = 'Codex 실행기가 요청을 맡는 중...';
    } else {
      badge.textContent = '검토 중';
      badge.className = 'badge badge-working';
      $('reqTitle').textContent = 'Codex가 문서를 읽고 제안을 작성 중...';
    }

    const actList = $('activityList');
    const acts = (Array.isArray(state.activity) ? state.activity : []).slice(-8);
    actList.innerHTML = acts.length
      ? acts.map((a) => `<div class="activity-item"><span class="activity-time">${fmtTime(a.at)}</span><span>${escapeHtml(a.label || a.text || a.detail || a.tool || '')}</span></div>`).join('')
      : `<div class="hint">${isAwaiting ? '아래 질문에 답하면 검토를 이어서 진행합니다.' : '작업 내역을 기다리는 중입니다...'}</div>`;

    const q = getPendingQuestion(latest);
    const qBox = $('questionBox');
    if (isAwaiting && q) {
      qBox.classList.remove('hidden');
      const qKey = `${latest.rid}:${q.id || q.question || ''}`;
      if (renderedQuestionId !== qKey) {
        renderedQuestionId = qKey;
        $('questionText').textContent = q.question || q.text || '';
        const choicesEl = $('questionChoices');
        const options = Array.isArray(q.options) ? q.options : (Array.isArray(q.choices) ? q.choices : []);
        choicesEl.innerHTML = options
          .map((c, idx) => `<button type="button" class="choice-btn" data-choice="${escapeHtml(c)}"><span class="choice-num">${idx + 1}</span><span>${escapeHtml(c)}</span></button>`)
          .join('');
      }
    } else {
      qBox.classList.add('hidden');
      renderedQuestionId = null;
    }
  } else {
    activeCard.classList.add('hidden');
    renderedQuestionId = null;
  }

  if (!isRunning && (latest.summary || latest.error)) {
    summaryCard.classList.remove('hidden');
    $('summaryText').textContent = latest.error ? `오류: ${latest.error}` : latest.summary;
  } else {
    summaryCard.classList.add('hidden');
  }
}

function firstLineSnippet(raw) {
  if (Array.isArray(raw)) raw = raw.join('\n');
  const line = String(raw ?? '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .find((s) => s.length > 0);
  return line ? line.slice(0, 80) : '';
}

function getLocateSnippets(p) {
  const before = firstLineSnippet(p.find || p.original || p.before || '');
  const after = firstLineSnippet(p.replace || p.text || p.paragraphs || '');
  if (p.status === 'applied') {
    return {
      primary: after || before,
      fallback: after && before && after !== before ? before : '',
    };
  }
  return {
    primary: before || after,
    fallback: before && after && before !== after ? after : '',
  };
}

function isEditableProposal(p) {
  return p.status === 'pending' && (p.type === 'replace' || p.type === 'insert');
}

function renderProposalDiff(p) {
  const isEditing = state.editingProposal && Number(state.editingProposal.pid) === Number(p.pid);
  if (isEditing) {
    const del = p.type === 'replace' ? (p.find ?? p.original ?? '') : '';
    return `
      <div class="diff-block">
        ${del ? `<div class="diff-del">${escapeHtml(del)}</div>` : ''}
        <div class="proposal-edit-wrap">
          <textarea class="proposal-edit-input" id="proposalEditTextarea" rows="3" placeholder="직접 수정할 문구를 입력하세요...">${escapeHtml(state.editingProposal.value)}</textarea>
        </div>
      </div>
    `;
  }
  if (p.type === 'replace') {
    const del = p.find ?? p.original ?? '';
    const ins = p.replace ?? '';
    return `
      <div class="diff-block">
        ${del ? `<div class="diff-del">${escapeHtml(del)}</div>` : ''}
        <div class="diff-ins">${ins ? escapeHtml(ins) : '(삭제)'}</div>
      </div>
    `;
  }
  if (p.type === 'insert') {
    const text = p.text || (Array.isArray(p.paragraphs) ? p.paragraphs.join('\n') : '') || '(새 문단 삽입)';
    return `<div class="diff-block"><div class="diff-ins">+ ${escapeHtml(text)}</div></div>`;
  }
  if (p.type === 'delete' || p.type === 'delete_paragraphs') {
    return `<div class="diff-block"><div class="diff-del">${escapeHtml(p.find || p.text || '문단 삭제')}</div></div>`;
  }
  const detail = p.summary || p.description || p.reason || `${TYPE_LABELS[p.type] || p.type} 변경 제안`;
  return `<div class="diff-block"><div class="diff-info">${escapeHtml(detail)}</div></div>`;
}

function renderProposals() {
  const proposals = state.proposals || [];
  const memos = state.memos || [];

  const pending = proposals.filter((p) => p.status === 'pending');
  const applied = proposals.filter((p) => p.status === 'applied');
  const rejected = proposals.filter((p) => p.status === 'rejected' || p.status === 'undone');

  $('cntPending').textContent = pending.length;
  $('cntApplied').textContent = applied.length;
  $('cntRejected').textContent = rejected.length;
  $('cntMemos').textContent = memos.length;

  const hasHwp = Boolean(state.hwp?.instances?.length);

  // Bulk actions
  const bulk = $('bulkActions');
  bulk.classList.toggle('hidden', state.filter !== 'pending' || pending.length === 0);
  $('applyAllBtn').disabled = state.busy;
  $('rejectAllBtn').disabled = state.busy;

  const memoBulk = $('memoBulkActions');
  if (memoBulk) {
    memoBulk.classList.toggle('hidden', state.filter !== 'memos' || memos.length === 0);
    $('deleteAllMemosBtn').disabled = state.busy;
  }

  const container = $('proposalList');

  if (state.filter === 'memos') {
    if (!memos.length) {
      container.innerHTML = `<div class="empty-state"><div class="empty-title">검토 메모가 없습니다</div></div>`;
      return;
    }
    const dis = state.busy ? 'disabled' : '';
    container.innerHTML = memos
      .map(
        (m) => `
      <article class="proposal-card">
        <div class="proposal-head">
          <div class="proposal-tags">
            <span class="badge badge-type">메모${m.number != null ? ` #${escapeHtml(m.number)}` : ''}</span>
            ${m.ref ? `<span class="badge badge-ref">${escapeHtml(m.ref)}</span>` : ''}
          </div>
          <span class="hint">${escapeHtml(m.author || m.by || 'AI')}</span>
        </div>
        <div class="diff-block"><div class="diff-info">${escapeHtml(m.text || '')}</div></div>
        ${m.id ? `
        <div class="proposal-actions">
          <div></div>
          <div class="proposal-actions-right">
            <button class="btn btn-xs btn-danger-ghost memo-delete-btn" data-memo-id="${escapeHtml(m.id)}" ${dis}>삭제</button>
          </div>
        </div>` : ''}
      </article>`
      )
      .join('');
    return;
  }

  const list = state.filter === 'pending' ? pending : state.filter === 'applied' ? applied : rejected;

  if (!list.length) {
    if (!state.session?.docId) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">✦</div>
          <div class="empty-title">한글 문서를 불러와 AI 검토를 시작하세요</div>
          <div class="empty-desc">
            Codex가 MCP로 문서를 읽고 수정 제안을 생성합니다.<br />
            각 제안을 확인한 뒤 원하는 항목만 선택해 한글에 반영할 수 있습니다.
          </div>
        </div>`;
    } else {
      const msg =
        state.filter === 'pending'
          ? '대기 중인 수정 제안이 없습니다'
          : state.filter === 'applied'
            ? '반영된 제안이 없습니다. 대기 탭에서 원하는 제안을 [반영]해 주세요.'
            : '거절된 제안이 없습니다';
      container.innerHTML = `<div class="empty-state"><div class="empty-title">${msg}</div></div>`;
    }
    return;
  }

  container.innerHTML = list
    .map((p) => {
      const typeLabel = TYPE_LABELS[p.type] || p.type;
      const refLabel = p.ref || p.afterRef || '';
      const loc = getLocateSnippets(p);
      const statusBadge =
        p.status === 'applied'
          ? '<span class="badge badge-applied">반영됨</span>'
          : p.status === 'rejected'
            ? '<span class="badge badge-rejected">거절됨</span>'
            : '<span class="badge badge-pending">대기</span>';

      const dis = state.busy ? 'disabled' : '';
      const isEditing = state.editingProposal && Number(state.editingProposal.pid) === Number(p.pid);
      let actionButtons = '';
      if (isEditing) {
        actionButtons = `
          <button class="btn btn-xs btn-ghost prop-edit-cancel" ${dis}>취소</button>
          <button class="btn btn-xs btn-secondary prop-edit-save" data-pid="${p.pid}" ${dis}>저장</button>
          <button class="btn btn-xs btn-success prop-edit-apply" data-pid="${p.pid}" ${dis}>수정 후 반영</button>
        `;
      } else if (p.status === 'pending') {
        const editBtn = isEditableProposal(p)
          ? `<button class="btn btn-xs btn-secondary prop-edit-start" data-pid="${p.pid}" ${dis}>수정</button>`
          : '';
        actionButtons = `
          ${editBtn}
          <button class="btn btn-xs btn-ghost prop-action" data-pid="${p.pid}" data-action="reject" ${dis}>거절</button>
          <button class="btn btn-xs btn-success prop-action" data-pid="${p.pid}" data-action="apply" ${dis}>반영</button>
        `;
      } else if (p.status === 'applied') {
        actionButtons = `<button class="btn btn-xs btn-secondary prop-action" data-pid="${p.pid}" data-action="undo" ${dis}>되돌리기</button>`;
      } else {
        actionButtons = `<button class="btn btn-xs btn-secondary prop-action" data-pid="${p.pid}" data-action="reopen" ${dis}>다시 열기</button>`;
      }

      const editedTag = p.editedAt ? '<span class="badge badge-edited">수정됨</span>' : '';

      return `
        <article class="proposal-card status-${escapeHtml(p.status)}${isEditing ? ' is-editing' : ''}">
          <div class="proposal-head">
            <div class="proposal-tags">
              <span class="badge badge-type">${escapeHtml(typeLabel)}</span>
              ${refLabel ? `<span class="badge badge-ref">${escapeHtml(refLabel)}</span>` : ''}
              ${statusBadge}
              ${editedTag}
            </div>
            <span class="hint">#${p.pid}</span>
          </div>
          ${renderProposalDiff(p)}
          ${p.reason ? `<div class="proposal-reason">${escapeHtml(p.reason)}</div>` : ''}
          <div class="proposal-actions">
            <div>
              ${loc.primary && hasHwp ? `<button class="btn btn-xs btn-ghost locate-btn" data-text="${escapeHtml(loc.primary)}" data-alt-text="${escapeHtml(loc.fallback)}">한글에서 위치 보기</button>` : ''}
            </div>
            <div class="proposal-actions-right">
              ${actionButtons}
            </div>
          </div>
        </article>
      `;
    })
    .join('');
}

async function pollState() {
  try {
    const s = await api('/api/sidebar/state');
    state.hwp = s.hwp;
    state.session = s.session;
    state.codex = s.codex;
    state.dock = s.dock;

    if (state.session?.docId) {
      const snap = await api(`/api/sidebar/docs/${state.session.docId}/snapshot-state`);
      state.doc = snap.doc;
      state.requests = snap.requests || [];
      state.proposals = snap.proposals || [];
      state.memos = snap.memos || [];
      state.attachments = snap.attachments || [];
      state.activity = Array.isArray(snap.activity)
        ? snap.activity
        : (Array.isArray(snap.activity?.items) ? snap.activity.items : []);
    } else {
      state.attachments = [];
    }
    renderHeader();
    renderActiveRequest();
    if (!state.editingProposal) {
      renderProposals();
    }
  } catch (e) {
    // 일시적인 폴링 오류는 조용히 표시
    console.error(e);
  }
}

async function syncFromHangul() {
  state.busy = true;
  $('syncBtn').disabled = true;
  $('syncBtn').textContent = '불러오는 중...';
  try {
    const saveFirst = $('saveFirstCheck').checked;
    const res = await api('/api/sidebar/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ saveFirst }),
    });
    state.session = res.session;
    showAlert(`"${res.session.sourceName}" 문서를 불러왔습니다 (${res.session.syncMethod})`, 'success');
    await pollState();
  } catch (e) {
    showAlert(e.message, 'error', 9000);
  } finally {
    state.busy = false;
    $('syncBtn').disabled = false;
    $('syncBtn').textContent = '문서 불러오기';
    renderHeader();
    renderProposals();
  }
}

async function captureSelection({ silentEmpty = false } = {}) {
  const btn = $('captureSelectionBtn');
  if (btn) btn.disabled = true;
  try {
    const res = await api('/api/sidebar/hwp/selection', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ docId: state.session?.docId || null }),
    });
    if (!res.hasSelection || !res.text) {
      if (!silentEmpty) {
        showAlert('한글에서 드래그된 영역이 없습니다. 한글 본문에서 문장을 드래그한 뒤 다시 눌러 주세요.', 'info', 5000);
      }
      return false;
    }
    state.selection = {
      text: res.text,
      matched: Boolean(res.matched),
      target: res.target || null,
      charCount: res.charCount || res.text.length,
      lineCount: res.lineCount || 1,
    };
    state.scope = 'selection';
    renderHeader();
    if (!state.session?.docId) {
      showAlert('선택 영역을 가져왔습니다. [문서 불러오기] 후 검토를 요청해 주세요.', 'info', 6000);
    } else if (res.matched) {
      showAlert(`선택 영역(${formatTargetRef(res.target)})을 불러왔습니다.`, 'success', 3500);
    } else {
      showAlert('선택 텍스트를 가져왔습니다. (최신 수정본이라면 [문서 불러오기] 후 다시 가져오면 더 정확합니다.)', 'info', 6000);
    }
    $('instructionInput').focus();
    return true;
  } catch (e) {
    showAlert(e.message, 'error', 7000);
    return false;
  } finally {
    renderHeader();
  }
}

async function ensureDocForAttachment() {
  if (state.session?.docId) return state.session.docId;
  if (state.hwp?.instances?.length) {
    const saveFirst = $('saveFirstCheck').checked;
    const res = await api('/api/sidebar/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ saveFirst }),
    });
    state.session = res.session;
    return state.session.docId;
  }
  throw new Error('먼저 한글 문서를 열거나 [.hwpx 직접 열기]로 문서를 불러와 주세요.');
}

async function uploadAttachmentFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length || state.busy) return;
  state.busy = true;
  renderHeader();
  try {
    const docId = await ensureDocForAttachment();
    let okCount = 0;
    const failed = [];
    for (const file of files) {
      try {
        const buf = await file.arrayBuffer();
        const res = await api(`/api/sidebar/docs/${docId}/attachments`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'x-file-name': encodeURIComponent(file.name),
          },
          body: buf,
        });
        if (res.attachment?.aid) {
          state.knownAids.add(res.attachment.aid);
          state.selectedAids.add(res.attachment.aid);
        }
        okCount++;
      } catch (err) {
        failed.push(`${file.name}: ${err.message}`);
      }
    }
    await pollState();
    if (okCount && !failed.length) {
      showAlert(`참고 자료 ${okCount}건을 첨부했습니다. [자료 대조]를 눌러 검토를 시작해 보세요.`, 'success', 4500);
    } else if (okCount && failed.length) {
      showAlert(`참고 자료 ${okCount}건 첨부 완료 (실패 ${failed.length}건: ${failed[0]})`, 'info', 7000);
    } else {
      showAlert(failed[0] || '참고 자료 첨부에 실패했습니다.', 'error', 8000);
    }
  } catch (e) {
    showAlert(e.message, 'error', 7000);
  } finally {
    state.busy = false;
    renderHeader();
  }
}

async function scanAndOpenPath(explicitPath = '') {
  const filePath = String(explicitPath || '').trim();
  if (!filePath) return showAlert('참고할 파일 또는 폴더 경로를 선택해 주세요.', 'error');
  if (state.busy) return;

  state.busy = true;
  renderHeader();
  try {
    const scan = await api('/api/sidebar/hwp/scan-path', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filePath }),
    });

    if (!scan.isDirectory && scan.file) {
      // 단일 파일은 바로 참고 자료로 등록
      const docId = await ensureDocForAttachment();
      const res = await api(`/api/sidebar/docs/${docId}/attachments/from-files`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ files: [scan.file] }),
      });
      for (const a of res.added || []) {
        if (a?.aid) {
          state.knownAids.add(a.aid);
          state.selectedAids.add(a.aid);
        }
      }
      await pollState();
      showAlert(`참고 자료를 추가했습니다 (${scan.file.name}).`, 'success', 4000);
      return;
    }

    // 폴더는 하위 구조를 그대로 트리 선택 패널에 표시
    const allFiles = collectVisibleTreeFiles(scan.tree, 'all', []);
    state.folderScan = {
      rootPath: scan.rootPath,
      rootName: scan.rootName,
      tree: scan.tree,
      totalFiles: scan.totalFiles,
      folderCount: scan.folderCount,
      extCounts: scan.extCounts || {},
      truncated: Boolean(scan.truncated),
      filterExt: 'all',
      checkedPaths: new Set(allFiles.map((f) => f.fullPath)),
      collapsedDirs: new Set(),
    };
    renderAttachments();
    showAlert(`"${scan.rootName}"에서 ${scan.totalFiles}개 파일을 찾았습니다. 형식 필터·폴더별로 선택 후 [선택한 파일 추가]를 눌러 주세요.`, 'info', 5500);
  } catch (e) {
    showAlert(e.message, 'error', 8000);
  } finally {
    state.busy = false;
    renderHeader();
  }
}

async function confirmAddFolderFiles() {
  const scan = state.folderScan;
  if (!scan || !scan.checkedPaths.size || state.busy) return;

  const allFiles = collectVisibleTreeFiles(scan.tree, 'all', []);
  const chosen = allFiles
    .filter((f) => scan.checkedPaths.has(f.fullPath))
    .map((f) => ({ fullPath: f.fullPath, relPath: f.relPath }));

  if (!chosen.length) return showAlert('추가할 파일을 하나 이상 선택해 주세요.', 'error');

  state.busy = true;
  renderHeader();
  try {
    const docId = await ensureDocForAttachment();
    const res = await api(`/api/sidebar/docs/${docId}/attachments/from-files`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        rootPath: scan.rootPath,
        rootName: scan.rootName,
        files: chosen,
      }),
    });
    for (const a of res.added || []) {
      if (a?.aid) {
        state.knownAids.add(a.aid);
        state.selectedAids.add(a.aid);
      }
    }
    state.folderScan = null;
    await pollState();
    const addedCount = (res.added || []).length;
    const truncMsg = res.truncated ? ' (문서당 최대 100건 한도 적용)' : '';
    showAlert(`폴더 구조를 유지해 참고 자료 ${addedCount}건을 추가했습니다.${truncMsg}`, 'success', 4500);
  } catch (e) {
    showAlert(e.message, 'error', 8000);
  } finally {
    state.busy = false;
    renderHeader();
  }
}

async function pickAttachmentPathFromExplorer() {
  if (state.busy) return;
  const pickBtn = $('pickPathBtn');
  if (pickBtn) pickBtn.disabled = true;
  try {
    const res = await api('/api/sidebar/hwp/pick-path', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    if (res.cancelled || !res.path) return;
    await scanAndOpenPath(res.path);
  } catch (e) {
    showAlert(e.message, 'error', 8000);
  } finally {
    if (pickBtn) pickBtn.disabled = false;
    renderHeader();
  }
}

async function removeAttachment(aid) {
  if (!state.session?.docId || !aid || state.busy) return;
  state.busy = true;
  renderHeader();
  try {
    await api(`/api/sidebar/docs/${state.session.docId}/attachments/${encodeURIComponent(aid)}`, {
      method: 'DELETE',
    });
    state.selectedAids.delete(aid);
    state.knownAids.delete(aid);
    await pollState();
    showAlert('참고 자료를 제거했습니다.', 'info', 2500);
  } catch (e) {
    showAlert(e.message, 'error', 7000);
  } finally {
    state.busy = false;
    renderHeader();
  }
}

async function removeAttachmentsBatch(aids, label = '') {
  if (!state.session?.docId || state.busy) return;
  const list = Array.isArray(aids) ? aids.filter(Boolean) : [];
  state.busy = true;
  renderHeader();
  try {
    const res = await api(`/api/sidebar/docs/${state.session.docId}/attachments`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(list.length ? { aids: list } : {}),
    });
    for (const aid of res.deleted || []) {
      state.selectedAids.delete(aid);
      state.knownAids.delete(aid);
    }
    await pollState();
    const n = (res.deleted || []).length;
    showAlert(label ? `${label} (${n}건)을 삭제했습니다.` : `참고 자료 ${n}건을 삭제했습니다.`, 'info', 3000);
  } catch (e) {
    showAlert(e.message, 'error', 7000);
  } finally {
    state.busy = false;
    renderHeader();
  }
}

function startEditProposal(pid) {
  const p = (state.proposals || []).find((x) => Number(x.pid) === Number(pid));
  if (!p || !isEditableProposal(p)) return;
  const field = p.type === 'insert' ? 'text' : 'replace';
  const value = p.type === 'insert' ? (p.text || '') : (p.replace ?? '');
  state.editingProposal = { pid: p.pid, field, value };
  renderProposals();
  const ta = $('proposalEditTextarea');
  if (ta) {
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }
}

async function saveEditedProposal(pid, { applyAfter = false } = {}) {
  if (!state.session?.docId || !state.editingProposal || state.busy) return;
  const ta = $('proposalEditTextarea');
  const nextVal = ta ? ta.value : state.editingProposal.value;
  const field = state.editingProposal.field;
  const p = (state.proposals || []).find((x) => Number(x.pid) === Number(pid));
  const unchanged = p && ((field === 'replace' ? (p.replace ?? '') : (p.text ?? '')) === nextVal);

  state.busy = true;
  renderProposals();
  try {
    if (!unchanged) {
      await api(`/api/sidebar/docs/${state.session.docId}/proposals/${pid}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [field]: nextVal }),
      });
    }

    if (applyAfter) {
      await api(`/api/sidebar/docs/${state.session.docId}/proposals/${pid}/apply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      state.editingProposal = null;
      const shouldSyncHwp = Boolean(state.hwp?.instances?.length);
      if (shouldSyncHwp) {
        try {
          await pushCurrentDocToHangul({ skipBackupIfExists: true });
          showAlert(`제안 #${pid}을 수정 후 한글 문서에 바로 반영했습니다.`, 'success', 3500);
        } catch (hwpErr) {
          showAlert(`제안 #${pid} 수정·반영은 완료되었으나 한글 적용에 실패했습니다: ${hwpErr.message}`, 'error', 9000);
        }
      } else {
        showAlert(`제안 #${pid}을 수정 후 반영했습니다.`, 'success', 3000);
      }
    } else {
      state.editingProposal = null;
      showAlert(`제안 #${pid} 내용을 수정했습니다.`, 'success', 2500);
    }
    await pollState();
  } catch (e) {
    showAlert(e.message, 'error', 8000);
  } finally {
    state.busy = false;
    renderHeader();
    renderProposals();
  }
}

async function submitReview() {
  if (!state.session?.docId) return showAlert('먼저 한글 문서를 불러와 주세요.', 'error');
  const instruction = $('instructionInput').value.trim();
  if (!instruction) return showAlert('AI에게 맡길 검토 지시 내용을 입력해 주세요.', 'error');
  if (state.scope === 'selection' && !state.selection?.text) {
    return showAlert('먼저 한글에서 영역을 드래그한 뒤 [선택 영역 가져오기]를 눌러 주세요.', 'error');
  }

  state.busy = true;
  $('reviewBtn').disabled = true;
  try {
    const model = $('codexModelInput').value.trim();
    const effort = $('codexEffortSelect').value;
    const selectedAttachments = [...state.selectedAids];
    const preserveStructure = Boolean($('preserveStructureCheck')?.checked);
    const payload = {
      instruction,
      model,
      effort,
      preserveStructure,
      ...(selectedAttachments.length ? { attachments: selectedAttachments } : {}),
    };
    if (state.scope === 'selection' && state.selection?.text) {
      if (state.selection.target) payload.target = state.selection.target;
      payload.selectedText = state.selection.text;
    }
    const res = await api(`/api/sidebar/docs/${state.session.docId}/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const scopeMsg = state.scope === 'selection'
      ? (res.targetMode === 'range' ? '선택 영역 기준으로 ' : '선택 텍스트 기준으로 ')
      : '';
    const refMsg = selectedAttachments.length ? `참고 자료 ${selectedAttachments.length}건과 함께 ` : '';
    showAlert(`Codex에게 ${refMsg}${scopeMsg}검토를 요청했습니다. 잠시 후 수정 제안이 도착합니다.`, 'success');
    state.filter = 'pending';
    updateTabUI();
    await pollState();
  } catch (e) {
    showAlert(e.message, 'error', 9000);
  } finally {
    state.busy = false;
    renderHeader();
  }
}

async function pushCurrentDocToHangul({ skipBackupIfExists = true } = {}) {
  const mode = $('applyModeSelect').value;
  const kind = $('trackedCheck').checked ? 'tracked' : 'working';
  return api(`/api/sidebar/docs/${state.session.docId}/push-to-hwp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode, kind, skipBackupIfExists }),
  });
}

async function handleProposalAction(pid, action) {
  if (!state.session?.docId || state.busy) return;
  const shouldSyncHwp = (action === 'apply' || action === 'undo') && Boolean(state.hwp?.instances?.length);

  state.busy = true;
  renderProposals();
  try {
    await api(`/api/sidebar/docs/${state.session.docId}/proposals/${pid}/${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });

    const label = { apply: '반영', reject: '거절', undo: '되돌리기(대기로 이동)', reopen: '다시 열기' }[action] || action;
    if (shouldSyncHwp) {
      try {
        await pushCurrentDocToHangul({ skipBackupIfExists: true });
        showAlert(`제안 #${pid} ${label} 후 한글 문서에 바로 적용했습니다.`, 'success', 3000);
      } catch (hwpErr) {
        showAlert(`제안 #${pid} ${label}은 처리되었으나 한글 적용에 실패했습니다: ${hwpErr.message}`, 'error', 9000);
      }
    } else {
      showAlert(`제안 #${pid} ${label} 완료`, 'success', 2500);
    }
    await pollState();
  } catch (e) {
    showAlert(e.message, 'error', 8000);
  } finally {
    state.busy = false;
    renderHeader();
    renderProposals();
  }
}

async function resolveAll(action) {
  if (!state.session?.docId || state.busy) return;
  const pending = state.proposals.filter((p) => p.status === 'pending');
  if (!pending.length) return;
  const rids = [...new Set(pending.map((p) => p.rid).filter((x) => x != null))];
  const shouldSyncHwp = action === 'apply' && Boolean(state.hwp?.instances?.length);

  state.busy = true;
  renderProposals();
  try {
    if (rids.length === 1) {
      const body = action === 'apply' ? { apply: 'rest' } : { reject: 'rest' };
      await api(`/api/sidebar/docs/${state.session.docId}/requests/${rids[0]}/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    } else {
      for (const p of pending) {
        await api(`/api/sidebar/docs/${state.session.docId}/proposals/${p.pid}/${action}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
      }
    }

    if (shouldSyncHwp) {
      try {
        await pushCurrentDocToHangul({ skipBackupIfExists: true });
        showAlert('대기 제안을 모두 반영하고 한글 문서에 바로 적용했습니다.', 'success', 3500);
      } catch (hwpErr) {
        showAlert(`제안은 모두 반영되었으나 한글 적용에 실패했습니다: ${hwpErr.message}`, 'error', 9000);
      }
    } else {
      showAlert(action === 'apply' ? '대기 제안을 모두 반영했습니다.' : '대기 제안을 모두 거절했습니다.', 'success');
    }
    await pollState();
  } catch (e) {
    showAlert(e.message, 'error', 8000);
  } finally {
    state.busy = false;
    renderHeader();
    renderProposals();
  }
}

async function deleteMemo(memoId) {
  if (!state.session?.docId || !memoId || state.busy) return;
  const shouldSyncHwp = Boolean(state.hwp?.instances?.length);

  state.busy = true;
  renderProposals();
  try {
    await api(`/api/sidebar/docs/${state.session.docId}/memos/${encodeURIComponent(memoId)}`, {
      method: 'DELETE',
    });
    if (shouldSyncHwp) {
      try {
        await pushCurrentDocToHangul({ skipBackupIfExists: true });
        showAlert('메모를 삭제하고 한글 문서에 바로 반영했습니다.', 'success', 3000);
      } catch (hwpErr) {
        showAlert(`메모는 삭제되었으나 한글 적용에 실패했습니다: ${hwpErr.message}`, 'error', 9000);
      }
    } else {
      showAlert('메모를 삭제했습니다.', 'success', 2500);
    }
    await pollState();
  } catch (e) {
    showAlert(e.message, 'error', 8000);
  } finally {
    state.busy = false;
    renderHeader();
    renderProposals();
  }
}

async function deleteAllMemos() {
  if (!state.session?.docId || state.busy) return;
  const list = (state.memos || []).filter((m) => m.id);
  if (!list.length) return;
  const shouldSyncHwp = Boolean(state.hwp?.instances?.length);

  state.busy = true;
  renderProposals();
  try {
    for (const m of list) {
      await api(`/api/sidebar/docs/${state.session.docId}/memos/${encodeURIComponent(m.id)}`, {
        method: 'DELETE',
      });
    }
    if (shouldSyncHwp) {
      try {
        await pushCurrentDocToHangul({ skipBackupIfExists: true });
        showAlert(`메모 ${list.length}건을 모두 삭제하고 한글 문서에 반영했습니다.`, 'success', 3500);
      } catch (hwpErr) {
        showAlert(`메모는 삭제되었으나 한글 적용에 실패했습니다: ${hwpErr.message}`, 'error', 9000);
      }
    } else {
      showAlert(`메모 ${list.length}건을 모두 삭제했습니다.`, 'success', 2500);
    }
    await pollState();
  } catch (e) {
    showAlert(e.message, 'error', 8000);
  } finally {
    state.busy = false;
    renderHeader();
    renderProposals();
  }
}

function updateTabUI() {
  document.querySelectorAll('#filterTabs .tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.filter === state.filter);
  });
}

// Event Listeners
$('syncBtn').addEventListener('click', syncFromHangul);
$('refreshHwpBtn').addEventListener('click', pollState);
$('reviewBtn').addEventListener('click', submitReview);
$('applyAllBtn').addEventListener('click', () => resolveAll('apply'));
$('rejectAllBtn').addEventListener('click', () => resolveAll('reject'));
$('deleteAllMemosBtn').addEventListener('click', deleteAllMemos);

// 참고 자료 첨부 / 경로 추가 / 드래그 앤 드롭
$('attachFileInput').addEventListener('change', async (e) => {
  const files = e.target.files;
  if (files?.length) await uploadAttachmentFiles(files);
  e.target.value = '';
});

$('pickPathBtn').addEventListener('click', pickAttachmentPathFromExplorer);
$('clearAllAttachBtn').addEventListener('click', () => removeAttachmentsBatch([], '참고 자료 전체'));

// 폴더 트리 선택 패널 이벤트
$('closeFolderPickerBtn').addEventListener('click', () => {
  state.folderScan = null;
  renderAttachments();
});

$('folderExtFilters').addEventListener('click', (e) => {
  const chip = e.target.closest('.fp-ext-chip');
  if (!chip || !state.folderScan) return;
  state.folderScan.filterExt = chip.dataset.ext;
  renderFolderPicker();
});

$('folderCheckVisibleBtn').addEventListener('click', () => {
  const scan = state.folderScan;
  if (!scan) return;
  for (const f of collectVisibleTreeFiles(scan.tree, scan.filterExt, [])) {
    scan.checkedPaths.add(f.fullPath);
  }
  renderFolderPicker();
});

$('folderUncheckVisibleBtn').addEventListener('click', () => {
  const scan = state.folderScan;
  if (!scan) return;
  for (const f of collectVisibleTreeFiles(scan.tree, scan.filterExt, [])) {
    scan.checkedPaths.delete(f.fullPath);
  }
  renderFolderPicker();
});

$('folderTreeList').addEventListener('click', (e) => {
  const toggle = e.target.closest('.fp-dir-toggle');
  if (!toggle || !state.folderScan) return;
  const dirKey = toggle.dataset.dir;
  if (state.folderScan.collapsedDirs.has(dirKey)) state.folderScan.collapsedDirs.delete(dirKey);
  else state.folderScan.collapsedDirs.add(dirKey);
  renderFolderPicker();
});

$('folderTreeList').addEventListener('change', (e) => {
  const scan = state.folderScan;
  if (!scan) return;
  const fileCb = e.target.closest('.fp-file-cb');
  if (fileCb) {
    if (fileCb.checked) scan.checkedPaths.add(fileCb.dataset.path);
    else scan.checkedPaths.delete(fileCb.dataset.path);
    renderFolderPicker();
    return;
  }
  const dirCb = e.target.closest('.fp-dir-cb');
  if (dirCb) {
    const dirNode = findDirNode(scan.tree, dirCb.dataset.dir);
    if (dirNode) {
      for (const f of collectVisibleTreeFiles(dirNode, scan.filterExt, [])) {
        if (dirCb.checked) scan.checkedPaths.add(f.fullPath);
        else scan.checkedPaths.delete(f.fullPath);
      }
      renderFolderPicker();
    }
  }
});

$('confirmFolderFilesBtn').addEventListener('click', confirmAddFolderFiles);

// 첨부된 목록 필터 + 폴더 트리 이벤트
$('attachFilterBar').addEventListener('click', (e) => {
  const chip = e.target.closest('.att-ext-chip');
  if (!chip) return;
  state.attachExtFilter = chip.dataset.ext;
  renderAttachments();
});

$('attachList').addEventListener('change', (e) => {
  const cb = e.target.closest('.attach-toggle');
  if (cb) {
    const aid = cb.dataset.aid;
    if (cb.checked) state.selectedAids.add(aid);
    else state.selectedAids.delete(aid);
    renderAttachments();
    return;
  }
  const dirCb = e.target.closest('.attach-dir-cb');
  if (dirCb) {
    const aids = String(dirCb.dataset.aids || '').split(',').filter(Boolean);
    for (const aid of aids) {
      if (dirCb.checked) state.selectedAids.add(aid);
      else state.selectedAids.delete(aid);
    }
    renderAttachments();
  }
});

$('attachList').addEventListener('click', async (e) => {
  const dirToggle = e.target.closest('.attach-dir-toggle');
  if (dirToggle) {
    const key = dirToggle.dataset.dir;
    if (state.attachCollapsedDirs.has(key)) state.attachCollapsedDirs.delete(key);
    else state.attachCollapsedDirs.add(key);
    renderAttachments();
    return;
  }
  const dirDel = e.target.closest('.attach-dir-del-btn');
  if (dirDel) {
    dirDel.disabled = true;
    const aids = String(dirDel.dataset.aids || '').split(',').filter(Boolean);
    const dirName = dirDel.dataset.dirName || '폴더';
    await removeAttachmentsBatch(aids, `폴더 "${dirName}"`);
    return;
  }
  const del = e.target.closest('.attach-del-btn');
  if (!del) return;
  del.disabled = true;
  await removeAttachment(del.dataset.aid);
});

const promptCard = $('promptCard');
if (promptCard) {
  promptCard.addEventListener('dragover', (e) => {
    e.preventDefault();
    promptCard.classList.add('drag-over');
  });
  promptCard.addEventListener('dragleave', (e) => {
    if (!promptCard.contains(e.relatedTarget)) {
      promptCard.classList.remove('drag-over');
    }
  });
  promptCard.addEventListener('drop', async (e) => {
    e.preventDefault();
    promptCard.classList.remove('drag-over');
    if (e.dataTransfer?.files?.length) {
      await uploadAttachmentFiles(e.dataTransfer.files);
    }
  });
}
$('captureSelectionBtn').addEventListener('click', () => captureSelection());
$('clearSelectionBtn').addEventListener('click', () => {
  state.selection = null;
  state.scope = 'document';
  renderHeader();
});
$('scopeToggle').addEventListener('click', async (e) => {
  const btn = e.target.closest('.scope-btn');
  if (!btn) return;
  const nextScope = btn.dataset.scope;
  state.scope = nextScope;
  renderHeader();
  if (nextScope === 'selection' && !state.selection?.text && state.hwp?.instances?.[0]?.hasSelection) {
    await captureSelection({ silentEmpty: true });
  }
});

$('manualFileInput').addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  try {
    const buf = await file.arrayBuffer();
    const res = await api('/api/sidebar/upload-local', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'x-file-name': encodeURIComponent(file.name) },
      body: buf,
    });
    state.session = res.session;
    showAlert(`"${file.name}" 파일을 열었습니다.`, 'success');
    await pollState();
  } catch (err) {
    showAlert(err.message, 'error');
  } finally {
    e.target.value = '';
  }
});

document.querySelectorAll('.preset-chip[data-prompt]').forEach((btn) => {
  btn.addEventListener('click', () => {
    $('instructionInput').value = btn.dataset.prompt;
    $('instructionInput').focus();
  });
});

$('filterTabs').addEventListener('click', (e) => {
  const tab = e.target.closest('.tab');
  if (!tab) return;
  state.filter = tab.dataset.filter;
  updateTabUI();
  renderProposals();
});

$('proposalList').addEventListener('input', (e) => {
  if (e.target.id === 'proposalEditTextarea' && state.editingProposal) {
    state.editingProposal.value = e.target.value;
  }
});

$('proposalList').addEventListener('click', async (e) => {
  const editStart = e.target.closest('.prop-edit-start');
  if (editStart) {
    startEditProposal(editStart.dataset.pid);
    return;
  }
  const editCancel = e.target.closest('.prop-edit-cancel');
  if (editCancel) {
    state.editingProposal = null;
    renderProposals();
    return;
  }
  const editSave = e.target.closest('.prop-edit-save');
  if (editSave) {
    await saveEditedProposal(editSave.dataset.pid, { applyAfter: false });
    return;
  }
  const editApply = e.target.closest('.prop-edit-apply');
  if (editApply) {
    await saveEditedProposal(editApply.dataset.pid, { applyAfter: true });
    return;
  }
  const actBtn = e.target.closest('.prop-action');
  if (actBtn) {
    actBtn.disabled = true;
    await handleProposalAction(actBtn.dataset.pid, actBtn.dataset.action);
    return;
  }
  const delMemoBtn = e.target.closest('.memo-delete-btn');
  if (delMemoBtn) {
    delMemoBtn.disabled = true;
    await deleteMemo(delMemoBtn.dataset.memoId);
    return;
  }
  const locBtn = e.target.closest('.locate-btn');
  if (locBtn) {
    try {
      let res = await api('/api/sidebar/hwp/locate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: locBtn.dataset.text }),
      });
      if (res.found === false && locBtn.dataset.altText) {
        res = await api('/api/sidebar/hwp/locate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: locBtn.dataset.altText }),
        });
      }
      if (res.found === false) {
        showAlert('한글 문서에서 해당 문장을 찾지 못했습니다.', 'info', 3000);
      }
    } catch (err) {
      showAlert(err.message, 'error');
    }
  }
});

async function submitQuestionAnswer({ choice = null, text = null } = {}) {
  const latest = state.requests[state.requests.length - 1];
  const q = getPendingQuestion(latest);
  if (!latest || !state.session?.docId || !q) return;

  const payload = { questionId: q.id };
  if (choice != null) {
    payload.choice = choice;
  } else {
    const clean = String(text || '').trim();
    if (!clean) return;
    const options = Array.isArray(q.options) ? q.options : [];
    if (options.includes(clean)) payload.choice = clean;
    else payload.text = clean;
  }

  state.busy = true;
  $('answerBtn').disabled = true;
  try {
    await api(`/api/sidebar/docs/${state.session.docId}/requests/${latest.rid}/answer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    $('answerInput').value = '';
    renderedQuestionId = null;
    showAlert('답변을 보냈습니다. AI가 검토를 이어갑니다.', 'success');
    await pollState();
  } catch (e) {
    showAlert(e.message, 'error', 8000);
  } finally {
    state.busy = false;
    $('answerBtn').disabled = false;
    renderHeader();
  }
}

$('questionChoices').addEventListener('click', async (e) => {
  const btn = e.target.closest('.choice-btn');
  if (!btn || state.busy) return;
  btn.disabled = true;
  await submitQuestionAnswer({ choice: btn.dataset.choice });
});

$('answerBtn').addEventListener('click', async () => {
  const answer = $('answerInput').value.trim();
  if (!answer || state.busy) return;
  await submitQuestionAnswer({ text: answer });
});

$('answerInput').addEventListener('keydown', async (e) => {
  if (e.key === 'Enter' && !e.isComposing) {
    e.preventDefault();
    const answer = $('answerInput').value.trim();
    if (answer && !state.busy) await submitQuestionAnswer({ text: answer });
  }
});

$('cancelReqBtn').addEventListener('click', async () => {
  const latest = state.requests[state.requests.length - 1];
  if (!latest || !state.session?.docId) return;
  try {
    await api(`/api/sidebar/docs/${state.session.docId}/requests/${latest.rid}/cancel`, { method: 'POST' });
    showAlert('요청을 취소했습니다.', 'info');
    await pollState();
  } catch (e) {
    showAlert(e.message, 'error');
  }
});

// Settings & Dock
const toggleSettings = () => $('settingsDrawer').classList.toggle('hidden');
$('settingsBtn').addEventListener('click', toggleSettings);
$('codexChip').addEventListener('click', toggleSettings);
$('closeSettingsBtn').addEventListener('click', () => $('settingsDrawer').classList.add('hidden'));

$('dockToggleBtn').addEventListener('click', async () => {
  try {
    const res = await api('/api/sidebar/dock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: !state.dock?.enabled }),
    });
    state.dock = res.dock;
    renderHeader();
  } catch (e) {
    showAlert(e.message, 'error');
  }
});

$('saveDockBtn').addEventListener('click', async () => {
  try {
    const res = await api('/api/sidebar/dock', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        side: $('dockSideSelect').value,
        width: Number($('dockWidthInput').value) || 440,
      }),
    });
    state.dock = res.dock;
    showAlert('도킹 설정을 적용했습니다.', 'success', 2500);
  } catch (e) {
    showAlert(e.message, 'error');
  }
});

$('codexCheckBtn').addEventListener('click', async () => {
  $('codexCheckBtn').disabled = true;
  try {
    const model = $('codexModelInput').value.trim();
    const effort = $('codexEffortSelect').value;
    const res = await api('/api/sidebar/codex/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, effort }),
    });
    state.codex = res.codex;
    renderHeader();
    showAlert('Codex 연결 점검 성공!', 'success');
  } catch (e) {
    showAlert(`Codex 점검 실패: ${e.message}`, 'error', 9000);
  } finally {
    $('codexCheckBtn').disabled = false;
  }
});

$('codexRestartBtn').addEventListener('click', async () => {
  try {
    const model = $('codexModelInput').value.trim();
    const effort = $('codexEffortSelect').value;
    const res = await api('/api/sidebar/codex/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, effort }),
    });
    state.codex = res.codex;
    renderHeader();
    showAlert('Codex 실행기를 재시작했습니다.', 'success');
  } catch (e) {
    showAlert(e.message, 'error');
  }
});

$('codexStopBtn').addEventListener('click', async () => {
  try {
    const res = await api('/api/sidebar/codex/stop', { method: 'POST' });
    state.codex = res.codex;
    renderHeader();
    showAlert('Codex 실행기를 중지했습니다.', 'info');
  } catch (e) {
    showAlert(e.message, 'error');
  }
});

$('registerDllBtn').addEventListener('click', async () => {
  const dllPath = $('secDllInput').value.trim();
  if (!dllPath) return showAlert('보안 모듈 DLL 경로를 입력해 주세요.', 'error');
  try {
    await api('/api/sidebar/hwp/register-module', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dllPath }),
    });
    showAlert('보안 모듈을 등록했습니다.', 'success');
    await pollState();
  } catch (e) {
    showAlert(e.message, 'error');
  }
});

$('alertBox').addEventListener('click', () => {
  clearTimeout(alertTimer);
  $('alertBox').classList.add('hidden');
});

// 초기 로드 + 2초 주기 폴링
pollState();
setInterval(pollState, 2000);
