// Geometria del foglio stampato: unica fonte di verità per la stampa e per il riconoscimento.
// Misure in millimetri su A4 orizzontale, origine in alto a sinistra, y verso il basso.

export const PAGE = { w: 297, h: 210 };

// Cornice nera: i suoi 4 angoli (linea mediana) sono i punti di calibrazione.
export const FRAME = { x: 8, y: 49, w: 281, h: 112 };
export const FRAME_LINE = 2.5;

// Quadrato nero in alto a sinistra: dice come è orientato il foglio.
export const MARKER = { x: 14, y: 54, w: 10, h: 10 };
// Punto che deve restare bianco, riferimento di luminosità per il marcatore.
export const WHITE_REF = { x: 42, y: 59 };

const U = 18;                       // passo tra i tasti
const ORIGIN = { x: 13.5, y: 67 };  // origine della griglia dei tasti

// Azioni: { type: 'char', normal, shifted } | { type: 'space' | 'backspace' | 'enter' | 'shift' }
export const KEYS = buildItalian();

export function keyAt(p) {
  return KEYS.find(k => p.x >= k.x && p.x <= k.x + k.w && p.y >= k.y && p.y <= k.y + k.h) || null;
}

function buildItalian() {
  const keys = [];
  const add = (col, row, w, h, label, shiftLabel, action) => keys.push({
    id: keys.length,
    x: ORIGIN.x + col * U, y: ORIGIN.y + row * U, w: w * U, h: h * U,
    label, shiftLabel, action,
  });
  // Fila di tasti carattere larghi 1u; ogni elemento è [normale, con Maiusc].
  const row = (r, start, pairs) => pairs.forEach(([n, s], i) => {
    const letter = n !== s && n.toUpperCase() === s;
    add(start + i, r, 1, 1, letter ? s : n, letter ? null : s, { type: 'char', normal: n, shifted: s });
  });
  const letters = s => [...s].map(c => [c, c.toUpperCase()]);

  row(0, 0, [['\\', '|'], ['1', '!'], ['2', '"'], ['3', '£'], ['4', '$'], ['5', '%'], ['6', '&'],
             ['7', '/'], ['8', '('], ['9', ')'], ['0', '='], ["'", '?'], ['ì', '^']]);
  add(13, 0, 2, 1, '⌫', null, { type: 'backspace' });

  row(1, 1.25, [...letters('qwertyuiop'), ['è', 'é'], ['+', '*']]);
  add(13.5, 1, 1.5, 2, '↵', null, { type: 'enter' });

  row(2, 1.5, [...letters('asdfghjkl'), ['ò', 'ç'], ['à', '°'], ['ù', '§']]);

  add(0, 3, 1.25, 1, '⇧', null, { type: 'shift' });
  row(3, 1.25, [['<', '>'], ...letters('zxcvbnm'), [',', ';'], ['.', ':'], ['-', '_']]);
  add(12.25, 3, 2.75, 1, '⇧', null, { type: 'shift' });

  add(4, 4, 7, 1, '', null, { type: 'space' });
  return keys;
}
