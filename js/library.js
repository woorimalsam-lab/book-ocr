/**
 * Local book-quote library & session draft recovery stored in browser localStorage.
 * Supports page numbers, personal reading notes, BOM-safe JSON backup/restore with deduplication,
 * and full Markdown export.
 */

const LIBRARY_KEY = 'bookscan_saved_library_v1';
const DRAFT_KEY = 'bookscan_draft_v1';
const MAX_ENTRIES = 200;

function makeContentFingerprint(entry) {
  return [
    (entry.title || '').trim(),
    (entry.pageRef || '').trim(),
    (entry.text || '').trim(),
  ].join('\u0001');
}

export function loadLibrary() {
  try {
    const raw = localStorage.getItem(LIBRARY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Filter out malformed/empty records defensively
    return parsed.filter((item) => item && typeof item.text === 'string' && item.text.trim().length > 0);
  } catch {
    return [];
  }
}

function persistLibrary(entries) {
  try {
    localStorage.setItem(LIBRARY_KEY, JSON.stringify(entries.slice(0, MAX_ENTRIES)));
  } catch (err) {
    if (err && (err.name === 'QuotaExceededError' || err.code === 22)) {
      throw new Error('브라우저 저장 공간이 부족합니다. 오래된 서재 기록을 삭제하거나 JSON으로 백업해 주세요.');
    }
    throw err;
  }
}

export function saveLibraryEntry({
  id,
  title,
  pageRef = '',
  note = '',
  pageCount = 1,
  text,
}) {
  const cleanText = (text || '').trim();
  if (!cleanText) {
    throw new Error('저장할 추출 텍스트가 없습니다.');
  }

  const entries = loadLibrary();
  const now = new Date().toISOString();
  const entryTitle = (title || '').trim() || `책 발췌 (${now.slice(0, 10)})`;
  const cleanPageRef = (pageRef || '').trim();
  const cleanNote = (note || '').trim();

  // Match by explicit id OR identical (title + pageRef + text) so repeated clicks update instead of duplicating
  const targetFp = makeContentFingerprint({ title: entryTitle, pageRef: cleanPageRef, text: cleanText });
  const existingIdx = entries.findIndex(
    (item) => (id && item.id === id) || makeContentFingerprint(item) === targetFp
  );

  if (existingIdx !== -1) {
    const updated = {
      ...entries[existingIdx],
      title: entryTitle,
      pageRef: cleanPageRef,
      note: cleanNote,
      pageCount,
      text: cleanText,
      updatedAt: now,
    };
    entries.splice(existingIdx, 1);
    entries.unshift(updated);
    persistLibrary(entries);
    return { entry: updated, updatedExisting: true };
  }

  const created = {
    id: `lib-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: entryTitle,
    pageRef: cleanPageRef,
    note: cleanNote,
    pageCount,
    text: cleanText,
    createdAt: now,
    updatedAt: now,
  };
  entries.unshift(created);
  persistLibrary(entries);
  return { entry: created, updatedExisting: false };
}

export function deleteLibraryEntry(id) {
  const entries = loadLibrary().filter((item) => item.id !== id);
  persistLibrary(entries);
  return entries;
}

export function exportLibraryJson() {
  const payload = {
    app: 'bookscan-ocr',
    version: 1,
    exportedAt: new Date().toISOString(),
    entries: loadLibrary(),
  };
  return JSON.stringify(payload, null, 2);
}

export function importLibraryJson(jsonString) {
  // Strip UTF-8 BOM if present (handles backups created by Windows editors or older versions)
  const sanitized = String(jsonString || '').replace(/^\uFEFF/, '').trim();
  const parsed = JSON.parse(sanitized);
  const incoming = Array.isArray(parsed) ? parsed : parsed?.entries;
  if (!Array.isArray(incoming)) {
    throw new Error('올바른 책갈피 OCR 서재 백업 파일(.json)이 아닙니다.');
  }

  const existing = loadLibrary();
  const existingIds = new Set(existing.map((e) => e.id));
  const existingFingerprints = new Set(existing.map(makeContentFingerprint));
  let added = 0;
  let skipped = 0;

  for (const item of incoming) {
    if (!item || typeof item.text !== 'string' || !item.text.trim()) {
      skipped++;
      continue;
    }

    const normalized = {
      title: String(item.title || '책 발췌').trim().slice(0, 120) || '책 발췌',
      pageRef: String(item.pageRef || '').trim().slice(0, 40),
      note: String(item.note || '').trim().slice(0, 1000),
      pageCount: Math.max(1, Number(item.pageCount) || 1),
      text: item.text.trim(),
      createdAt: item.createdAt || new Date().toISOString(),
      updatedAt: item.updatedAt || item.createdAt || new Date().toISOString(),
    };

    const fp = makeContentFingerprint(normalized);
    if ((typeof item.id === 'string' && existingIds.has(item.id)) || existingFingerprints.has(fp)) {
      skipped++;
      continue;
    }

    const id =
      typeof item.id === 'string' && item.id.trim()
        ? item.id.trim()
        : `lib-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    existingIds.add(id);
    existingFingerprints.add(fp);
    existing.push({ id, ...normalized });
    added++;
  }

  existing.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
  persistLibrary(existing);
  return { added, skipped, total: existing.length };
}

export function exportLibraryMarkdown() {
  const entries = loadLibrary();
  if (entries.length === 0) return '';

  const dateStr = new Date().toISOString().slice(0, 10);
  const sections = entries.map((entry) => {
    const header = entry.pageRef ? `## ${entry.title} (${entry.pageRef})` : `## ${entry.title}`;
    const meta = `> 저장일: ${formatEntryDate(entry.updatedAt || entry.createdAt)} · ${entry.pageCount || 1}페이지`;
    const note = entry.note ? `\n\n**독서 메모:** ${entry.note}` : '';
    return `${header}\n\n${meta}\n\n${entry.text}${note}`;
  });

  return `# 내 책갈피 서재 모음\n\n> 내보낸 날짜: ${dateStr} · 총 ${entries.length}건\n\n---\n\n${sections.join('\n\n---\n\n')}\n`;
}

export function saveDraft(draft) {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...draft, savedAt: Date.now() }));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadDraft() {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed.text === 'string' && parsed.text.trim() ? parsed : null;
  } catch {
    return null;
  }
}

export function clearDraft() {
  try {
    localStorage.removeItem(DRAFT_KEY);
  } catch {
    // Ignore
  }
}

export function formatEntryDate(iso) {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${y}.${m}.${day} ${hh}:${mm}`;
  } catch {
    return iso.slice(0, 10);
  }
}
