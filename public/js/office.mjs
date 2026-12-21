/**
 * Word (.docx), Excel (.xlsx) and print-ready HTML (for PDF) from Markdown, with no libraries.
 * One file for both sides: the chat builds files in the browser (works on Vercel too), and the
 * API Code agent builds them on the server (import()). Arabic lines are laid out right to left.
 */
const enc = new TextEncoder();
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const AR = /[\u0600-\u06FF]/;
let CRC; const crc32 = (b) => { if (!CRC) { CRC = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; CRC[n] = c >>> 0; } } let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };

/** ZIP without compression (Office reads it fine). files: [[name, string|Uint8Array]] */
export function zipStore(files) {
  const parts = [], dir = []; let off = 0;
  for (const [n, d] of files) {
    const name = enc.encode(n), data = typeof d === 'string' ? enc.encode(d) : d, crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30)); h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x800, true); h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true);
    parts.push(new Uint8Array(h.buffer), name, data);
    const c = new DataView(new ArrayBuffer(46)); c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x800, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true); c.setUint32(42, off, true);
    dir.push(new Uint8Array(c.buffer), name); off += 30 + name.length + data.length;
  }
  const size = dir.reduce((a, x) => a + x.length, 0); const e = new DataView(new ArrayBuffer(22)); e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, off, true);
  const all = [...parts, ...dir, new Uint8Array(e.buffer)]; const out = new Uint8Array(all.reduce((a, x) => a + x.length, 0)); let p = 0; for (const x of all) { out.set(x, p); p += x.length; } return out;
}

