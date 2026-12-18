/* Encargos UADIIE · lectura y escritura de Excel (.xlsx) en el navegador.
   Sin librerías externas: un .xlsx es un ZIP con XML. Para leer se usa DecompressionStream
   (Edge/Chrome 103+, Firefox 113+, Safari 16.4+). El archivo nunca sale del navegador. */
(function () {
  'use strict';
  const td = new TextDecoder('utf-8');

  /* ---------------- ZIP ---------------- */
  function zipEntries(buf) {
    const u8 = new Uint8Array(buf), dv = new DataView(buf);
    let e = u8.length - 22;
    while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('El archivo no es un Excel .xlsx válido.');
    const n = dv.getUint16(e + 10, true);
    let p = dv.getUint32(e + 16, true);
    const files = {};
    for (let i = 0; i < n; i++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
      const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
      const off = dv.getUint32(p + 42, true);
      files[td.decode(u8.subarray(p + 46, p + 46 + nl))] = { method, csize, off };
      p += 46 + nl + xl + cl;
    }
    return {
      has: name => !!files[name],
      async text(name) {
        const f = files[name];
        if (!f) return null;
        const lnl = dv.getUint16(f.off + 26, true), lxl = dv.getUint16(f.off + 28, true);
        const start = f.off + 30 + lnl + lxl, data = u8.subarray(start, start + f.csize);
        if (f.method === 0) return td.decode(data);
        if (f.method !== 8) throw new Error('Compresión no soportada en el Excel.');
        if (typeof DecompressionStream === 'undefined') throw new Error('Este navegador no puede leer Excel. Usa Edge o Chrome actualizados.');
        const s = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        return await new Response(s).text();
      }
    };
  }

  const xml = s => new DOMParser().parseFromString(s, 'application/xml');
  const tags = (node, name) => [...node.getElementsByTagNameNS('*', name)];
  const colIdx = ref => { let n = 0; for (const ch of ref.replace(/\d+/g, '')) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1; };
  const join = (base, t) => { if (t.startsWith('/')) return t.slice(1); const a = base.split('/'); a.pop(); for (const part of t.split('/')) { if (part === '..') a.pop(); else if (part !== '.') a.push(part); } return a.join('/'); };

  /** Lee un .xlsx y devuelve [{nombre, filas:[[valor,…],…]}]. Números como número; textos como texto. */
  async function leer(buf) {
    const z = zipEntries(buf);
    const wb = xml(await z.text('xl/workbook.xml') || '');
    const rels = xml(await z.text('xl/_rels/workbook.xml.rels') || '<r/>');
    const target = {};
    tags(rels, 'Relationship').forEach(r => target[r.getAttribute('Id')] = join('xl/workbook.xml', r.getAttribute('Target')));
    const fecha1904 = tags(wb, 'workbookPr').some(w => /^(1|true)$/.test(w.getAttribute('date1904') || ''));
    const ss = [];
    const sst = await z.text('xl/sharedStrings.xml');
    if (sst) tags(xml(sst), 'si').forEach(si => ss.push(tags(si, 't').filter(t => t.parentNode.localName !== 'rPh').map(t => t.textContent).join('')));
    const hojas = [];
    for (const sh of tags(wb, 'sheet')) {
      const rid = sh.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') || sh.getAttribute('r:id');
      const path = target[rid];
      if (!path || !z.has(path)) continue;
      const doc = xml(await z.text(path));
      const filas = [];
      tags(doc, 'row').forEach(row => {
        const ri = (+row.getAttribute('r') || filas.length + 1) - 1, fila = [];
        let ci = 0;
        tags(row, 'c').forEach(c => {
          const ref = c.getAttribute('r'); if (ref) ci = colIdx(ref);
          const t = c.getAttribute('t'), v = tags(c, 'v')[0];
          let val = '';
          if (t === 's') val = v ? (ss[+v.textContent] ?? '') : '';
          else if (t === 'inlineStr') val = tags(c, 't').map(x => x.textContent).join('');
          else if (t === 'b') val = v ? v.textContent === '1' : '';
          else if (t === 'str' || t === 'e') val = v ? v.textContent : '';
          else if (v) { const n = +v.textContent; val = isNaN(n) ? v.textContent : n; }
          fila[ci] = val; ci++;
        });
        filas[ri] = fila;
      });
      for (let i = 0; i < filas.length; i++) if (!filas[i]) filas[i] = [];
      hojas.push({ nombre: sh.getAttribute('name') || 'Hoja', filas, fecha1904 });
    }
    return hojas;
  }

  /* ---------------- escritura (ZIP sin compresión) ---------------- */
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = u8 => { let c = 0xFFFFFFFF; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  function zip(files) {
    const te = new TextEncoder(), parts = [], cent = [];
    let off = 0;
    for (const [name, content] of files) {
      const nb = te.encode(name), data = te.encode(content), crc = crc32(data);
      const h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true);
      h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, nb.length, true);
      parts.push(new Uint8Array(h.buffer), nb, data);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
      c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, nb.length, true); c.setUint32(42, off, true);
      cent.push(new Uint8Array(c.buffer), nb);
      off += 30 + nb.length + data.length;
    }
    const csize = cent.reduce((s, x) => s + x.length, 0);
    const e = new DataView(new ArrayBuffer(22));
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, csize, true); e.setUint32(16, off, true);
    return new Blob([...parts, ...cent, new Uint8Array(e.buffer)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }
  const xe = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  const colRef = i => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };

  /** hojas: [{nombre, columnas:[{t:'Encabezado', w:ancho, fecha:bool}], filas:[[…]]}]. Fechas como 'aaaa-mm-dd'. */
  function escribir(hojas) {
    const serial = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) / 864e5 + 25569 : null; };
    const sheetXml = h => {
      const cols = h.columnas.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.w || 14}" customWidth="1"/>`).join('');
      const fila = (vals, r, head) => `<row r="${r}">` + vals.map((v, i) => {
        const ref = colRef(i) + r;
        if (head) return `<c r="${ref}" t="inlineStr" s="2"><is><t>${xe(v)}</t></is></c>`;
        if (v === '' || v == null) return '';
        if (h.columnas[i].fecha) { const s = serial(v); if (s != null) return `<c r="${ref}" s="1"><v>${s}</v></c>`; }
        if (typeof v === 'number') return `<c r="${ref}"><v>${v}</v></c>`;
        return `<c r="${ref}" t="inlineStr" s="3"><is><t xml:space="preserve">${xe(v)}</t></is></c>`;
      }).join('') + '</row>';
      return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols}</cols><sheetData>${fila(h.columnas.map(c => c.t), 1, true)}${h.filas.map((f, i) => fila(f, i + 2)).join('')}</sheetData><autoFilter ref="A1:${colRef(h.columnas.length - 1)}${h.filas.length + 1}"/></worksheet>`;
    };
    const files = [
      ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${hojas.map((h, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
      ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
      ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${hojas.map((h, i) => `<sheet name="${xe(h.nombre.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
      ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${hojas.map((h, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${hojas.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
      ['xl/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf/><xf numFmtId="164" applyNumberFormat="1"/><xf fontId="1" applyFont="1"/><xf applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs></styleSheet>`],
      ...hojas.map((h, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(h)])
    ];
    return zip(files);
  }

  /** Número de serie de Excel → 'aaaa-mm-dd' */
  function serialAFecha(n, fecha1904) {
    if (typeof n !== 'number' || !isFinite(n) || n < 1) return null;
    const ms = (Math.floor(n) + (fecha1904 ? 1462 : 0) - 25569) * 864e5;
    return new Date(ms).toISOString().slice(0, 10);
  }

  window.ExcelUADIIE = { leer, escribir, serialAFecha };
})();
