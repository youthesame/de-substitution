export class CrystalViewer {
  constructor(element, onAtomClick) {
    if (!window.$3Dmol) throw new Error('3Dmol.js did not load.');
    this.viewer = window.$3Dmol.createViewer(element, {
      backgroundColor: '#0c1118',
      antialias: true,
    });
    this.onAtomClick = onAtomClick;
    this.hasView = false;
  }

  resize() {
    this.viewer.resize();
    this.viewer.render();
  }

  render(structure, selectedIds = new Set(), fit = false) {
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
      bonds: [],
      bondOrder: [],
    }));

    for (const bond of structure.bonds) {
      const first = indexById.get(bond.a);
      const second = indexById.get(bond.b);
      if (first === undefined || second === undefined || first === second) continue;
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
      sphere: { scale: 0.28 },
    });
    model.setClickable({}, true, (atom, _viewer, event) => this.onAtomClick(atom.domainId, event));

    const selectedSerials = [...selectedIds]
      .map((id) => indexById.get(id))
      .filter((index) => index !== undefined)
      .map((index) => index + 1);
    if (selectedSerials.length) {
      model.setStyle({ serial: selectedSerials }, {
        stick: { radius: 0.19, color: '#44c8ff' },
        sphere: { scale: 0.42, color: '#44c8ff' },
      });
    }

    this.viewer.addUnitCell(model, {
      box: { color: '#516175' },
      alabel: 'a',
      blabel: 'b',
      clabel: 'c',
      alabelstyle: { fontColor: '#b9c7d6', backgroundOpacity: 0, fontSize: 12 },
      blabelstyle: { fontColor: '#b9c7d6', backgroundOpacity: 0, fontSize: 12 },
      clabelstyle: { fontColor: '#b9c7d6', backgroundOpacity: 0, fontSize: 12 },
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
