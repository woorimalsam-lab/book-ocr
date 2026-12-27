/**
 * Local book-quote library stored in browser localStorage.
 * Lets users archive extracted book passages, search, reopen, and export anytime.
 */

const LIBRARY_KEY = 'bookscan_saved_library_v1';
const MAX_ENTRIES = 100;

export function loadLibrary() {
  try {
    const raw = localStorage.getItem(LIBRARY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function persistLibrary(entries) {
  localStorage.setItem(LIBRARY_KEY, JSON.stringify(entries.slice(0, MAX_ENTRIES)));
}

export function saveLibraryEntry({ id, title, author = '', pageCount = 1, text }) {
  const cleanText = (text || '').trim();
  if (!cleanText) {
    throw new Error('저장할 추출 텍스트가 없습니다.');
  }

  const entries = loadLibrary();
  const now = new Date().toISOString();
  const entryTitle = (title || '').trim() || `책 발췌 (${now.slice(0, 10)})`;

  if (id) {
    const existingIdx = entries.findIndex((item) => item.id === id);
    if (existingIdx !== -1) {
      const updated = {
        ...entries[existingIdx],
        title: entryTitle,
        author: (author || '').trim(),
        pageCount,
        text: cleanText,
        updatedAt: now,
      };
      entries.splice(existingIdx, 1);
      entries.unshift(updated);
      persistLibrary(entries);
      return updated;
    }
  }

  const created = {
    id: `lib-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: entryTitle,
    author: (author || '').trim(),
    pageCount,
    text: cleanText,
    createdAt: now,
    updatedAt: now,
  };
  entries.unshift(created);
  persistLibrary(entries);
  return created;
}

export function deleteLibraryEntry(id) {
  const entries = loadLibrary().filter((item) => item.id !== id);
  persistLibrary(entries);
  return entries;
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
