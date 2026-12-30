import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import express from 'express';
import {
  getHwpStatus,
  snapshotHwpDocument,
  applyHwpxToHwp,
  patchTextInHwp,
  markInHwp,
  locateTextInHwp,
  selectInHwp,
  getHwpSelection,
  getHwpDocState,
  openFileInHwp,
  registerSecurityModule,
  stopHwpBridge,
} from './hwp-bridge.mjs';
import { createHwpSync } from './hwp-sync.mjs';
import { buildMultiWorkbook, buildReviewWorkbook } from './export-report.mjs';
import { createHighlightStore, memoText, takeHighlights } from './highlights.mjs';
import { createStorage } from './storage.mjs';
import { ensureConfig, startCoreServer } from './core-server.mjs';
import { createReviewIndex, isSameSource } from './reviews.mjs';
import { readDockState, writeDockState, readExceptions, writeExceptions, readAiSettings, writeAiSettings } from './settings.mjs';
import { buildFocusScopePromptBlock, formatExceptionsPromptBlock } from './review-prompt.mjs';
import { cleanSelText, cpLen, matchSelectionToTarget, buildLocatePlanFromParagraphs } from './locate-plan.mjs';
import { askAi } from './ai-oneshot.mjs';
import { fitAttachment } from './hwpx-shrink.mjs';
import { createMultiHangul, locateEntry } from './multi-hangul.mjs';
import { createMultiReview } from './multi-review.mjs';
import { ATTACH_EXT_SET, pickLocalPath, buildFolderTree, collectFilesRecursive, formatNestedAttachmentName } from './attachments.mjs';
import {
  CodexWorkerManager,
  AI_PROVIDERS,
  AI_PROVIDER_ORDER,
  normalizeProvider,
  getProviderMeta,
  sanitizeEffort,
  detectProviderCli,
} from './codex-manager.mjs';
import {
  ROOT,
  APP_VERSION,
  GITHUB_REPO,
  IS_INSTALLED,
  DATA_DIR,
  COWORK_DATA_DIR,
  SNAPSHOT_DIR,
  OUT_DIR,
  BACKUP_DIR,
  LOG_DIR,
  DOCK_STATE_PATH,
  HWP_PENDING_PATH,
  HIGHLIGHTS_PATH,
  REVIEW_INDEX_PATH,
  AI_SETTINGS_PATH,
  MULTI_REVIEW_PATH,
  ensureDataDirs,
} from './app-paths.mjs';
import { UpdateManager, cleanupOldUpdateFiles } from './updater.mjs';

const SIDEBAR_PORT = Number(process.env.SIDEBAR_PORT || 18787);

// 큰 문서는 한글이 여는 데 오래 걸린다
const OPEN_WAIT_MS = 45_000;

ensureDataDirs();

