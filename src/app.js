import { cloneStructure, composition, parseCrystal } from './crystal.js';
import {
  addHydrogensToSelected,
  cloneDanglingDirections,
  deleteSelectedAtoms,
} from './simple-editor.js';
import { writeP1Cif } from './cif-writer.js';
import { CrystalViewer } from './viewer.js';

const MAX_FILE_SIZE = 8 * 1024 * 1024;
const PAINT_BRUSH_RADIUS_PX = 18;
const POINTER_MOVE_THRESHOLD_PX = 4;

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
  helpButton: document.querySelector('#help-button'),
  helpPopover: document.querySelector('#help-popover'),
  selectionCoach: document.querySelector('#selection-coach'),
  selectionBrush: document.querySelector('#selection-brush'),
};

const state = {
  base: null,
  current: null,
  history: [],
  selection: new Set(),
  danglingByAtom: new Map(),
  nextHydrogenNumber: 1,
  paintMode: null,
  paintLastPoint: null,
  paintStartAtomId: null,
  paintedAtomIds: new Set(),
  pointerDownAtomId: null,
  pointerDownPoint: null,
  pointerMoved: false,
  selectionGestureCount: 0,
  selectionCoachDismissed: false,
  loadToken: 0,
};

const viewer = new CrystalViewer(elements.viewer);
const brushDiameter = PAINT_BRUSH_RADIUS_PX * 2;
elements.selectionBrush.style.width = `${brushDiameter}px`;
elements.selectionBrush.style.height = `${brushDiameter}px`;

function setBusy(busy, text = '') {
  elements.app.classList.toggle('is-busy', busy);
  if (busy) setMessage(text, 'info');
}

function setMessage(text, kind = 'info') {
  elements.message.textContent = text;
  elements.message.dataset.kind = kind;
  elements.message.hidden = !text;
}

function setHelpOpen(open) {
  elements.helpPopover.hidden = !open;
  elements.helpButton.setAttribute('aria-expanded', String(open));
}

function showSelectionCoach() {
  if (state.selectionCoachDismissed) return;
  elements.selectionCoach.classList.remove('is-leaving');
  elements.selectionCoach.hidden = false;
}

function showSelectionBrush(point) {
  const rect = elements.viewer.getBoundingClientRect();
  elements.selectionBrush.style.left = `${point.x - rect.left}px`;
  elements.selectionBrush.style.top = `${point.y - rect.top}px`;
  elements.selectionBrush.hidden = false;
}

function hideSelectionBrush() {
  elements.selectionBrush.hidden = true;
}

function recordSelectionGesture() {
  if (state.selectionCoachDismissed || elements.selectionCoach.hidden) return;
  state.selectionGestureCount += 1;
  if (state.selectionGestureCount < 3) return;
  state.selectionCoachDismissed = true;
  elements.selectionCoach.classList.add('is-leaving');
  window.setTimeout(() => {
    elements.selectionCoach.hidden = true;
    elements.selectionCoach.classList.remove('is-leaving');
  }, 180);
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
    state.danglingByAtom = new Map();
    state.nextHydrogenNumber = 1;
    elements.emptyState.hidden = true;
    showSelectionCoach();
    if (parsed.editErrors.length) setMessage(parsed.editErrors.join(' '), 'error');
    else setMessage('', 'info');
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
  setMessage('Undid the last edit.', 'info');
  render(true);
}

