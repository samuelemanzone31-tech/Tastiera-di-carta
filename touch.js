// Rilevamento delle pressioni dal movimento dei polpastrelli.
//
// Con la fotocamera che guarda il foglio di sbieco, un dito che scende verso la carta sembra
// scivolare sul foglio verso la fotocamera e poi fermarsi di colpo quando tocca. Il punto in cui
// si ferma è il punto di contatto (lì proiezione e posizione reale coincidono).

export const DEFAULT_TUNING = {
  descendSpeed: 80,  // mm/s: oltre questa velocità di discesa il dito sta premendo
  stopSpeed: 40,     // mm/s: sotto questa velocità il dito si è fermato (contatto)
  minTravel: 2,      // mm: discesa minima per accettare una pressione
};

export class TouchDetector {
  constructor() {
    this.tuning = { ...DEFAULT_TUNING };
    this.tracks = new Map();
    // Dati diagnostici mostrati a schermo per tarare le soglie.
    this.stats = { peakDown: 0, peakRel: 0, lastTravel: null, lastResult: '' };
    this.lastTime = 0;
  }

  reset() { this.tracks.clear(); }

  /**
   * samples: [{ id, pos: {x,y} mm, down: {x,y} versore, ref: {x,y} mm (nocche) }]
   * Restituisce { presses: [{x,y}], fingers: [{ id, pos, phase }] }.
   */
  update(time, samples) {
    const t = this.tuning, presses = [], st = this.stats;
    // I picchi di velocità decadono in circa un secondo.
    const decay = this.lastTime ? Math.exp(-(time - this.lastTime)) : 0;
    this.lastTime = time;
    st.peakDown *= decay; st.peakRel *= decay;
    for (const s of samples) {
      let tr = this.tracks.get(s.id);
      if (!tr) {
        tr = { tip: new PointFilter(), ref: new PointFilter(), phase: 'hover', phaseStart: time,
               start: null, lastPress: -10, pos: s.pos, lastSeen: time };
        this.tracks.set(s.id, tr);
      }
      const tip = tr.tip.update(s.pos, time), ref = tr.ref.update(s.ref, time);
      tr.pos = tip.p;
      tr.lastSeen = time;
      const d = s.down;
      const tipDown = tip.v.x * d.x + tip.v.y * d.y;
      const refDown = ref.v.x * d.x + ref.v.y * d.y;
      if (tipDown > st.peakDown) st.peakDown = tipDown;
      if (tipDown - refDown > st.peakRel) st.peakRel = tipDown - refDown;

      if (tr.phase === 'hover') {
        // Il dito scende rapidamente, e più della mano: inizio della pressione.
        if (tipDown > t.descendSpeed && tipDown - refDown > t.descendSpeed * 0.3) {
          tr.phase = 'descending'; tr.phaseStart = time; tr.start = tip.p;
        }
      } else if (tr.phase === 'descending') {
        if (tipDown < t.stopSpeed) {
          const travel = (tip.p.x - tr.start.x) * d.x + (tip.p.y - tr.start.y) * d.y;
          st.lastTravel = travel;
          st.lastResult = travel >= t.minTravel ? 'accettata' : 'troppo corta';
          if (travel >= t.minTravel && time - tr.lastPress > 0.1) {
            // Il tasto si decide dopo un istante, con le posizioni (non filtrate) del dito
            // fermo sulla carta: il filtro è in ritardo e porterebbe sul tasto precedente.
            tr.pending = [s.pos];
            tr.lastPress = time;
            tr.phase = 'down';
          } else {
            tr.phase = 'hover';
          }
          tr.phaseStart = time;
        } else if (time - tr.phaseStart > 0.5) {
          st.lastResult = 'il dito non si è fermato';
          tr.phase = 'hover'; tr.phaseStart = time;
        }
      } else if (tr.phase === 'down') {
        const lifting = tipDown < -t.stopSpeed;
        if (tr.pending) {
          if (!lifting) tr.pending.push(s.pos);
          if (lifting || time - tr.phaseStart >= 0.08) {
            presses.push(median(tr.pending));
            tr.pending = null;
          }
        }
        // Il dito si rialza o è passato abbastanza tempo.
        if (lifting || time - tr.phaseStart > 0.3) {
          tr.phase = 'hover'; tr.phaseStart = time;
        }
      }
    }
    // Dimentica le dita non viste da un po'.
    for (const [id, tr] of this.tracks) {
      if (time - tr.lastSeen > 0.25) {
        if (tr.pending) presses.push(median(tr.pending));
        this.tracks.delete(id);
      }
    }

    const fingers = [...this.tracks].map(([id, tr]) => ({ id, pos: tr.pos, phase: tr.phase }));
    return { presses, fingers };
  }
}

function median(points) {
  const mid = a => { const s = [...a].sort((p, q) => p - q); return s[Math.floor(s.length / 2)]; };
  return { x: mid(points.map(p => p.x)), y: mid(points.map(p => p.y)) };
}

// Filtro "One Euro" su un punto 2D: liscia il tremolio quando il dito è fermo e segue i
// movimenti rapidi con poco ritardo. Restituisce anche la velocità filtrata (unità/s).
export class PointFilter {
  constructor(minCutoff = 1.5, beta = 0.02, dCutoff = 10) {
    Object.assign(this, { minCutoff, beta, dCutoff, last: null, v: { x: 0, y: 0 }, t: 0 });
  }

  update(p, time) {
    if (!this.last || time <= this.t) {
      this.last = p; this.t = time;
      return { p, v: { x: 0, y: 0 } };
    }
    const dt = time - this.t, prev = this.last;
    const aD = alpha(this.dCutoff, dt);
    const raw = { x: (p.x - prev.x) / dt, y: (p.y - prev.y) / dt };
    const vEst = { x: this.v.x + aD * (raw.x - this.v.x), y: this.v.y + aD * (raw.y - this.v.y) };
    const a = alpha(this.minCutoff + this.beta * Math.hypot(vEst.x, vEst.y), dt);
    const f = { x: prev.x + a * (p.x - prev.x), y: prev.y + a * (p.y - prev.y) };
    // Velocità calcolata sulla posizione filtrata, poi lisciata.
    const fv = { x: (f.x - prev.x) / dt, y: (f.y - prev.y) / dt };
    this.v = { x: this.v.x + aD * (fv.x - this.v.x), y: this.v.y + aD * (fv.y - this.v.y) };
    this.last = f; this.t = time;
    return { p: f, v: this.v };
  }
}

function alpha(cutoff, dt) {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
}
