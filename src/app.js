import { cloneStructure, composition, parseCrystal } from './crystal.js';
import {
  addHydrogensToSelected,
  cloneDanglingDirections,
  deleteSelectedAtoms,
  selectBranch,
} from './simple-editor.js';
import { writeP1Cif } from './cif-writer.js';
import { CrystalViewer } from './viewer.js';

const MAX_FILE_SIZE = 8 * 1024 * 1024;

const elements = {
  app: document.querySelector('#app'),
  viewer: document.querySelector('#viewer'),
  emptyState: document.querySelector('#empty-state'),
  fileInput: document.querySelector('#file-input'),
  openButton: document.querySelector('#open-button'),
  emptyOpenButton: document.querySelector('#empty-open-button'),
  sampleButton: document.querySelector('#sample-button'),
  emptySampleButton: document.querySelector('#empty-sample-button'),
  undoButton: document.querySelector('#undo-button'),
  resetButton: document.querySelector('#reset-button'),
  downloadButton: document.querySelector('#download-button'),
  deleteButton: document.querySelector('#delete-button'),
  addHydrogenButton: document.querySelector('#add-h-button'),
  clearButton: document.querySelector('#clear-button'),
  selectionCount: document.querySelector('#selection-count'),
  selectionNames: document.querySelector('#selection-names'),
  structureSummary: document.querySelector('#structure-summary'),
  sourceName: document.querySelector('#source-name'),
  message: document.querySelector('#message'),
};

const state = {
  base: null,
  current: null,
  history: [],
  selection: new Set(),
  danglingByAtom: new Map(),
  nextHydrogenNumber: 1,
  lastClickedId: null,
  loadToken: 0,
};

const viewer = new CrystalViewer(elements.viewer, (atomId, event) => {
  if (!state.current) return;
  if (event?.shiftKey && state.lastClickedId) {
    try {
      state.selection = selectBranch(state.current, state.lastClickedId, atomId);
      state.lastClickedId = null;
      setMessage(`Selected a ${state.selection.size}-atom branch.`, 'success');
    } catch (error) {
      state.lastClickedId = null;
      setMessage(error.message ?? String(error), 'error');
    }
  } else {
    if (state.selection.has(atomId)) state.selection.delete(atomId);
    else state.selection.add(atomId);
    state.lastClickedId = atomId;
  }
  render(false);
});

function setBusy(busy, text = '') {
  elements.app.classList.toggle('is-busy', busy);
  if (busy) setMessage(text, 'info');
}

function setMessage(text, kind = 'info') {
  elements.message.textContent = text;
  elements.message.dataset.kind = kind;
}

function pushHistory() {
  state.history.push({
    structure: cloneStructure(state.current),
    danglingByAtom: cloneDanglingDirections(state.danglingByAtom),
    nextHydrogenNumber: state.nextHydrogenNumber,
  });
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
    state.selection = new Set();
    state.lastClickedId = null;
    state.danglingByAtom = new Map();
    state.nextHydrogenNumber = 1;
    elements.emptyState.hidden = true;
    if (parsed.editErrors.length) setMessage(parsed.editErrors.join(' '), 'error');
    else setMessage('Click atoms to select them. Then use Delete or Add H.', 'info');
    render(true);
  } catch (error) {
    if (token === state.loadToken) setMessage(error.message ?? String(error), 'error');
  } finally {
    if (token === state.loadToken) setBusy(false);
  }
}

