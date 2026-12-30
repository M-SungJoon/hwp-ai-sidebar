// 다중파일 모드 화면: 폴더에서 파일을 골라 연결하고, 서로 다른 곳과 오류를 보고, 고른 곳만 파일에 반영한다.
// 단일파일 모드와 겹치는 도구(알림, 확인창, 요청)는 app.js 에서 받는다.

const CATEGORY = {
  name: ['명칭', 'badge-cat-structure'],
  number: ['수치', 'badge-cat-number'],
  date: ['날짜', 'badge-cat-number'],
  term: ['용어', 'badge-cat-word'],
  content: ['내용', 'badge-cat-sentence'],
  typo: ['오탈자', 'badge-cat-word'],
};
const POLL_MS = 1200;
const $ = (id) => document.getElementById(id);

export function createMultiView({ api, showAlert, showInlineConfirm, escapeHtml, fmtSize, fmtElapsed, renderDiff, getAi, isActive }) {
  let data = { root: '', maxFiles: 0, files: [], run: null, review: null }; // 서버 상태
  let loaded = false;
  let picker = null; // { root, name, files, others, truncated, picked:Set, query }
  let editing = null; // { findingId, index, initial, text }
  let filter = 'all';
  let busy = false;
  let timer = null;
  const html = {};

  const post = (path, body = {}) => api(`/api/sidebar/multi/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const running = () => data?.run?.status === 'running';
  const reading = () => Boolean(data?.files.some((f) => f.status === 'reading'));

  /** 읽는 사이에 다른 요청이 상태를 바꿨으면 늦게 온 옛 상태를 버린다 */
  async function load() {
    const before = data;
    const next = (await api('/api/sidebar/multi')).multi;
    if (data !== before) return;
    loaded = true;
    data = next;
  }

  /** 바뀐 때만 다시 그리고, 쓰던 버튼에 키보드 위치를 남긴다 */
  function put(id, next) {
    if (html[id] === next) return;
    html[id] = next;
    const box = $(id);
    const key = box.contains(document.activeElement) ? document.activeElement.dataset.key : '';
    box.innerHTML = next;
    // 쓰는 동안 다시 그리지 않도록 처음 문구로 만들고, 다시 그렸을 때만 쓰던 문구를 넣는다
    if (editing && $('multiEditInput')) $('multiEditInput').value = editing.text;
    if (key) [...box.querySelectorAll('[data-key]')].find((el) => el.dataset.key === key)?.focus({ preventScroll: true });
  }

  /** 요청 하나를 보내는 동안 다른 단추를 막는다. 실패하면 알리고 null */
  async function act(fn) {
    if (busy) return null;
    busy = true;
    render();
    try {
      if (!loaded) await load();
      const res = await fn();
      if (res.multi) data = res.multi;
      return res;
    } catch (e) {
      showAlert(e.message, 'error');
      return null;
    } finally {
      busy = false;
      render();
      schedule();
    }
  }

  // ───────── 파일 연결 ─────────

  async function openFolder(root) {
    const res = await act(() => post('scan', { path: root }));
    if (!res) return;
    const linked = res.folder.root === data.root ? data.files.map((f) => f.rel) : [];
    picker = { ...res.folder, picked: new Set(linked), query: '' };
    render();
    $('multiPicker').querySelector('input')?.focus();
  }

  async function browse() {
    const res = await act(() => api('/api/sidebar/hwp/pick-path', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initialDir: data.root, folder: true }),
    }));
    if (!res || res.cancelled || !res.path) return;
    await openFolder(res.path);
  }

  async function link(root, files, message) {
    const res = await act(() => post('link', { root, files }));
    if (!res) return;
    picker = null;
    render();
    if (message) showAlert(message, 'success');
  }

  const visible = () => picker.files.filter((f) => f.rel.toLowerCase().includes(picker.query.trim().toLowerCase()));

  function renderFiles() {
    const files = data.files;
    $('multiFileCount').textContent = files.length ? `${files.length}개 연결` : '';
    $('multiFolderRow').classList.toggle('hidden', Boolean(picker) || Boolean(files.length));
    put('multiFiles', picker || !files.length ? '' : `
      <div class="multi-root" title="${escapeHtml(data.root)}">${escapeHtml(data.root)}</div>
      <ul class="multi-file-list">${files.map((f) => `
        <li class="multi-file${f.status === 'error' ? ' is-error' : ''}">
          <span class="multi-ext">${escapeHtml(f.ext.slice(1))}</span>
          <span class="multi-file-name" title="${escapeHtml(f.rel)}">${escapeHtml(f.name)}</span>
          <span class="multi-file-state">${f.status === 'ok' ? `${f.chars.toLocaleString('ko-KR')}자` : f.status === 'error' ? '읽지 못함' : '읽는 중'}</span>
          <button type="button" class="icon-btn icon-btn-sm" data-unlink="${escapeHtml(f.rel)}" data-key="unlink:${escapeHtml(f.rel)}" aria-label="${escapeHtml(f.name)} 연결 해제" title="연결 해제" ${busy || running() ? 'disabled' : ''}>×</button>
          ${f.error ? `<span class="multi-file-error">${escapeHtml(f.error)}</span>` : ''}
        </li>`).join('')}
      </ul>
      <div class="btn-row">
        <button type="button" class="btn btn-xs btn-secondary" data-act="pick" data-key="pick" ${busy || running() ? 'disabled' : ''}>파일 더 고르기</button>
        <button type="button" class="btn btn-xs btn-ghost" data-act="change-folder" data-key="change-folder" ${busy || running() ? 'disabled' : ''}>다른 폴더</button>
      </div>`);
    renderPicker();
  }

  function renderPicker() {
    $('multiPicker').classList.toggle('hidden', !picker);
    if (!picker) { put('multiPickerList', ''); return; }
    $('multiPickerRoot').textContent = picker.root;
    const list = visible();
    const n = picker.picked.size;
    if ($('multiPickerQuery').value !== picker.query) $('multiPickerQuery').value = picker.query;
    let dir = null;
    put('multiPickerList', list.map((f) => {
      const head = f.dir !== dir ? `<div class="tree-row tree-dir">${escapeHtml(f.dir || picker.name)}</div>` : '';
      dir = f.dir;
      return `${head}
        <label class="tree-row tree-file multi-pick${f.reason ? ' is-off' : ''}">
          <input type="checkbox" data-pick="${escapeHtml(f.rel)}" data-key="pick:${escapeHtml(f.rel)}" ${picker.picked.has(f.rel) ? 'checked' : ''} ${f.reason ? 'disabled' : ''} />
          <span class="multi-file-name" title="${escapeHtml(f.rel)}">${escapeHtml(f.name)}</span>
          <span class="tree-size">${escapeHtml(fmtSize(f.size))}</span>
          ${f.reason ? `<span class="multi-file-error">${escapeHtml(f.reason)}</span>` : ''}
        </label>`;
    }).join('') || '<div class="hint">찾는 이름의 파일이 없습니다.</div>');
    const usable = list.filter((f) => !f.reason);
    const all = usable.length > 0 && usable.every((f) => picker.picked.has(f.rel));
    $('multiPickAllBtn').textContent = all ? '선택 해제' : picker.query.trim() ? '찾은 파일 선택' : '모두 선택';
    $('multiPickAllBtn').disabled = !usable.length;
    const over = n > data.maxFiles;
    $('multiPickerHint').textContent = [
      over ? `한 번에 ${data.maxFiles}개까지 연결할 수 있습니다. ${n - data.maxFiles}개를 빼 주세요.` : '',
      picker.truncated ? '파일이 많아 일부만 보입니다. 더 안쪽 폴더를 지정해 주세요.' : '',
      picker.others ? `지원하지 않는 형식 ${picker.others}개는 뺐습니다.` : '',
    ].filter(Boolean).join(' ');
    const btn = $('multiLinkBtn');
    btn.textContent = n ? `${n}개 연결` : data.files.length ? '모두 연결 해제' : '파일을 골라 주세요';
    btn.disabled = busy || over || (!n && !data.files.length);
  }

  // ───────── 검토 ─────────

  async function review(acknowledge = []) {
    if (busy || running()) return;
    const ai = getAi();
    busy = true;
    render();
    try {
      data = (await post('review', { provider: ai.id, model: ai.model, effort: ai.effort, instruction: $('multiInstruction').value, acknowledge })).multi;
      editing = null;
    } catch (e) {
      if (e.code !== 'AI_TRANSFER_NOTICE') showAlert(e.message, 'error');
      else {
        const { files, alreadySent } = e.payload;
        showInlineConfirm({
          containerId: 'multiConfirm',
          message: `${e.message} 이 안내는 새로 연결한 파일이 있을 때만 표시됩니다.`,
          details: [
            ['보낼 곳', ai.label],
            [`파일 ${files.length}개`, files.map((f) => f.name).join(', ')],
            ...(alreadySent ? [['함께 보냄', `전에 확인한 파일 ${alreadySent}개`]] : []),
          ],
          confirmLabel: '이 파일들 보내기',
          opener: $('multiRunBtn'),
          onConfirm: () => review(files.map((f) => f.rel)),
        });
        $('multiConfirm').scrollIntoView({ block: 'nearest' });
      }
    } finally {
      busy = false;
      render();
      schedule();
    }
  }

  function startReview() {
    const applied = data.review?.findings.some((f) => f.evidence.some((e) => e.applied));
    if (!applied) return review();
    showInlineConfirm({
      containerId: 'multiConfirm',
      message: '새 결과가 나오면 지금 결과와 [되돌리기]가 사라집니다. 고친 파일의 원본은 백업 폴더에 남아 있습니다.',
      confirmLabel: '다시 검토',
      opener: $('multiRunBtn'),
      onConfirm: () => review(),
    });
  }

  function renderRun() {
    const ready = data.files.filter((f) => f.status === 'ok').length;
    const { run } = data;
    $('multiReviewCard').classList.toggle('hidden', !data.files.length || Boolean(picker));
    const btn = $('multiRunBtn');
    btn.disabled = busy || running() || reading() || ready < 2;
    btn.textContent = running() ? '검토 중' : data.review ? '다시 검토' : '파일 대조 검토';
    $('multiInstruction').disabled = running();
    $('multiRunHint').textContent = running() ? ''
      : reading() ? (data.files.some((f) => f.status === 'reading' && f.ext === '.hwp') ? 'HWP 파일을 한글로 변환해 읽고 있습니다. 파일마다 몇 초씩 걸립니다.' : '파일을 읽고 있습니다.')
        : ready < 2 ? '읽을 수 있는 파일을 두 개 이상 연결해 주세요.'
          : `파일 ${ready}개를 ${getAi().label}에 보내 대조합니다.`;
    put('multiRun', !run || run.status === 'done' ? '' : run.status === 'running' ? `
      <div class="inline-hint multi-running">
        <span role="status">파일 ${run.fileCount || ready}개를 대조하고 있습니다. 몇 분 걸릴 수 있습니다.</span>
        <span class="multi-elapsed" id="multiElapsed" aria-hidden="true"></span>
        <button type="button" class="btn btn-xs btn-secondary" data-act="cancel" data-key="cancel">취소</button>
      </div>` : `
      <div class="inline-hint${run.status === 'failed' ? ' multi-failed' : ''}" role="${run.status === 'failed' ? 'alert' : 'status'}">
        ${escapeHtml(run.status === 'failed' ? run.error : '검토를 취소했습니다.')}
        <button type="button" class="link-btn" data-act="dismiss" data-key="dismiss">닫기</button>
      </div>`);
    if (running() && $('multiElapsed')) $('multiElapsed').textContent = fmtElapsed(Date.now() - Date.parse(run.startedAt));
  }

  // ───────── 결과 ─────────

  function evidenceHtml(f, e, i) {
    const file = data.review.files.find((x) => x.id === e.fileId);
    const at = `${f.id}:${i}`;
    const isEditing = editing?.findingId === f.id && editing.index === i;
    const locked = busy || running() ? 'disabled' : '';
    const end = e.valueStart + e.value.length;
    const quote = `${escapeHtml(e.quote.slice(0, e.valueStart))}<mark class="multi-mark">${escapeHtml(e.value)}</mark>${escapeHtml(e.quote.slice(end))}`;
    const label = `aria-label="${escapeHtml(`${e.name} ${e.label}`)}`;
    let actions;
    if (e.applied) {
      actions = `<span class="multi-applied">파일에 반영함</span><button type="button" class="btn btn-xs btn-secondary" data-undo="${at}" data-key="undo:${at}" ${label} 되돌리기" ${locked}>되돌리기</button>`;
    } else if (isEditing) {
      actions = '';
    } else {
      actions = `${e.original ? `<button type="button" class="btn btn-xs btn-secondary" data-edit="${at}" data-key="edit:${at}" ${label} 고치기" ${locked}>이 파일 고치기</button>` : ''}
        <button type="button" class="btn btn-xs btn-ghost" data-copy="${at}" data-key="copy:${at}" ${label} 원문 복사" title="한글이나 다른 프로그램에서 찾을 때 붙여 넣으세요">원문 복사</button>
        ${e.original ? '' : `<span class="hint">${file.fixable ? '여러 칸에 걸친 글이라 직접 고쳐 주세요.' : 'HWPX가 아니어서 직접 고쳐 주세요.'}</span>`}`;
    }
    return `
      <li class="multi-evidence">
        <div class="multi-source"><strong title="${escapeHtml(file.rel)}">${escapeHtml(e.name)}</strong><span>${escapeHtml(e.label)}</span></div>
        ${e.applied ? renderDiff(e.original, e.applied.text) : `<div class="multi-quote">${quote}</div>`}
        ${isEditing ? `
          <div class="multi-edit">
            <label for="multiEditInput">고칠 문구</label>
            <textarea id="multiEditInput" class="proposal-edit-input" rows="3" data-key="editor">${escapeHtml(editing.initial)}</textarea>
            ${e.suggestions.length > 1 ? `<div class="btn-row">${e.suggestions.map((s, k) => `<button type="button" class="btn btn-xs btn-secondary" data-suggest="${k}" data-key="suggest:${k}">${escapeHtml(s.label)}</button>`).join('')}</div>` : ''}
            <div class="btn-row">
              <button type="button" class="btn btn-xs btn-success" data-act="apply" data-key="apply" ${locked}>파일에 반영</button>
              <button type="button" class="btn btn-xs btn-ghost" data-act="close-edit" data-key="close-edit">취소</button>
            </div>
            <div class="hint">원본을 백업한 뒤 이 파일의 이 문구만 바꿉니다.</div>
          </div>` : ''}
        ${actions ? `<div class="multi-actions">${actions}</div>` : ''}
      </li>`;
  }

  function renderResults() {
    const { review: r } = data;
    if (!r || picker) { put('multiResults', ''); return; }
    const count = (kind) => r.findings.filter((f) => f.kind === kind).length;
    const tabs = [['all', '전체', r.findings.length], ['mismatch', '파일 간 불일치', count('mismatch')], ['error', '파일 안 오류', count('error')]];
    const partial = r.files.filter((f) => f.partial);
    const notes = [
      partial.length ? `길어서 앞부분만 검토했습니다: ${partial.map((f) => `${f.name} 앞 ${f.percent}%${f.lastLabel ? `(${f.lastLabel}까지)` : ''}`).join(', ')}` : '',
      r.skipped.length ? `읽지 못해 빠진 파일: ${r.skipped.map((s) => s.name).join(', ')}` : '',
      r.dropped ? `AI가 답한 ${r.dropped}건은 원문에서 확인되지 않아 뺐습니다.` : '',
      r.more ? '찾은 곳이 많아 중요한 것부터 보여 줍니다. 고친 뒤 다시 검토해 주세요.' : '',
    ].filter(Boolean);
    const shown = r.findings.filter((f) => filter === 'all' || f.kind === filter);
    const when = new Date(r.at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    put('multiResults', `
      <div class="multi-summary">
        <h2>검토 결과</h2>
        <span class="hint" title="${escapeHtml(r.files.map((f) => f.rel).join('\n'))}">파일 ${r.files.length}개 · ${escapeHtml(when)}</span>
      </div>
      ${notes.length ? `<ul class="inline-hint multi-notes">${notes.map((n) => `<li>${escapeHtml(n)}</li>`).join('')}</ul>` : ''}
      ${r.findings.length ? `
        <div class="scope-toggle multi-filter" role="group" aria-label="결과 종류">${tabs.map(([id, label, n]) => `
          <button type="button" class="scope-btn${filter === id ? ' active' : ''}" aria-pressed="${filter === id}" data-filter="${id}" data-key="filter:${id}">${label} ${n}</button>`).join('')}
        </div>
        <p class="hint">어느 파일이 맞는지는 정하지 않습니다. 원문을 비교해 고칠 쪽을 골라 주세요.</p>
        ${shown.map((f) => `
          <article class="card multi-card${f.done ? ' is-done' : ''}" aria-label="${escapeHtml(f.title)}">
            <div class="proposal-head">
              <div class="proposal-tags">
                <span class="badge ${f.kind === 'mismatch' ? 'badge-pending' : 'badge-undone'}">${f.kind === 'mismatch' ? '불일치' : '오류'}</span>
                <span class="badge ${CATEGORY[f.category][1]}">${CATEGORY[f.category][0]}</span>
              </div>
              <label class="checkbox-inline"><input type="checkbox" data-done="${f.id}" data-key="done:${f.id}" ${f.done ? 'checked' : ''} /><span>확인함</span></label>
            </div>
            <h3>${escapeHtml(f.title)}</h3>
            ${f.reason ? `<p class="proposal-reason">${escapeHtml(f.reason)}</p>` : ''}
            <ul class="multi-evidences">${f.evidence.map((e, i) => evidenceHtml(f, e, i)).join('')}</ul>
          </article>`).join('') || '<div class="empty-state">이 종류의 결과가 없습니다.</div>'}` : `
        <div class="empty-state">${partial.length ? '검토한 부분에서는 서로 다른 곳이나 오류를 찾지 못했습니다.' : '서로 다른 곳이나 오류를 찾지 못했습니다.'}<br />AI가 놓친 곳이 있을 수 있으니 중요한 수치는 직접 확인해 주세요.</div>`}`);
  }

  const at = (key) => { const [findingId, index] = key.split(':').map(Number); return { findingId, index }; };
  const evidenceOf = ({ findingId, index }) => data.review.findings.find((f) => f.id === findingId)?.evidence[index];

  function openEditor(key) {
    const target = at(key);
    const e = evidenceOf(target);
    const text = e.suggestions[0]?.text ?? e.original;
    editing = { ...target, initial: text, text };
    renderResults();
    $('multiEditInput').focus();
    $('multiEditInput').closest('.multi-edit').scrollIntoView({ block: 'nearest' });
  }

  function closeEditor() {
    const key = `edit:${editing.findingId}:${editing.index}`;
    editing = null;
    renderResults();
    [...$('multiResults').querySelectorAll('[data-key]')].find((el) => el.dataset.key === key)?.focus({ preventScroll: true });
  }

  async function applyFix() {
    const { text, findingId, index } = editing;
    const target = { findingId, index };
    const { name } = evidenceOf(target);
    const res = await act(() => post('fix', { reviewId: data.review.id, ...target, text }));
    if (!res) return;
    editing = null;
    render();
    showAlert(`"${name}"에 반영했습니다. 고치기 전 파일은 백업 폴더에 있습니다.`, 'success', 8000, { label: '되돌리기', onClick: () => undoFix(target) });
  }

  async function undoFix(target) {
    const { name } = evidenceOf(target);
    if (await act(() => post('undo', { reviewId: data.review.id, ...target }))) showAlert(`"${name}"의 이 문구를 고치기 전으로 되돌렸습니다.`, 'success');
  }

  async function copyQuote(key) {
    try {
      await navigator.clipboard.writeText(evidenceOf(at(key)).quote);
      showAlert('원문을 복사했습니다.', 'success', 2000);
    } catch {
      showAlert('복사하지 못했습니다. 원문을 끌어서 선택해 복사해 주세요.', 'error');
    }
  }

  // ───────── 공통 ─────────

  function render() {
    renderFiles();
    renderRun();
    renderResults();
  }

  function schedule() {
    clearTimeout(timer);
    timer = null;
    if (isActive() && !document.hidden && (running() || reading())) timer = setTimeout(refresh, POLL_MS);
  }

  async function refresh() {
    clearTimeout(timer);
    if (busy) return;
    const was = running();
    try {
      await load();
      if (was && data.run?.status === 'done') {
        const n = data.review.findings.length;
        showAlert(n ? `검토를 마쳤습니다. 확인할 곳이 ${n}건 있습니다.` : '검토를 마쳤습니다. 서로 다른 곳을 찾지 못했습니다.', 'success');
      }
      render();
    } catch {
      // 서버가 끊긴 것은 app.js 의 배너가 알린다
      timer = setTimeout(refresh, POLL_MS * 3);
      return;
    }
    schedule();
  }

  $('multiBrowseBtn').addEventListener('click', browse);
  $('multiPickerQuery').addEventListener('input', (e) => { picker.query = e.target.value; renderPicker(); });
  $('multiPickerQuery').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
  $('multiPickAllBtn').addEventListener('click', () => {
    const usable = visible().filter((f) => !f.reason);
    const all = usable.every((f) => picker.picked.has(f.rel));
    for (const f of usable) picker.picked[all ? 'delete' : 'add'](f.rel);
    renderPicker();
  });
  $('multiPickerCancelBtn').addEventListener('click', closePicker);
  $('multiLinkBtn').addEventListener('click', () => link(picker.root, [...picker.picked]));
  $('multiRunBtn').addEventListener('click', startReview);
  $('multiInstruction').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.ctrlKey && !$('multiRunBtn').disabled) { e.preventDefault(); startReview(); }
  });

  function closePicker() {
    picker = null;
    render();
    ($('multiFiles').querySelector('[data-act="pick"]') || $('multiBrowseBtn')).focus();
  }

  $('multiMain').addEventListener('change', (e) => {
    const { pick, done } = e.target.dataset;
    if (pick !== undefined) {
      picker.picked[e.target.checked ? 'add' : 'delete'](pick);
      renderPicker();
    } else if (done !== undefined) {
      act(() => post('done', { reviewId: data.review.id, findingId: Number(done), done: e.target.checked }));
    }
  });
  $('multiMain').addEventListener('input', (e) => { if (e.target.id === 'multiEditInput') editing.text = e.target.value; });
  $('multiMain').addEventListener('keydown', (e) => {
    if (e.target.id === 'multiEditInput' && e.key === 'Enter' && e.ctrlKey) { e.preventDefault(); applyFix(); }
  });
  $('multiMain').addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn || btn.disabled) return;
    const d = btn.dataset;
    if (d.unlink) link(data.root, data.files.map((f) => f.rel).filter((rel) => rel !== d.unlink));
    else if (d.act === 'pick') openFolder(data.root);
    else if (d.act === 'change-folder') browse();
    else if (d.act === 'cancel') act(() => post('cancel'));
    else if (d.act === 'dismiss') act(() => post('dismiss'));
    else if (d.act === 'apply') applyFix();
    else if (d.act === 'close-edit') closeEditor();
    else if (d.edit) openEditor(d.edit);
    else if (d.undo) undoFix(at(d.undo));
    else if (d.copy) copyQuote(d.copy);
    else if (d.suggest) {
      editing.text = evidenceOf(editing).suggestions[Number(d.suggest)].text;
      $('multiEditInput').value = editing.text;
    } else if (d.filter) { filter = d.filter; renderResults(); }
  });

  return {
    refresh,
    render,
    /** Esc: 열려 있는 편집 칸이나 파일 고르기를 닫는다 */
    closeTop() {
      if (editing) closeEditor();
      else if (picker) closePicker();
    },
  };
}
