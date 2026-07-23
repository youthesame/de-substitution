import { cloneStructure, composition, parseCrystal } from './crystal.js';
import { applyFragmentRemoval, previewFragmentRemoval } from './fragment-editor.js';
import { writeP1Cif } from './cif-writer.js';
import { CrystalViewer } from './viewer.js';

const MAX_FILE_SIZE = 8 * 1024 * 1024;

const elements = {
  app: document.querySelector('#app'),
  viewer: document.querySelector('#viewer'),
  emptyState: document.querySelector('#empty-state'),
  fileInput: document.querySelector('#file-input'),
  sampleButton: document.querySelector('#sample-button'),
  emptyOpenButton: document.querySelector('#empty-open-button'),
  emptySampleButton: document.querySelector('#empty-sample-button'),
  undoButton: document.querySelector('#undo-button'),
  resetButton: document.querySelector('#reset-button'),
  downloadButton: document.querySelector('#download-button'),
  themeButton: document.querySelector('#theme-button'),
  sourceName: document.querySelector('#source-name'),
  structureStats: document.querySelector('#structure-stats'),
  atomSearch: document.querySelector('#atom-search'),
  atomResults: document.querySelector('#atom-results'),
  focusedAtom: document.querySelector('#focused-atom'),
  neighborList: document.querySelector('#neighbor-list'),
  previewPanel: document.querySelector('#preview-panel'),
  previewSummary: document.querySelector('#preview-summary'),
  previewWarnings: document.querySelector('#preview-warnings'),
  applyButton: document.querySelector('#apply-button'),
  cancelButton: document.querySelector('#cancel-button'),
  messageList: document.querySelector('#message-list'),
  privacyStatus: document.querySelector('#privacy-status'),
};

const state = {
  base: null,
  current: null,
  history: [],
  preview: null,
  focusedId: null,
  transactionNumber: 1,
  loadToken: 0,
};

const viewer = new CrystalViewer(elements.viewer, (atomId) => {
  state.focusedId = atomId;
  state.preview = null;
  render(false);
});

function button(label, className, handler) {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = className;
  element.textContent = label;
  element.addEventListener('click', handler);
  return element;
}

function definitionRow(term, value) {
  const fragment = document.createDocumentFragment();
  const dt = document.createElement('dt');
  dt.textContent = term;
  const dd = document.createElement('dd');
  dd.textContent = value;
  fragment.append(dt, dd);
  return fragment;
}

function setBusy(busy, message = '') {
  elements.app.classList.toggle('is-busy', busy);
  elements.privacyStatus.textContent = busy ? message : 'Files stay in this browser.';
}

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem('theme', theme);
  elements.themeButton.textContent = theme === 'dark' ? 'Light mode' : 'Dark mode';
  if (state.current) viewer.render(state.current, state.preview, state.focusedId, false);
}

function initializeTheme() {
  const saved = localStorage.getItem('theme');
  const preferred = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  setTheme(saved ?? preferred);
}

async function loadCifText(text, sourceName, token) {
  if (token !== state.loadToken) return;
  setBusy(true, 'Reading CIF…');
  await new Promise((resolve) => requestAnimationFrame(resolve));
  try {
    const parsed = parseCrystal(text, sourceName);
    if (token !== state.loadToken) return;
    state.base = cloneStructure(parsed);
    state.current = parsed;
    state.history = [];
    state.preview = null;
    state.focusedId = null;
    state.transactionNumber = 1;
    elements.atomSearch.value = '';
    elements.emptyState.hidden = true;
    render(true);
  } catch (error) {
    if (token === state.loadToken) showFatalError(error);
  } finally {
    if (token === state.loadToken) setBusy(false);
  }
}

async function loadFile(file) {
  if (!file) return;
  const token = ++state.loadToken;
  if (file.size > MAX_FILE_SIZE) {
    showFatalError(new Error('The CIF is larger than the 8 MiB input limit.'));
    setBusy(false);
    return;
  }
  setBusy(true, 'Reading local CIF…');
  try {
    const text = await file.text();
    await loadCifText(text, file.name, token);
  } catch (error) {
    if (token === state.loadToken) {
      showFatalError(error);
      setBusy(false);
    }
  }
}

async function loadSample() {
  const token = ++state.loadToken;
  setBusy(true, 'Loading COD 1505994…');
  try {
    const response = await fetch(new URL('samples/COD_1505994.cif', document.baseURI));
    if (!response.ok) throw new Error(`Could not load the sample CIF (${response.status}).`);
    const text = await response.text();
    await loadCifText(text, 'COD_1505994.cif', token);
  } catch (error) {
    if (token === state.loadToken) {
      showFatalError(error);
      setBusy(false);
    }
  }
}