function reset() {
  if (!state.base) return;
  state.current = cloneStructure(state.base);
  state.history = [];
  state.selection = new Set();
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

function updateControls() {
  const loaded = Boolean(state.current);
  const editable = loaded && state.current.editErrors.length === 0;
  elements.deleteButton.disabled = !editable || state.selection.size === 0;
  elements.addHydrogenButton.disabled = !editable || state.selection.size === 0;
  elements.clearButton.disabled = state.selection.size === 0;
  elements.undoButton.disabled = state.history.length === 0;
  elements.resetButton.disabled = !loaded || state.history.length === 0;
  elements.downloadButton.disabled = !editable;
}

function updateSelectionUi() {
  renderSelection();
  updateControls();
  viewer.updateSelection(state.selection);
}

function paintAtom(atomId) {
  if (!state.paintMode || state.paintedAtomIds.has(atomId)) return;
  state.paintedAtomIds.add(atomId);
  state.selection.add(atomId);
  updateSelectionUi();
}

function resetPointerGesture() {
  hideSelectionBrush();
  state.paintMode = null;
  state.paintLastPoint = null;
  state.paintStartAtomId = null;
  state.paintedAtomIds.clear();
  state.pointerDownAtomId = null;
  state.pointerDownPoint = null;
  state.pointerMoved = false;
}

function finishPointerGesture() {
  if (state.paintMode) {
    if (!state.pointerMoved && state.paintStartAtomId) {
      state.selection.delete(state.paintStartAtomId);
      updateSelectionUi();
    }
    recordSelectionGesture();
    resetPointerGesture();
    return;
  }

  const clickedAtomId = !state.pointerMoved ? state.pointerDownAtomId : null;
  resetPointerGesture();
  if (!clickedAtomId) return;
  window.setTimeout(() => {
    if (!state.current?.atomMap.has(clickedAtomId)) return;
    state.selection.add(clickedAtomId);
    recordSelectionGesture();
    updateSelectionUi();
  }, 0);
}

function render(fitViewer) {
  const loaded = Boolean(state.current);
  elements.sourceName.textContent = loaded ? state.current.sourceName : 'No CIF loaded';
  elements.structureSummary.textContent = loaded
    ? `${composition(state.current)} · ${state.current.atoms.length} atoms · ${state.current.bonds.length} bonds`
    : 'Open a CIF to begin';
  renderSelection();
  updateControls();

  if (loaded) {
    elements.viewer.classList.remove('atom-hover');
    viewer.render(state.current, state.selection, fitViewer);
  }
}

elements.viewer.addEventListener('mousemove', (event) => {
  const point = { x: event.clientX, y: event.clientY };
  const atomId = viewer.hitTest(point.x, point.y);
  elements.viewer.classList.toggle('atom-hover', Boolean(atomId));

  if (!state.paintMode || !state.pointerMoved) return;

  showSelectionBrush(point);
  const start = state.paintLastPoint ?? point;
  for (const id of viewer.atomsAlongSegment(start, point, PAINT_BRUSH_RADIUS_PX)) paintAtom(id);
  state.paintLastPoint = point;
});

elements.viewer.addEventListener('mousedown', (event) => {
  if (event.button !== 0 || !state.current) return;
  const point = { x: event.clientX, y: event.clientY };
  const atomId = viewer.hitTest(point.x, point.y);
  state.pointerDownAtomId = atomId;
  state.pointerDownPoint = point;
  state.pointerMoved = false;

  if (!atomId || !state.selection.has(atomId)) return;
  state.paintMode = 'add';
  state.paintStartAtomId = atomId;
  state.paintLastPoint = point;
  state.paintedAtomIds.clear();
  state.paintedAtomIds.add(atomId);
  event.preventDefault();
  event.stopImmediatePropagation();
}, { capture: true });
elements.viewer.addEventListener('mouseleave', () => {
  elements.viewer.classList.remove('atom-hover');
  hideSelectionBrush();
  if (state.paintMode) state.paintLastPoint = null;
});
document.addEventListener('mousemove', (event) => {
  if (!state.pointerDownPoint) return;
  const distance = Math.hypot(
    event.clientX - state.pointerDownPoint.x,
    event.clientY - state.pointerDownPoint.y,
  );
  if (distance > POINTER_MOVE_THRESHOLD_PX) state.pointerMoved = true;
}, { capture: true });
document.addEventListener('mouseup', (event) => {
  if (event.button === 0) finishPointerGesture();
}, { capture: true });
window.addEventListener('blur', resetPointerGesture);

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
elements.helpButton.addEventListener('click', () => {
  setHelpOpen(elements.helpPopover.hidden);
});
document.addEventListener('click', (event) => {
  if (elements.helpPopover.hidden) return;
  if (elements.helpButton.contains(event.target) || elements.helpPopover.contains(event.target)) return;
  setHelpOpen(false);
});

window.addEventListener('keydown', (event) => {
  const target = event.target;
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
  if ((event.key === 'Delete' || event.key === 'Backspace') && state.selection.size) {
    event.preventDefault();
    deleteSelection();
  }
  if (event.key === 'Escape') {
    if (!elements.helpPopover.hidden) setHelpOpen(false);
    else if (state.selection.size) clearSelection();
  }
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
