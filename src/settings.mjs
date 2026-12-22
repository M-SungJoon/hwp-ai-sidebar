import fs from 'node:fs';
import { AI_PROVIDERS, AI_PROVIDER_ORDER, normalizeProvider, getProviderMeta, sanitizeEffort } from './codex-manager.mjs';
import { DOCK_STATE_PATH, EXCEPTIONS_PATH, AI_SETTINGS_PATH } from './app-paths.mjs';

export function readDockState() {
  const defaults = { enabled: true, side: 'right', width: 440, targetHwnd: 0, targetDocName: '' };
  if (!fs.existsSync(DOCK_STATE_PATH)) {
    fs.writeFileSync(DOCK_STATE_PATH, JSON.stringify(defaults, null, 2), 'utf-8');
    return defaults;
  }
  try {
    return { ...defaults, ...JSON.parse(fs.readFileSync(DOCK_STATE_PATH, 'utf-8')) };
  } catch {
    return defaults;
  }
}

export function writeDockState(patch) {
  const next = { ...readDockState(), ...patch };
  fs.writeFileSync(DOCK_STATE_PATH, JSON.stringify(next, null, 2), 'utf-8');
  return next;
}

export function readExceptions() {
  if (!fs.existsSync(EXCEPTIONS_PATH)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(EXCEPTIONS_PATH, 'utf-8'));
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((r) => r && typeof r === 'object' && r.id);
  } catch {
    return [];
  }
}

export function writeExceptions(list) {
  const clean = Array.isArray(list) ? list : [];
  fs.writeFileSync(EXCEPTIONS_PATH, JSON.stringify(clean, null, 2), 'utf-8');
  return clean;
}

function defaultAiSettings() {
  const profiles = {};
  for (const id of AI_PROVIDER_ORDER) {
    profiles[id] = { model: '', effort: AI_PROVIDERS[id].defaultEffort, cliPath: '' };
  }
  return { provider: 'codex', profiles, allowShell: false, transferAck: {} };
}

function normalizeAiSettings(raw) {
  const base = defaultAiSettings();
  if (!raw || typeof raw !== 'object') return base;
  const provider = normalizeProvider(raw.provider);
  const profiles = { ...base.profiles };
  const rawProfiles = raw.profiles && typeof raw.profiles === 'object' ? raw.profiles : {};
  for (const id of AI_PROVIDER_ORDER) {
    const p = rawProfiles[id];
    if (p && typeof p === 'object') {
      profiles[id] = {
        model: String(p.model ?? '').trim(),
        effort: sanitizeEffort(id, p.effort, { allowEmpty: true }),
        cliPath: String(p.cliPath ?? '').trim(),
      };
    }
  }
  const transferAck = {};
  for (const id of AI_PROVIDER_ORDER) {
    if (typeof raw.transferAck?.[id] === 'string') transferAck[id] = raw.transferAck[id];
  }
  return { provider, profiles, allowShell: raw.allowShell === true, transferAck };
}

export function readAiSettings() {
  if (!fs.existsSync(AI_SETTINGS_PATH)) {
    const defaults = defaultAiSettings();
    try { fs.writeFileSync(AI_SETTINGS_PATH, JSON.stringify(defaults, null, 2), 'utf-8'); } catch {}
    return defaults;
  }
  try {
    return normalizeAiSettings(JSON.parse(fs.readFileSync(AI_SETTINGS_PATH, 'utf-8')));
  } catch {
    return defaultAiSettings();
  }
}

export function writeAiSettings({ provider, model, effort, cliPath, allowShell, transferAck } = {}) {
  const cur = readAiSettings();
  const nextProvider = provider !== undefined ? normalizeProvider(provider) : cur.provider;
  const profiles = { ...cur.profiles };
  const prevProfile = profiles[nextProvider] || { model: '', effort: getProviderMeta(nextProvider).defaultEffort, cliPath: '' };
  if (model !== undefined || effort !== undefined || cliPath !== undefined) {
    profiles[nextProvider] = {
      model: model !== undefined ? String(model ?? '').trim() : prevProfile.model,
      effort: effort !== undefined ? sanitizeEffort(nextProvider, effort, { allowEmpty: true }) : prevProfile.effort,
      cliPath: cliPath !== undefined ? String(cliPath ?? '').trim() : prevProfile.cliPath,
    };
  }
  const next = {
    provider: nextProvider,
    profiles,
    allowShell: typeof allowShell === 'boolean' ? allowShell : cur.allowShell,
    transferAck: { ...cur.transferAck, ...(transferAck || {}) },
  };
  fs.writeFileSync(AI_SETTINGS_PATH, JSON.stringify(next, null, 2), 'utf-8');
  return next;
}