function showFatalError(error) {
  elements.messageList.replaceChildren();
  const item = document.createElement('li');
  item.className = 'message error';
  item.textContent = error instanceof Error ? error.message : String(error);
  elements.messageList.append(item);
}

function renderStats() {
  elements.structureStats.replaceChildren();
  if (!state.current) return;
  const structure = state.current;
  const list = document.createElement('dl');
  list.className = 'stats-grid';
  list.append(
    definitionRow('Formula', composition(structure)),
    definitionRow('Space group', state.history.length ? 'P 1 (edited)' : structure.spaceGroup),
    definitionRow('Asymmetric sites', String(structure.asymmetricAtomCount)),
    definitionRow('Displayed atoms', String(structure.atoms.length)),
    definitionRow('Bonds', String(structure.bonds.length)),
    definitionRow('Components', String(structure.components.length)),
    definitionRow('Cell a / b / c', `${structure.cell.a.toFixed(3)} / ${structure.cell.b.toFixed(3)} / ${structure.cell.c.toFixed(3)} Å`),
  );
  elements.structureStats.append(list);
}

function renderMessages() {
  elements.messageList.replaceChildren();
  if (!state.current) return;
  const messages = [
    ...state.current.editErrors.map((text) => ({ severity: 'error', text })),
    ...state.current.warnings.map((text) => ({ severity: 'warning', text })),
  ];
  if (!messages.length) messages.push({ severity: 'info', text: 'The structure is ready for branch selection.' });

  for (const message of messages) {
    const item = document.createElement('li');
    item.className = `message ${message.severity}`;
    item.textContent = message.text;
    elements.messageList.append(item);
  }
}

function focusAtom(atomId) {
  state.focusedId = atomId;
  state.preview = null;
  render(false);
}

function renderAtomResults() {
  elements.atomResults.replaceChildren();
  if (!state.current) return;
  const query = elements.atomSearch.value.trim().toLowerCase();
  const matches = state.current.atoms
    .filter((atom) => !atom.generated)
    .filter((atom) => !query
      || atom.label.toLowerCase().includes(query)
      || atom.element.toLowerCase() === query
      || atom.id.toLowerCase().includes(query))
    .slice(0, 80);

  for (const atom of matches) {
    const row = button('', 'atom-result', () => focusAtom(atom.id));
    row.classList.toggle('active', atom.id === state.focusedId);
    const name = document.createElement('strong');
    name.textContent = atom.label;
    const meta = document.createElement('span');
    meta.textContent = `${atom.element} · ${atom.id}`;
    row.append(name, meta);
    elements.atomResults.append(row);
  }

  if (!matches.length) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = 'No matching atoms.';
    elements.atomResults.append(empty);
  }
}

function createPreview(seedId, retainedId, bondId) {
  state.preview = null;
  try {
    state.preview = previewFragmentRemoval(state.current, seedId, retainedId, bondId);
    render(false);
  } catch (error) {
    render(false);
    showFatalError(error);
  }
}

function renderFocusedAtom() {
  elements.focusedAtom.replaceChildren();
  elements.neighborList.replaceChildren();
  if (!state.current || !state.focusedId) {
    elements.focusedAtom.textContent = 'Choose an atom in the viewer or search results.';
    return;
  }

  const atom = state.current.atomMap.get(state.focusedId);
  if (!atom) return;
  const heading = document.createElement('div');
  heading.className = 'focused-heading';
  const title = document.createElement('strong');
  title.textContent = `${atom.label} (${atom.element})`;
  const coordinates = document.createElement('span');
  coordinates.textContent = `frac ${atom.frac.map((value) => value.toFixed(4)).join(', ')}`;
  heading.append(title, coordinates);
  elements.focusedAtom.append(heading);

  const neighbors = state.current.adjacency.get(atom.id) ?? [];
  if (!neighbors.length) {
    const empty = document.createElement('p');
    empty.className = 'muted';
    empty.textContent = 'This atom has no detected bonds.';
    elements.neighborList.append(empty);
    return;
  }

  for (const neighbor of neighbors) {
    const other = state.current.atomMap.get(neighbor.id);
    const row = document.createElement('div');
    row.className = 'neighbor-row';
    const description = document.createElement('div');
    const name = document.createElement('strong');
    name.textContent = `${other.label} (${other.element})`;
    const detail = document.createElement('span');
    detail.textContent = `${neighbor.bond.distance.toFixed(3)} Å · ${neighbor.bond.source}`;
    description.append(name, detail);
    const action = button('Keep this side', 'small-button', () => createPreview(atom.id, other.id, neighbor.bond.id));
    action.title = `Remove the branch containing ${atom.label} and retain ${other.label}`;
    row.append(description, action);
    elements.neighborList.append(row);
  }
}