/** Markdown → blocks: heading, para, bullet, number, table, code, rule. */
export function blocks(md) {
  const L = String(md || '').replace(/\r/g, '').split('\n'); const out = [];
  for (let i = 0; i < L.length; i++) {
    const l = L[i]; let m;
    if (/^```/.test(l)) { const code = []; while (++i < L.length && !/^```/.test(L[i])) code.push(L[i]); out.push({ t: 'code', text: code.join('\n') }); continue; }
    if (/^\s*\|.*\|\s*$/.test(l)) { const rows = []; while (i < L.length && /^\s*\|.*\|\s*$/.test(L[i])) { if (!/^\s*\|[\s:|-]+\|\s*$/.test(L[i])) rows.push(L[i].trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())); i++; } i--; out.push({ t: 'table', rows }); continue; }
    if ((m = l.match(/^(#{1,4})\s+(.*)$/))) { out.push({ t: 'heading', level: m[1].length, text: m[2] }); continue; }
    if ((m = l.match(/^\s*[-*+]\s+(.*)$/))) { out.push({ t: 'bullet', text: m[1] }); continue; }
    if ((m = l.match(/^\s*\d+[.)]\s+(.*)$/))) { out.push({ t: 'number', text: m[1] }); continue; }
    if (/^\s*([-*_])\1\1+\s*$/.test(l)) { out.push({ t: 'rule' }); continue; }
    if (!l.trim()) continue;
    const para = [l]; while (i + 1 < L.length && L[i + 1].trim() && !/^(#{1,4}\s|\s*[-*+]\s|\s*\d+[.)]\s|```|\s*\|)/.test(L[i + 1])) para.push(L[++i]); out.push({ t: 'para', text: para.join(' ') });
  }
  return out;
}
const runs = (text) => { const out = []; const re = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g; let last = 0, m; while ((m = re.exec(text))) { if (m.index > last) out.push({ text: text.slice(last, m.index) }); const s = m[0]; out.push(s.startsWith('**') ? { text: s.slice(2, -2), b: 1 } : s.startsWith('`') ? { text: s.slice(1, -1), code: 1 } : { text: s.slice(1, -1), i: 1 }); last = m.index + s.length; } if (last < text.length) out.push({ text: text.slice(last) }); return out; };

// ---------- Word ----------
export function docx(md, { title = '' } = {}) {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const r = (x, extra = '') => { const rtl = AR.test(x.text); return `<w:r><w:rPr>${x.b ? '<w:b/><w:bCs/>' : ''}${x.i ? '<w:i/>' : ''}${x.code ? '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:shd w:val="clear" w:fill="F1EEFF"/>' : ''}${rtl ? '<w:rtl/>' : ''}${extra}</w:rPr><w:t xml:space="preserve">${esc(x.text)}</w:t></w:r>`; };
  const p = (text, style, opt = {}) => { const rtl = AR.test(text); return `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${opt.num ? `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${opt.num}"/></w:numPr>` : ''}${rtl ? '<w:bidi/><w:jc w:val="right"/>' : ''}</w:pPr>${runs(text).map((x) => r(x)).join('')}</w:p>`; };
  let body = title ? p(title, 'Title') : '';
  for (const b of blocks(md)) {
    if (b.t === 'heading') body += p(b.text, 'Heading' + Math.min(3, b.level));
    else if (b.t === 'para') body += p(b.text);
    else if (b.t === 'bullet') body += p(b.text, 'ListParagraph', { num: 1 });
    else if (b.t === 'number') body += p(b.text, 'ListParagraph', { num: 2 });
    else if (b.t === 'rule') body += '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="C4B5FD"/></w:pBdr></w:pPr></w:p>';
    else if (b.t === 'code') body += b.text.split('\n').map((l) => `<w:p><w:pPr><w:pStyle w:val="Code"/></w:pPr>${r({ text: l || ' ' })}</w:p>`).join('');
    else if (b.t === 'table' && b.rows.length) {
      const cols = Math.max(...b.rows.map((x) => x.length)); const rtl = b.rows.some((x) => x.some((c) => AR.test(c)));
      body += `<w:tbl><w:tblPr><w:tblStyle w:val="Grid"/><w:tblW w:w="5000" w:type="pct"/>${rtl ? '<w:bidiVisual/>' : ''}<w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="single" w:sz="4" w:color="C4B5FD"/>`).join('')}</w:tblBorders></w:tblPr><w:tblGrid>${Array(cols).fill(`<w:gridCol w:w="${Math.floor(9700 / cols)}"/>`).join('')}</w:tblGrid>` +
        b.rows.map((row, ri) => `<w:tr>${Array.from({ length: cols }, (_, ci) => `<w:tc><w:tcPr>${ri === 0 ? '<w:shd w:val="clear" w:fill="EDE9FE"/>' : ''}</w:tcPr>${p(ri === 0 ? `**${row[ci] || ''}**` : row[ci] || '')}</w:tc>`).join('')}</w:tr>`).join('') + '</w:tbl><w:p/>';
    }
  }
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Arial"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:pPr><w:spacing w:after="240"/></w:pPr><w:rPr><w:b/><w:bCs/><w:color w:val="4C3FC2"/><w:sz w:val="48"/><w:szCs w:val="48"/></w:rPr></w:style>
${[1, 2, 3].map((n) => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:pPr><w:keepNext/><w:spacing w:before="${360 - n * 60}" w:after="100"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:bCs/><w:color w:val="${['5B48D8', '6D5AE6', '7C6CF2'][n - 1]}"/><w:sz w:val="${[36, 30, 26][n - 1]}"/><w:szCs w:val="${[36, 30, 26][n - 1]}"/></w:rPr></w:style>`).join('')}
<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:pPr><w:ind w:left="720"/></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:pPr><w:spacing w:after="0"/><w:shd w:val="clear" w:fill="F5F3FF"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:sz w:val="19"/></w:rPr></w:style>
<w:style w:type="table" w:styleId="Grid"><w:name w:val="Table Grid"/><w:tblPr><w:tblCellMar><w:top w:w="60" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style></w:styles>`;
  const numbering = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum><w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>`;
  return zipStore([
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>'],
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'],
    ['word/_rels/document.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/></Relationships>'],
    ['word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1200" w:right="1100" w:bottom="1200" w:left="1100" w:header="600" w:footer="600" w:gutter="0"/></w:sectPr></w:body></w:document>`],
    ['word/styles.xml', styles], ['word/numbering.xml', numbering]
  ]);
}

// ---------- Excel ----------
/** Sheets from Markdown tables ("## Name" before a table names its sheet) or from CSV text. */
export function sheetsFrom(text) {
  const bs = blocks(text); const out = []; let name = '';
  for (const b of bs) { if (b.t === 'heading') name = b.text; if (b.t === 'table' && b.rows.length) out.push({ name: name || 'Sheet' + (out.length + 1), rows: b.rows }); }
  if (out.length) return out;
  const rows = String(text || '').replace(/\r/g, '').split('\n').filter((l) => l.trim()).map((l) => { const cells = []; let cur = '', q = false; const sep = l.includes('\t') ? '\t' : l.split(';').length > l.split(',').length ? ';' : ','; for (let i = 0; i < l.length; i++) { const ch = l[i]; if (ch === '"') { if (q && l[i + 1] === '"') { cur += '"'; i++; } else q = !q; } else if (ch === sep && !q) { cells.push(cur); cur = ''; } else cur += ch; } cells.push(cur); return cells.map((c) => c.trim()); });
  return [{ name: 'Sheet1', rows }];
}
export function xlsx(text) {
  const sheets = sheetsFrom(text).map((s, i) => ({ ...s, name: (s.name.replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31) || 'Sheet' + (i + 1)) }));
  const col = (n) => { let s = ''; n++; while (n) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
  const num = /^-?\d+(\.\d+)?$/;
  const sheetXml = (s) => { const w = Math.max(...s.rows.map((r) => r.length)); const widths = Array.from({ length: w }, (_, c) => Math.min(60, Math.max(8, ...s.rows.map((r) => String(r[c] || '').length + 2)))); const rtl = s.rows.some((r) => r.some((c) => AR.test(c)));
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"${rtl ? ' rightToLeft="1"' : ''}><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.map((x, i) => `<col min="${i + 1}" max="${i + 1}" width="${x}" customWidth="1"/>`).join('')}</cols><sheetData>` +
      s.rows.map((r, ri) => `<row r="${ri + 1}">${r.map((c, ci) => { const ref = col(ci) + (ri + 1); const v = String(c).replace(/^\*\*|\*\*$/g, ''); return ri > 0 && num.test(v.replace(/,/g, '')) ? `<c r="${ref}"><v>${v.replace(/,/g, '')}</v></c>` : `<c r="${ref}" t="inlineStr"${ri === 0 ? ' s="1"' : ''}><is><t xml:space="preserve">${esc(v)}</t></is></c>`; }).join('')}</row>`).join('') +
      `</sheetData>${s.rows.length > 1 ? `<autoFilter ref="A1:${col(w - 1)}${s.rows.length}"/>` : ''}</worksheet>`; };
  return zipStore([
    ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
    ['xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FF3B2FA3"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEDE9FE"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/></cellXfs></styleSheet>'],
    ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)])
  ]);
}