async function loadFile(file) {
  if (!file) return;
  const token = ++state.loadToken;
  if (file.size > MAX_FILE_SIZE) {
    setMessage('The CIF is larger than the 8 MiB input limit.', 'error');
    setBusy(false);
    return;
  }
  setBusy(true, 'Reading local CIF…');
  try {
    await loadCifText(await file.text(), file.name, token);
  } catch (error) {
    if (token === state.loadToken) {
      setMessage(error.message ?? String(error), 'error');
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
    await loadCifText(await response.text(), 'COD_1505994.cif', token);
  } catch (error) {
    if (token === state.loadToken) {
      setMessage(error.message ?? String(error), 'error');
      setBusy(false);
    }
  }
}

function clearSelection() {
  state.selection.clear();
  state.lastClickedId = null;
  setMessage('Selection cleared.', 'info');
  render(false);
}

function deleteSelection() {
  if (!state.current || !state.selection.size) return;
  try {
    pushHistory();
    const result = deleteSelectedAtoms(state.current, state.selection, state.danglingByAtom);
    state.current = result.structure;
    state.danglingByAtom = result.danglingByAtom;
    state.selection = new Set(result.retainedBoundaryIds);
    state.lastClickedId = null;
    const followUp = result.retainedBoundaryIds.size
      ? ` ${result.retainedBoundaryIds.size} cut-site atom${result.retainedBoundaryIds.size === 1 ? ' is' : 's are'} selected; press Add H if needed.`
      : '';
    setMessage(`Deleted ${result.deletedCount} atom${result.deletedCount === 1 ? '' : 's'}.${followUp}`, 'success');
    render(true);
  } catch (error) {
    state.history.pop();
    setMessage(error.message ?? String(error), 'error');
  }
}

function addHydrogen() {
  if (!state.current || !state.selection.size) return;
  try {
    pushHistory();
    const result = addHydrogensToSelected(
      state.current,
      state.selection,
      state.danglingByAtom,
      state.nextHydrogenNumber,
    );
    state.current = result.structure;
    state.danglingByAtom = result.danglingByAtom;
    state.nextHydrogenNumber = result.nextHydrogenNumber;
    state.selection = new Set();
    state.lastClickedId = null;
    setMessage(`Added ${result.addedCount} hydrogen atom${result.addedCount === 1 ? '' : 's'}.`, 'success');
    render(true);
  } catch (error) {
    state.history.pop();
    setMessage(error.message ?? String(error), 'error');
  }
}

function undo() {
  const previous = state.history.pop();
  if (!previous) return;
  state.current = previous.structure;
  state.danglingByAtom = previous.danglingByAtom;
  state.nextHydrogenNumber = previous.nextHydrogenNumber;
  state.selection = new Set();
  state.lastClickedId = null;
  setMessage('Undid the last edit.', 'info');
  render(true);
}

function reset() {
  if (!state.base) return;
  state.current = cloneStructure(state.base);
  state.history = [];
  state.selection = new Set();
  state.lastClickedId = null;
  state.danglingByAtom = new Map();
  state.nextHydrogenNumber = 1;
  setMessage('Restored the loaded structure.', 'info');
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
    setMessage('Downloaded the current structure as a P1 CIF.', 'success');
  } catch (error) {
    setMessage(error.message ?? String(error), 'error');
  }
}

function renderSelection() {
  const atoms = [...state.selection]
    .map((id) => state.current?.atomMap.get(id))
    .filter(Boolean);
  elements.selectionCount.textContent = `${atoms.length} selected`;
  elements.selectionNames.textContent = atoms.length
    ? atoms.slice(0, 6).map((atom) => atom.label).join(', ') + (atoms.length > 6 ? ` +${atoms.length - 6}` : '')
    : 'Click atoms in the viewer';
}

function render(fitViewer) {
  const loaded = Boolean(state.current);
  const editable = loaded && state.current.editErrors.length === 0;
  elements.sourceName.textContent = loaded ? state.current.sourceName : 'No CIF loaded';
  elements.structureSummary.textContent = loaded
    ? `${composition(state.current)} · ${state.current.atoms.length} atoms · ${state.current.bonds.length} bonds`
    : 'Open a CIF to begin';
  renderSelection();

  elements.deleteButton.disabled = !editable || state.selection.size === 0;
  elements.addHydrogenButton.disabled = !editable || state.selection.size === 0;
  elements.clearButton.disabled = state.selection.size === 0;
  elements.undoButton.disabled = state.history.length === 0;
  elements.resetButton.disabled = !loaded || state.history.length === 0;
  elements.downloadButton.disabled = !editable;

  if (loaded) viewer.render(state.current, state.selection, fitViewer);
}

elements.openButton.addEventListener('click', () => elements.fileInput.click());
elements.emptyOpenButton.addEventListener('click', () => elements.fileInput.click());
elements.fileInput.addEventListener('change', () => {
  loadFile(elements.fileInput.files?.[0]);
  elements.fileInput.value = '';
});
elements.sampleButton.addEventListener('click', loadSample);
elements.emptySampleButton.addEventListener('click', loadSample);
elements.deleteButton.addEventListener('click', deleteSelection);
elements.addHydrogenButton.addEventListener('click', addHydrogen);
elements.clearButton.addEventListener('click', clearSelection);
elements.undoButton.addEventListener('click', undo);
elements.resetButton.addEventListener('click', reset);
elements.downloadButton.addEventListener('click', downloadCif);

window.addEventListener('keydown', (event) => {
  const target = event.target;
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
  if ((event.key === 'Delete' || event.key === 'Backspace') && state.selection.size) {
    event.preventDefault();
    deleteSelection();
  }
  if (event.key === 'Escape' && state.selection.size) clearSelection();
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

render(false);
