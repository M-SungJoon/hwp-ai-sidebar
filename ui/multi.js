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
const normalizedEdit = (text) => text.replace(/[\u0000-\u001f\u2028\u2029]/g, ' ').trim();

// 같은 이름일 때만 서로 구분되는 가장 짧은 상위 경로를 붙인다.
function fileLabel(file, files) {
  if (!file.rel) return file.name;
  const parts = file.rel.split('/');
  const others = files.filter((f) => f.rel !== file.rel && f.name.toLowerCase() === file.name.toLowerCase());
  if (!others.length) return file.name;
  for (let n = 2; n <= parts.length; n++) {
    const suffix = parts.slice(-n).join('/');
    if (!others.some((f) => f.rel?.split('/').slice(-n).join('/').toLowerCase() === suffix.toLowerCase())) return suffix;
  }
  return `./${file.rel}`;
}

// 같은 앞뒤 문구를 걷어 내고 달라진 부분만 짧게 보여 준다.
function changeSummary(before, after) {
  const a = Array.from(before);
  const b = Array.from(after);
  let start = 0;
  let end = 0;
  while (start < Math.min(a.length, b.length) && a[start] === b[start]) start++;
  while (end < Math.min(a.length, b.length) - start && a.at(-1 - end) === b.at(-1 - end)) end++;
  // 1,200 → 1,250과 같은 숫자를 0 → 5로 잘라 보여 주지 않는다.
  const numeric = (ch) => /[0-9.,]/.test(ch ?? '');
  if (numeric(a[start]) || numeric(b[start]) || numeric(a.at(-end - 1)) || numeric(b.at(-end - 1))) {
    while (start && numeric(a[start - 1])) start--;
    while (end && numeric(a.at(-end))) end--;
  }
  const excerpt = (chars) => {
    const part = chars.slice(start, chars.length - end);
    return part.length > 18 ? part.slice(0, 17).join('') + '…' : part.join('') || '없음';
  };
  return `${excerpt(a)} → ${excerpt(b)}`;
}