// ---------- PDF (as print-ready HTML) ----------
export function printHtml(md, { title = '' } = {}) {
  const inline = (t) => runs(t).map((x) => x.b ? `<b>${esc(x.text)}</b>` : x.i ? `<i>${esc(x.text)}</i>` : x.code ? `<code>${esc(x.text)}</code>` : esc(x.text)).join('');
  let h = '', list = '';
  const close = () => { if (list) { h += `</${list}>`; list = ''; } };
  for (const b of blocks(md)) {
    if (b.t !== 'bullet' && b.t !== 'number') close();
    if (b.t === 'heading') h += `<h${b.level} dir="auto">${inline(b.text)}</h${b.level}>`;
    else if (b.t === 'para') h += `<p dir="auto">${inline(b.text)}</p>`;
    else if (b.t === 'bullet' || b.t === 'number') { const tag = b.t === 'bullet' ? 'ul' : 'ol'; if (list !== tag) { close(); h += `<${tag} dir="auto">`; list = tag; } h += `<li>${inline(b.text)}</li>`; }
    else if (b.t === 'rule') h += '<hr>';
    else if (b.t === 'code') h += `<pre dir="ltr">${esc(b.text)}</pre>`;
    else if (b.t === 'table') h += `<table dir="auto">${b.rows.map((r, i) => `<tr>${r.map((c) => `<${i ? 'td' : 'th'}>${inline(c)}</${i ? 'td' : 'th'}>`).join('')}</tr>`).join('')}</table>`;
  }
  close();
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title || 'MAXMIND')}</title><style>@page{size:A4;margin:18mm 16mm}body{font:11.5pt/1.65 "Segoe UI",Tahoma,"Noto Sans Arabic",Arial,sans-serif;color:#1e1b2e;margin:0}h1{color:#4c3fc2;font-size:22pt;margin:0 0 10pt}h2{color:#5b48d8;font-size:16pt;margin:16pt 0 6pt}h3{color:#6d5ae6;font-size:13pt;margin:12pt 0 4pt}table{border-collapse:collapse;width:100%;margin:8pt 0}th,td{border:1px solid #c4b5fd;padding:5pt 7pt;text-align:start}th{background:#ede9fe}pre{background:#f5f3ff;border:1px solid #ddd6fe;border-radius:6px;padding:8pt;font:9.5pt Consolas,monospace;white-space:pre-wrap}code{background:#f1eeff;padding:0 3px;border-radius:3px;font-family:Consolas,monospace}hr{border:0;border-top:1px solid #c4b5fd}.t{font-size:24pt;color:#4c3fc2;margin-bottom:14pt}</style></head><body>${title ? `<div class="t" dir="auto">${esc(title)}</div>` : ''}${h}</body></html>`;
}
