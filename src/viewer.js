export class CrystalViewer {
  constructor(element) {
    if (!window.$3Dmol) throw new Error('3Dmol.js did not load.');
    this.viewer = window.$3Dmol.createViewer(element, {
      backgroundColor: '#0c1118',
      antialias: true,
    });
    this.model = null;
    this.indexById = new Map();
    this.hitAtoms = [];
    this.hasView = false;
  }

  resize() {
    this.viewer.resize();
    this.viewer.render();
  }

  normalizedMouse(clientX, clientY) {
    const rect = this.viewer.getCanvas().getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / rect.width) * 2 - 1,
      y: -((clientY - rect.top) / rect.height) * 2 + 1,
    };
  }

  hitTest(clientX, clientY) {
    if (!this.hitAtoms.length) return null;
    const mouse = this.normalizedMouse(clientX, clientY);
    const intersections = this.viewer.targetedObjects(mouse.x, mouse.y, this.hitAtoms);
    return intersections[0]?.clickable?.domainId ?? null;
  }

  atomsAlongSegment(start, end, brushRadius = 0) {
    const distance = Math.hypot(end.x - start.x, end.y - start.y);
    const steps = Math.max(1, Math.ceil(distance / 4));
    const offsets = [[0, 0]];
    if (brushRadius > 0) {
      const spacing = brushRadius / 2;
      for (let x = -brushRadius; x <= brushRadius; x += spacing) {
        for (let y = -brushRadius; y <= brushRadius; y += spacing) {
          if ((x || y) && x * x + y * y <= brushRadius * brushRadius) offsets.push([x, y]);
        }
      }
    }

    const atomIds = new Set();
    for (let index = 0; index <= steps; index += 1) {
      const ratio = index / steps;
      const x = start.x + (end.x - start.x) * ratio;
      const y = start.y + (end.y - start.y) * ratio;
      for (const [offsetX, offsetY] of offsets) {
        const atomId = this.hitTest(x + offsetX, y + offsetY);
        if (atomId) atomIds.add(atomId);
      }
    }
    return [...atomIds];
  }

  enableHitTesting() {
    if (!this.model) return;
    this.model.setClickable({}, true, () => {});
    this.hitAtoms = this.model.selectedAtoms({});
  }

  keepSphereHitTesting() {
    for (const atom of this.hitAtoms) {
      if (!atom.intersectionShape) continue;
      atom.intersectionShape.cylinder = [];
      atom.intersectionShape.line = [];
      atom.intersectionShape.triangle = [];
    }
  }

  applySelectionStyles(selectedIds) {
    if (!this.model) return;
    this.model.setStyle({}, {
      stick: { radius: 0.14 },
      sphere: { scale: 0.28 },
    });
    const selectedSerials = [...selectedIds]
      .map((id) => this.indexById.get(id))
      .filter((index) => index !== undefined)
      .map((index) => index + 1);
    if (selectedSerials.length) {
      this.model.setStyle({ serial: selectedSerials }, {
        stick: { radius: 0.19, color: '#44c8ff' },
        sphere: { scale: 0.42, color: '#44c8ff' },
      });
    }
  }

  updateSelection(selectedIds) {
    this.applySelectionStyles(selectedIds);
    this.enableHitTesting();
    this.viewer.render();
    this.keepSphereHitTesting();
  }

  render(structure, selectedIds = new Set(), fit = false) {
    const previousView = this.hasView ? this.viewer.getView() : null;
    this.viewer.clear();

    this.indexById = new Map(structure.atoms.map((atom, index) => [atom.id, index]));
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
      const first = this.indexById.get(bond.a);
      const second = this.indexById.get(bond.b);
      if (first === undefined || second === undefined || first === second) continue;
      atomSpecs[first].bonds.push(second);
      atomSpecs[first].bondOrder.push(1);
      atomSpecs[second].bonds.push(first);
      atomSpecs[second].bondOrder.push(1);
    }

    this.model = this.viewer.addModel();
    this.model.addAtoms(atomSpecs);
    this.model.setCrystData(
      structure.cell.a,
      structure.cell.b,
      structure.cell.c,
      structure.cell.alpha,
      structure.cell.beta,
      structure.cell.gamma,
    );
    this.applySelectionStyles(selectedIds);
    this.enableHitTesting();

    this.viewer.addUnitCell(this.model, {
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
    this.keepSphereHitTesting();
  }
}