function renderPreview() {
  elements.previewPanel.hidden = !state.preview;
  elements.previewSummary.replaceChildren();
  elements.previewWarnings.replaceChildren();
  if (!state.preview || !state.current) return;

  const removedAtoms = state.current.atoms.filter((atom) => state.preview.removedIds.has(atom.id));
  const retained = state.current.atomMap.get(state.preview.retainedId);
  const list = document.createElement('dl');
  list.className = 'stats-grid compact';
  list.append(
    definitionRow('Remove', `${removedAtoms.length} atoms (${composition(removedAtoms)})`),
    definitionRow('Retain', `${retained.label} (${retained.element})`),
    definitionRow('Add', `H at ${state.preview.capDistance.toFixed(2)} Å`),
  );
  elements.previewSummary.append(list);

  for (const warning of state.preview.warnings) {
    const item = document.createElement('li');
    item.textContent = warning;
    elements.previewWarnings.append(item);
  }
}

function updateActions() {
  const loaded = Boolean(state.current);
  elements.undoButton.disabled = !state.history.length;
  elements.resetButton.disabled = !loaded || !state.history.length;
  elements.downloadButton.disabled = !loaded || state.current.editErrors.length > 0;
  elements.atomSearch.disabled = !loaded;
}

function render(fitViewer) {
  const loaded = Boolean(state.current);
  elements.sourceName.textContent = loaded ? state.current.sourceName : 'No CIF loaded';
  renderStats();
  renderAtomResults();
  renderFocusedAtom();
  renderPreview();
  renderMessages();
  updateActions();
  if (loaded) viewer.render(state.current, state.preview, state.focusedId, fitViewer);
}

function applyPreview() {
  if (!state.preview) return;
  try {
    state.history.push(cloneStructure(state.current));
    state.current = applyFragmentRemoval(state.current, state.preview, state.transactionNumber);
    state.transactionNumber += 1;
    state.preview = null;
    state.focusedId = null;
    render(true);
  } catch (error) {
    state.history.pop();
    showFatalError(error);
  }
}

function undo() {
  const previous = state.history.pop();
  if (!previous) return;
  state.current = previous;
  state.preview = null;
  state.focusedId = null;
  render(true);
}

function reset() {
  if (!state.base) return;
  state.current = cloneStructure(state.base);
  state.history = [];
  state.preview = null;
  state.focusedId = null;
  state.transactionNumber = 1;
  render(true);
}

function downloadCif() {
  if (!state.current) return;
  try {
    const cifText = writeP1Cif(state.current);
    const blob = new Blob([cifText], { type: 'chemical/x-cif;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    const baseName = state.current.sourceName.replace(/\.cif$/i, '').replace(/[^A-Za-z0-9_-]/g, '_');
    anchor.href = url;
    anchor.download = `${baseName || 'structure'}_P1_edited.cif`;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  } catch (error) {
    showFatalError(error);
  }
}

elements.fileInput.addEventListener('change', () => loadFile(elements.fileInput.files?.[0]));
elements.sampleButton.addEventListener('click', loadSample);
elements.emptyOpenButton.addEventListener('click', () => elements.fileInput.click());
elements.emptySampleButton.addEventListener('click', loadSample);
elements.undoButton.addEventListener('click', undo);
elements.resetButton.addEventListener('click', reset);
elements.downloadButton.addEventListener('click', downloadCif);
elements.applyButton.addEventListener('click', applyPreview);
elements.cancelButton.addEventListener('click', () => {
  state.preview = null;
  render(false);
});
elements.atomSearch.addEventListener('input', renderAtomResults);
elements.themeButton.addEventListener('click', () => {
  setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
});

for (const eventName of ['dragenter', 'dragover']) {
  window.addEventListener(eventName, (event) => {
    event.preventDefault();
    elements.app.classList.add('is-dragging');
  });
}
for (const eventName of ['dragleave', 'drop']) {
  window.addEventListener(eventName, (event) => {
    event.preventDefault();
    elements.app.classList.remove('is-dragging');
  });
}
window.addEventListener('drop', (event) => loadFile(event.dataTransfer?.files?.[0]));
window.addEventListener('resize', () => viewer.resize());

initializeTheme();
render(false);