export function createMultiView({ api, showAlert, showInlineConfirm, dismissConfirm, escapeHtml, fmtSize, fmtElapsed, renderDiff, getAi, isActive }) {
  let data = { root: '', maxFiles: 0, files: [], run: null, review: null }; // 서버 상태
  let loaded = false;
  let picker = null; // { root, name, files, others, truncated, picked:Set, query }
  let editing = null;
  const drafts = new Map();
  let reviewId = null;
  let selection = '';
  let previousOpen = false;
  let collapsed = false;
  let pendingOnly = false;
  let lastFinding = null;
  const resultName = (file) => fileLabel(file, [...data.review.files, ...data.review.skipped]);
  const evidenceName = (e) => resultName(data.review.files.find((file) => file.id === e.fileId));
  const previousPath = (file) => `${data.review.root.replace(/[\\/]+$/, '')}/${file.rel}`.replaceAll('\\', '/');
  const writeName = (e) => data.review.previous
    ? previousPath(data.review.files.find((file) => file.id === e.fileId)) : evidenceName(e);
  const writeContext = () => data.review.previous && previousOpen ? { confirmedRoot: data.review.root } : {};
  const marked = new Set(); // 연결 목록에서 고른 파일
  let removing = false;
  let confirmScope = '';
  const requestScope = () => JSON.stringify([getAi().id, data.root, data.files.map((f) => [f.rel, f.status]), $('multiInstruction').value]);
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
    dismissConfirm();
    const res = await act(() => post('scan', { path: root }));
    if (!res) return;
    const linked = res.folder.root === data.root ? data.files.map((f) => f.rel) : [];
    picker = { ...res.folder, picked: new Set(linked), query: '' };
    render();
    $('multiPicker').querySelector('input')?.focus();
  }

  async function browse() {
    dismissConfirm();
    const res = await act(() => api('/api/sidebar/hwp/pick-path', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initialDir: data.root, folder: true }),
    }));
    if (!res || res.cancelled || !res.path) return;
    await openFolder(res.path);
  }

  async function link(root, files, message) {
    dismissConfirm();
    const res = await act(() => post('link', { root, files }));
    if (!res) return;
    picker = null;
    collapsed = false;
    removing = false;
    marked.clear();
    render();
    (data.files.length ? $('multiInstruction') : $('multiBrowseBtn')).focus();
    if (message) showAlert(message, 'success');
  }

  const visible = () => picker.files.filter((f) => f.rel.toLowerCase().includes(picker.query.trim().toLowerCase()));

  function renderFiles() {
    const files = data.files;
    for (const rel of marked) if (!files.some((f) => f.rel === rel)) marked.delete(rel);
    const locked = busy || running() ? 'disabled' : '';
    $('multiFileCount').textContent = files.length ? `${files.length}개 연결` : '';
    $('multiFolderRow').classList.toggle('hidden', Boolean(picker) || Boolean(files.length));
    put('multiFiles', picker || !files.length ? '' : `
      <div class="multi-root" title="${escapeHtml(data.root)}">${escapeHtml(data.root)}</div>
      ${removing ? `<div class="multi-select-row">
        <label class="checkbox-inline"><input type="checkbox" data-mark-all data-key="mark-all" ${marked.size === files.length ? 'checked' : ''} ${locked} /><span>전체 선택</span></label>
        <button type="button" class="btn btn-xs btn-secondary" data-act="unlink-marked" data-key="unlink-marked" ${marked.size ? locked : 'disabled'}>${marked.size}개 연결 해제</button>
      </div><p class="hint">목록에서 뺄 파일을 고르세요. 원본은 그대로 남습니다.</p>` : ''}
      <ul class="multi-file-list">${files.map((f) => `
        <li class="multi-file${f.status === 'error' ? ' is-error' : ''}" tabindex="-1" data-file-rel="${escapeHtml(f.rel)}" data-key="file:${escapeHtml(f.rel)}">
          <${removing ? 'label' : 'div'} class="multi-file-pick">
            ${removing ? `<input type="checkbox" data-mark="${escapeHtml(f.rel)}" data-key="mark:${escapeHtml(f.rel)}" ${marked.has(f.rel) ? 'checked' : ''} ${locked} />` : ''}
            <span class="multi-ext">${escapeHtml(f.ext.slice(1))}</span>
            <span class="multi-file-name" title="${escapeHtml(f.rel)}">${escapeHtml(fileLabel(f, files))}</span>
          </${removing ? 'label' : 'div'}>
          <span class="multi-file-state">${f.status === 'ok' ? `${f.chars.toLocaleString('ko-KR')}자` : f.status === 'error' ? '읽지 못함' : '읽는 중'}</span>
          ${removing ? '' : `<button type="button" class="icon-btn icon-btn-sm" data-unlink="${escapeHtml(f.rel)}" data-key="unlink:${escapeHtml(f.rel)}" aria-label="${escapeHtml(fileLabel(f, files))} 연결 해제" title="연결 해제" ${locked}>×</button>`}
          ${f.error ? `<span class="multi-file-error">${escapeHtml(f.error)}</span>` : ''}
          ${f.status === 'error' && !removing ? `<button type="button" class="link-btn" data-act="retry-files" data-key="retry:${escapeHtml(f.rel)}" ${locked}>읽지 못한 파일 다시 읽기</button>` : ''}
        </li>`).join('')}
      </ul>
      <div class="btn-row">
        ${removing ? '' : `<button type="button" class="btn btn-xs btn-secondary" data-act="pick" data-key="pick" ${locked}>파일 더 고르기</button>
        <button type="button" class="btn btn-xs btn-ghost" data-act="change-folder" data-key="change-folder" ${locked}>다른 폴더</button>`}
        <button type="button" class="btn btn-xs btn-ghost" data-act="remove-mode" data-key="remove-mode" ${locked}>${removing ? '취소' : '연결 해제할 파일 선택'}</button>
      </div>`);
    const all = $('multiFiles').querySelector('[data-mark-all]');
    if (all) all.indeterminate = marked.size > 0 && marked.size < files.length;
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
          <input type="checkbox" aria-label="${escapeHtml(f.rel)}" data-pick="${escapeHtml(f.rel)}" data-key="pick:${escapeHtml(f.rel)}" ${picker.picked.has(f.rel) ? 'checked' : ''} ${f.reason ? 'disabled' : ''} />
          <span class="multi-file-name" title="${escapeHtml(f.rel)}">${escapeHtml(f.name)}</span>
          <span class="tree-size">${escapeHtml(fmtSize(f.size))}</span>
          ${f.reason ? `<span class="multi-file-error">${escapeHtml(f.reason)}</span>` : ''}
        </label>`;
    }).join('') || '<div class="hint">찾는 이름의 파일이 없습니다.</div>');
    const usable = list.filter((f) => !f.reason);
    const on = usable.filter((f) => picker.picked.has(f.rel)).length;
    const all = $('multiPickAll');
    all.checked = on > 0 && on === usable.length;
    all.indeterminate = on > 0 && on < usable.length;
    all.disabled = !usable.length;
    const scope = picker.query.trim() ? '찾은 파일' : '전체';
    $('multiPickAllLabel').textContent = `${scope} ${all.checked ? '선택 해제' : '선택'} (${on}/${usable.length})`;
    const over = n > data.maxFiles;
    $('multiPickerHint').textContent = [
      picker.query.trim() ? `전체 ${n}개 선택 · 검색 밖 ${n - on}개` : '',
      over ? `한 번에 ${data.maxFiles}개까지 연결할 수 있습니다. ${n - data.maxFiles}개를 빼 주세요.` : '',
      picker.truncated ? '파일이 많아 일부만 보입니다. 더 안쪽 폴더를 지정해 주세요.' : '',
      picker.others ? `지원하지 않는 형식 ${picker.others}개는 뺐습니다.` : '',
    ].filter(Boolean).join(' ');
    const btn = $('multiLinkBtn');
    btn.textContent = n ? `${n}개 연결` : data.files.length ? '모두 연결 해제' : '파일을 골라 주세요';
    btn.disabled = busy || over || (!n && !data.files.length);
  }

  // ───────── 검토 ─────────

  async function review(acknowledge) {
    if (busy || running() || removing || picker) return;
    const ai = getAi();
    const scope = requestScope();
    busy = true;
    render();
    try {
      data = (await post('review', { provider: ai.id, model: ai.model, effort: ai.effort, instruction: $('multiInstruction').value, acknowledge })).multi;
      editing = null;
    } catch (e) {
      if (e.code !== 'AI_TRANSFER_NOTICE') showAlert(e.message, 'error');
      else {
        const { targets, root, provider, confirmationId } = e.payload;
        if (!isActive() || requestScope() !== scope || provider !== ai.id || root !== data.root || !confirmationId ||
            !Array.isArray(targets) || targets.some((rel) => !data.files.some((f) => f.rel === rel))) {
          showAlert('전송 대상이 달라졌습니다. 연결 목록과 AI를 확인한 뒤 다시 검토해 주세요.', 'error');
          return;
        }
        confirmScope = scope;
        showInlineConfirm({
          containerId: 'multiConfirm',
          message: e.message,
          details: [
            ['보낼 곳', ai.label],
            ['폴더', root],
            [`전송 파일 ${targets.length}개`, targets.join('\n')],
          ],
          confirmLabel: '이 파일들 보내기',
          opener: $('multiRunBtn'),
          onConfirm: () => {
            if (scope === requestScope()) return review(confirmationId);
            showAlert('전송 대상이 달라졌습니다. 다시 검토해 주세요.', 'error');
          },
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
    if (busy || running() || removing || picker) return;
    dismissConfirm();
    confirmScope = requestScope();
    const applied = data.review?.findings.some((f) => f.evidence.some((e) => e.applied));
    const completed = data.review?.findings.filter((f) => f.done).length || 0;
    if (!completed && !applied && !drafts.size) return review();
    showInlineConfirm({
      containerId: 'multiConfirm',
      message: ['새 결과가 나오면 지금 검토 결과가 교체됩니다.', completed ? `완료 표시 ${completed}건이 초기화됩니다.` : '', drafts.size ? '저장하지 않은 수정안이 사라집니다.' : '', applied ? '되돌리기는 사라지지만 원본은 백업 폴더에 남습니다.' : ''].filter(Boolean).join(' '),
      confirmLabel: '다시 검토',
      opener: $('multiRunBtn'),
      onConfirm: () => review(),
    });
  }

  function renderRun() {
    const ready = data.files.filter((f) => f.status === 'ok').length;
    const { run } = data;
    const canFold = data.review && !data.review.previous && !picker && !removing && !reading() && (!run || run.status === 'done');
    const folded = canFold && collapsed;
    const toggle = $('multiSetupToggle');
    toggle.classList.toggle('hidden', !canFold);
    toggle.setAttribute('aria-expanded', String(!folded));
    toggle.textContent = `파일 ${data.files.length}개 · 검토 요청 ${folded ? '펼치기' : '접기'}`;
    $('multiFilesCard').classList.toggle('hidden', Boolean(folded));
    $('multiReviewCard').classList.toggle('hidden', !data.files.length || Boolean(picker) || Boolean(folded));
    const btn = $('multiRunBtn');
    btn.disabled = busy || running() || reading() || removing || ready < 2;
    btn.textContent = running() ? '검토 중' : data.review ? '다시 검토' : '파일 대조 검토';
    $('multiInstruction').disabled = running();
    $('multiRunHint').textContent = removing ? '연결 해제를 마치거나 취소해 주세요.' : running() ? ''
      : reading() ? (data.files.some((f) => f.status === 'reading' && f.ext === '.hwp') ? 'HWP 파일을 한글로 변환해 읽고 있습니다. 파일마다 몇 초씩 걸립니다.' : '파일을 읽고 있습니다.')
        : ready < 2 ? '읽을 수 있는 파일을 두 개 이상 연결해 주세요.'
          : `읽을 수 있는 ${ready}개 모두 ${getAi().label}에 보냅니다.`;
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

  function suggestionLabel(f, s) {
    const source = f.evidence[s.sourceIndex];
    return source ? `${evidenceName(source)} · ${source.label}` : s.label;
  }

  function updateEditor() {
    const input = $('multiEditInput');
    if (!input || !editing) return;
    const e = evidenceOf(editing);
    const f = data.review.findings.find((x) => x.id === editing.findingId);
    const text = normalizedEdit(editing.text);
    const converted = /[\r\n\u2028\u2029]/.test(editing.text);
    $('multiNormalization').textContent = converted ? '줄바꿈은 공백으로 바뀝니다. 아래에서 실제 반영 문구를 확인해 주세요.'
      : text !== editing.text ? '탭은 공백으로 바뀌고 앞뒤 공백은 제거됩니다.' : '';
    const candidate = e.suggestions.find((s) => s.text === text);
    const message = !text ? '고칠 문구를 입력해 주세요.'
      : text.length > 2000 ? `2,000자까지 입력할 수 있습니다. ${text.length - 2000}자를 줄여 주세요.`
        : text === e.original ? (e.suggestions.length > 1 ? '후보를 고르거나 직접 수정해 주세요.' : '원문과 같습니다. 문구를 바꿔 주세요.') : '';
    $('multiEditSource').textContent = candidate
      ? `${suggestionLabel(f, candidate)} · ${e.value} → ${candidate.value}`
      : text && !message ? `직접 수정 · ${changeSummary(e.original, text)}` : '';
    $('multiEditSource').title = $('multiEditSource').textContent;
    const full = $('multiFullDiff');
    full.hidden = Boolean(message);
    const expand = !message && (converted || text.length > 120 || e.original.length > 120);
    if (expand && !full.dataset.autoExpanded) full.open = true;
    full.dataset.autoExpanded = expand ? 'yes' : '';
    if (full.open && !message) $('multiDiffBody').innerHTML = renderDiff(e.original, text);
    $('multiDiscard').hidden = !drafts.has(editing.key);
    $('multiEditError').textContent = message;
    input.setAttribute('aria-invalid', String(Boolean(message)));
    $('multiApply').disabled = Boolean(message || busy || running() || (data.review.previous && !previousOpen));
  }

  function evidenceHtml(f, e, i) {
    const file = data.review.files.find((x) => x.id === e.fileId);
    const at = `${f.id}:${i}`;
    const isEditing = editing?.findingId === f.id && editing.index === i;
    const locked = busy || running() ? 'disabled' : '';
    const end = e.valueStart + e.value.length;
    const quote = `${escapeHtml(e.quote.slice(0, e.valueStart))}<mark class="multi-mark">${escapeHtml(e.value)}</mark>${escapeHtml(e.quote.slice(end))}`;
    const name = evidenceName(e);
    const previous = data.review.previous;
    const pathHint = previous ? `<div class="multi-target">이전 검토 · ${escapeHtml(previousPath(file))}</div>` : '';
    const applyLabel = previous ? '이전 파일에 반영' : '파일에 반영';
    const undoLabel = previous ? '이전 파일 되돌리기' : '되돌리기';
    const label = `aria-label="${escapeHtml(`${previous ? previousPath(file) : name} ${e.label}`)}`;
    const hangul = ['.hwp', '.hwpx'].includes(file.ext);
    const find = hangul
      ? `<button type="button" class="btn btn-xs btn-ghost" data-locate="${at}" data-key="locate:${at}" ${label} 한글에서 위치 보기" title="한글에서 이 파일을 열고 해당 글을 선택합니다" ${busy ? 'disabled' : ''}>한글에서 위치 보기</button>`
      : `<button type="button" class="btn btn-xs btn-ghost" data-copy="${at}" data-key="copy:${at}" ${label} 원문 복사" title="다른 프로그램에서 찾을 때 붙여 넣으세요">원문 복사</button>`;
    let actions;
    if (e.applied) {
      actions = `${pathHint}<span class="multi-applied">파일에 반영함</span>${find}<button type="button" class="btn btn-xs btn-secondary" data-undo="${at}" data-key="undo:${at}" ${label} ${undoLabel}" ${locked}>${undoLabel}</button>`;
    } else if (isEditing) {
      actions = '';
    } else {
      actions = `${e.original ? `<button type="button" class="btn btn-xs btn-secondary" data-edit="${at}" data-key="edit:${at}" ${label} 고치기" ${locked}>${drafts.has(at) ? '수정안 이어 쓰기' : '이 파일 고치기'}</button>` : ''}
        ${find}
        ${e.original ? '' : `<span class="hint">${file.fixable ? '여러 칸에 걸친 글이라 직접 고쳐 주세요.' : file.locked ? '배포용 문서라 고칠 수 없습니다.' : hangul ? '다시 검토하면 바로 고칠 수 있습니다.' : '한글 파일이 아니어서 직접 고쳐 주세요.'}</span>`}`;
    }
    return `
      <li class="multi-evidence">
        <div class="multi-source"><strong title="${escapeHtml(file.rel)}">${escapeHtml(name)}</strong><span>${escapeHtml(e.label)}</span></div>
        ${e.applied ? renderDiff(e.original, e.applied.text) : `<div class="multi-quote">${quote}</div>`}
        ${isEditing ? `
          <div class="multi-edit">
            <label for="multiEditInput">${escapeHtml(name)} · 고칠 문구</label>
            ${e.suggestions.length > 1 ? `<div class="btn-row">${e.suggestions.map((s, k) => `<button type="button" class="btn btn-xs btn-secondary" data-suggest="${k}" data-key="suggest:${k}" ${locked}>${escapeHtml(suggestionLabel(f, s))} · ${escapeHtml(s.value)}</button>`).join('')}</div>` : ''}
            <div class="multi-change" id="multiEditSource"></div>
            <textarea id="multiEditInput" class="proposal-edit-input" rows="3" data-key="editor" aria-describedby="multiEditSource multiEditError multiNormalization multiEditHelp" ${locked}>${escapeHtml(editing.initial)}</textarea>
            <div class="multi-file-error" id="multiEditError" role="status"></div>
            <div id="multiNormalization" role="status"></div>
            <div class="hint" id="multiEditHelp">열린 문서는 먼저 저장해 주세요. Ctrl+Enter를 누르면 백업 후 파일에 바로 반영합니다.</div>
            ${pathHint}
            <div class="btn-row">
              <button type="button" id="multiApply" class="btn btn-xs btn-success" data-act="apply" data-key="apply" ${label} ${applyLabel}" disabled>${applyLabel}</button>
              <button type="button" class="btn btn-xs btn-ghost" data-act="close-edit" data-key="close-edit" ${locked}>닫기</button>
              <button type="button" id="multiDiscard" class="btn btn-xs btn-ghost" data-act="discard-edit" data-key="discard-edit" ${locked} hidden>수정안 삭제</button>
            </div>
            <details id="multiFullDiff"><summary>전체 변경 전후 보기</summary><div id="multiDiffBody"></div></details>
          </div>` : ''}
        ${actions ? `<div class="multi-actions">${actions}</div>` : ''}
      </li>`;
  }

  function comparisonValue(e) {
    if (!e.applied) return `<strong>${escapeHtml(e.value)}</strong>`;
    if (e.applied.value == null) return '<strong>직접 수정</strong><span>아래 전후 비교 참조</span>';
    return `<strong>${escapeHtml(e.applied.value)}</strong><span class="multi-applied">반영함</span>`;
  }

  function findingSummary(f) {
    const changed = f.evidence.some((e) => e.applied);
    const values = f.evidence.map((e) => e.applied ? e.applied.value : e.value);
    const aligned = changed && f.kind === 'mismatch' && values.length >= 2 &&
      values.every((v) => typeof v === 'string' && v.trim() && v === values[0]);
    const status = aligned ? '표시값 일치 · 원문 확인 필요' : '수정 반영 · 원문 확인 필요';
    return `
      <h3 id="multiTitle-${f.id}">${changed ? '검토 당시 · ' : ''}${escapeHtml(f.title)}</h3>
      ${f.reason ? `<p class="proposal-reason">${escapeHtml(f.reason)}</p>` : ''}
      ${f.kind === 'mismatch' ? `<div class="multi-values">${f.evidence.map((e) => `<div><span>${escapeHtml(evidenceName(e))}</span>${comparisonValue(e)}</div>`).join('')}</div>` : ''}
      ${changed ? `<p class="multi-current" role="status">${status}</p>` : ''}`;
  }

  function coverageNotes(r) {
    const partial = r.files.filter((f) => f.partial);
    const parts = partial.map((f) => `${escapeHtml(resultName(f))} 앞 ${f.percent}%${f.lastLabel ? `(${escapeHtml(f.lastLabel)}까지)` : ''}만 검토했습니다.`);
    const items = [];
    if (partial.length) {
      items.push(partial.length === 1 ? parts[0] : `<details>
        <summary>검토한 ${r.files.length}개 중 ${partial.length}개 일부 검토 · 파일별 범위</summary>
        <ul>${parts.map((part) => `<li>${part}</li>`).join('')}</ul>
      </details>`);
      items.push('이후 내용은 원문에서 확인하거나 남은 부분을 별도 파일로 만들어 대조해 주세요.');
    }
    if (r.skipped.length) {
      const entries = r.skipped.map((file, i) => {
        const label = escapeHtml(resultName(file));
        const linked = r.root === data.root && file.rel && data.files.some((f) => f.rel === file.rel);
        return linked
          ? `<button type="button" class="link-btn" data-skipped="${i}" data-key="skipped:${i}">${label} · 제외 파일 확인</button>`
          : `${label} · ${escapeHtml(file.error || '검토 당시 파일을 읽지 못했습니다.')}`;
      });
      items.push(`<details ${entries.length === 1 ? 'open' : ''}>
        <summary>읽지 못해 제외 ${entries.length}개</summary>
        <ul>${entries.map((entry) => `<li>${entry}</li>`).join('')}</ul>
      </details>`);
    }
    if (r.dropped) items.push(`AI가 답한 ${r.dropped}건은 원문에서 확인되지 않아 뺐습니다.`);
    if (r.more) items.push('찾은 곳이 많아 중요한 것부터 보여 줍니다. 고친 뒤 다시 검토해 주세요.');
    return items.length ? `<ul class="inline-hint multi-notes${partial.length || r.skipped.length ? ' is-limited' : ''}">${items.map((item) => `<li>${item}</li>`).join('')}</ul>` : '';
  }

  function renderResults() {
    const { review: r } = data;
    if (!r || picker) { put('multiResults', ''); return; }
    const previous = r.previous ? `
      <div class="inline-hint multi-previous">
        <strong>이전 검토 결과 · ${r.findings.length}건</strong>
        <div>현재 연결과 다릅니다. 수정과 되돌리기는 아래 폴더에 적용됩니다.</div>
        <div class="multi-root">${escapeHtml(r.root)}</div>
        <div>${r.files.map((f) => escapeHtml(f.rel)).join(', ')}</div>
        <button type="button" class="btn btn-xs btn-secondary" data-key="previous" data-act="previous" ${busy || running() ? 'disabled' : ''}>${previousOpen ? '이전 결과 접기' : '원래 경로 확인 후 결과 열기'}</button>
      </div>` : '';
    if (r.previous && !previousOpen) { put('multiResults', previous); return; }
    const count = (kind) => r.findings.filter((f) => f.kind === kind).length;
    const tabs = [['all', '전체', r.findings.length], ['mismatch', '파일 간 불일치', count('mismatch')], ['error', '파일 안 오류', count('error')]];
    const limited = r.files.some((f) => f.partial) || r.skipped.length > 0;
    const title = running() ? '이전 결과 · 새 검토 진행 중' : r.previous ? '이전 결과' : '검토 결과';
    const matches = r.findings.filter((f) => filter === 'all' || f.kind === filter);
    const remaining = matches.filter((f) => !f.done);
    const shown = pendingOnly ? remaining : matches;
    const when = new Date(r.at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    put('multiResults', `
      ${previous}
      <div class="multi-summary">
        <h2 tabindex="-1" id="multiResultTitle">${title}${limited ? ' <span class="badge badge-pending">일부 검토</span>' : ''}</h2>
        <span class="hint" title="${escapeHtml(r.files.map((f) => f.rel).join('\n'))}">파일 ${r.files.length}개 · ${escapeHtml(when)}</span>
      </div>
      ${coverageNotes(r)}
      ${r.findings.length ? `
        <div class="scope-toggle multi-filter" role="group" aria-label="결과 종류">${tabs.map(([id, label, n]) => `
          <button type="button" class="scope-btn${filter === id ? ' active' : ''}" aria-pressed="${filter === id}" data-filter="${id}" data-key="filter:${id}">${label} ${n}</button>`).join('')}
        </div>
        <div class="multi-select-row multi-navigation">
          <label class="checkbox-inline"><input type="checkbox" id="multiPending" data-key="pending" ${pendingOnly ? 'checked' : ''} /><span>미확인만 보기 (${remaining.length}건)</span></label>
          <button type="button" class="btn btn-xs btn-secondary" data-act="next" data-key="next" ${remaining.length ? '' : 'disabled'}>다음 미확인</button>
          <button type="button" class="btn btn-xs btn-secondary" data-act="export" data-key="export" title="종류나 미확인 보기와 상관없이 전체 결과를 엑셀 표로 저장합니다">엑셀 저장</button>
        </div>
        <p class="hint">${running() ? '새 검토가 끝날 때까지 이전 결과의 완료 표시를 바꿀 수 없습니다.' : '각 원문을 모두 확인한 뒤 ‘항목 검토 완료’를 체크해 주세요. 파일에 반영해도 자동으로 체크되지 않습니다.'}</p>
        ${shown.map((f) => `
          <article class="card multi-card${f.done ? ' is-done' : ''}" data-finding="${f.id}" aria-label="${escapeHtml(f.title)}">
            <div class="proposal-head">
              <div class="proposal-tags">
                <span class="badge ${f.kind === 'mismatch' ? 'badge-pending' : 'badge-undone'}">${f.evidence.some((e) => e.applied) ? '수정 반영' : f.kind === 'mismatch' ? '불일치' : '오류'}</span>
                <span class="badge ${CATEGORY[f.category][1]}">${CATEGORY[f.category][0]}</span>
              </div>
              <label class="checkbox-inline"><input type="checkbox" data-done="${f.id}" data-key="done:${f.id}" aria-labelledby="multiDone-${f.id} multiTitle-${f.id}" ${f.done ? 'checked' : ''} ${running() ? 'disabled' : ''} /><span id="multiDone-${f.id}">항목 검토 완료<span class="sr-only"> ${f.id}번</span></span></label>
            </div>
            ${findingSummary(f)}
            <ul class="multi-evidences">${f.evidence.map((e, i) => evidenceHtml(f, e, i)).join('')}</ul>
          </article>`).join('') || `<div class="empty-state">${pendingOnly ? '이 분류에 미확인 항목이 없습니다.' : '이 종류의 결과가 없습니다.'}</div>`}` : `
        <div class="empty-state">검토한 범위에서 확인된 불일치나 오류가 없습니다.<br />중요한 수치는 직접 확인해 주세요.</div>`}`);
    updateEditor();
  }

  const at = (key) => { const [findingId, index] = key.split(':').map(Number); return { findingId, index }; };
  const evidenceOf = ({ findingId, index }) => data.review.findings.find((f) => f.id === findingId)?.evidence[index];

  function openEditor(key) {
    const target = at(key);
    const e = evidenceOf(target);
    const initial = e.suggestions.length === 1 ? e.suggestions[0].text : e.original;
    editing = { ...target, key, initial, text: drafts.get(key) ?? initial };
    renderResults();
    $('multiEditInput').focus();
    $('multiEditInput').closest('.multi-edit').scrollIntoView({ block: 'nearest' });
  }

  function closeEditor(discard = false) {
    if (discard) drafts.delete(editing.key);
    const key = `edit:${editing.findingId}:${editing.index}`;
    editing = null;
    renderResults();
    [...$('multiResults').querySelectorAll('[data-key]')].find((el) => el.dataset.key === key)?.focus({ preventScroll: true });
  }

  async function applyFix() {
    if (!editing || !$('multiApply') || $('multiApply').disabled) return;
    const { findingId, index } = editing;
    const text = normalizedEdit(editing.text);
    const target = { reviewId, findingId, index };
    const name = writeName(evidenceOf(target));
    showAlert(`"${name}"에 반영하고 있습니다. HWP 파일은 몇 초 걸립니다.`, 'info', 60_000);
    const res = await act(() => post('fix', { ...target, ...writeContext(), text }));
    if (!res) return;
    drafts.delete(`${findingId}:${index}`);
    editing = null;
    render();
    showAlert(`"${name}"에 반영했습니다. 고치기 전 파일은 백업 폴더에 있습니다.`, 'success', 8000, { label: data.review.previous ? '이전 파일 되돌리기' : '되돌리기', onClick: () => undoFix(target) });
    const undo = $('multiResults').querySelector(`[data-undo="${findingId}:${index}"]`);
    if (undo) {
      undo.focus({ preventScroll: true });
      const card = undo.closest('.multi-card');
      const available = $('multiMain').clientHeight - $('multiResults').querySelector('.multi-navigation').offsetHeight - 16;
      if (undo.getBoundingClientRect().bottom - card.getBoundingClientRect().top <= available) {
        card.scrollIntoView({ block: 'start' });
      } else undo.scrollIntoView({ block: 'nearest' });
    }
  }

  async function undoFix(target) {
    if (target.reviewId && target.reviewId !== reviewId) return showAlert('검토 결과가 바뀌었습니다. 새 결과를 확인해 주세요.', 'error');
    if (data.review.previous && !previousOpen) return showAlert('이전 검토 폴더를 먼저 확인해 주세요.', 'error');
    const name = writeName(evidenceOf(target));
    showAlert(`"${name}"을(를) 되돌리고 있습니다.`, 'info', 60_000);
    if (await act(() => post('undo', { reviewId, ...target, ...writeContext() }))) {
      $('multiResults').querySelector(`[data-edit="${target.findingId}:${target.index}"]`)?.focus();
      showAlert(`"${name}"의 이 문구를 고치기 전으로 되돌렸습니다.`, 'success');
    }
  }

  async function locate(key) {
    const target = at(key);
    const name = evidenceName(evidenceOf(target));
    showAlert(`"${name}"을(를) 한글에서 찾고 있습니다. 파일을 처음 열면 조금 걸립니다.`, 'info', 60_000);
    const res = await act(() => post('locate', { reviewId: data.review.id, ...target }));
    if (res?.found) showAlert(`"${name}"의 해당 글을 한글에서 선택했습니다.`, 'success', 4000);
    else if (res) showAlert(`"${name}"을(를) 한글에서 열었지만 해당 글을 찾지 못했습니다. 검토한 뒤 내용이 바뀌었을 수 있습니다.`, 'error');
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
    if (confirmScope && confirmScope !== requestScope()) {
      dismissConfirm();
      confirmScope = '';
    }
    const nextId = data.review?.id ?? null;
    const changed = nextId !== reviewId;
    const nextSelection = JSON.stringify([data.root, ...data.files.map((f) => f.rel)]);
    if (changed || selection !== nextSelection) {
      previousOpen = false;
      selection = nextSelection;
      editing = null;
    }
    if (changed) {
      reviewId = nextId;
      filter = 'all';
      pendingOnly = false;
      lastFinding = null;
      drafts.clear();
      collapsed = Boolean(data.review && !data.review.previous);
    }
    renderFiles();
    renderRun();
    renderResults();
    if (changed && collapsed && isActive()) $('multiMain').scrollTop = 0;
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
        const { files, skipped, findings } = data.review;
        const partial = files.filter((f) => f.partial).length;
        showAlert([`검토한 범위에서 ${findings.length}건 발견`, partial && `일부만 검토 ${partial}개`, skipped.length && `제외 ${skipped.length}개`].filter(Boolean).join(' · '), partial || skipped.length ? 'info' : 'success');
      }
      render();
    } catch {
      // 서버가 끊긴 것은 app.js 의 배너가 알린다
      timer = setTimeout(refresh, POLL_MS * 3);
      return;
    }
    schedule();
  }

  $('multiSetupToggle').addEventListener('click', () => {
    dismissConfirm();
    collapsed = !collapsed;
    render();
  });
  $('multiBrowseBtn').addEventListener('click', browse);
  $('multiPickerQuery').addEventListener('input', (e) => { picker.query = e.target.value; renderPicker(); });
  $('multiPickerQuery').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.preventDefault(); });
  $('multiPickAll').addEventListener('change', (e) => {
    for (const f of visible()) if (!f.reason) picker.picked[e.target.checked ? 'add' : 'delete'](f.rel);
    renderPicker();
  });
  $('multiPickerCancelBtn').addEventListener('click', closePicker);
  $('multiLinkBtn').addEventListener('click', () => link(picker.root, [...picker.picked]));
  $('multiRunBtn').addEventListener('click', startReview);
  $('multiInstruction').addEventListener('input', dismissConfirm);
  $('multiInstruction').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.ctrlKey && !$('multiRunBtn').disabled) { e.preventDefault(); startReview(); }
  });

  function closePicker() {
    picker = null;
    render();
    ($('multiFiles').querySelector('[data-act="pick"]') || $('multiBrowseBtn')).focus();
  }

  function toggleRemoveMode() {
    dismissConfirm();
    marked.clear();
    removing = !removing;
    render();
    $('multiFiles').querySelector(removing ? '[data-mark-all]' : '[data-act="remove-mode"]')?.focus();
  }

  function showSkippedFile(rel) {
    collapsed = false;
    renderRun();
    const row = [...$('multiFiles').querySelectorAll('[data-file-rel]')].find((el) => el.dataset.fileRel === rel);
    if (!row) return;
    row.focus({ preventScroll: true });
    row.scrollIntoView({ block: 'center' });
    const file = data.files.find((f) => f.rel === rel);
    if (file?.status === 'ok') showAlert('지금은 읽을 수 있습니다. 다시 검토하면 이 파일도 포함됩니다.', 'info');
  }

  async function retryFiles(rel) {
    dismissConfirm();
    const result = await act(() => post('link', { root: data.root, files: data.files.map((f) => f.rel) }));
    if (result) showSkippedFile(rel);
  }

  function nextPending() {
    const list = data.review.findings.filter((f) => filter === 'all' || f.kind === filter);
    const start = list.findIndex((f) => f.id === lastFinding) + 1;
    const next = [...list.slice(start), ...list.slice(0, start)].find((f) => !f.done);
    if (!next) return $('multiPending')?.focus();
    const card = $('multiResults').querySelector(`[data-finding="${next.id}"]`);
    const control = card.querySelector('[data-done]');
    if (control.disabled) {
      card.tabIndex = -1;
      card.focus({ preventScroll: true });
    } else control.focus({ preventScroll: true });
    card.scrollIntoView({ block: 'start' });
  }

  $('multiResults').addEventListener('focusin', (e) => {
    const card = e.target.closest('[data-finding]');
    if (card) lastFinding = Number(card.dataset.finding);
  });

  $('multiMain').addEventListener('change', async (e) => {
    const { pick, done, mark, markAll } = e.target.dataset;
    if (e.target.id === 'multiPending') {
      pendingOnly = e.target.checked;
      renderResults();
    } else if (markAll !== undefined) {
      marked.clear();
      if (e.target.checked) for (const f of data.files) marked.add(f.rel);
      renderFiles();
    } else if (mark !== undefined) {
      marked[e.target.checked ? 'add' : 'delete'](mark);
      renderFiles();
    } else if (pick !== undefined) {
      picker.picked[e.target.checked ? 'add' : 'delete'](pick);
      renderPicker();
    } else if (done !== undefined) {
      dismissConfirm();
      const checked = e.target.checked;
      const result = await act(() => post('done', { reviewId, findingId: Number(done), done: checked }));
      if (!result) e.target.checked = !checked;
      else if (pendingOnly && checked) nextPending();
    }
  });
  function saveDraft() {
    editing.text = $('multiEditInput').value;
    if (editing.text === editing.initial) drafts.delete(editing.key);
    else drafts.set(editing.key, editing.text);
    updateEditor();
  }
  $('multiMain').addEventListener('input', (e) => { if (e.target.id === 'multiEditInput') saveDraft(); });
  $('multiResults').addEventListener('toggle', (e) => {
    if (e.target.id === 'multiFullDiff' && e.target.open) updateEditor();
  }, true);
  $('multiMain').addEventListener('keydown', (e) => {
    if (e.target.id === 'multiEditInput' && e.key === 'Enter' && e.ctrlKey) { e.preventDefault(); applyFix(); }
  });
  $('multiMain').addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn || btn.disabled) return;
    const d = btn.dataset;
    if (d.unlink) link(data.root, data.files.map((f) => f.rel).filter((rel) => rel !== d.unlink));
    else if (d.act === 'unlink-marked') link(data.root, data.files.map((f) => f.rel).filter((rel) => !marked.has(rel)), `${marked.size}개를 목록에서 뺐습니다. 파일은 그대로 있습니다.`);
    else if (d.skipped !== undefined) showSkippedFile(data.review.skipped[Number(d.skipped)].rel);
    else if (d.act === 'retry-files') retryFiles(btn.closest('[data-file-rel]').dataset.fileRel);
    else if (d.act === 'remove-mode') toggleRemoveMode();
    else if (d.act === 'pick') openFolder(data.root);
    else if (d.act === 'change-folder') browse();
    else if (d.act === 'cancel') act(() => post('cancel'));
    else if (d.act === 'dismiss') act(() => post('dismiss'));
    else if (d.act === 'apply') applyFix();
    else if (d.act === 'close-edit') closeEditor();
    else if (d.act === 'discard-edit') closeEditor(true);
    else if (d.act === 'next') nextPending();
    else if (d.act === 'export') window.location.href = '/api/sidebar/multi/report';
    else if (d.act === 'previous') {
      previousOpen = !previousOpen;
      editing = null;
      renderResults();
      if (previousOpen) $('multiResultTitle').focus();
    }
    else if (d.edit) openEditor(d.edit);
    else if (d.undo) undoFix(at(d.undo));
    else if (d.locate) locate(d.locate);
    else if (d.copy) copyQuote(d.copy);
    else if (d.suggest) {
      $('multiEditInput').value = evidenceOf(editing).suggestions[Number(d.suggest)].text;
      saveDraft();
    } else if (d.filter) { filter = d.filter; lastFinding = null; renderResults(); }
  });

  return {
    refresh,
    render,
    /** Esc: 열려 있는 편집 칸이나 파일 고르기를 닫는다 */
    closeTop() {
      if (picker) closePicker();
      else if (removing && !busy) toggleRemoveMode();
      else if (editing && $('multiEditInput') && !busy) closeEditor();
    },
  };
}
