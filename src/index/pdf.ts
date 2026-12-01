import { inflateSync } from 'node:zlib';

/**
 * Best-effort PDF text extraction without dependencies (docs/INDEXING.md).
 * Handles uncompressed and FlateDecode content streams and the text operators Tj, TJ, ', ".
 * Limitations: no CMap/ToUnicode decoding (CID fonts yield no text), no OCR for scanned pages,
 * no encrypted PDFs, approximate reading order. Returns '' when nothing readable is found.
 */
export function extractPdfText(buf: Buffer, maxChars = 500_000): { text: string; pages: number; streams: number; decoded: number } {
  if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') return { text: '', pages: 0, streams: 0, decoded: 0 };
  const s = buf.toString('latin1');
  if (/\/Encrypt\s/.test(s)) return { text: '', pages: 0, streams: 0, decoded: 0 };
  const pages = (s.match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length;
  const out: string[] = [];
  let streams = 0, decoded = 0, idx = 0, total = 0;
  const re = /stream\r?\n/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s)) && total < maxChars) {
    const start = m.index + m[0].length;
    const end = s.indexOf('endstream', start);
    if (end < 0) break;
    const dictStart = s.lastIndexOf('<<', m.index);
    const dict = dictStart >= 0 ? s.slice(dictStart, m.index) : '';
    re.lastIndex = end + 9;
    streams++;
    if (/\/Subtype\s*\/(Image|Form)|\/FontFile|\/Length[123]\s|\/Type\s*\/(XObject|Font|Metadata|XRef|ObjStm)/.test(dict)) continue;
    let data = buf.subarray(start, end);
    if (/\/FlateDecode/.test(dict)) { try { data = inflateSync(data); } catch { try { data = inflateSync(buf.subarray(start, end - 1)); } catch { continue; } } }
    else if (/\/Filter/.test(dict)) continue; // other filters (DCT, LZW, ASCII85…) not supported
    decoded++;
    const t = textOps(data.toString('latin1'));
    if (t.trim()) { out.push(t); total += t.length; }
    idx++;
  }
  void idx;
  const text = out.join('\n\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, maxChars);
  return { text, pages, streams, decoded };
}

/** Interpret text-showing operators inside BT…ET blocks of a content stream. */
function textOps(cs: string): string {
  let out = '';
  const blocks = cs.match(/BT[\s\S]*?ET/g) ?? [];
  for (const b of blocks) {
    const tokens = b.match(/\((?:\\.|[^\\)])*\)|<[0-9A-Fa-f\s]*>|\[[\s\S]*?\]\s*TJ|-?\d*\.?\d+\s+-?\d*\.?\d+\s+T[dD]|T\*|Tj|'|"/g) ?? [];
    let pending = '';
    for (const tk of tokens) {
      if (tk.startsWith('(')) pending = lit(tk);
      else if (tk.startsWith('<') && !tk.startsWith('<<')) pending = hex(tk);
      else if (tk === 'Tj' || tk === "'" || tk === '"') { if (tk !== 'Tj') out += '\n'; out += pending; pending = ''; }
      else if (tk.endsWith('TJ')) {
        const parts = tk.slice(1, tk.lastIndexOf(']')).match(/\((?:\\.|[^\\)])*\)|<[0-9A-Fa-f\s]*>|-?\d+\.?\d*/g) ?? [];
        for (const p of parts) out += p.startsWith('(') ? lit(p) : p.startsWith('<') ? hex(p) : Number(p) < -200 ? ' ' : '';
      } else if (/T[dD]$/.test(tk)) { const y = Number(tk.trim().split(/\s+/)[1]); out += Math.abs(y) > 0.1 ? '\n' : ' '; }
      else if (tk === 'T*') out += '\n';
    }
    out += '\n';
  }
  return out;
}

function lit(t: string): string {
  return t.slice(1, -1).replace(/\\([nrtbf()\\]|[0-7]{1,3})/g, (_, e) => ({ n: '\n', r: '', t: '\t', b: '', f: '', '(': '(', ')': ')', '\\': '\\' } as Record<string, string>)[e] ?? String.fromCharCode(parseInt(e, 8)));
}
function hex(t: string): string {
  const h = t.slice(1, -1).replace(/\s/g, '');
  let s = '';
  for (let i = 0; i + 1 < h.length; i += 2) s += String.fromCharCode(parseInt(h.slice(i, i + 2), 16));
  // Two-byte (CID) encodings look like control characters; drop them rather than emit garbage.
  return /[\x00-\x08\x0e-\x1f]/.test(s) ? '' : s;
}
