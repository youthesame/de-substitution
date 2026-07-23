export class CrystalViewer {
  constructor(element, onAtomClick) {
    if (!window.$3Dmol) throw new Error('3Dmol.js did not load.');
    this.viewer = window.$3Dmol.createViewer(element, {
      backgroundColor: '#10151d',
      antialias: true,
    });
    this.onAtomClick = onAtomClick;
    this.hasView = false;
  }

  resize() {
    this.viewer.resize();
    this.viewer.render();
  }

  render(structure, preview = null, focusedId = null, fit = false) {
    const previousView = this.hasView ? this.viewer.getView() : null;
    this.viewer.clear();

    const indexById = new Map(structure.atoms.map((atom, index) => [atom.id, index]));
    const atomSpecs = structure.atoms.map((atom, index) => ({
      elem: atom.element,
      x: atom.displayCart[0],
      y: atom.displayCart[1],
      z: atom.displayCart[2],
      serial: index + 1,
      index,
      domainId: atom.id,
      label: atom.label,
      bonds: [],
      bondOrder: [],
    }));

    for (const bond of structure.bonds) {
      const first = indexById.get(bond.a);
      const second = indexById.get(bond.b);
      if (first === undefined || second === undefined) continue;
      atomSpecs[first].bonds.push(second);
      atomSpecs[first].bondOrder.push(1);
      atomSpecs[second].bonds.push(first);
      atomSpecs[second].bondOrder.push(1);
    }

    const model = this.viewer.addModel();
    model.addAtoms(atomSpecs);
    model.setCrystData(
      structure.cell.a,
      structure.cell.b,
      structure.cell.c,
      structure.cell.alpha,
      structure.cell.beta,
      structure.cell.gamma,
    );
    model.setStyle({}, {
      stick: { radius: 0.14 },
      sphere: { scale: 0.27 },
    });
    model.setClickable({}, true, (atom) => this.onAtomClick(atom.domainId));

    if (preview) {
      const removedSerials = [...preview.removedIds]
        .map((id) => indexById.get(id))
        .filter((index) => index !== undefined)
        .map((index) => index + 1);
      const retainedIndex = indexById.get(preview.retainedId);
      if (removedSerials.length) {
        model.setStyle({ serial: removedSerials }, {
          stick: { radius: 0.18, color: '#ef5b5b' },
          sphere: { scale: 0.34, color: '#ef5b5b' },
        });
      }
      if (retainedIndex !== undefined) {
        model.setStyle({ serial: retainedIndex + 1 }, {
          stick: { radius: 0.19, color: '#f4c95d' },
          sphere: { scale: 0.38, color: '#f4c95d' },
        });
        const retained = structure.atoms[retainedIndex];
        this.viewer.addLine({
          start: { x: retained.displayCart[0], y: retained.displayCart[1], z: retained.displayCart[2] },
          end: { x: preview.capAtom.cart[0], y: preview.capAtom.cart[1], z: preview.capAtom.cart[2] },
          color: '#4dd599',
          linewidth: 3,
        });
      }
      this.viewer.addSphere({
        center: {
          x: preview.capAtom.cart[0],
          y: preview.capAtom.cart[1],
          z: preview.capAtom.cart[2],
        },
        radius: 0.32,
        color: '#4dd599',
        alpha: 0.88,
      });
    }

    if (focusedId && indexById.has(focusedId)) {
      const index = indexById.get(focusedId);
      model.setStyle({ serial: index + 1 }, {
        stick: { radius: 0.19, color: '#55b7ff' },
        sphere: { scale: 0.40, color: '#55b7ff' },
      });
      const atom = structure.atoms[index];
      this.viewer.addLabel(`${atom.label} · ${atom.element}`, {
        position: { x: atom.displayCart[0], y: atom.displayCart[1], z: atom.displayCart[2] },
        backgroundColor: '#0c1118',
        backgroundOpacity: 0.82,
        fontColor: '#ffffff',
        fontSize: 13,
        inFront: true,
      });
    }

    this.viewer.addUnitCell(model, {
      box: { color: '#65758b' },
      alabel: 'a',
      blabel: 'b',
      clabel: 'c',
      alabelstyle: { fontColor: '#cbd5e1', backgroundOpacity: 0, fontSize: 12 },
      blabelstyle: { fontColor: '#cbd5e1', backgroundOpacity: 0, fontSize: 12 },
      clabelstyle: { fontColor: '#cbd5e1', backgroundOpacity: 0, fontSize: 12 },
    });

    if (fit || !previousView) {
      this.viewer.zoomTo();
      this.hasView = true;
    } else {
      this.viewer.setView(previousView);
    }
    this.viewer.render();
  }
}
