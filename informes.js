// Generadores del informe mensual. El logo se carga desde icons/logo-pdf.png.
// Generadores del informe mensual (PDF con jsPDF + autotable, Excel con ExcelJS).
const INF = (() => {
  const MESES = ["enero","febrero","marzo","abril","mayo","junio","julio","agosto","septiembre","octubre","noviembre","diciembre"];
  const AZUL = [77,192,232], AZUL_CLARO = [232,246,252], TEXTO = [29,29,27], GRIS = [107,114,128], GRIS_FONDO = [243,244,246], LINEA = [229,231,235];
  const fmt = (n, d = 2) => Number(n).toLocaleString("es-ES", {minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: true});
  const fF = s => { const [y,m,d] = s.split("-"); return `${d}/${m}/${y}`; };
  const r2 = n => Math.round(n * 100) / 100;

  function preparar(inf) {
    const orden = (a, b) => a.fecha.localeCompare(b.fecha) || (a.creado || 0) - (b.creado || 0);
    const ops = inf.gastos.filter(g => g.tipo === "Operativo").sort(orden).map((g, i) => ({...g, ref: "OP-" + String(i+1).padStart(2,"0")}));
    const via = inf.gastos.filter(g => g.tipo === "Viaje").sort(orden).map((g, i) => ({...g, ref: "VI-" + String(i+1).padStart(2,"0")}));
    const porDiv = {}, porDivEq = {}, porCat = {}, porPago = {};
    for (const g of [...ops, ...via]) {
      // Equivalente en euros: el total en EUR que indicó el empleado; si no lo hay (gastos antiguos), la tasa del mes.
      g.eq = g.divisa === inf.base ? r2(g.importe) : g.importeEur > 0 ? r2(g.importeEur) : r2(g.importe * Number(inf.tasas[g.divisa] || 0));
      g.tasa = g.importe ? g.eq / g.importe : 0;
      g.pagoTxt = g.pago === "Tarjeta de crédito" ? "Tarjeta" : "Contado";
      porDiv[g.divisa] = (porDiv[g.divisa] || 0) + g.importe;
      porDivEq[g.divisa] = r2((porDivEq[g.divisa] || 0) + g.eq);
      porPago[g.pagoTxt] = r2((porPago[g.pagoTxt] || 0) + g.eq);
      const k = g.tipo + "|" + g.categoria; porCat[k] = r2((porCat[k] || 0) + g.eq);
    }
    const totOp = r2(ops.reduce((s, g) => s + g.eq, 0)), totVi = r2(via.reduce((s, g) => s + g.eq, 0));
    return {ops, via, porDiv, porDivEq, porCat, porPago, totOp, totVi, total: r2(totOp + totVi)};
  }
  const periodo = inf => `${MESES[inf.mes-1][0].toUpperCase()}${MESES[inf.mes-1].slice(1)} ${inf.anio}`;
  const ultimoDia = inf => new Date(inf.anio, inf.mes, 0).getDate();
  const ticketTxt = g => g.ticket ? "Sí" : g.sinTicket ? "Sin comprob." : "Pendiente";

  // ------------------------------------------------------------------ PDF
  function pdf(inf) {
    const P = preparar(inf), base = inf.base, per = periodo(inf);
    const doc = new jspdf.jsPDF({unit: "mm", format: "a4"});
    doc.setProperties({title: `Nota de gastos ${per}`, author: inf.empleado});
    const L = 18, R = 192, W = R - L;
    const cab = () => {
      doc.addImage(inf.logo, "PNG", L, 10, 26, 26 * inf.logoH / inf.logoW);
      doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(...GRIS);
      doc.text(`${inf.empleado} · Nota de gastos`, R, 19, {align: "right"});
      doc.setTextColor(...AZUL); doc.text(per, R, 23, {align: "right"});
      doc.setDrawColor(...AZUL); doc.setLineWidth(0.45); doc.line(L, 27, R, 27);
    };
    const tabla = (head, body, foot, opts = {}) => {
      doc.autoTable({
        head: [head], body, foot: foot ? [foot] : undefined, startY: opts.y, margin: {left: L, right: L, top: 32},
        theme: "plain", showFoot: "lastPage",
        styles: {font: "helvetica", fontSize: 8, textColor: TEXTO, cellPadding: {top: 1.6, bottom: 1.6, left: 1.5, right: 1.5}, lineColor: LINEA, overflow: "linebreak"},
        headStyles: {fillColor: AZUL_CLARO, fontStyle: "bold"},
        footStyles: {fillColor: GRIS_FONDO, fontStyle: "bold"},
        bodyStyles: {lineWidth: {bottom: 0.15}},
        columnStyles: opts.cols || {},
        didParseCell: d => { if (opts.num && opts.num.includes(d.column.index)) d.cell.styles.halign = "right"; },
        didDrawCell: d => {
          if (d.section === "head" && d.column.index === d.table.columns.length - 1) { doc.setDrawColor(...AZUL); doc.setLineWidth(0.35); doc.line(L, d.cell.y + d.cell.height, R, d.cell.y + d.cell.height); }
          if (d.section === "foot" && d.column.index === d.table.columns.length - 1) { doc.setDrawColor(...TEXTO); doc.setLineWidth(0.35); doc.line(L, d.cell.y, R, d.cell.y); }
        },
        willDrawPage: cab,
      });
      return doc.lastAutoTable.finalY;
    };
    const h2 = (t, y) => { doc.setFont("helvetica", "bold"); doc.setFontSize(10.5); doc.setTextColor(...TEXTO); doc.text(t, L, y); return y + 3; };

    cab();
    let y = 40;
    doc.setFont("helvetica", "bold"); doc.setFontSize(17); doc.setTextColor(...TEXTO); doc.text("Nota de gastos", L, y);
    doc.setFont("helvetica", "normal"); doc.setFontSize(8.5); doc.setTextColor(...GRIS);
    doc.text(`Periodo: 1 al ${ultimoDia(inf)} de ${MESES[inf.mes-1]} de ${inf.anio}`, L, y + 5);
    y += 10;
    // Datos generales
    const datos = [["Empleado", inf.empleado, "Nº de informe", inf.numero], ["Empresa", inf.empresa, "Moneda de reembolso", base],
                   ["Departamento", [inf.departamento, inf.cargo].filter(Boolean).join(" · ") || "—", "Fecha de cierre", inf.cierre ? fF(inf.cierre) : "Mes abierto (borrador)"],
                   ["Documento", inf.documento || "—", "Cuenta de reembolso", inf.iban || "—"]];
    doc.setFillColor(...GRIS_FONDO); doc.rect(L, y, W, 27, "F");
    datos.forEach((f, i) => {
      const yy = y + 5.5 + i * 6.2;
      [[f[0], L + 3, false], [f[1], L + 31, true], [f[2], L + 90, false], [f[3], L + 126, true]].forEach(([t, x, b]) => {
        doc.setFont("helvetica", b ? "bold" : "normal"); doc.setFontSize(b ? 8.5 : 7.5); doc.setTextColor(...(b ? TEXTO : GRIS));
        doc.text(String(t), x, yy, {maxWidth: b ? 56 : 34});
      });
    });
    y += 32;
    // Tarjetas
    const cw = (W - 6) / 3;
    const tarj = [["Gastos operativos", P.totOp, `${P.ops.length} gastos`, false], ["Gastos de viaje", P.totVi, `${P.via.length} gastos`, false],
                  ["Total a reembolsar", r2(P.total - (inf.anticipo || 0)), `Total ${fmt(P.total)} - anticipo ${fmt(inf.anticipo || 0)}`, true]];
    tarj.forEach(([t, v, s, dest], i) => {
      const x = L + i * (cw + 3);
      if (dest) { doc.setFillColor(...AZUL_CLARO); doc.rect(x, y, cw, 20, "F"); }
      doc.setDrawColor(...(dest ? AZUL : LINEA)); doc.setLineWidth(0.25); doc.rect(x, y, cw, 20);
      doc.setFillColor(...AZUL); doc.rect(x, y, 1.1, 20, "F");
      doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); doc.setTextColor(...GRIS); doc.text(t, x + 4, y + 5);
      doc.setFont("helvetica", "bold"); doc.setFontSize(13); doc.setTextColor(...(dest ? AZUL : TEXTO)); doc.text(`${fmt(v)} ${base}`, x + 4, y + 12);
      doc.setFont("helvetica", "normal"); doc.setFontSize(7); doc.setTextColor(...GRIS); doc.text(s, x + 4, y + 17);
    });
    y += 28;
    y = h2("Resumen por categoría", y);
    const cats = Object.keys(P.porCat).sort();
    y = tabla(["Tipo", "Categoría", `Total ${base}`], cats.map(k => { const [t, c] = k.split("|"); return [t, c, fmt(P.porCat[k])]; }),
              ["", "Total", fmt(P.total)], {y, num: [2], cols: {0: {cellWidth: 40}, 2: {cellWidth: 44}}}) + 8;
    y = h2("Resumen por forma de pago", y);
    y = tabla(["Forma de pago", `Total ${base}`], ["Contado", "Tarjeta"].filter(p => P.porPago[p] != null).map(p => [p === "Tarjeta" ? "Tarjeta de crédito" : "Contado", fmt(P.porPago[p])]),
              ["Total", fmt(P.total)], {y, num: [1], cols: {1: {cellWidth: 44}}}) + 8;
    y = h2("Importes por divisa original", y);
    const divs = Object.keys(P.porDiv).sort();
    y = tabla(["Divisa", "Importe original", "Cambio medio", `Equivalente ${base}`],
              divs.map(d => [d, fmt(P.porDiv[d]), d === base ? "—" : fmt(P.porDiv[d] ? P.porDivEq[d] / P.porDiv[d] : 0, 6), fmt(P.porDivEq[d])]),
              null, {y, num: [1, 2, 3]});
    doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); doc.setTextColor(...GRIS);
    doc.text("Los gastos en otras monedas se valoran por su total en euros, calculado con el cambio del día de cada gasto. El cambio medio es el resultado de esos importes.", L, y + 4, {maxWidth: W});

    // Detalle
    doc.addPage(); cab();
    y = h2("Detalle de gastos operativos", 38);
    if (P.ops.length) {
      y = tabla(["Ref.", "Fecha", "Categoría", "Comentarios", "Pago", "Divisa", "Importe", `Equiv. ${base}`, "Ticket"],
                P.ops.map(g => [g.ref, fF(g.fecha), g.categoria, g.comentario || "", g.pagoTxt, g.divisa, fmt(g.importe), fmt(g.eq), ticketTxt(g)]),
                ["", "", "Total operativos", "", "", "", "", fmt(P.totOp), ""],
                {y, num: [6, 7], cols: {0: {cellWidth: 12}, 1: {cellWidth: 18}, 2: {cellWidth: 23}, 4: {cellWidth: 15}, 5: {cellWidth: 12}, 6: {cellWidth: 22}, 7: {cellWidth: 19}, 8: {cellWidth: 20}}}) + 8;
    } else { doc.setFontSize(8); doc.setTextColor(...GRIS); doc.setFont("helvetica", "normal"); doc.text("Sin gastos operativos este mes.", L, y + 4); y += 12; }
    if (y > 250) { doc.addPage(); cab(); y = 38; }
    y = h2("Detalle de gastos de viaje", y);
    if (P.via.length) {
      y = tabla(["Ref.", "Fecha", "País", "Concepto", "Comentarios", "Pago", "Divisa", "Importe", `Equiv. ${base}`, "Ticket"],
                P.via.map(g => [g.ref, fF(g.fecha), g.pais, g.categoria, g.comentario || "", g.pagoTxt, g.divisa, fmt(g.importe), fmt(g.eq), ticketTxt(g)]),
                ["", "", "", "Total viajes", "", "", "", "", fmt(P.totVi), ""],
                {y, num: [7, 8], cols: {0: {cellWidth: 11}, 1: {cellWidth: 17}, 2: {cellWidth: 16}, 3: {cellWidth: 19}, 5: {cellWidth: 14}, 6: {cellWidth: 11}, 7: {cellWidth: 20}, 8: {cellWidth: 18}, 9: {cellWidth: 20}}}) + 8;
    } else { doc.setFontSize(8); doc.setTextColor(...GRIS); doc.setFont("helvetica", "normal"); doc.text("Sin gastos de viaje este mes.", L, y + 4); y += 12; }
    // Firmas
    if (y > 235) { doc.addPage(); cab(); y = 38; }
    doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); doc.setTextColor(...GRIS);
    doc.text("Declaro que los gastos detallados se han realizado en el ejercicio de mi actividad profesional para la empresa y que los comprobantes adjuntos son originales.", L, y + 4, {maxWidth: W});
    y += 28;
    doc.setDrawColor(...TEXTO); doc.setLineWidth(0.2); doc.line(L, y, L + 70, y); doc.line(R - 70, y, R, y);
    doc.setFontSize(8); doc.setTextColor(...TEXTO); doc.text("Firma del empleado", L, y + 4); doc.text("Aprobado por", R - 70, y + 4);
    doc.setTextColor(...GRIS); doc.text(inf.empleado, L, y + 8); doc.text("Nombre y fecha", R - 70, y + 8);

    // Anexo: 4 tickets por página
    const conT = [...P.ops, ...P.via].filter(g => g.img);
    for (let i = 0; i < conT.length; i++) {
      if (i % 4 === 0) { doc.addPage(); cab(); h2(i === 0 ? "Anexo: comprobantes" : "Anexo: comprobantes (cont.)", 38); }
      const g = conT[i], col = i % 2, fila = Math.floor((i % 4) / 2);
      const bx = L + col * (W / 2), by = 44 + fila * 118, bw = W / 2 - 6, bh = 104;
      const k = Math.min(bw / g.w, bh / g.h), iw = g.w * k, ih = g.h * k;
      doc.addImage(g.img, "JPEG", bx + (bw - iw) / 2, by + (bh - ih), iw, ih);
      doc.setFont("helvetica", "bold"); doc.setFontSize(7.5); doc.setTextColor(...TEXTO);
      doc.text(g.ref, bx + bw / 2, by + bh + 5, {align: "center"});
      doc.setFont("helvetica", "normal"); doc.setTextColor(...GRIS);
      doc.text(`${fF(g.fecha)} · ${g.categoria} · ${fmt(g.importe)} ${g.divisa}`, bx + bw / 2, by + bh + 9, {align: "center"});
    }
    // Pies
    const n = doc.getNumberOfPages();
    for (let p = 1; p <= n; p++) {
      doc.setPage(p); doc.setFont("helvetica", "normal"); doc.setFontSize(7); doc.setTextColor(...GRIS);
      doc.text(`Informe ${inf.numero} · generado el ${fF(inf.generado)}`, L, 287);
      doc.text(`Página ${p} de ${n}`, R, 287, {align: "right"});
    }
    return doc.output("arraybuffer");
  }

  // ------------------------------------------------------------------ Excel
  async function excel(inf) {
    const P = preparar(inf), base = inf.base, per = periodo(inf);
    const wb = new ExcelJS.Workbook(); wb.creator = inf.empleado;
    const hex = c => "FF" + c.map(x => x.toString(16).padStart(2, "0")).join("").toUpperCase();
    const logoId = wb.addImage({base64: inf.logo, extension: "png"});
    const fTxt = {name: "Calibri", size: 10, color: {argb: hex(TEXTO)}}, fB = {...fTxt, bold: true}, fG = {name: "Calibri", size: 9, color: {argb: hex(GRIS)}};
    const fill = c => ({type: "pattern", pattern: "solid", fgColor: {argb: hex(c)}});
    const NUM = "#,##0.00", TASA = "0.000000";
    const cab = (ws, titulo) => {
      ws.views = [{showGridLines: false}];
      ws.addImage(logoId, {tl: {col: 0, row: 0}, ext: {width: 110, height: 110 * inf.logoH / inf.logoW}});
      ws.getRow(1).height = 22; ws.getRow(2).height = 22;
      ws.getCell("D1").value = titulo; ws.getCell("D1").font = {name: "Calibri", size: 16, bold: true, color: {argb: hex(TEXTO)}};
      ws.getCell("D2").value = `${inf.empleado} · ${per} · Informe ${inf.numero}`; ws.getCell("D2").font = {name: "Calibri", size: 10, color: {argb: hex(AZUL)}};
    };
    const enc = (ws, r, cols) => cols.forEach((c, i) => { const x = ws.getCell(r, i + 1); x.value = c; x.font = fB; x.fill = fill(AZUL_CLARO); x.border = {bottom: {style: "medium", color: {argb: hex(AZUL)}}}; });
    const fina = {bottom: {style: "thin", color: {argb: hex(LINEA)}}}, tot = {top: {style: "medium", color: {argb: hex(TEXTO)}}};

    const ws = wb.addWorksheet("Resumen");
    cab(ws, "Nota de gastos");
    const datos = [["Empleado", inf.empleado], ["Documento", inf.documento || "—"], ["Empresa", inf.empresa], ["Departamento", inf.departamento || "—"],
                   ["Cargo", inf.cargo || "—"], ["Cuenta de reembolso", inf.iban || "—"], ["Periodo", per],
                   ["Nº de informe", inf.numero], ["Fecha de cierre", inf.cierre ? new Date(inf.cierre + "T12:00:00") : "Mes abierto (borrador)"], ["Moneda de reembolso", base]];
    datos.forEach(([k, v], i) => {
      ws.getCell(5 + i, 1).value = k; ws.getCell(5 + i, 1).font = fG;
      const c = ws.getCell(5 + i, 2); c.value = v; c.font = fB; if (v instanceof Date) { c.numFmt = "dd/mm/yyyy"; c.alignment = {horizontal: "left"}; }
    });
    // Tasas primero (las fórmulas las usan)
    const divs = Object.keys(P.porDiv).sort(); if (!divs.includes(base)) divs.push(base); divs.sort();
    let f = 5 + datos.length + 1;
    const cats = Object.keys(P.porCat).sort();
    const tasasFila = f + cats.length + 6;
    enc(ws, f, ["Tipo", "Categoría", `Total ${base}`]);
    const ini = f + 1;
    cats.forEach((k, i) => {
      const r = ini + i, [t, c] = k.split("|"), hoja = t === "Operativo" ? "Operativos" : "Viajes", [cc, ce] = t === "Operativo" ? ["C", "I"] : ["D", "J"];
      ws.getCell(r, 1).value = t; ws.getCell(r, 2).value = c;
      ws.getCell(r, 3).value = {formula: `SUMIF('${hoja}'!${cc}:${cc},B${r},'${hoja}'!${ce}:${ce})`, result: P.porCat[k]}; ws.getCell(r, 3).numFmt = NUM;
      for (let j = 1; j <= 3; j++) { ws.getCell(r, j).font = fTxt; ws.getCell(r, j).border = fina; }
    });
    let r = ini + cats.length;
    ws.getCell(r, 2).value = "Total gastos";
    ws.getCell(r, 3).value = cats.length ? {formula: `SUM(C${ini}:C${r - 1})`, result: P.total} : 0; ws.getCell(r, 3).numFmt = NUM;
    for (let j = 1; j <= 3; j++) { ws.getCell(r, j).font = fB; ws.getCell(r, j).border = tot; ws.getCell(r, j).fill = fill(GRIS_FONDO); }
    ws.getCell(r + 1, 2).value = "Anticipo recibido"; ws.getCell(r + 1, 2).font = fTxt;
    ws.getCell(r + 1, 3).value = inf.anticipo || 0; ws.getCell(r + 1, 3).numFmt = NUM; ws.getCell(r + 1, 3).font = fTxt;
    const fA = {name: "Calibri", size: 11, bold: true, color: {argb: hex(AZUL)}};
    ws.getCell(r + 2, 2).value = "Total a reembolsar"; ws.getCell(r + 2, 2).font = fA;
    ws.getCell(r + 2, 3).value = {formula: `C${r}-C${r + 1}`, result: r2(P.total - (inf.anticipo || 0))}; ws.getCell(r + 2, 3).numFmt = NUM; ws.getCell(r + 2, 3).font = fA;
    r = tasasFila;
    enc(ws, r, ["Forma de pago", `Total ${base}`]);
    ["Contado", "Tarjeta"].forEach((p, i) => {
      const rr = r + 1 + i, nombre = p === "Tarjeta" ? "Tarjeta de crédito" : "Contado";
      ws.getCell(rr, 1).value = nombre; ws.getCell(rr, 1).font = fTxt;
      ws.getCell(rr, 2).value = {formula: `SUMIF(Operativos!E:E,"${p}",Operativos!I:I)+SUMIF(Viajes!F:F,"${p}",Viajes!J:J)`, result: P.porPago[p] || 0};
      ws.getCell(rr, 2).numFmt = NUM; ws.getCell(rr, 2).font = fTxt;
    });
    r += 4;
    enc(ws, r, ["Divisa", "Importe original", `Equivalente ${base}`]);
    divs.filter(d => P.porDiv[d] != null).forEach((d, i) => {
      const rr = r + 1 + i;
      ws.getCell(rr, 1).value = d; ws.getCell(rr, 1).font = fTxt;
      ws.getCell(rr, 2).value = P.porDiv[d]; ws.getCell(rr, 2).numFmt = NUM; ws.getCell(rr, 2).font = fTxt;
      ws.getCell(rr, 3).value = P.porDivEq[d]; ws.getCell(rr, 3).numFmt = NUM; ws.getCell(rr, 3).font = fTxt;
    });
    [22, 26, 16, 46].forEach((w, i) => ws.getColumn(i + 1).width = w);

    const detalle = (nombre, titulo, gastos, cols, fila, anchos, total) => {
      const w = wb.addWorksheet(nombre); cab(w, titulo); enc(w, 4, cols);
      const n = cols.length, cImp = n - 3, cTasa = n - 2, cEq = n - 1;
      gastos.forEach((g, i) => {
        const rr = 5 + i, vals = fila(g, rr);
        vals.forEach((v, j) => { const c = w.getCell(rr, j + 1); c.value = v; c.font = fTxt; c.border = fina; if (v instanceof Date) c.numFmt = "dd/mm/yyyy"; });
        w.getCell(rr, cImp).numFmt = NUM; w.getCell(rr, cTasa).numFmt = TASA; w.getCell(rr, cEq).numFmt = NUM;
        w.getCell(rr, n - 6).alignment = {wrapText: true, vertical: "top"};
      });
      const fin = 4 + gastos.length, tr = fin + 1, L = c => String.fromCharCode(64 + c);
      w.getCell(tr, 2).value = "Total";
      w.getCell(tr, cEq).value = gastos.length ? {formula: `SUM(${L(cEq)}5:${L(cEq)}${fin})`, result: total} : 0; w.getCell(tr, cEq).numFmt = NUM;
      for (let j = 1; j <= n; j++) { w.getCell(tr, j).font = fB; w.getCell(tr, j).border = tot; w.getCell(tr, j).fill = fill(GRIS_FONDO); }
      anchos.forEach((a, i) => w.getColumn(i + 1).width = a);
      w.views = [{state: "frozen", ySplit: 4, showGridLines: false}];
      if (gastos.length) w.autoFilter = `A4:${L(n)}${fin}`;
    };
    const fecha = s => new Date(s + "T12:00:00");
    detalle("Operativos", "Gastos operativos", P.ops,
      ["Ref.", "Fecha", "Categoría", "Comentarios", "Pago", "Divisa", "Importe", "Tasa", `Equiv. ${base}`, "Ticket"],
      (g, i) => [g.ref, fecha(g.fecha), g.categoria, g.comentario || "", g.pagoTxt, g.divisa, g.importe, g.tasa, g.eq, ticketTxt(g)],
      [9, 12, 18, 36, 10, 8, 14, 11, 14, 13], P.totOp);
    detalle("Viajes", "Gastos de viaje", P.via,
      ["Ref.", "Fecha", "País", "Concepto", "Comentarios", "Pago", "Divisa", "Importe", "Tasa", `Equiv. ${base}`, "Ticket"],
      (g, i) => [g.ref, fecha(g.fecha), g.pais, g.categoria, g.comentario || "", g.pagoTxt, g.divisa, g.importe, g.tasa, g.eq, ticketTxt(g)],
      [9, 12, 14, 15, 36, 10, 8, 14, 11, 14, 13], P.totVi);
    return await wb.xlsx.writeBuffer();
  }
  return {pdf, excel, preparar};
})();