export async function startGateway({ autoStartCodex = true, port = SIDEBAR_PORT, onRequestShutdown = null, askMultiAi = askAi } = {}) {
  ensureDataDirs();
  cleanupOldUpdateFiles();
  const cfg = ensureConfig();
  const token = cfg.users[0].token;
  // 시작 시점에는 아직 연결된 한글 문서가 없으므로 별도 창 모드로 초기화
  writeDockState({ targetHwnd: 0, targetDocName: '' });

  const updater = new UpdateManager();
  if (GITHUB_REPO && process.env.HWP_SIDEBAR_DISABLE_UPDATE_CHECK !== '1') {
    setTimeout(() => {
      updater.check().catch(() => {});
    }, 2500).unref();
  }

  const coreState = {
    child: null,
    port: 0,
    alive: false,
    restarts: 0,
    lastError: null,
    restartingPromise: null,
    shuttingDown: false,
  };

  let codex = null;

  const getCoreBase = () => `http://127.0.0.1:${coreState.port}`;
  const getMcpUrl = () => `${getCoreBase()}/mcp`;

  function handleCoreExit({ child, code, signal, stderr }) {
    if (coreState.child !== child) return;
    coreState.alive = false;
    if (coreState.shuttingDown) return;
    const reason = `코어 문서 엔진이 비정상 종료되었습니다 (code=${code ?? 'null'}, signal=${signal ?? 'none'})`;
    coreState.lastError = stderr ? `${reason}: ${stderr.slice(-240)}` : reason;
    console.error(`[gateway] ${coreState.lastError}`);
    // 백그라운드 자동 복구 시도
    ensureCoreReady().catch((e) => {
      coreState.lastError = e.message;
      console.error(`[gateway] 코어 서버 자동 복구 실패: ${e.message}`);
    });
  }

  async function bootCore({ isRestart = false } = {}) {
    const started = await startCoreServer(cfg, { onUnexpectedExit: handleCoreExit });
    coreState.child = started.child;
    coreState.port = started.port;
    coreState.alive = true;
    coreState.lastError = null;
    if (isRestart) {
      coreState.restarts++;
      console.error(`[gateway] 코어 문서 엔진 자동 복구 완료 (port=${coreState.port}, restarts=${coreState.restarts})`);
      if (codex) {
        const wasRunning = codex.status === 'running' || codex.status === 'starting' || Boolean(codex.proc);
        codex.mcpUrl = getMcpUrl();
        if (wasRunning) {
          await codex.stop().catch(() => {});
          codex.start({ provider: codex.provider, model: codex.model, effort: codex.effort, cliPath: codex.cliPath });
        }
      }
    }
    return started;
  }

  async function ensureCoreReady() {
    if (coreState.alive && coreState.port > 0) return;
    if (coreState.shuttingDown) throw new Error('서버가 종료 중입니다.');
    if (!coreState.restartingPromise) {
      coreState.restartingPromise = bootCore({ isRestart: true }).finally(() => {
        coreState.restartingPromise = null;
      });
    }
    await coreState.restartingPromise;
  }

  await bootCore({ isRestart: false });

  const initialAi = readAiSettings();
  const initialProfile = initialAi.profiles[initialAi.provider] || { model: '', effort: 'medium', cliPath: '' };
  codex = new CodexWorkerManager({
    mcpUrl: getMcpUrl(),
    token,
    provider: initialAi.provider,
    model: initialProfile.model,
    effort: initialProfile.effort,
    cliPath: initialProfile.cliPath,
    allowShell: initialAi.allowShell,
  });
  if (autoStartCodex) {
    codex.start({
      provider: initialAi.provider,
      model: initialProfile.model,
      effort: initialProfile.effort,
      cliPath: initialProfile.cliPath,
    });
  }

  // 현재 한글 창과 매핑된 hwpxcowork 문서 세션 상태
  const session = {
    docId: null,
    title: '',
    sourcePath: '',
    sourceName: '',
    sourceExt: '',
    syncMethod: '',
    syncedAt: null,
    instanceIndex: 0,
    hwnd: 0,
    lastBackupPath: '',
    lastBackupDocId: '',
    lastBackupSourcePath: '',
    lastAppliedAt: null,
  };

  const hwpSync = createHwpSync({
    persist: (sync) => {
      try {
        if (!sync) return fs.rmSync(HWP_PENDING_PATH, { force: true });
        const tmp = `${HWP_PENDING_PATH}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify({ session, sync }), 'utf-8');
        fs.renameSync(tmp, HWP_PENDING_PATH);
      } catch (err) {
        console.error('[hwp-sync] 미반영 상태 저장 실패:', err.message);
      }
    },
    buildPlan: (paragraphs, { find, ...rest }) => buildLocatePlanFromParagraphs(paragraphs, { text: find, ...rest }),
    bridge: { patch: patchTextInHwp, apply: applyHwpxToHwp, docState: getHwpDocState, mark: markInHwp },
    highlights: createHighlightStore(HIGHLIGHTS_PATH),
    loadCore: async (docId) => {
      const [paras, proposals, memos] = await Promise.all([
        coreFetch(`/api/docs/${docId}/paragraphs`),
        coreFetch(`/api/docs/${docId}/proposals`),
        coreFetch(`/api/docs/${docId}/memos`),
      ]);
      const list = (x, key) => (Array.isArray(x) ? x : (x?.[key] || []));
      return {
        paragraphs: list(paras, 'paragraphs'),
        nonText: list(proposals, 'proposals').filter((p) => p.status === 'applied' && p.type !== 'replace').map((p) => p.pid),
        memoIds: list(memos, 'memos').map((m) => m.id).filter((x) => x != null),
        owners: list(proposals, 'proposals').filter((p) => p.status === 'applied').map((p) => ({
          pid: p.pid,
          ref: String(p.ref || ''),
          refs: (p.split?.refs?.length ? p.split.refs : [p.insertedRef]).filter(Boolean),
          before: p.split?.before ?? null,
        })),
        notes: new Map(list(proposals, 'proposals').filter((p) => p.status === 'applied').map((p) => [p.pid, memoText(p)])),
      };
    },
  });
  // 지난 실행에서 한글에 다 적용하지 못한 수정이 있으면 그 문서를 다시 연결한다
  async function restorePendingSync() {
    if (!fs.existsSync(HWP_PENDING_PATH)) return;
    try {
      const saved = JSON.parse(fs.readFileSync(HWP_PENDING_PATH, 'utf-8'));
      await coreFetch(`/api/docs/${saved.sync.docId}`);
      Object.assign(session, saved.session);
      hwpSync.restore(saved.sync);
      writeDockState({ targetHwnd: session.hwnd, targetDocName: session.sourceName });
    } catch (err) {
      console.error('[hwp-sync] 미반영 상태를 복원하지 못했습니다:', err.message);
    }
  }

  /** 형광펜과 메모로 표시한 곳: 각각의 수와 제안 번호. 이 문서가 한글과 연결돼 있을 때만 있다 */
  const highlightView = () => {
    const marks = hwpSync.docId === session.docId ? hwpSync.marks : [];
    const memos = marks.filter((m) => m.memo).length;
    return { total: marks.length - memos, memos, pids: [...new Set(marks.map((m) => m.pid).filter((x) => x != null))] };
  };
  const sessionView = () => ({ ...session, hwpPending: hwpSync.pending, highlights: highlightView() });
  // 불러온 문서가 있으면 그 한글 창(hwnd)만, 없으면 사용자가 고른 순번의 창을 사용
  const hwpTarget = (index) => ({ index: Number(index) || 0, hwnd: session.hwnd, expectedPath: session.sourcePath });

  async function coreFetch(apiPath, opts = {}) {
    const { rawResponse = false, _retried = false, ...fetchOpts } = opts;
    await ensureCoreReady();
    const headers = {
      Authorization: `Bearer ${token}`,
      ...(fetchOpts.headers || {}),
    };
    let res;
    try {
      res = await fetch(`${getCoreBase()}${apiPath}`, { ...fetchOpts, headers });
    } catch (netErr) {
      const code = netErr?.cause?.code || netErr?.code || '';
      const detail = netErr?.cause?.message || netErr?.message || String(netErr);
      const isConnError = !coreState.alive
        || ['ECONNREFUSED', 'ECONNRESET', 'UND_ERR_SOCKET', 'EPIPE'].includes(code);
      if (!_retried && isConnError && !coreState.shuttingDown) {
        try {
          if (code === 'ECONNREFUSED') coreState.alive = false;
          await ensureCoreReady();
          return await coreFetch(apiPath, { ...opts, _retried: true });
        } catch (recoverErr) {
          const err = new Error(`코어 문서 엔진 연결 실패(${code || detail}) — 자동 복구에도 실패했습니다: ${recoverErr.message}`);
          err.status = 503;
          throw err;
        }
      }
      const friendly = code === 'UND_ERR_HEADERS_TIMEOUT' || code === 'UND_ERR_BODY_TIMEOUT'
        ? `코어 문서 엔진 응답 시간이 초과되었습니다(${code}). 대용량 문서는 처리 시간이 길어질 수 있습니다.`
        : `코어 문서 엔진 통신 오류(${code || detail}). 잠시 후 다시 시도해 주세요.`;
      const err = new Error(friendly);
      err.status = 502;
      throw err;
    }

    const ct = res.headers.get('content-type') || '';
    if (rawResponse) {
      if (!res.ok) {
        const msg = await res.text();
        throw new Error(`코어 API 오류 (${res.status}): ${msg}`);
      }
      return res;
    }
    const payload = ct.includes('application/json') ? await res.json() : await res.text();
    if (!res.ok) {
      const msg = typeof payload === 'object' ? (payload.message || payload.error || JSON.stringify(payload)) : String(payload);
      const err = new Error(msg || `코어 API 오류 (${res.status})`);
      err.status = res.status;
      // 코어는 오류 코드를 error 칸에 싣는다({ error: 'SECTIONS', message })
      const errCode = payload && typeof payload === 'object' ? (payload.code || payload.error) : '';
      if (/^[A-Z][A-Z0-9_]*$/.test(String(errCode || ''))) err.code = String(errCode);
      throw err;
    }
    return payload;
  }

  const storage = createStorage({
    snapshotDir: SNAPSHOT_DIR,
    outDir: OUT_DIR,
    backupDir: BACKUP_DIR,
    docsDir: path.join(COWORK_DATA_DIR, 'docs'),
    deleteDoc: (id) => coreFetch(`/api/docs/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    protectedDocs: () => [session.docId, hwpSync.docId],
  });

  const app = express();

  // 로컬 전용 Host / Origin / Sec-Fetch-Site CSRF 보호
  const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const allowedOrigins = new Set([`http://127.0.0.1:${port}`, `http://localhost:${port}`]);
  app.use('/api/sidebar', (req, res, next) => {
    const host = String(req.headers.host || '').toLowerCase();
    if (host && !allowedHosts.has(host)) {
      return res.status(403).json({ ok: false, error: '허용되지 않은 로컬 호스트 요청입니다.' });
    }
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      const origin = String(req.headers.origin || '').toLowerCase();
      if (origin && !allowedOrigins.has(origin)) {
        return res.status(403).json({ ok: false, error: '외부 출처에서의 요청이 차단되었습니다.' });
      }
      const fetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
      if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
        return res.status(403).json({ ok: false, error: '교차 출처 요청(CSRF)이 차단되었습니다.' });
      }
    }
    next();
  });

  app.use(express.json({ limit: '16mb' }));
  app.use(express.static(path.join(ROOT, 'ui')));

  await restorePendingSync();

  const wrap = (fn) => (req, res) =>
    Promise.resolve(fn(req, res)).catch((err) => {
      if (!(err.status < 500)) console.error(`[api] ${req.method} ${req.path} 실패${err.code ? ` (${err.code})` : ''}: ${err.message || err}`);
      res.status(err.status || 500).json({ ok: false, error: err.message || String(err), ...(err.code ? { code: err.code } : {}), ...(err.payload || {}) });
    });

  app.get('/api/sidebar/health', (req, res) => {
    res.json({ ok: true, port, corePort: coreState.port, coreAlive: coreState.alive, mcpUrl: getMcpUrl() });
  });

  async function fetchAiProvidersCatalog(aiSettings = readAiSettings()) {
    let coreKinds = null;
    try {
      const view = await coreFetch('/api/me/ai-run');
      if (Array.isArray(view?.kinds)) {
        coreKinds = new Map(view.kinds.map((k) => [k.id, k]));
      }
    } catch {
      coreKinds = null;
    }
    return AI_PROVIDER_ORDER.map((id) => {
      const meta = AI_PROVIDERS[id];
      const coreKind = coreKinds?.get(id);
      const liveModels = Array.isArray(coreKind?.models) && coreKind.models.length ? coreKind.models : null;
      const customCmd = aiSettings?.profiles?.[id]?.cliPath || '';
      const detectedCli = detectProviderCli(id, { customCommand: customCmd });
      return {
        id: meta.id,
        label: meta.label,
        shortLabel: meta.shortLabel,
        loginHint: meta.loginHint,
        efforts: Array.isArray(coreKind?.efforts) && coreKind.efforts.length ? coreKind.efforts : [...meta.efforts],
        defaultEffort: meta.defaultEffort,
        models: liveModels || (Array.isArray(meta.defaultModels) ? meta.defaultModels : []),
        modelsFrom: liveModels ? (coreKind?.modelsFrom || 'live') : 'default',
        detectedCli: {
          found: detectedCli.found,
          command: detectedCli.command,
          source: detectedCli.source,
          sourceLabel: detectedCli.sourceLabel,
        },
      };
    });
  }

  /** 모델별 허용 추론 강도(예: Antigravity 슬러그 고정 강도)와 충돌하지 않도록 자동 보정 */
  async function fitEffort(provider, model, effort) {
    const clean = sanitizeEffort(provider, effort, { allowEmpty: true });
    if (!model || !clean) return clean;
    const providers = await fetchAiProvidersCatalog();
    const mInfo = providers.find((p) => p.id === provider)?.models?.find((m) => m.id === model);
    if (!Array.isArray(mInfo?.efforts) || !mInfo.efforts.length || mInfo.efforts.includes(clean)) return clean;
    return mInfo.defaultEffort && mInfo.efforts.includes(mInfo.defaultEffort) ? mInfo.defaultEffort : mInfo.efforts[0];
  }

  app.get('/api/sidebar/state', wrap(async (req, res) => {
    let hwp = null;
    let hwpError = null;
    try {
      hwp = await getHwpStatus();
    } catch (e) {
      hwpError = e.message;
    }
    const aiSettings = readAiSettings();
    const aiProviders = await fetchAiProvidersCatalog(aiSettings);
    res.json({
      ok: true,
      hwp,
      hwpError,
      session: sessionView(),
      codex: codex.info(),
      aiProviders,
      aiSettings,
      core: {
        alive: coreState.alive,
        port: coreState.port,
        restarts: coreState.restarts,
        lastError: coreState.lastError,
      },
      exceptions: readExceptions(),
      dock: readDockState(),
      mcpUrl: getMcpUrl(),
      app: {
        version: APP_VERSION,
        repo: GITHUB_REPO,
        installed: IS_INSTALLED,
        dataDir: DATA_DIR,
        backupDir: BACKUP_DIR,
      },
      update: updater.getState(),
    });
  }));

  app.get('/api/sidebar/hwp/status', wrap(async (req, res) => {
    const hwp = await getHwpStatus();
    res.json(hwp);
  }));

  const reviewIndex = createReviewIndex(REVIEW_INDEX_PATH);
  const listReviews = async () => reviewIndex.list(await coreFetch('/api/docs'));

  /**
   * 한글에서 추출한 본문을 기존 검토 문서에 합치고 제안 상태를 그 본문과 맞춘다. 한글에 들어가지 않은 제안은 대기로 돌아온다.
   * @returns 문서 요약 + settled { returned: 대기로 돌린 제안, kept: 되돌리지 못해 반영으로 남긴 제안 }
   */
  async function uploadSnapshot(docId, fileName, bytes) {
    const send = (query) => coreFetch(`/api/docs/${docId}/upload${query}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/octet-stream', 'x-file-name': encodeURIComponent(fileName) },
      body: bytes,
    });
    const unsent = await hwpSync.unsent(docId).catch(() => []);
    try {
      return await send(`?settle=${unsent.join(',')}`);
    } catch (err) {
      // 상태를 맞추다 막혀도 불러오기는 되어야 한다. 막힌 거래는 저장되지 않았으므로 본문만 다시 합친다
      if ([404, 502, 503].includes(err.status) || ['SECTIONS', 'BAD_FILE'].includes(err.code)) throw err;
      console.error('[settle-applied] 제안 상태를 맞추지 못해 본문만 불러옵니다:', err.message);
      return send('');
    }
  }

  /** 추출한 본문을 읽으면서 사이드바가 칠한 형광펜과 단 메모를 떼어 낸다. 떼지 못해도 불러오기는 되어야 한다 */
  async function readSnapshot(snap) {
    const bytes = fs.readFileSync(snap.outPath);
    return takeHighlights(bytes).catch((err) => {
      console.error('[highlights] 불러온 문서의 형광펜·메모를 읽지 못했습니다:', err.message);
      return { bytes, found: [] };
    });
  }

  /** 방금 추출한 한글 문서를 지금 세션(session.docId)의 반영 대상으로 삼는다 */
  async function connectSnapshot(snap, { index = 0, fileName, found = [] }) {
    session.sourcePath = snap.sourcePath || '';
    session.sourceName = snap.sourceName || fileName;
    session.sourceExt = snap.sourceExt || '';
    session.syncMethod = snap.method;
    session.syncedAt = new Date().toISOString();
    session.instanceIndex = Number(index) || 0;
    session.hwnd = Number(snap.instance?.hwnd || 0);
    session.lastBackupPath = '';
    session.lastBackupDocId = '';
    session.lastBackupSourcePath = '';

    await hwpSync.begin({
      docId: session.docId,
      target: {
        index: session.instanceIndex,
        hwnd: session.hwnd,
        expectedPath: session.sourcePath,
        expectedName: snap.sourceName || '',
        expectedDocId: String(snap.instance?.docId || ''),
      },
      textHash: snap.textHash || '',
      formatHash: snap.formatHash || '',
      clean: snap.wasModified === false,
      found,
    });

    // 연결된 한글 문서 창(hwnd)에만 도킹되도록 고정
    writeDockState({ targetHwnd: session.hwnd, targetDocName: session.sourceName });
    reviewIndex.remember(session.docId, session);
  }

  // 한글에서 현재 문서 스냅샷 추출 → hwpxcowork 문서 생성 또는 갱신
  app.post('/api/sidebar/sync', wrap((req, res) => hwpSync.exclusive(async () => {
    const { index = 0, hwnd = 0, saveFirst = false, newSession = false } = req.body || {};
    const stamp = Date.now();
    const snapPath = path.join(SNAPSHOT_DIR, `snap_${stamp}.hwpx`);
    const snap = await snapshotHwpDocument({ outPath: snapPath, index: Number(index) || 0, hwnd: Number(hwnd) || 0, saveFirst: Boolean(saveFirst) });
    const { bytes, found } = await readSnapshot(snap);

    const fileName = (snap.sourceName || 'document').replace(/\.hwp$/i, '.hwpx');
    const encodedName = encodeURIComponent(fileName.endsWith('.hwpx') ? fileName : `${fileName}.hwpx`);

    let doc;
    let isFresh = false;
    let sessionReset = false;
    let resetReason = '';
    const createFreshDoc = async () => {
      const created = await coreFetch('/api/docs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream', 'x-file-name': encodedName },
        body: bytes,
      });
      session.docId = created.id;
      isFresh = true;
      return created;
    };

    // 한글 없이 열어 둔 검토도 같은 문서면 새로 만들지 않고 이어 간다
    const sameDoc = isSameSource({ sourcePath: session.sourcePath, name: session.sourceName }, { path: snap.sourcePath, name: snap.sourceName });
    if (session.docId && !newSession && sameDoc) {
      try {
        doc = await uploadSnapshot(session.docId, fileName.endsWith('.hwpx') ? fileName : `${fileName}.hwpx`, bytes);
      } catch (uploadErr) {
        const isSectionMismatch = uploadErr?.code === 'SECTIONS'
          || (uploadErr?.status === 409 && /구역 수가 다른 편집본|SECTIONS/i.test(String(uploadErr?.message || '')));
        const isDocMissing = uploadErr?.status === 404;
        if (!isSectionMismatch && !isDocMissing) throw uploadErr;
        // 구역 수가 달라 기존 문서에 덮어쓸 수 없는 경우(또는 이전 문서가 사라진 경우) 새 검토 세션으로 자동 전환
        doc = await createFreshDoc();
        sessionReset = true;
        resetReason = isSectionMismatch ? 'sections-changed' : 'doc-missing';
      }
    } else {
      doc = await createFreshDoc();
    }
    storage.discard(snap.outPath);

    session.title = doc.title || fileName;
    await connectSnapshot(snap, { index, fileName, found });

    // 새 검토로 시작했는데 같은 파일의 지난 검토에 처리하지 않은 제안이 남아 있으면 알려 준다
    const previousReview = isFresh
      ? (await listReviews().catch(() => [])).find((r) => r.docId !== session.docId && r.pending > 0
        && isSameSource(r, { path: session.sourcePath, name: session.sourceName })) || null
      : null;

    res.json({ ok: true, session: sessionView(), snapshot: snap, doc, sessionReset, resetReason, previousReview, settled: doc.settled });
  })));

  // 테스트/수동 사용을 위해 로컬 .hwpx 파일 직접 업로드도 지원
  app.post('/api/sidebar/upload-local', express.raw({ type: '*/*', limit: '200mb' }), wrap(async (req, res) => {
    const fileName = decodeURIComponent(String(req.headers['x-file-name'] || 'document.hwpx'));
    const doc = await coreFetch('/api/docs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', 'x-file-name': encodeURIComponent(fileName) },
      body: req.body,
    });
    session.docId = doc.id;
    session.title = doc.title || fileName;
    session.sourcePath = '';
    session.sourceName = fileName;
    session.sourceExt = '.hwpx';
    session.syncMethod = 'manual-upload';
    session.syncedAt = new Date().toISOString();
    session.hwnd = 0;
    hwpSync.clear();
    writeDockState({ targetHwnd: 0, targetDocName: '' });
    reviewIndex.remember(session.docId, session);
    res.json({ ok: true, session: sessionView(), doc });
  }));

  // 저장된 검토 목록과 다시 열기
  app.get('/api/sidebar/reviews', wrap(async (req, res) => {
    res.json({ ok: true, reviews: await listReviews() });
  }));

  async function findReviewWindow(review) {
    const hwp = await getHwpStatus().catch(() => null);
    const matches = (hwp?.instances || []).map((x, index) => ({ ...x, index }))
      .filter((x) => isSameSource(review, { path: x.docPath, name: x.docName }));
    return matches.length === 1 || review.sourcePath ? matches[0] || null : null;
  }

  /** 검토한 파일을 한글에서 열고 창이 뜨기를 기다린다. 열지 못하면 이유를 돌려준다 */
  async function openReviewFile(review, isCancelled) {
    if (!review.sourcePath) {
      return { reason: '파일 위치가 기록되어 있지 않아 한글 문서는 열지 못했습니다. 한글에서 이름이 같은 문서를 연 뒤 [문서 불러오기]를 누르면 이어서 반영할 수 있습니다.' };
    }
    if (!fs.existsSync(review.sourcePath)) {
      return { reason: `문서 파일을 찾을 수 없습니다(${review.sourcePath}). 다른 폴더로 옮겼다면 한글에서 그 파일을 연 뒤 [문서 불러오기]를 누르면 이어서 반영할 수 있습니다.` };
    }
    try {
      await openFileInHwp(review.sourcePath);
    } catch (err) {
      return { reason: `한글에서 문서를 열지 못했습니다: ${err.message}` };
    }
    const until = Date.now() + OPEN_WAIT_MS;
    while (Date.now() < until && !isCancelled()) {
      await new Promise((resolve) => setTimeout(resolve, 700));
      const inst = await findReviewWindow(review);
      if (inst) return { inst };
    }
    return { reason: '한글에서 문서가 열리는지 확인하지 못했습니다. 한글에 안내창이 떠 있으면 닫고 [문서 불러오기]를 눌러 주세요.' };
  }

  app.post('/api/sidebar/reviews/open', wrap((req, res) => hwpSync.exclusive(async () => {
    const review = (await listReviews()).find((r) => r.docId === req.body?.docId);
    if (!review) return res.status(404).json({ ok: false, error: '저장된 검토를 찾을 수 없습니다. 목록을 다시 열어 확인해 주세요.' });

    // 기다리는 동안 화면에서 취소하면 연결이 끊긴다. 그때는 지금 문서를 그대로 둔다
    let cancelled = false;
    res.on('close', () => { cancelled = !res.writableEnded; });

    // 그 문서를 한글에서 찾고, 닫혀 있으면 연다. 한글의 현재 내용에 맞춰 이어서 반영할 수 있게 연결한다
    let inst = await findReviewWindow(review);
    let reason = '';
    let settled;
    let found = [];
    if (!inst) ({ inst = null, reason = '' } = await openReviewFile(review, () => cancelled));
    if (cancelled) return;
    if (inst) {
      const outPath = path.join(SNAPSHOT_DIR, `snap_${Date.now()}.hwpx`);
      const snap = await snapshotHwpDocument({ outPath, index: inst.index, hwnd: Number(inst.hwnd) || 0, saveFirst: false });
      const fileName = String(snap.sourceName || review.name).replace(/\.hwp$/i, '.hwpx');
      try {
        const taken = await readSnapshot(snap);
        found = taken.found;
        ({ settled } = await uploadSnapshot(review.docId, fileName, taken.bytes));
      } catch (err) {
        if (err.code !== 'SECTIONS') throw err;
        throw Object.assign(new Error('한글에 열린 문서의 구역 수가 검토할 때와 달라 연결할 수 없습니다. 한글에서 그 문서를 닫고 다시 열면 검토 내용만 볼 수 있습니다.'), { status: 409 });
      } finally {
        storage.discard(snap.outPath);
      }
      if (cancelled) return;
      session.docId = review.docId;
      session.title = review.name;
      await connectSnapshot(snap, { index: inst.index, fileName, found });
    } else {
      hwpSync.clear();
      Object.assign(session, {
        docId: review.docId,
        title: review.name,
        sourcePath: review.sourcePath,
        sourceName: review.name,
        sourceExt: review.sourceExt,
        syncMethod: 'manual-upload',
        syncedAt: new Date().toISOString(),
        instanceIndex: 0,
        hwnd: 0,
        lastBackupPath: '',
        lastBackupDocId: '',
        lastBackupSourcePath: '',
      });
      writeDockState({ targetHwnd: 0, targetDocName: '' });
    }
    res.json({ ok: true, session: sessionView(), connected: Boolean(inst), reason, settled });
  })));

  function validSelectionSource(source) {
    return source.docId === session.docId && source.syncedAt === session.syncedAt
      && session.syncMethod !== 'manual-upload';
  }

  function staleSelection(res) {
    return res.status(409).json({ ok: false, code: 'STALE_SELECTION',
      error: '검토 문서가 바뀌었습니다. 한글에서 선택 영역을 다시 가져와 주세요.' });
  }

  // AI 검토 요청 생성 (문서 전체 또는 한글 드래그 선택 영역 + 참고 자료 첨부 + 문장 구성 유지 옵션 지원)
  app.post('/api/sidebar/docs/:id/review', wrap(async (req, res) => {
    const {
      instruction,
      provider = '',
      model = '',
      effort = '',
      target = null,
      selectedText = '',
      attachments = [],
      preserveStructure = false,
      focusCategories = [],
    } = req.body || {};
    const cleanInstruction = String(instruction || '').trim();
    if (!cleanInstruction) {
      return res.status(400).json({ ok: false, error: '검토 지시 내용을 입력해 주세요.' });
    }
    const source = req.body?.selectionSource;
    if (source && (source.docId !== req.params.id || !validSelectionSource(source))) return staleSelection(res);
    const activeProvider = normalizeProvider(provider || codex.provider);
    // 문서 내용이 외부 AI 서비스로 나간다는 안내를 서비스마다 한 번 확인받는다
    if (!readAiSettings().transferAck[activeProvider]) {
      if (req.body?.acknowledgeTransfer !== activeProvider) {
        const { company } = getProviderMeta(activeProvider);
        return res.status(409).json({
          ok: false,
          code: 'AI_TRANSFER_NOTICE',
          provider: activeProvider,
          error: `검토를 요청하면 문서 본문, 지시 내용, 선택한 참고 자료가 인터넷을 통해 ${company}에 전송됩니다. 외부로 보내도 되는 문서인지 확인해 주세요.`,
        });
      }
      writeAiSettings({ transferAck: { [activeProvider]: new Date().toISOString() } });
    }
    const cleanModel = String(model || '').trim();
    const cleanEffort = await fitEffort(activeProvider, cleanModel, effort);
    const cleanSelected = cleanSelText(selectedText).trim();
    const hasExplicitTarget = Boolean(target && target.ref);
    const cleanAids = Array.isArray(attachments)
      ? [...new Set(attachments.map((x) => String(x || '').trim()).filter(Boolean))]
      : [];

    const structureRule = preserveStructure
      ? '\n\n[작성 원칙: 본문 문장 구성 유지 + 참고 자료 기반 적극 검증·계산]\n'
        + '- 기존 문서의 문단 구성, 항목 체계, 글머리표, 문장 틀(표기 양식·어순)을 그대로 유지하고, 불필요한 문단 추가·삭제·병합·분리나 전면 재작성은 하지 마세요.\n'
        + '- 단, 단순 글자 치환에 머물지 말고 첨부된 참고 자료에서 직접 확인하거나 계산·도출할 수 있는 값(기간 증감 일수, 금액 증감액·차액·합계, 원↔천원 단위 환산, 지분율·비율 계산, 계약번호·발주처·과업명·변경 차수 등)은 직접 정확히 계산·검증해 기존 문장 틀에 맞춰 replace 제안으로 바로 반영하세요.\n'
        + '- 자료에서 계산·추론·확인이 가능한 내용을 불필요하게 "확인 필요"로 넘기거나 질문(ask)으로 멈추지 마세요. 참고 자료 어디에도 근거가 없고 계산으로도 도출할 수 없는 값에 한해서만 메모 또는 질문으로 확인을 요청하세요.'
      : '';

    const focusBlock = buildFocusScopePromptBlock(focusCategories);
    const exceptionsBlock = formatExceptionsPromptBlock(readExceptions());

    const buildBody = (useTarget) => {
      const reqTarget = useTarget
        ? {
            ref: String(target.ref),
            ...(Array.isArray(target.refs) && target.refs.length ? { refs: target.refs.map(String) } : {}),
            ...(target.start != null ? { start: Number(target.start) } : {}),
            ...(target.end != null ? { end: Number(target.end) } : {}),
          }
        : { scope: 'document' };

      const baseInstruction = !useTarget && cleanSelected
        ? `[검토 대상 선택 영역]\n"""\n${cleanSelected}\n"""\n\n위 선택 영역에 대해서만 다음 지시를 수행해 주세요:\n${cleanInstruction}`
        : cleanInstruction;
      const finalInstruction = `${baseInstruction}${focusBlock}${structureRule}${exceptionsBlock}`;

      const body = {
        kind: 'instruct',
        instruction: finalInstruction,
        target: reqTarget,
        route: 'agent',
        options: { count: 1 },
        ...(cleanAids.length ? { attachments: cleanAids } : {}),
      };
      body.options.runSettings = {
        kind: activeProvider,
        ...(cleanModel ? { model: cleanModel } : {}),
        ...(cleanEffort ? { effort: cleanEffort } : {}),
        ...(!cleanModel && !cleanEffort ? { pin: true } : {}),
      };
      return body;
    };

    let created;
    let targetMode = hasExplicitTarget ? 'range' : (cleanSelected ? 'quoted' : 'document');
    if (source && !validSelectionSource(source)) return staleSelection(res);
    try {
      created = await coreFetch(`/api/docs/${req.params.id}/requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildBody(hasExplicitTarget)),
      });
    } catch (err) {
      if (hasExplicitTarget && cleanSelected) {
        if (source && !validSelectionSource(source)) return staleSelection(res);
        targetMode = 'quoted';
        created = await coreFetch(`/api/docs/${req.params.id}/requests`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildBody(false)),
        });
      } else {
        throw err;
      }
    }
    res.json({ ok: true, request: created.request || created, hint: created.hint || '', targetMode });
  }));

  // 한글에서 현재 드래그한 선택 영역 가져오기 + 동기화된 문서 문단(ref) 자동 매칭
  app.post('/api/sidebar/hwp/selection', wrap(async (req, res) => {
    const { index = session.instanceIndex, docId = session.docId } = req.body || {};
    const source = { docId: session.docId, syncedAt: session.syncedAt };
    if ((docId || null) !== (source.docId || null) || !validSelectionSource(source)) return staleSelection(res);
    const sel = await getHwpSelection(hwpTarget(index));
    if (docId && sel.instance) {
      const sameDocument = session.sourcePath
        ? path.resolve(session.sourcePath).toLowerCase() === path.resolve(sel.instance.docPath || '').toLowerCase()
        : !sel.instance.docPath && sel.instance.docName === session.sourceName;
      if (!sameDocument) return staleSelection(res);
    }
    if (!sel.hasSelection || !sel.text) {
      return res.json({ ok: true, hasSelection: false, text: '', matched: false, target: null });
    }

    let target = null;
    if (docId) {
      try {
        const parasPayload = await coreFetch(`/api/docs/${docId}/paragraphs`);
        const paragraphs = Array.isArray(parasPayload) ? parasPayload : (parasPayload?.paragraphs || []);
        target = matchSelectionToTarget(paragraphs, sel);
      } catch {
        target = null;
      }
    }

    const decodedText = cleanSelText(sel.text);
    if (!validSelectionSource(source)) return staleSelection(res);
    const lines = decodedText.split('\n');
    res.json({
      ok: true,
      hasSelection: true,
      selectionSource: source,
      text: decodedText,
      start: sel.start,
      end: sel.end,
      selectionMode: sel.selectionMode,
      matched: Boolean(target),
      target,
      charCount: cpLen(decodedText),
      lineCount: lines.length,
    });
  }));

  const attachmentMeta = new Map();

  // 문서의 요청, 제안, 메모, 참고 자료, 활동 로그 일괄 조회
  app.get('/api/sidebar/docs/:id/snapshot-state', wrap(async (req, res) => {
    const id = req.params.id;
    const [doc, requests, proposals, memos, rawAttachments] = await Promise.all([
      coreFetch(`/api/docs/${id}`),
      coreFetch(`/api/docs/${id}/requests`),
      coreFetch(`/api/docs/${id}/proposals`),
      coreFetch(`/api/docs/${id}/memos`),
      coreFetch(`/api/docs/${id}/attachments`).catch(() => []),
    ]);

    const attachments = (Array.isArray(rawAttachments) ? rawAttachments : []).map((a) => {
      const extra = attachmentMeta.get(`${id}:${a.aid}`) || {};
      return {
        ...a,
        sourcePath: extra.sourcePath || '',
        relPath: extra.relPath || '',
        rootPath: extra.rootPath || '',
        rootName: extra.rootName || '',
        origName: extra.origName || a.name,
      };
    });

    const latestReq = Array.isArray(requests) && requests.length ? requests[requests.length - 1] : null;
    let activity = [];
    if (latestReq?.rid != null) {
      try {
        const actPayload = await coreFetch(`/api/docs/${id}/requests/${latestReq.rid}/activity`);
        activity = Array.isArray(actPayload)
          ? actPayload
          : (Array.isArray(actPayload?.items) ? actPayload.items : []);
      } catch {
        activity = [];
      }
    }

    res.json({ ok: true, doc, requests, proposals, memos, attachments, activity, session });
  }));

  // 참고 자료(PDF·Excel·Word·PPT·HWP/HWPX·TXT·이미지 등) 업로드
  /**
   * 참고 자료 하나를 코어에 올린다. 커서 AI가 읽지 못할 HWPX는 그림을 줄이고, 그래도 크면 나눠 올린다.
   * displayName = 코어에 남길 이름, meta = 화면에 보일 원본 정보. → { added, notice }
   */
  async function attachFile(docId, filePath, { fileName, displayName = fileName, meta = {} }) {
    const { files, notice } = await fitAttachment(filePath, fileName);
    const added = [];
    try {
      for (const f of files) {
        const attachment = await coreFetch(`/api/docs/${docId}/attachments`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'x-file-name': encodeURIComponent(f.name === fileName ? displayName : displayName.replace(fileName, () => f.name)),
          },
          body: f.bytes,
        });
        const extra = { ...meta, origName: f.name };
        attachmentMeta.set(`${docId}:${attachment.aid}`, extra);
        added.push({ ...attachment, ...extra });
      }
    } catch (err) {
      // 일부 조각만 남으면 빠진 부분을 모른 채 대조하게 된다
      for (const a of added) {
        attachmentMeta.delete(`${docId}:${a.aid}`);
        await coreFetch(`/api/docs/${docId}/attachments/${encodeURIComponent(a.aid)}`, { method: 'DELETE' }).catch(() => {});
      }
      throw err;
    }
    return { added, notice };
  }

  app.post('/api/sidebar/docs/:id/attachments', wrap(async (req, res) => {
    const rawName = String(req.headers['x-file-name'] || 'reference.txt');
    let fileName;
    try {
      fileName = decodeURIComponent(rawName);
    } catch {
      fileName = rawName;
    }
    fileName = path.basename(fileName);
    // 수백 MB 파일도 메모리에 모으지 않고 받는다
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hwp-attach-'));
    try {
      const tmp = path.join(dir, 'upload');
      await pipeline(req, fs.createWriteStream(tmp));
      const { added, notice } = await attachFile(req.params.id, tmp, { fileName });
      res.json({ ok: true, attachment: added[0], added, notice });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }));

  // Windows 탐색기에서 참고 자료 폴더/파일 선택
  app.post('/api/sidebar/hwp/pick-path', wrap(async (req, res) => {
    let initialDir = String(req.body?.initialDir || '').trim();
    if (!initialDir && session.sourcePath) {
      const parent = path.dirname(session.sourcePath);
      if (fs.existsSync(parent)) initialDir = parent;
    }
    const picked = await pickLocalPath(initialDir, { folder: req.body?.folder === true });
    res.json({ ok: true, ...picked });
  }));

  // 로컬 폴더의 하위 구조 및 파일 형식 스캔 (트리 구조 그대로 반환)
  app.post('/api/sidebar/hwp/scan-path', wrap(async (req, res) => {
    const rawInput = String(req.body?.filePath || '').trim().replace(/^["']+|["']+$/g, '');
    if (!rawInput) {
      return res.status(400).json({ ok: false, error: '확인할 파일 또는 폴더 경로를 입력해 주세요.' });
    }
    const resolved = path.resolve(rawInput);
    if (!fs.existsSync(resolved)) {
      return res.status(404).json({ ok: false, error: `경로를 찾을 수 없습니다: ${resolved}` });
    }
    const stat = fs.statSync(resolved);
    if (stat.isFile()) {
      const ext = path.extname(resolved).toLowerCase();
      if (!ATTACH_EXT_SET.has(ext)) {
        return res.status(400).json({
          ok: false,
          error: `지원하지 않는 파일 형식입니다(${ext || '확장자 없음'}). PDF·Excel·Word·PPT·HWP/HWPX·CSV·TXT·MD·이미지를 지원합니다.`,
        });
      }
      return res.json({
        ok: true,
        isDirectory: false,
        file: {
          fullPath: resolved,
          relPath: path.basename(resolved),
          name: path.basename(resolved),
          ext,
          size: stat.size,
        },
      });
    }
    if (!stat.isDirectory()) {
      return res.status(400).json({ ok: false, error: '파일 또는 폴더 경로만 선택할 수 있습니다.' });
    }

    const scan = buildFolderTree(resolved, 300);
    if (!scan.totalFiles) {
      return res.status(400).json({
        ok: false,
        error: '선택한 폴더와 하위 폴더 안에 지원 파일(PDF·Excel·Word·PPT·HWP/HWPX·TXT·이미지)이 없습니다.',
      });
    }
    res.json({ ok: true, isDirectory: true, ...scan });
  }));

  // 트리에서 선택한 로컬 파일들을 폴더 구조 정보와 함께 일괄 참고 자료 등록
  app.post('/api/sidebar/docs/:id/attachments/from-files', wrap(async (req, res) => {
    const { rootPath = '', rootName = '', files = [] } = req.body || {};
    if (!Array.isArray(files) || !files.length) {
      return res.status(400).json({ ok: false, error: '추가할 파일을 하나 이상 선택해 주세요.' });
    }
    const existing = await coreFetch(`/api/docs/${req.params.id}/attachments`).catch(() => []);
    const remainingSlots = Math.max(0, 100 - (Array.isArray(existing) ? existing.length : 0));
    if (remainingSlots <= 0) {
      return res.status(409).json({ ok: false, error: '문서당 참고 자료는 최대 100개까지 첨부할 수 있습니다.' });
    }

    const toProcess = files.slice(0, remainingSlots);
    const truncated = files.length > remainingSlots;
    const added = [];
    const errors = [];
    const notices = [];

    for (const item of toProcess) {
      const fullPath = path.resolve(String(item?.fullPath || '').trim());
      if (!fullPath || !fs.existsSync(fullPath)) {
        errors.push({ file: item?.relPath || fullPath, error: '파일을 찾을 수 없습니다.' });
        continue;
      }
      const ext = path.extname(fullPath).toLowerCase();
      if (!ATTACH_EXT_SET.has(ext)) {
        errors.push({ file: path.basename(fullPath), error: `지원하지 않는 형식(${ext})` });
        continue;
      }
      try {
        const origName = path.basename(fullPath);
        const relPath = String(item?.relPath || origName).replace(/\\/g, '/');
        const displayName = rootPath ? formatNestedAttachmentName(relPath, origName) : origName;
        const meta = {
          sourcePath: fullPath,
          relPath,
          rootPath: String(rootPath || ''),
          rootName: String(rootName || (rootPath ? path.basename(rootPath) : '')),
        };
        const out = await attachFile(req.params.id, fullPath, { fileName: origName, displayName, meta });
        added.push(...out.added);
        if (out.notice) notices.push(`${origName}: ${out.notice}`);
      } catch (e) {
        errors.push({ file: item?.relPath || path.basename(fullPath), error: e.message });
      }
    }

    if (!added.length) {
      return res.status(400).json({ ok: false, error: errors[0]?.error || '참고 자료 등록에 실패했습니다.', errors });
    }
    res.json({ ok: true, added, errors, notices, truncated });
  }));

  // 로컬 파일 또는 폴더 경로로 참고 자료 추가 (폴더 선택 시 하위 폴더·파일 재귀 탐색)
  app.post('/api/sidebar/docs/:id/attachments/from-path', wrap(async (req, res) => {
    const rawInput = String(req.body?.filePath || '').trim().replace(/^["']+|["']+$/g, '');
    if (!rawInput) {
      return res.status(400).json({ ok: false, error: '참고할 파일 또는 폴더 경로를 입력해 주세요.' });
    }
    const resolved = path.resolve(rawInput);
    if (!fs.existsSync(resolved)) {
      return res.status(404).json({ ok: false, error: `경로를 찾을 수 없습니다: ${resolved}` });
    }

    const stat = fs.statSync(resolved);
    let targets = [];
    let skipped = [];
    let folderCount = 0;
    let truncated = false;

    const existing = await coreFetch(`/api/docs/${req.params.id}/attachments`).catch(() => []);
    const remainingSlots = Math.max(0, 100 - (Array.isArray(existing) ? existing.length : 0));
    if (remainingSlots <= 0) {
      return res.status(409).json({ ok: false, error: '문서당 참고 자료는 최대 100개까지 첨부할 수 있습니다.' });
    }

    if (stat.isFile()) {
      const ext = path.extname(resolved).toLowerCase();
      if (!ATTACH_EXT_SET.has(ext)) {
        return res.status(400).json({
          ok: false,
          error: `지원하지 않는 파일 형식입니다(${ext || '확장자 없음'}). PDF·Excel·Word·PPT·HWP/HWPX·CSV·TXT·MD·이미지를 지원합니다.`,
        });
      }
      targets.push({ fullPath: resolved, relPath: path.basename(resolved), fileName: path.basename(resolved) });
    } else if (stat.isDirectory()) {
      const scan = collectFilesRecursive(resolved, Math.min(remainingSlots, 60));
      targets = scan.files;
      skipped = scan.skipped;
      folderCount = scan.folderCount;
      truncated = scan.truncated;
      if (!targets.length) {
        return res.status(400).json({
          ok: false,
          error: '선택한 폴더와 하위 폴더 안에 불러올 수 있는 지원 파일(PDF·Excel·Word·PPT·HWP/HWPX·TXT·이미지)이 없습니다.',
        });
      }
    } else {
      return res.status(400).json({ ok: false, error: '파일 또는 폴더 경로만 추가할 수 있습니다.' });
    }

    const added = [];
    const errors = [];
    const notices = [];
    for (const item of targets) {
      try {
        const displayName = stat.isDirectory()
          ? formatNestedAttachmentName(item.relPath, item.fileName)
          : item.fileName;
        const meta = {
          sourcePath: item.fullPath,
          relPath: String(item.relPath || item.fileName).replace(/\\/g, '/'),
          rootPath: stat.isDirectory() ? resolved : '',
          rootName: stat.isDirectory() ? (path.basename(resolved) || resolved) : '',
        };
        const out = await attachFile(req.params.id, item.fullPath, { fileName: item.fileName, displayName, meta });
        added.push(...out.added);
        if (out.notice) notices.push(`${item.fileName}: ${out.notice}`);
      } catch (e) {
        errors.push({ file: item.relPath, error: e.message });
      }
    }

    if (!added.length) {
      const detail = errors[0]?.error || '참고 자료 등록에 실패했습니다.';
      return res.status(400).json({ ok: false, error: detail, errors });
    }

    res.json({
      ok: true,
      added,
      skipped,
      errors,
      notices,
      isDirectory: stat.isDirectory(),
      rootPath: resolved,
      folderCount,
      truncated,
    });
  }));

  // 참고 자료 일괄 삭제 (특정 폴더/경로 또는 전체)
  app.delete('/api/sidebar/docs/:id/attachments', wrap(async (req, res) => {
    const id = req.params.id;
    let aids = Array.isArray(req.body?.aids)
      ? req.body.aids.map((x) => String(x || '').trim()).filter(Boolean)
      : [];
    if (!aids.length) {
      const current = await coreFetch(`/api/docs/${id}/attachments`).catch(() => []);
      aids = (Array.isArray(current) ? current : []).map((a) => a.aid).filter(Boolean);
    }
    const deleted = [];
    const errors = [];
    for (const aid of aids) {
      try {
        await coreFetch(`/api/docs/${id}/attachments/${encodeURIComponent(aid)}`, { method: 'DELETE' });
        attachmentMeta.delete(`${id}:${aid}`);
        deleted.push(aid);
      } catch (e) {
        errors.push({ aid, error: e.message });
      }
    }
    res.json({ ok: true, deleted, errors });
  }));

  // 참고 자료 삭제 (개별)
  app.delete('/api/sidebar/docs/:id/attachments/:aid', wrap(async (req, res) => {
    const out = await coreFetch(`/api/docs/${req.params.id}/attachments/${encodeURIComponent(req.params.aid)}`, {
      method: 'DELETE',
    });
    attachmentMeta.delete(`${req.params.id}:${req.params.aid}`);
    res.json({ ok: true, result: out });
  }));

  // AI 질문(ask) 답변
  app.post('/api/sidebar/docs/:id/requests/:rid/answer', wrap(async (req, res) => {
    const out = await coreFetch(`/api/docs/${req.params.id}/requests/${req.params.rid}/answer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body || {}),
    });
    res.json({ ok: true, result: out });
  }));

  // AI 요청 취소
  app.post('/api/sidebar/docs/:id/requests/:rid/cancel', wrap(async (req, res) => {
    const out = await coreFetch(`/api/docs/${req.params.id}/requests/${req.params.rid}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    res.json({ ok: true, result: out });
  }));

  // 개별 제안 내용 수정 (대기 중인 제안의 replace / text 등)
  app.patch('/api/sidebar/docs/:id/proposals/:pid', wrap(async (req, res) => {
    const out = await coreFetch(`/api/docs/${req.params.id}/proposals/${req.params.pid}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body || {}),
    });
    res.json({ ok: true, proposal: out });
  }));

  // 개별 제안 반영 / 거절 / 되돌리기(복구 후 대기로 복귀) / 다시 열기
  app.post('/api/sidebar/docs/:id/proposals/:pid/:action', wrap(async (req, res) => {
    const allowed = new Set(['apply', 'reject', 'undo', 'reopen']);
    if (!allowed.has(req.params.action)) {
      return res.status(400).json({ ok: false, error: '지원하지 않는 작업입니다.' });
    }
    let out = await coreFetch(`/api/docs/${req.params.id}/proposals/${req.params.pid}/${req.params.action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body || {}),
    });
    if (req.params.action === 'undo' && req.body?.reopen !== false) {
      try {
        out = await coreFetch(`/api/docs/${req.params.id}/proposals/${req.params.pid}/reopen`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
      } catch {
        // 이미 대기 상태이거나 묶음 처리된 경우 무시
      }
    }
    res.json({ ok: true, result: out });
  }));

  // 선택 제안 묶음 일괄 반영 / 거절 / 되돌리기 / 다시 열기 (같은 요청은 단일 트랜잭션으로 처리해 대용량 문서도 빠르게 반영)
  app.post('/api/sidebar/docs/:id/proposals/batch', wrap(async (req, res) => {
    const id = req.params.id;
    const action = req.body?.action;
    if (!['apply', 'reject', 'undo', 'reopen'].includes(action)) {
      return res.status(400).json({ ok: false, error: '일괄 처리는 apply, reject, undo, reopen만 지원합니다.' });
    }
    const rawPids = Array.isArray(req.body?.pids) ? req.body.pids : [];
    const pids = [...new Set(rawPids.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0))];
    if (!pids.length) {
      return res.status(400).json({ ok: false, error: '처리할 제안 번호가 없습니다.' });
    }

    const statusOf = { apply: ['pending'], reject: ['pending'], undo: ['applied'], reopen: null }[action];
    const reopen = action === 'undo' && req.body?.reopen !== false;
    const allProposals = await coreFetch(`/api/docs/${id}/proposals`);
    const byPid = new Map((Array.isArray(allProposals) ? allProposals : []).map((p) => [Number(p.pid), p]));
    const targets = pids.filter((pid) => byPid.has(pid) && (!statusOf || statusOf.includes(byPid.get(pid).status)));
    let done = [];
    let failed = [];
    const reply = () => res.json({ ok: true, action, requested: pids.length, processed: done.length, done, failed });
    if (!targets.length) return reply();

    const post = (apiPath, body = {}) => coreFetch(`/api/docs/${id}/${apiPath}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    try {
      const out = await post('proposal-batch', { action, pids: targets, reopen });
      done = out.done;
      failed = out.failed;
    } catch (batchErr) {
      // 연결 오류·시간 초과는 이미 저장됐을 수 있으므로 다시 보내지 않는다. 코어가 거절한 묶음은 전부 취소된 상태라 한 건씩 처리한다
      if ([502, 503].includes(batchErr.status)) throw batchErr;
      console.error(`[proposal-batch] ${action} 묶음 처리 실패, 한 건씩 처리합니다: ${batchErr.message}`);
      const order = action === 'undo'
        ? [...targets].sort((a, b) => Number(byPid.get(b).appliedVersion || 0) - Number(byPid.get(a).appliedVersion || 0) || b - a)
        : targets;
      for (const pid of order) {
        try {
          await post(`proposals/${pid}/${action}`);
          if (reopen) await post(`proposals/${pid}/reopen`).catch(() => {});
          done.push(pid);
        } catch (e) {
          failed.push({ pid, error: e.message });
        }
      }
    }

    reply();
  }));

  // 사용자 표기·문법 예외 규칙 조회 / 등록 / 삭제
  app.get('/api/sidebar/exceptions', (req, res) => {
    res.json({ ok: true, exceptions: readExceptions() });
  });

  app.post('/api/sidebar/exceptions', wrap(async (req, res) => {
    const kind = req.body?.kind === 'pair' ? 'pair' : 'custom';
    const find = String(req.body?.find ?? '');
    const replace = String(req.body?.replace ?? '');
    const note = String(req.body?.note ?? '').trim();

    if (kind === 'pair' && !find) {
      return res.status(400).json({ ok: false, error: '예외로 등록할 원문 표기가 없습니다.' });
    }
    if (kind === 'custom' && !note) {
      return res.status(400).json({ ok: false, error: '예외 규칙 내용을 입력해 주세요.' });
    }

    const list = readExceptions();
    const existing = list.find((r) => (
      kind === 'pair'
        ? r.kind === 'pair' && r.find === find && String(r.replace ?? '') === replace
        : r.kind === 'custom' && r.note === note
    ));
    if (existing) {
      return res.json({ ok: true, rule: existing, existed: true, exceptions: list });
    }

    const rule = {
      id: 'exc_' + crypto.randomBytes(6).toString('hex'),
      kind,
      ...(kind === 'pair' ? { find, replace } : {}),
      note,
      createdAt: new Date().toISOString(),
    };
    list.unshift(rule);
    writeExceptions(list);
    res.json({ ok: true, rule, existed: false, exceptions: list });
  }));

  app.delete('/api/sidebar/exceptions/:excId', (req, res) => {
    const targetId = String(req.params.excId || '');
    const list = readExceptions();
    const next = list.filter((r) => r.id !== targetId);
    writeExceptions(next);
    res.json({ ok: true, removed: list.length - next.length, exceptions: next });
  });

  // 남은 제안 일괄 반영/거절
  app.post('/api/sidebar/docs/:id/requests/:rid/resolve', wrap(async (req, res) => {
    const out = await coreFetch(`/api/docs/${req.params.id}/requests/${req.params.rid}/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(req.body || {}),
    });
    res.json({ ok: true, result: out });
  }));

  // 메모 삭제 (개별)
  app.delete('/api/sidebar/docs/:id/memos/:memoId', wrap(async (req, res) => {
    const out = await coreFetch(`/api/docs/${req.params.id}/memos/${encodeURIComponent(req.params.memoId)}`, {
      method: 'DELETE',
    });
    res.json({ ok: true, result: out });
  }));

  // 승인 반영된 내용을 한글 문서에 적용. 한글에 아직 없는 변경만 골라 텍스트 치환하고(서식·스타일 보존),
  // 텍스트 치환으로 맞출 수 없으면 본문 전체를 교체한다. patches 없이 호출하면 남은 변경을 다시 시도한다.
  app.post('/api/sidebar/docs/:id/push-to-hwp', wrap(async (req, res) => {
    const { skipBackupIfExists = false, locate = null, patches = null } = req.body || {};
    const docId = req.params.id;
    const mode = req.body?.mode === 'reload' ? 'reload' : 'replace';
    const kind = req.body?.kind === 'tracked' ? 'tracked' : 'working';

    const hasExistingBackup = Boolean(
      skipBackupIfExists
      && session.lastBackupDocId === docId
      && session.lastBackupSourcePath === session.sourcePath
      && session.lastBackupPath
      && fs.existsSync(session.lastBackupPath)
    );

    let fullPath = '';
    const prepareFull = async () => {
      const resp = await coreFetch(`/api/docs/${docId}/file?kind=${kind}`, { rawResponse: true });
      const inPath = path.join(OUT_DIR, `applied_${docId}_${Date.now()}.hwpx`);
      fs.writeFileSync(inPath, Buffer.from(await resp.arrayBuffer()));
      fullPath = inPath;

      let locatePlan = null;
      if (locate && (locate.text || locate.ref)) {
        try {
          const parasPayload = await coreFetch(`/api/docs/${docId}/paragraphs`);
          const paragraphs = Array.isArray(parasPayload) ? parasPayload : (parasPayload?.paragraphs || []);
          locatePlan = buildLocatePlanFromParagraphs(paragraphs, { text: locate.text || '', ref: locate.ref || '' });
          if (!locatePlan.text && !locatePlan.context && locate.altText) {
            locatePlan = buildLocatePlanFromParagraphs(paragraphs, { text: locate.altText, ref: locate.ref || '' });
          }
        } catch {
          const fallbackText = String(locate.text || locate.altText || '').trim().slice(0, 80);
          if (fallbackText) locatePlan = { text: fallbackText, context: '', occurrence: 1, contextOccurrence: 1, inContextOccurrence: 1 };
        }
      }
      return { inPath, locate: locatePlan };
    };

    const applied = await hwpSync.push({
      docId,
      patches: Array.isArray(patches) ? patches : [],
      mode,
      kind,
      allowOverwrite: req.body?.allowOverwrite === true,
      textOnly: req.body?.textOnly === true,
      highlight: req.body?.highlight === true,
      memo: req.body?.memo === true,
      backup: { backupDir: BACKUP_DIR, skipBackup: hasExistingBackup },
      prepareFull,
    });

    // [파일 다시 열기]는 한글이 이 파일을 열어 둘 수 있어 남긴다
    if (fullPath && mode === 'replace') storage.discard(fullPath);

    if (applied.backupPath) {
      session.lastBackupPath = applied.backupPath;
      session.lastBackupDocId = docId;
      session.lastBackupSourcePath = session.sourcePath || '';
    }
    // 같은 문서를 새 창에서 다시 연 경우 이후 작업도 그 창을 따라간다
    if (applied.hwnd && Number(applied.hwnd) !== session.hwnd) {
      session.hwnd = Number(applied.hwnd);
      hwpSync.setHwnd(session.hwnd);
      writeDockState({ targetHwnd: session.hwnd, targetDocName: session.sourceName });
    }
    session.lastAppliedAt = new Date().toISOString();
    res.json({ ok: true, applied, session: sessionView() });
  }));

  // 반영한 곳에 칠한 형광펜과 단 메모 지우기. pids 가 없으면 모두 지운다
  app.post('/api/sidebar/docs/:id/highlights/clear', wrap(async (req, res) => {
    const pids = Array.isArray(req.body?.pids) ? req.body.pids.map(Number).filter(Number.isInteger) : null;
    if (pids && !pids.length) return res.status(400).json({ ok: false, error: '표시를 지울 제안이 없습니다.' });
    const result = await hwpSync.clearMarks({ docId: req.params.id, pids });
    res.json({ ok: true, ...result, session: sessionView() });
  }));

  // 반영된 HWPX 파일 직접 다운로드 (한글 미연결 시 백업 수단)
  app.get('/api/sidebar/docs/:id/download', wrap(async (req, res) => {
    const kind = req.query.kind === 'tracked' ? 'tracked' : 'working';
    const resp = await coreFetch(`/api/docs/${req.params.id}/file?kind=${kind}`, { rawResponse: true });
    const buf = Buffer.from(await resp.arrayBuffer());
    const name = `${(session.title || 'document').replace(/\.hwpx$/i, '')}_${kind === 'tracked' ? '변경추적' : 'AI반영'}.hwpx`;
    res.setHeader('Content-Type', 'application/vnd.hancom.hwpx');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(name)}`);
    res.send(buf);
  }));

  function sendWorkbook(res, name, bytes) {
    const d = new Date();
    const stamp = [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(`${name}_${stamp}.xlsx`)}`);
    res.send(bytes);
  }

  // 검토 결과를 엑셀 표로 내보내기
  app.get('/api/sidebar/docs/:id/report', wrap(async (req, res) => {
    const id = req.params.id;
    const [doc, proposals, memos] = await Promise.all(['', '/proposals', '/memos'].map((x) => coreFetch(`/api/docs/${id}${x}`)));
    const list = (x, key) => (Array.isArray(x) ? x : (x?.[key] || []));
    const title = (session.docId === id && (session.sourceName || session.title)) || doc.title || '문서';
    const bytes = await buildReviewWorkbook({ title, proposals: list(proposals, 'proposals'), memos: list(memos, 'memos') });
    sendWorkbook(res, `${title.replace(/\.hwpx?$/i, '')}_검토결과`, bytes);
  }));

  // 제안 텍스트(+문단 ref 기반 문맥·출현 순번)로 한글 본문 정확한 위치 이동 및 하이라이트
  app.post('/api/sidebar/hwp/locate', wrap(async (req, res) => {
    const {
      text = '',
      altText = '',
      ref = '',
      docId = session.docId,
      index = session.instanceIndex,
    } = req.body || {};
    const primary = String(text || '').trim();
    const fallback = String(altText || '').trim();
    const cleanRef = String(ref || '').trim();
    if (!primary && !fallback && !cleanRef) {
      return res.status(400).json({ ok: false, error: '찾을 문장이 없습니다.' });
    }
    // 직접 연 문서는 원본 창을 알 수 없어 다른 문서에서 찾게 된다
    if (session.syncMethod === 'manual-upload') {
      return res.status(409).json({ ok: false, error: '직접 연 문서는 한글에서 위치를 볼 수 없습니다. 같은 문서를 한글에서 연 뒤 [문서 불러오기]로 연결해 주세요.' });
    }

    // 한글에 실제로 들어 있는 글로 먼저 찾는다. 엔진 문서에는 한글에 아직 넣지 못한 수정도 있어 비슷한 다른 곳으로 가게 된다
    const mirror = cleanRef && hwpSync.mirrorOf(docId);
    const entry = mirror && locateEntry(mirror, cleanRef, [primary, fallback]);
    if (entry) {
      const { ref: _ref, index: _index, pos: _pos, ops: _ops, ...sent } = entry;
      const picked = await selectInHwp({ entry: sent, target: hwpTarget(index) });
      if (picked.found) return res.json(picked);
    }

    let paragraphs = null;
    if (docId && cleanRef) {
      try {
        const parasPayload = await coreFetch(`/api/docs/${docId}/paragraphs`);
        paragraphs = Array.isArray(parasPayload) ? parasPayload : (parasPayload?.paragraphs || []);
      } catch {
        paragraphs = null;
      }
    }

    const plan = buildLocatePlanFromParagraphs(paragraphs, { text: primary || fallback, ref: cleanRef });
    let result = await locateTextInHwp({ ...plan, target: hwpTarget(index) });
    if (result?.found === false && fallback && fallback !== primary) {
      const altPlan = buildLocatePlanFromParagraphs(paragraphs, { text: fallback, ref: cleanRef });
      result = await locateTextInHwp({ ...altPlan, target: hwpTarget(index) });
    }
    res.json({ ...result, plan });
  }));

  // 보안 모듈 DLL 등록
  app.post('/api/sidebar/hwp/register-module', wrap(async (req, res) => {
    const { dllPath } = req.body || {};
    if (!String(dllPath || '').trim()) return res.status(400).json({ ok: false, error: '보안 모듈 DLL 경로를 입력해 주세요.' });
    const result = await registerSecurityModule({ dllPath: String(dllPath).trim() });
    res.json(result);
  }));

  // AI 모델·추론 강도·실행 파일 경로 설정 즉시 저장 (실행기 재시작 없이 다음 검토 요청부터 적용)
  app.post('/api/sidebar/ai-settings', wrap(async (req, res) => {
    const body = req.body || {};
    const curSettings = readAiSettings();
    const targetProvider = normalizeProvider(body.provider || codex.provider || curSettings.provider);
    const savedProfile = curSettings.profiles[targetProvider] || { model: '', effort: getProviderMeta(targetProvider).defaultEffort, cliPath: '' };
    const nextModel = body.model !== undefined ? String(body.model ?? '').trim() : savedProfile.model;
    const nextEffort = body.effort !== undefined
      ? sanitizeEffort(targetProvider, body.effort, { allowEmpty: true })
      : savedProfile.effort;
    const nextCliPath = body.cliPath !== undefined ? String(body.cliPath ?? '').trim() : savedProfile.cliPath;
    const aiSettings = writeAiSettings({
      provider: curSettings.provider,
      model: targetProvider === curSettings.provider ? nextModel : undefined,
      effort: targetProvider === curSettings.provider ? nextEffort : undefined,
      cliPath: targetProvider === curSettings.provider ? nextCliPath : undefined,
    });
    if (targetProvider !== curSettings.provider) {
      const updated = {
        ...aiSettings,
        profiles: {
          ...aiSettings.profiles,
          [targetProvider]: { model: nextModel, effort: nextEffort, cliPath: nextCliPath },
        },
      };
      fs.writeFileSync(AI_SETTINGS_PATH, JSON.stringify(updated, null, 2), 'utf-8');
      const aiProviders = await fetchAiProvidersCatalog(updated);
      return res.json({ ok: true, codex: codex.info(), aiSettings: updated, aiProviders });
    }
    if (codex.provider === targetProvider) {
      codex.model = nextModel;
      codex.effort = nextEffort;
      codex.cliPath = nextCliPath;
    }
    const aiProviders = await fetchAiProvidersCatalog(aiSettings);
    res.json({ ok: true, codex: codex.info(), aiSettings, aiProviders });
  }));

  // Claude·Gemini 의 명령 실행 허용 여부. 실행 중이면 다시 시작해야 적용된다
  app.post('/api/sidebar/ai-shell', wrap(async (req, res) => {
    if (typeof req.body?.allow !== 'boolean') return res.status(400).json({ ok: false, error: '허용 여부가 필요합니다.' });
    const aiSettings = writeAiSettings({ allowShell: req.body.allow });
    codex.allowShell = aiSettings.allowShell;
    if (codex.info().running) {
      await codex.stop();
      codex.start();
    }
    res.json({ ok: true, aiSettings, codex: codex.info() });
  }));

  // 저장 공간: 사용량과 정리 대상 미리 보기 · 정리
  app.get('/api/sidebar/storage', wrap(async (req, res) => {
    res.json({ ok: true, storage: await storage.usage(Number(req.query.days ?? 30)) });
  }));

  let storageCleaning = false;
  app.post('/api/sidebar/storage/cleanup', wrap(async (req, res) => {
    if (typeof req.body?.days !== 'number') return res.status(400).json({ ok: false, error: '정리 기간이 필요합니다.' });
    if (storageCleaning) return res.status(409).json({ ok: false, error: '이미 정리하고 있습니다.' });
    storageCleaning = true;
    try {
      const removed = await storage.cleanup(req.body.days);
      res.json({ ok: true, removed, storage: await storage.usage(req.body.days) });
    } finally {
      storageCleaning = false;
    }
  }));

  // AI 실행기 워커 제어 (Codex · Claude Code · Gemini Antigravity)
  app.post('/api/sidebar/codex/start', wrap(async (req, res) => {
    const body = req.body || {};
    const curSettings = readAiSettings();
    const targetProvider = normalizeProvider(body.provider || codex.provider || curSettings.provider);
    const savedProfile = curSettings.profiles[targetProvider] || { model: '', effort: getProviderMeta(targetProvider).defaultEffort, cliPath: '' };
    const nextModel = body.model !== undefined ? String(body.model ?? '').trim() : savedProfile.model;
    const nextEffort = body.effort !== undefined
      ? sanitizeEffort(targetProvider, body.effort, { allowEmpty: true })
      : savedProfile.effort;
    const nextCliPath = body.cliPath !== undefined ? String(body.cliPath ?? '').trim() : savedProfile.cliPath;

    const aiSettings = writeAiSettings({ provider: targetProvider, model: nextModel, effort: nextEffort, cliPath: nextCliPath });
    await codex.stop();
    const info = codex.start({ provider: targetProvider, model: nextModel, effort: nextEffort, cliPath: nextCliPath, login: true });
    const aiProviders = await fetchAiProvidersCatalog(aiSettings);
    res.json({ ok: true, codex: info, aiSettings, aiProviders });
  }));

  app.post('/api/sidebar/codex/stop', wrap(async (req, res) => {
    res.json({ ok: true, codex: await codex.stop(), aiSettings: readAiSettings() });
  }));

  app.post('/api/sidebar/codex/check', wrap(async (req, res) => {
    const body = req.body || {};
    const curSettings = readAiSettings();
    const targetProvider = normalizeProvider(body.provider || codex.provider || curSettings.provider);
    const savedProfile = curSettings.profiles[targetProvider] || { model: '', effort: getProviderMeta(targetProvider).defaultEffort, cliPath: '' };
    const checkModel = body.model !== undefined ? String(body.model ?? '').trim() : savedProfile.model;
    const checkEffort = body.effort !== undefined
      ? sanitizeEffort(targetProvider, body.effort, { allowEmpty: true })
      : savedProfile.effort;
    const checkCliPath = body.cliPath !== undefined ? String(body.cliPath ?? '').trim() : savedProfile.cliPath;
    const check = await codex.check({ provider: targetProvider, model: checkModel, effort: checkEffort, cliPath: checkCliPath });
    res.json({ ok: check.ok, ...(check.error ? { error: check.error } : {}), check, codex: codex.info() });
  }));

  // 도킹 설정 제어
  app.get('/api/sidebar/dock', (req, res) => {
    res.json({ ok: true, dock: readDockState() });
  });

  app.post('/api/sidebar/dock', (req, res) => {
    const { enabled, side, width } = req.body || {};
    const patch = {};
    if (typeof enabled === 'boolean') patch.enabled = enabled;
    if (side === 'left' || side === 'right') patch.side = side;
    if (Number.isFinite(Number(width))) patch.width = Math.max(340, Math.min(720, Math.trunc(Number(width))));
    res.json({ ok: true, dock: writeDockState(patch) });
  });

  // 업데이트 확인 · 자동 다운로드 및 설치 (GitHub Releases)
  app.get('/api/sidebar/update/status', (req, res) => {
    res.json({ ok: true, update: updater.getState() });
  });

  app.post('/api/sidebar/update/check', wrap(async (req, res) => {
    const force = req.body?.force !== false;
    const update = await updater.check({ force });
    res.json({ ok: true, update });
  }));

  app.post('/api/sidebar/update/install', wrap(async (req, res) => {
    const result = await updater.downloadAndInstall({
      onBeforeInstall: () => {
        if (typeof onRequestShutdown === 'function') {
          onRequestShutdown();
        } else {
          setTimeout(() => { shutdown().finally(() => process.exit(0)); }, 600);
        }
      },
    });
    res.json(result);
  }));

  app.post('/api/sidebar/update/open-release', (req, res) => {
    const url = updater.getState().releaseUrl;
    if (!url || !/^https:\/\/github\.com\//i.test(url)) {
      return res.status(400).json({ ok: false, error: '열 수 있는 GitHub 릴리스 주소가 없습니다.' });
    }
    try {
      const child = spawn('explorer.exe', [url], { detached: true, stdio: 'ignore' });
      child.unref();
      res.json({ ok: true, url });
    } catch (e) {
      res.status(500).json({ ok: false, error: `브라우저 열기 실패: ${e.message}` });
    }
  });

  // 백업/데이터 폴더 탐색기로 열기
  app.post('/api/sidebar/open-folder', (req, res) => {
    const target = { data: DATA_DIR, logs: LOG_DIR }[req.body?.target] || BACKUP_DIR;
    try {
      fs.mkdirSync(target, { recursive: true });
      const child = spawn('explorer.exe', [target], {
        detached: true,
        stdio: 'ignore',
      });
      child.unref();
      res.json({ ok: true, path: target });
    } catch (e) {
      res.status(500).json({ ok: false, error: `폴더 열기 실패: ${e.message}` });
    }
  });

  // 설치 프로그램(업데이트 덮어쓰기)용 정상 종료 엔드포인트 (로컬호스트 전용)
  app.post('/api/sidebar/shutdown', (req, res) => {
    res.json({ ok: true, message: '정상 종료를 시작합니다.' });
    if (typeof onRequestShutdown === 'function') {
      onRequestShutdown();
    } else {
      setTimeout(() => { shutdown().finally(() => process.exit(0)); }, 200);
    }
  });

  // 다중파일 모드: 폴더에서 고른 파일들을 서로 대조한다. 단일파일 모드의 문서 연결과는 따로 움직인다
  const multi = createMultiReview({
    stateFile: MULTI_REVIEW_PATH,
    backupDir: BACKUP_DIR,
    askAi: askMultiAi,
    companyOf: (provider) => getProviderMeta(provider).company,
    hangul: createMultiHangul({ snapshotDir: SNAPSHOT_DIR }),
    exceptions: () => formatExceptionsPromptBlock(readExceptions()),
  });
  app.get('/api/sidebar/multi', (req, res) => res.json({ ok: true, multi: multi.view() }));
  app.get('/api/sidebar/multi/report', wrap(async (req, res) => {
    const { review } = multi.view();
    if (!review) return res.status(404).json({ ok: false, error: '내보낼 대조 결과가 없습니다.' });
    sendWorkbook(res, '파일대조결과', await buildMultiWorkbook(review));
  }));
  app.post('/api/sidebar/multi/scan', wrap(async (req, res) => res.json({ ok: true, folder: await multi.scan(req.body?.path) })));
  app.post('/api/sidebar/multi/link', wrap(async (req, res) => res.json({ ok: true, multi: multi.link(req.body?.root, req.body?.files) })));
  app.post('/api/sidebar/multi/review', wrap(async (req, res) => {
    const provider = normalizeProvider(req.body?.provider || codex.provider);
    const model = String(req.body?.model || '').trim();
    const view = await multi.start({
      provider,
      model,
      effort: await fitEffort(provider, model, req.body?.effort),
      cliPath: readAiSettings().profiles[provider]?.cliPath || '',
      instruction: req.body?.instruction,
      acknowledge: req.body?.acknowledge,
    });
    res.json({ ok: true, multi: view });
  }));
  app.post('/api/sidebar/multi/cancel', wrap(async (req, res) => res.json({ ok: true, multi: multi.cancel() })));
  app.post('/api/sidebar/multi/dismiss', wrap(async (req, res) => res.json({ ok: true, multi: multi.dismissRun() })));
  app.post('/api/sidebar/multi/done', wrap(async (req, res) => res.json({ ok: true, multi: multi.setDone(req.body || {}) })));
  app.post('/api/sidebar/multi/fix', wrap(async (req, res) => {
    const { backupPath, view } = await multi.fix(req.body || {});
    res.json({ ok: true, backupPath, multi: view });
  }));
  app.post('/api/sidebar/multi/undo', wrap(async (req, res) => res.json({ ok: true, multi: (await multi.undo(req.body || {})).view })));
  app.post('/api/sidebar/multi/locate', wrap(async (req, res) => res.json({ ok: true, ...await multi.locate(req.body || {}) })));

  const server = http.createServer(app);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  }).catch(async (err) => {
    // 먼저 띄운 문서 엔진과 AI 실행기가 홀로 남지 않게 한다
    await shutdown();
    throw err;
  });
  storage.sweep();

  async function shutdown() {
    coreState.shuttingDown = true;
    await multi.stop();
    await codex.stop();
    await stopHwpBridge();
    try { coreState.child?.kill(); } catch {}
    server.closeIdleConnections?.();
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }

  return {
    server,
    port,
    get corePort() { return coreState.port; },
    get mcpUrl() { return getMcpUrl(); },
    token,
    codex,
    shutdown,
    dockStatePath: DOCK_STATE_PATH,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const autoStart = process.env.AUTO_START_CODEX !== '0';
  const gw = await startGateway({ autoStartCodex: autoStart });
  console.log(`HWP_SIDEBAR_READY http://127.0.0.1:${gw.port} (core=${gw.corePort})`);
  const stop = async () => {
    await gw.shutdown();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
