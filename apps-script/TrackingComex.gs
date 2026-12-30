/**
 * Operaciones Comex · sincronización y mail diario
 *
 * Proyecto de Apps Script independiente (script.google.com > Nuevo proyecto),
 * creado con la cuenta de Valentina, que tiene acceso a las planillas.
 *
 * Qué hace:
 *   - sincronizar(): cada hora lee Seguimiento COMEX ARGREEN (VENTAS,
 *     SEGUIMIENTO OPERATIVO, PAGOS FLETES, COBRANZAS) y PROYECCION CARGAS, y
 *     carga en la base del tracking las operaciones abiertas y los pasos que
 *     ya figuran hechos en las planillas. Nunca pisa lo marcado a mano en la app.
 *   - leerMails(): después de cada sincronización revisa el mail y marca solos
 *     los pasos que se reconocen sin dudas (draft BL enviado, documentos
 *     aprobados, CO y fito originales, BL fechado). Lo dudoso va a "Por confirmar".
 *   - leerCarpetas(): cada hora mira la carpeta de Drive de cada operación
 *     (CV 26-xxx > DOCUS EXPO > Docus Definitivos) y marca los drafts
 *     y los documentos originales que ya están ahí.
 *   - mailDiario(): a las 8 manda a Lourdes y Valentina el resumen de alertas.
 *
 * Instalación: ver README. Propiedades del script necesarias:
 *   SUPABASE_URL, SUPABASE_ANON_KEY, TOKEN_SYNC, APP_URL
 */

const CONFIG = {
  ID_SEGUIMIENTO: '11w6aYtjWvqgjSaFQZOPJOecfmT4JzUvNm2nzxeLj6II',
  ID_PROYECCION: '10nN1M-xV_R4n-uE3fYLg_bQCKGiy4-JoEzWeNTcvs5g',

  // Solo contratos de este año en adelante (prefijo del CV)
  PREFIJOS_CV: ['26-', '27-'],

  // Destinos que no entran: Iguazú, Brasil, Fray Bentos y Argentina.
  // Los terrestres a Chile y Uruguay sí entran, con su propia operatoria (sin BL).
  EXCLUIR_DESTINOS: ['iguaz', 'brasil', 'fray bentos', 'argentina'],
  // Terrestres (igual que op_es_terrestre en Supabase y esTerrestre en la plataforma)
  TERRESTRE: /(chile|santiago|longav|uruguay|montevideo)/i,
  // Argelia: control de carga de Control Union (no ISB) y fumigación de Biofix
  CU: /(argel|alger|bejaia|skikda|annaba)/i,

  MAIL_DESTINATARIOS: ['valentinahastun@argreen.com.ar', 'lourdesfioretti@argreen.com.ar'],
  HORA_MAIL: 8,
  // Mail diario con las alertas: apagado (el equipo mira la página directamente). true para volver a mandarlo.
  MAIL_DIARIO: false,

  VEN: { hoja: 'VENTAS', fila: 2, fecha: 'A', cv: 'B', firmado: 'C', producto: 'D', tn: 'G',
         bolsas: 'J', buyer: 'K', importador: 'O', payment: 'V', destino: 'X' },   // J: TYPE BAGS
  // Títulos de VENTAS (en minúscula y sin acentos): mandan sobre las letras de arriba
  VEN_TITULOS: { fecha: ['fecha'], cv: ['contrato'], firmado: ['firmado'], producto: ['producto'], tn: ['tons', 'tn'],
                 bolsas: ['type bags'], buyer: ['buyer'], importador: ['importer'], payment: ['payment terms', 'payment'],
                 destino: ['destination', 'destino'] },
  SEG: { hoja: 'SEGUIMIENTO OPERATIVO', fila: 2, resp: 'A', cv: 'D', destino: 'E', deposito: 'F', proforma: 'G', consolidado: 'H',
         carga: 'J', cliente: 'W', fechaOfi: 'AB', booking: 'AH', container: 'AI', tipoBl: 'AK',
         etd: 'AO', eta: 'AP' },   // AX ahora es "Fecha de Factura", no el cobro
  FLE: { hoja: 'PAGOS FLETES', fila: 9, cv: 'B', estado: 'M' },
  COB: { hoja: 'COBRANZAS', fila: 3, cv: 'B', anticipo: 'I', estado: 'N', cobro: 'S' },   // S: Fecha de Cobro
  // Solapa ANALISIS: un bloque por operación (col. A combinada con el CV), resultados de ISB en C
  // y las modificaciones en D. Sin las modificaciones no se pueden mandar los drafts.
  ANA: { hoja: 'ANALISIS', fila: 2, cv: 'A', resultado: 'C', modif: 'D' },
  // PROYECCION CARGAS: las columnas se buscan por el título de la fila 4 (las dos
  // solapas no tienen exactamente las mismas columnas).
  PRO: { hojas: { 'Cargas Lu': 'lourdes', 'Cargas Vale': 'valentina' }, filaTitulos: 4,
         // Si hay más de un título posible, se toma el primero que tenga dato.
         titulos: { cv: ['cv'], producto: ['mercaderia'], tn: ['tn'], cliente: ['cliente'], destino: ['destino'],
                    booking: ['¿booking?'], etiqueta: ['etiqueta aprobada'], nBooking: ['n° booking'], etd: ['etd'],
                    corte: ['corte documental'], carga: ['fecha carga', 'fecha de carga'],
                    consolidado: ['fecha de consolidado', 'fecha consolidado'],
                    lugar: ['donde se carga'], deposito: ['deposito'] } },
};

// ============================================================
// MENÚ E INSTALACIÓN
// ============================================================
function instalar() {
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('sincronizar').timeBased().everyMinutes(15).create();
  ScriptApp.newTrigger('leerCarpetas').timeBased().everyHours(1).create();
  if (CONFIG.MAIL_DIARIO) ScriptApp.newTrigger('mailDiario').timeBased().everyDays(1).atHour(CONFIG.HORA_MAIL).create();
  Logger.log('Listo: sincronización cada 15 minutos, carpetas de Drive cada hora' +
    (CONFIG.MAIL_DIARIO ? ' y mail diario a las ' + CONFIG.HORA_MAIL + ' h.' : ' (sin mail diario).'));
}

// ============================================================
// SINCRONIZACIÓN
// ============================================================
function sincronizar() {
  const datos = armarDatos(leerTodo());
  const r = rpc('op_sync', { p_token: prop('TOKEN_SYNC'), p_ops: datos.ops, p_hitos: datos.hitos });
  Logger.log('Operaciones: %s · nuevas: %s · pasos actualizados: %s · cerradas: %s',
    datos.ops.length, r.nuevas, r.hitos, r.cerradas);
  // Después de las planillas, el mail (si falla, la sincronización igual quedó hecha)
  try { leerMails(); } catch (e) { Logger.log('No se pudo leer el mail: ' + e.message); }
  // Compras de la solapa COMPRAS -> stock
  try { sincronizarCompras(); } catch (e) { Logger.log('No se pudieron pasar las compras al stock: ' + e.message); }
  // Clientes, destinos y formas de pago de VENTAS -> simulador de costos de la plataforma
  try { ventasSimulador(); } catch (e) { Logger.log('No se pudo pasar VENTAS al simulador: ' + e.message); }
  return r;
}

// ============================================================
// VENTAS -> SIMULADOR DE COSTOS
// ============================================================
// El simulador autocompleta la cotización con los clientes (forma de pago, destino,
// incoterm y última venta por producto), destinos y formas de pago de VENTAS.
// Es la misma cuenta que hacía el simulador de Google (procesarVentas_).
function ventasSimulador() {
  const filas = SpreadsheetApp.openById(CONFIG.ID_SEGUIMIENTO).getSheetByName('VENTAS').getDataRange().getDisplayValues();
  rpc('sim_ventas_guardar', { p_token: prop('TOKEN_SYNC'), p_datos: procesarVentasSim(filas, Date.now()) });
}
function normKSim(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[.,;]+$/, '').replace(/\s+/g, ' ').trim(); }
function numVSim(s) { const m = String(s || '').replace(/,/g, '').match(/-?\d+(\.\d+)?/); return m ? Number(m[0]) : null; }
function procesarVentasSim(rows, at) {
  const hi = rows.findIndex(r => r.indexOf('Importer') >= 0 && r.indexOf('Contrato') >= 0);
  if (hi < 0) throw new Error('No encontré los encabezados de VENTAS');
  const H = rows[hi], col = n => H.indexOf(n);
  const c = { f: col('Fecha'), cv: col('Contrato'), prod: col('Producto'), imp: col('Importer'), inc: H.lastIndexOf('Incoterm'),
    usd: col('USD') >= 0 ? col('USD') : col('usd'), pago: col('Payment terms'), dest: col('Destination'), size: col('Size') };
  const cli = {}, dst = {}, pag = {};
  const cuenta = (m, v) => { const k = normKSim(v); if (!k) return; m[k] = m[k] || { v: '', n: 0 }; m[k].v = String(v).trim(); m[k].n++; };
  rows.slice(hi + 1).forEach(r => {
    const nom = String(r[c.imp] || '').trim(); if (!nom || !r[c.cv]) return;
    const k = normKSim(nom), e = cli[k] || { nombre: nom, prods: {} };
    e.nombre = nom;
    if (r[c.pago]) e.pago = String(r[c.pago]).trim();
    if (r[c.dest]) e.destino = String(r[c.dest]).trim();
    if (r[c.inc]) e.incoterm = String(r[c.inc]).trim().toUpperCase().replace('CRF', 'CFR');
    const venta = { fecha: r[c.f], cv: r[c.cv], prod: r[c.prod], precio: numVSim(r[c.usd]), inc: e.incoterm || '', size: r[c.size] };
    e.ultima = venta; if (r[c.prod]) e.prods[normKSim(r[c.prod])] = venta;
    cli[k] = e; cuenta(dst, r[c.dest]); cuenta(pag, r[c.pago]);
  });
  const top = m => Object.keys(m).map(k => m[k]).sort((a, b) => b.n - a.n).map(x => x.v);
  return { at: at, clientes: Object.keys(cli).map(k => cli[k]).sort((a, b) => a.nombre.localeCompare(b.nombre)), destinos: top(dst), pagos: top(pag) };
}

// ============================================================
// COMPRAS -> STOCK
// ============================================================
// Cada compra de Seguimiento COMEX > COMPRAS entra al stock una sola vez
// (stock_compras() en la base decide si es nueva, si cambió el CV o las tn,
// o si su CV ya cargó). Una celda de CV puede repartir la compra:
// "48 TN 26-128 / 192 tn 26-134".
function sincronizarCompras() {
  const datos = SpreadsheetApp.openById(CONFIG.ID_SEGUIMIENTO).getSheetByName('COMPRAS').getDataRange().getValues();
  const items = armarCompras(datos.slice(1), columnasCompras(datos[0]));
  const r = rpc('stock_compras', { p_token: prop('TOKEN_SYNC'), p_items: items });
  Logger.log('Compras al stock: %s filas · nuevas: %s · actualizadas: %s · salteadas: %s%s',
    items.length, r.nuevas, r.actualizadas, r.salteadas, r.primera_vez ? ' (primera vez: solo se registraron)' : '');
  return r;
}

// Columnas de COMPRAS por su título (así se pueden agregar o mover columnas).
// "Planta" es opcional: de qué planta se saca la compra.
function columnasCompras(cab) {
  const t = cab.map(h => sinAcentos(String(h)).trim().toLowerCase());
  const col = (re, def) => { const i = t.findIndex(h => re.test(h)); return i >= 0 ? i : def; };
  return {
    fecha: col(/^fecha$/, 0), cv: col(/^cv$/, 1), productor: col(/^productor$/, 2),
    producto: col(/^producto$/, 4), estado: col(/^estado$/, 6), tn: col(/^tn$/, 7), planta: col(/^planta$/, -1),
  };
}

function armarCompras(filas, c) {
  c = c || { fecha: 0, cv: 1, productor: 2, producto: 4, estado: 6, tn: 7, planta: -1 };
  const vistos = {};
  const items = [];
  filas.forEach(f => {
    const producto = txt(f[c.producto]).trim();
    const s = String(f[c.tn] || '').trim();
    const tn = typeof f[c.tn] === 'number' ? f[c.tn] : Number(s.indexOf(',') >= 0 ? s.replace(/\./g, '').replace(',', '.') : s);
    if (!producto || !(tn > 0)) return;
    const fecha = esFecha(f[c.fecha]) ? iso(f[c.fecha]) : fechaCelda(f[c.fecha]);
    // Clave estable: fecha + producto + orden entre las compras de ese día y producto
    const base = (fecha || 'sin-fecha') + '|' + sinAcentos(producto).toLowerCase();
    vistos[base] = (vistos[base] || 0) + 1;
    const clave = base + '|' + vistos[base];
    const textoCv = txt(f[c.cv]);
    const partes = [];
    const re = /(\d+(?:[.,]\d+)?)\s*tn\s*(?:cv\s*)?(\d{2})\s*-\s*(\d{3})(?:\s*([A-Z])(?![A-Za-z]))?/gi;
    let m;
    while ((m = re.exec(textoCv))) partes.push({ tn: Number(m[1].replace(',', '.')), cv: 'CV ' + m[2] + '-' + m[3] + (m[4] ? ' ' + m[4].toUpperCase() : '') });
    if (!partes.length) {
      const u = textoCv.match(/(\d{2})\s*-\s*(\d{3})(?:\s*([A-Z])(?![A-Za-z]))?/i);
      partes.push({ tn, cv: u ? 'CV ' + u[1] + '-' + u[2] + (u[3] ? ' ' + u[3].toUpperCase() : '') : null });
    }
    partes.forEach((p, i) => items.push({
      clave: clave + '|' + (i + 1), fecha, productor: txt(f[c.productor]).trim(), producto,
      // Planta: solo si tiene letras (un CUIT o un número cargado en esa columna no es una planta)
      planta: c.planta >= 0 && /[a-z]/i.test(txt(f[c.planta])) ? txt(f[c.planta]).trim() : '',
      estado: txt(f[c.estado]).trim().toLowerCase(), tn: p.tn, cv: p.cv,
    }));
  });
  return items;
}

function leerTodo() {
  const seg = SpreadsheetApp.openById(CONFIG.ID_SEGUIMIENTO);
  const pro = SpreadsheetApp.openById(CONFIG.ID_PROYECCION);
  const leer = (ss, hoja, fila) => {
    const sh = ss.getSheetByName(hoja);
    if (!sh) throw new Error('No encuentro la solapa "' + hoja + '"');
    const ult = sh.getLastRow();
    return ult >= fila ? sh.getRange(fila, 1, ult - fila + 1, sh.getLastColumn()).getValues() : [];
  };
  const proyeccion = {};
  // La fila de títulos se busca sola (la que tiene "CV" en alguna celda), porque
  // las solapas no siempre la tienen en la misma fila.
  Object.keys(CONFIG.PRO.hojas).forEach(h => {
    const filas = leer(pro, h, 1);
    const iTit = filas.slice(0, 15).findIndex(f => f.some(x => sinAcentos(txt(x)).toLowerCase() === 'cv'));
    proyeccion[h] = iTit >= 0 ? filas.slice(iTit) : filas.slice(CONFIG.PRO.filaTitulos - 1);
  });
  // VENTAS: las columnas se buscan por el título (si alguien agrega o mueve una columna,
  // no se rompe). Si un título no aparece, queda la letra de CONFIG.VEN.
  const ventasCols = {};
  (() => {
    const sh = seg.getSheetByName(CONFIG.VEN.hoja);
    const tit = sh.getRange(Math.max(1, CONFIG.VEN.fila - 1), 1, 1, sh.getLastColumn()).getDisplayValues()[0]
      .map(x => sinAcentos(txt(x)).toLowerCase());
    Object.keys(CONFIG.VEN_TITULOS).forEach(k => {
      const i = tit.findIndex(x => CONFIG.VEN_TITULOS[k].indexOf(x) >= 0);
      if (i >= 0) ventasCols[k] = i;
    });
  })();
  return {
    ventasCols,
    ventas: leer(seg, CONFIG.VEN.hoja, CONFIG.VEN.fila),
    seguimiento: leer(seg, CONFIG.SEG.hoja, CONFIG.SEG.fila),
    fletes: leer(seg, CONFIG.FLE.hoja, CONFIG.FLE.fila),
    cobranzas: leer(seg, CONFIG.COB.hoja, CONFIG.COB.fila),
    analisis: (() => { try { return leer(seg, CONFIG.ANA.hoja, CONFIG.ANA.fila); } catch (e) { Logger.log(e.message); return []; } })(),
    proyeccion,
    hoy: new Date(),
  };
}

// Arma operaciones y pasos a partir de las filas leídas (sin tocar Google:
// así se puede probar con las planillas exportadas).
function armarDatos(t) {
  const V = CONFIG.VEN, S = CONFIG.SEG, F = CONFIG.FLE, C = CONFIG.COB, P = CONFIG.PRO;
  // Columna de VENTAS: por título si se encontró, si no por la letra de CONFIG
  const vc = k => (t.ventasCols && t.ventasCols[k] >= 0) ? t.ventasCols[k] : col(V[k]);
  const hoy = sinHora(t.hoy);
  const ops = {};
  const hitos = [];
  const op = k => ops[k] || (ops[k] = { clave: k, cv: k.slice(0, 6), lote: k.slice(6) || '' });
  const hito = (clave, paso, fecha, fuente, detalle) => {
    if (fecha instanceof Date && sinHora(fecha) > hoy) return;   // una fecha futura no es un paso hecho
    hitos.push({ clave, paso, fecha: fecha instanceof Date ? iso(fecha) : null, fuente, detalle: detalle || null });
  };

  // --- COBRANZAS: qué está cobrado
  const cobrado = {};
  const enCobranzas = {};
  const anticipo = {};
  const fechaCobro = {};
  t.cobranzas.forEach(f => {
    const k = norm(f[col(C.cv)]);
    if (!k) return;
    enCobranzas[k] = true;
    // Columna I: anticipo cobrado (monto en USD)
    const a = f[col(C.anticipo)];
    const monto = typeof a === 'number' ? a : Number(String(a || '').replace(/[^\d.-]/g, ''));
    if (monto > 0) anticipo[k] = monto;
    if (/^cobrad/i.test(String(f[col(C.estado)]).trim())) cobrado[k] = true;
    // La cobranza se da por hecha solo con el estado COBRADO (col. N); la fecha, si está, de la col. S
    if (cobrado[k]) fechaCobro[k] = esFecha(f[col(C.cobro)]) ? f[col(C.cobro)] : null;
  });

  // --- VENTAS: datos del contrato (puede tener varias líneas por CV)
  const ventas = {};
  t.ventas.forEach(f => {
    const k = norm(f[vc('cv')]);
    if (!k) return;
    const v = ventas[k] || (ventas[k] = { productos: [], tn: 0 });
    if (!v.fecha && esFecha(f[vc('fecha')])) v.fecha = f[vc('fecha')];
    if (esSi(f[vc('firmado')])) v.firmado = true;
    const p = txt(f[vc('producto')]);
    if (p && v.productos.indexOf(p) < 0) v.productos.push(p);
    if (typeof f[vc('tn')] === 'number') v.tn += f[vc('tn')];
    v.buyer = v.buyer || txt(f[vc('buyer')]);
    v.importador = v.importador || txt(f[vc('importador')]);
    v.payment = v.payment || txt(f[vc('payment')]);
    v.destino = v.destino || txt(f[vc('destino')]);
    v.bolsas = v.bolsas || txt(f[vc('bolsas')]);
  });

  // --- SEGUIMIENTO OPERATIVO (una operación ocupa varias filas: los datos van en la primera)
  // Las filas siguientes sin CV son de la misma operación (un contenedor por fila).
  const seg = {};
  const contenedores = {};
  let actual = null;
  t.seguimiento.forEach(f => {
    const crudo = txt(f[col(S.cv)]);
    if (crudo) {
      actual = norm(crudo) || null;
      if (actual && !seg[actual]) seg[actual] = f;
    }
    const c = txt(f[col(S.container)]).toUpperCase();
    if (actual && c) {
      const lista = contenedores[actual] || (contenedores[actual] = []);
      c.split(/[\s,;/]+/).filter(x => x.length >= 6).forEach(x => { if (lista.indexOf(x) < 0) lista.push(x); });
    }
  });

  // --- PROYECCION CARGAS
  const pro = {};
  Object.keys(t.proyeccion).forEach(h => {
    const filas = t.proyeccion[h];
    if (!filas.length) return;
    const titulos = filas[0].map(x => sinAcentos(txt(x)).toLowerCase());
    const pos = {};
    Object.keys(P.titulos).forEach(c => {
      pos[c] = P.titulos[c].map(n => titulos.indexOf(sinAcentos(n).toLowerCase())).filter(i => i >= 0);
    });
    filas.slice(1).forEach(f => {
      const val = c => {
        for (const i of pos[c]) if (f[i] !== '' && f[i] !== null && f[i] !== undefined) return f[i];
        return '';
      };
      const k = norm(val('cv'));
      if (k && !pro[k]) pro[k] = { val, resp: P.hojas[h] };
    });
  });

  // --- Universo: contratos del año no cobrados, o en proyección
  const claves = {};
  Object.keys(enCobranzas).forEach(k => { if (!cobrado[k]) claves[k] = true; });
  Object.keys(pro).forEach(k => { if (!cobrado[k]) claves[k] = true; });

  Object.keys(claves).forEach(k => {
    if (!CONFIG.PREFIJOS_CV.some(p => k.indexOf(p) === 0)) return;
    const v = ventas[k] || ventas[k.slice(0, 6)] || null;
    const s = seg[k] || null;
    const pr = pro[k] ? pro[k].val : null;
    const destino = txt(s && s[col(S.destino)]) || txt(v && v.destino) || txt(pr && pr('destino'));
    if (excluir(destino) || excluir(v && v.destino)) return;

    const o = op(k);
    o.destino = txt(v && v.destino) || destino;
    o.cliente = txt(v && v.importador) || txt(s && s[col(S.cliente)]) || txt(pr && pr('cliente'));
    o.broker = txt(v && v.buyer);
    o.silver = /silver/i.test(o.broker || '');
    o.producto = (v && v.productos.join(', ')) || txt(pr && pr('producto'));
    o.tn = (v && v.tn) || num(pr && pr('tn'));
    o.payment_terms = txt(v && v.payment);
    o.tipo_bolsas = txt(v && v.bolsas) || null;   // VENTAS col. J: lisa o con marca Argreen
    o.fecha_contrato = isoOrNull(v && v.fecha);
    // Columna A de SEGUIMIENTO OPERATIVO: L = Lourdes, V = Valentina (manda sobre todo lo demás)
    const r = sinAcentos(txt(s && s[col(S.resp)])).toUpperCase().charAt(0);
    o.resp_planilla = r === 'L' || r === 'V';
    o.responsable = r === 'L' ? 'lourdes' : r === 'V' ? 'valentina' : (pro[k] ? pro[k].resp : null);
    o.tipo_bl = txt(s && s[col(S.tipoBl)]);
    o.booking = txt(pr && pr('nBooking')) || txt(s && s[col(S.booking)]);
    o.contenedores = (contenedores[k] || []).join(', ');
    o.fecha_carga_planta = fechaCelda(pr && pr('carga'));
    o.fecha_consolidado = fechaCelda(pr && pr('consolidado'));
    o.corte_documental = fechaCelda(pr && pr('corte'));
    o.lugar_carga = txt(pr && pr('lugar'));
    o.deposito = txt(pr && pr('deposito')) || txt(s && s[col(S.deposito)]);
    o.etd = isoOrNull(pr && pr('etd')) || isoOrNull(s && s[col(S.etd)]);
    o.eta = isoOrNull(s && s[col(S.eta)]);

    // Pasos que ya figuran hechos en las planillas
    if (v && v.firmado) hito(k, 'firma', v.fecha || null, 'ventas');
    if (pr && esSi(pr('etiqueta'))) hito(k, 'etiqueta', null, 'proyeccion');
    if ((pr && (esSi(pr('booking')) || txt(pr('nBooking')))) || (s && txt(s[col(S.booking)])))
      hito(k, 'booking', null, pr ? 'proyeccion' : 'seguimiento', o.booking);
    if (s && esFecha(s[col(S.carga)])) hito(k, 'camiones', s[col(S.carga)], 'seguimiento');
    if (o.contenedores) hito(k, 'retiro', null, 'seguimiento', o.contenedores);
    if (s && esFecha(s[col(S.consolidado)])) hito(k, 'consolidado', s[col(S.consolidado)], 'seguimiento');
    // La proforma NO se toma de la planilla (col. G): el número puede estar cargado
    // sin que se haya mandado. Se marca solo con el mail a Reymar / All Bridges.
    // Columna AB: fecha de oficialización del PE (permiso de embarque)
    if (s && esFecha(s[col(S.fechaOfi)])) hito(k, 'pe', s[col(S.fechaOfi)], 'seguimiento', 'PE oficializado');
    // Cobranza: estado COBRADO en COBRANZAS (col. N). Si no sigue en Proyección, la operación además se cierra.
    const ck = k in fechaCobro ? k : (k.slice(0, 6) in fechaCobro ? k.slice(0, 6) : null);
    if (ck) hito(k, 'cobranza', fechaCobro[ck], 'cobranzas', 'COBRADO en COBRANZAS');
    const ant = anticipo[k] || anticipo[k.slice(0, 6)];
    if (ant) hito(k, 'anticipo', null, 'cobranzas', 'Anticipo en COBRANZAS: ' + ant.toLocaleString('en-US') + ' USD');
  });

  // --- PAGOS FLETES: flete pagado
  t.fletes.forEach(f => {
    const k = norm(f[col(F.cv)]);
    if (k && ops[k] && /pagad/i.test(String(f[col(F.estado)]))) hito(k, 'flete', null, 'pagos_fletes');
  });

  // --- ANALISIS: análisis de ISB cargado y si ya tiene las modificaciones (col. D)
  const A = CONFIG.ANA;
  const bloques = {};
  let bloqueActual = null;
  (t.analisis || []).forEach(f => {
    const cab = txt(f[col(A.cv)]);
    if (cab) {
      const c = cvDeAsunto(cab);
      bloqueActual = c ? c.cv + c.lote : null;
      if (bloqueActual && !bloques[bloqueActual]) bloques[bloqueActual] = { resultado: false, modif: '' };
    }
    if (!bloqueActual) return;
    if (txt(f[col(A.resultado)])) bloques[bloqueActual].resultado = true;
    const mod = txt(f[col(A.modif)]);
    if (mod && !bloques[bloqueActual].modif) bloques[bloqueActual].modif = mod;
  });
  Object.keys(bloques).forEach(b => {
    // "26-081" sin lote vale para todos los lotes abiertos de ese CV
    const claves = ops[b] ? [b] : Object.keys(ops).filter(k => b.length === 6 && k.slice(0, 6) === b);
    claves.forEach(k => {
      if (bloques[b].resultado) hito(k, 'analisis_isb', null, 'seguimiento', 'Análisis de ISB en la solapa ANALISIS');
      if (bloques[b].modif) hito(k, 'analisis_modif', null, 'seguimiento', 'Modificaciones: ' + bloques[b].modif.slice(0, 80));
    });
  });

  return { ops: Object.keys(ops).map(k => ops[k]), hitos };
}

// ============================================================
// MAIL DIARIO
// ============================================================
function mailDiario() {
  if (!CONFIG.MAIL_DIARIO) return;   // apagado: miran la página directamente
  const token = prop('TOKEN_SYNC');
  const alertas = rpc('op_alertas_token', { p_token: token }).filter(a => a.en_mail);
  let agenda = [];
  try { agenda = rpc('op_agenda_token', { p_token: token, p_dias: 1 }); } catch (e) { Logger.log('Sin agenda: ' + e); }
  const m = armarMailDiario(alertas, agenda, prop('APP_URL') || '', new Date());
  MailApp.sendEmail({ to: CONFIG.MAIL_DESTINATARIOS.join(','), subject: m.asunto, htmlBody: m.html });
}

// Qué hay que hacer con cada alerta, en el orden en que conviene resolverlas.
const TAREAS = [
  { paso: 'draft_isb', titulo: 'Drafts de ISB', icono: '🧾' },
  { paso: 'analisis_modif', titulo: 'Modificaciones del análisis', icono: '🔬' },
  { paso: 'draft_enviado', titulo: 'Mandar drafts al cliente', icono: '📤' },
  { paso: 'draft_modif', titulo: 'Reenviar drafts con los cambios', icono: '✏️' },
  { paso: 'draft_aprobado', titulo: 'Consultar aprobación de drafts', icono: '📄' },
  { paso: 'originales', titulo: 'Reclamar originales', icono: '📦' },
  { paso: 'gmo', titulo: 'Reclamar GMO original', icono: '🧬' },
  { paso: 'scan_enviado', titulo: 'Mandar scan de originales al cliente', icono: '🖨️' },
  { paso: 'factura', titulo: 'Hacer facturas', icono: '🧾' },
  { paso: 'envio_docs', titulo: 'Enviar documentos', icono: '📨' },
  { paso: 'proforma', titulo: 'Enviar proforma', icono: '🧾' },
  { paso: 'ddee_aprobada', titulo: 'Aprobar DDEE', icono: '✅' },
  { paso: 'etiqueta', titulo: 'Aprobar etiquetas', icono: '🏷️' },
  { paso: 'anticipo', titulo: 'Consultar anticipos', icono: '💵' },
  { paso: 'ip', titulo: 'Pedir IP', icono: '📑' },
  { paso: 'retiro', titulo: 'Revisar calidad (sin Apto)', icono: '🧪' },
  { paso: 'flete', titulo: 'Pedir pago de flete', icono: '🚢' },
  { paso: 'cobranza', titulo: 'Seguir cobranzas', icono: '💰' },
];
const AGENDA = {
  carga: { texto: 'Carga en planta', icono: '🚛' },
  consolidado: { texto: 'Consolidado', icono: '📦' },
  corte: { texto: 'Corte documental', icono: '⏰' },
};

function armarMailDiario(alertas, agenda, app, ahora) {
  const tz = 'America/Argentina/Buenos_Aires';
  const f = (d, p) => Utilities.formatDate(d, tz, p);
  const hoyIso = f(ahora, 'yyyy-MM-dd');
  const dias = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  const meses = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const dHoy = new Date(hoyIso + 'T12:00:00Z');
  const fechaLarga = dias[dHoy.getUTCDay()] + ' ' + dHoy.getUTCDate() + ' de ' + meses[dHoy.getUTCMonth()];
  const fechaCorta = f(ahora, 'dd/MM');

  const FONT = 'font-family:Arial,Helvetica,sans-serif;';
  const link = clave => app ? app + '/operaciones/' + encodeURIComponent(clave) : '';
  const op = a => 'CV ' + esc(a.cv) + (a.lote ? ' ' + esc(a.lote) : '');
  const corto = a => {
    if (a.paso === 'retiro') return 'contenedores retirados sin Apto';
    if (/^(Cobrado el|Plazo de cobro)/.test(a.mensaje)) return a.mensaje;
    const i = a.mensaje.indexOf(': ');
    return i > 0 && i < 40 ? a.mensaje.slice(i + 2) : a.mensaje;
  };
  const urgentes = alertas.filter(a => a.nivel === 'vencida');
  const proximas = alertas.length - urgentes.length;

  // Tareas agrupadas; primero las que tienen algo vencido
  const agrupar = lista => TAREAS.map((t, orden) => {
    const items = lista.filter(a => a.paso === t.paso)
      .sort((a, b) => (a.nivel === b.nivel ? 0 : a.nivel === 'vencida' ? -1 : 1));
    return Object.assign({}, t, { orden, items, urgentes: items.filter(a => a.nivel === 'vencida').length });
  }).filter(g => g.items.length)
    .sort((a, b) => (b.urgentes > 0) - (a.urgentes > 0) || a.orden - b.orden);

  const numero = (n, texto, color) =>
    '<td width="33%" style="padding:4px"><div style="background:#ffffff;border-radius:12px;padding:12px 14px;border:1px solid #eef0f3">' +
    '<div style="' + FONT + 'font-size:26px;font-weight:bold;color:' + color + '">' + n + '</div>' +
    '<div style="' + FONT + 'font-size:12px;color:#64748b">' + texto + '</div></div></td>';

  const fila = (a) => {
    const rojo = a.nivel === 'vencida';
    const url = link(a.clave);
    return '<tr><td style="padding:10px 16px;border-top:1px solid #f1f5f9">' +
      '<table width="100%" cellpadding="0" cellspacing="0"><tr>' +
      '<td width="14" valign="top" style="padding-top:5px"><div style="width:8px;height:8px;border-radius:4px;background:' + (rojo ? '#f43f5e' : '#f59e0b') + '"></div></td>' +
      '<td style="' + FONT + 'font-size:14px;color:#334155">' +
      (url ? '<a href="' + url + '" style="color:#0f172a;font-weight:bold;text-decoration:none">' + op(a) + '</a>' : '<b>' + op(a) + '</b>') +
      ' <span style="color:#475569">· ' + esc(corto(a)) + '</span>' +
      '<div style="font-size:12px;color:#94a3b8;margin-top:2px">' + esc(a.cliente || '') + (a.destino ? ' · ' + esc(a.destino) : '') + '</div></td>' +
      '</tr></table></td></tr>';
  };

  const tarjeta = g =>
    '<table width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:14px;border:1px solid #eef0f3;margin-bottom:12px">' +
    '<tr><td style="padding:12px 16px;' + FONT + 'font-size:15px;font-weight:bold;color:#0f172a">' +
    g.icono + '&nbsp; ' + g.titulo +
    ' <span style="font-weight:normal;font-size:12px;color:#64748b;background:#f1f5f9;border-radius:10px;padding:2px 8px">' + g.items.length + '</span>' +
    (g.urgentes ? ' <span style="font-weight:normal;font-size:12px;color:#be123c;background:#fff1f2;border-radius:10px;padding:2px 8px">' + g.urgentes + ' para hoy</span>' : '') +
    '</td></tr>' + g.items.map(fila).join('') + '</table>';

  const manana = new Date(dHoy.getTime() + 86400000).toISOString().slice(0, 10);
  const bloqueAgenda = lista => !lista.length ? '' :
    '<table width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;border-radius:14px;border:1px solid #eef0f3;margin-bottom:12px">' +
    '<tr><td style="padding:12px 16px;' + FONT + 'font-size:15px;font-weight:bold;color:#0f172a">📅&nbsp; Hoy y mañana</td></tr>' +
    lista.map(e => {
      const t = AGENDA[e.tipo] || { texto: e.tipo, icono: '•' };
      const url = link(e.clave);
      const cuando = e.dia === hoyIso ? 'Hoy' : e.dia === manana ? 'Mañana' : e.dia;
      return '<tr><td style="padding:10px 16px;border-top:1px solid #f1f5f9;' + FONT + 'font-size:14px;color:#334155">' +
        '<span style="display:inline-block;width:62px;font-weight:bold;color:' + (cuando === 'Hoy' ? '#0369a1' : '#64748b') + '">' + cuando + '</span>' +
        t.icono + ' ' + t.texto + ' · ' +
        (url ? '<a href="' + url + '" style="color:#0f172a;font-weight:bold;text-decoration:none">' + op(e) + '</a>' : '<b>' + op(e) + '</b>') +
        '<span style="color:#94a3b8"> · ' + esc(e.cliente || '') + '</span></td></tr>';
    }).join('') + '</table>';

  // Una sección por persona: Lourdes, Valentina y lo que no tiene responsable
  const PERSONAS = [
    { clave: 'lourdes', nombre: 'Lourdes', fondo: '#f1ecff', color: '#6d4bd1' },
    { clave: 'valentina', nombre: 'Valentina', fondo: '#e6f6f4', color: '#0f766e' },
    { clave: '', nombre: 'Sin asignar', fondo: '#f1f5f9', color: '#475569' },
  ];
  const dePersona = (x, p) => p.clave ? x.responsable === p.clave : (x.responsable !== 'lourdes' && x.responsable !== 'valentina');
  const seccion = p => {
    const al = alertas.filter(a => dePersona(a, p));
    const ag = agenda.filter(e => dePersona(e, p));
    if (!al.length && !ag.length) return '';
    const hoyN = al.filter(a => a.nivel === 'vencida').length;
    const resumen = [hoyN ? hoyN + ' para hoy' : '', al.length - hoyN ? (al.length - hoyN) + ' próximas' : '', ag.length ? ag.length + ' en agenda' : '']
      .filter(Boolean).join(' · ');
    return '<div style="margin:26px 0 10px;' + FONT + '">' +
      '<span style="display:inline-block;background:' + p.fondo + ';color:' + p.color + ';font-size:16px;font-weight:bold;border-radius:12px;padding:6px 14px">' + p.nombre + '</span>' +
      '<span style="font-size:13px;color:#64748b;margin-left:10px">' + resumen + '</span></div>' +
      bloqueAgenda(ag) +
      (al.length ? agrupar(al).map(tarjeta).join('') :
        '<div style="' + FONT + 'background:#ffffff;border-radius:14px;border:1px solid #eef0f3;padding:14px 16px;font-size:14px;color:#334155">🎉 Sin pendientes.</div>');
  };

  const boton = !app ? '' :
    '<div style="text-align:center;margin:26px 0 8px"><a href="' + app + '" style="' + FONT +
    'background:#0f766e;color:#ffffff;text-decoration:none;font-size:14px;font-weight:bold;padding:12px 24px;border-radius:10px;display:inline-block">Abrir Operaciones Comex</a></div>';

  const html =
    '<div style="background:#f6f7f9;padding:20px 10px">' +
    '<div style="max-width:620px;margin:0 auto">' +
    '<div style="' + FONT + 'font-size:22px;font-weight:bold;color:#0f172a">Buen día 👋</div>' +
    '<div style="' + FONT + 'font-size:14px;color:#64748b;margin:2px 0 14px">' + fechaLarga.charAt(0).toUpperCase() + fechaLarga.slice(1) + '</div>' +
    '<table width="100%" cellpadding="0" cellspacing="0" style="margin:0 -4px 6px"><tr>' +
    numero(urgentes.length, 'para resolver hoy', '#e11d48') +
    numero(proximas, 'para resolver en los próximos días', '#d97706') +
    numero(agenda.length, 'cargas, consolidados y cortes hoy y mañana', '#0369a1') +
    '</tr></table>' +
    (alertas.length || agenda.length ? PERSONAS.map(seccion).join('') :
      '<div style="' + FONT + 'background:#ffffff;border-radius:14px;border:1px solid #eef0f3;padding:22px;text-align:center;font-size:15px;color:#334155;margin-top:14px">🎉 No hay pendientes. Todo al día.</div>') +
    boton +
    '</div></div>';

  const asunto = 'Comex ' + fechaCorta + ' · ' +
    (urgentes.length ? urgentes.length + ' para resolver hoy' : 'nada vencido') +
    (proximas ? ', ' + proximas + ' próximas' : '');
  return { asunto, html };
}

// ============================================================
// LECTURA DEL MAIL
// ============================================================
// Reglas (solo las que se pueden reconocer sin dudas). Lo que no se puede asignar
// (sin CV, o CV con varios lotes sin letra) se guarda pero no se pide confirmar.
//   1. Draft BL enviado: Lourdes o Valentina mandan a un cliente o broker (no a un
//      proveedor) un adjunto que se llama "draft ... BL". El CV sale del asunto.
//   2. Draft aprobado: en el hilo "DRAFT - AG nnn" de Reymar, Lourdes o Valentina
//      escriben "aprobado/s" (piden avanzar con originales).
//   3. Certificado de origen y fito: en el hilo "DRAFT - AG nnn", Reymar manda los
//      originales (COD - AG nnn.pdf, fito con número de SENASA nnn-AR-XX-...).
//   4. BL fechado: mail con asunto "BL FINAL FECHADO - CV ...".
//   5. Originales emitidos: Lourdes o Valentina mandan un adjunto "scan cv 26-...".
//   6. Envío de documentos: mail de Lourdes o Valentina "ENVIO DOCUMENTACIÓN 26-095".
//   Para el 1 cuenta cualquier draft de documentos al cliente (draft BL, PREFITO,
//   ORIGEN - AG nnn, borrador), no solo el BL.
const MAIL = {
  EQUIPO: ['valentinahastun@argreen.com.ar', 'lourdesfioretti@argreen.com.ar'],
  PROVEEDORES: ['argreen.com.ar', 'reymar', 'cargostaff', 'isbargentina', 'fiscalessanmartin', 'splushipping',
    'americanashipping', 'interborders', 'rucalogistics', 'loginetsa', 'defibe', 'censersa',
    'forwarding.com.ar', 'beyonders', 'biofixagri', 'controlunion', 'glog.com.ar',
    'allbridges', 'bull-logistics', 'mercotruck', 'pirazzoli', 'yagutrans'],
  // Despachante de las cargas terrestres (PE, CO, fito, MIC/CRT)
  DESPACHANTE_TERRESTRE: 'allbridges',
  // Forwarders: mandan el draft de BL
  FORWARDERS: ['cargostaff', 'interborders', 'splushipping', 'americanashipping', 'forwarding.com.ar',
    'beyonders', 'glog.com.ar', 'rucalogistics', 'loginetsa', 'transcargo'],
  DIAS_PRIMERA_VEZ: 60,
  APROBACION_CLIENTE: /\b(ok|okay|aprobad[oa]s?|approved?|confirmad[oa]s?|conformes?|all good|looks good|fine)\b/i,
};

function leerMails() {
  const props = PropertiesService.getScriptProperties();
  const ultima = props.getProperty('MAIL_DESDE');
  const desde = ultima ? new Date(ultima) : new Date(Date.now() - MAIL.DIAS_PRIMERA_VEZ * 864e5);
  desde.setDate(desde.getDate() - 1);   // un día de margen; los repetidos se descartan en la base
  const inicio = new Date();
  const despues = 'after:' + Utilities.formatDate(desde, 'America/Argentina/Buenos_Aires', 'yyyy/MM/dd');
  const equipo = '(' + MAIL.EQUIPO.map(e => 'from:' + e).join(' OR ') + ')';

  const busquedas = [
    equipo + ' has:attachment {filename:draft filename:prefito filename:origen filename:scan} ' + despues,
    'subject:"DRAFT - AG" ' + despues,
    'subject:"BL FINAL" ' + despues,
    '{' + MAIL.FORWARDERS.map(f => 'from:' + f).join(' ') + '} {draft borrador} ' + despues,
    equipo + ' {subject:envio subject:envío} {subject:documentacion subject:documentación subject:documentos subject:docus} ' + despues,
    equipo + ' subject:apertura subject:cobranza ' + despues,
    '-from:argreen.com.ar {approved aprobados aprobado ok "proceder con" "proceed to the originals" "proceed with the originals"} ' + despues,
    // Proforma / datos del PE que mandan a Reymar, y la DDEE (Reymar la manda, se reenvía al cliente y se aprueba)
    equipo + ' to:reymar.com.ar {subject:proforma subject:PE subject:"apertura de embarque" filename:proforma} ' + despues,
    // Terrestres: lo que va y viene con All Bridges (despachante) y las novedades del transporte
    equipo + ' to:allbridges.com.ar has:attachment ' + despues,
    equipo + ' to:isbargentina.com.ar has:attachment ' + despues,
    equipo + ' has:attachment subject:CV {destino chile santiago uruguay montevideo} ' + despues,
    'from:allbridges.com.ar has:attachment ' + despues,
    '-from:argreen.com.ar {cruzo cruzó cruzaron "aduana de los andes" descargado descargada descargó conformes} ' + despues,
    'DDEE ' + despues,
    // IP / permiso de importación que manda el cliente o el broker ("Adjunto IP", "SPS Import Clearance")
    '-from:argreen.com.ar has:attachment {"adjunto IP" "adjunto el IP" "adjunto la IP" "adjuntamos IP" "attached IP" "IP attached" "import permit" "import clearance" "SPS IC"} ' + despues,
  ];
  const vistos = {};
  const hilos = [];
  busquedas.forEach(q => {
    for (let i = 0; ; i += 100) {
      const lote = GmailApp.search(q, i, 100);
      lote.forEach(h => { if (!vistos[h.getId()]) { vistos[h.getId()] = true; hilos.push(h); } });
      if (lote.length < 100) break;
    }
  });

  const msgs = [];
  hilos.forEach(h => {
    const todos = h.getMessages();
    // ¿Reymar mandó una DDEE en este hilo? (aunque sea antes de la última lectura)
    const ddeeHilo = todos.some(m => /reymar/i.test(m.getFrom()) && /\bddee\b/i.test(m.getPlainBody() || ''));
    // Vueltas de drafts en el hilo: qué mensajes del equipo son un juego de drafts
    // (se calcula solo si hace falta, porque leer adjuntos tarda) y cuáles del
    // cliente piden cambios.
    const info = todos.map(x => ({ x, eq: MAIL.EQUIPO.indexOf(direcciones(x.getFrom())[0] || '') >= 0 }));
    const esJuego = i => {
      if (!info[i].eq) return false;
      if (info[i].juego === undefined) {
        info[i].juego = esJuegoDrafts(info[i].x.getAttachments({ includeInlineImages: false }).map(a => a.getName()),
          textoPropio(info[i].x.getPlainBody() || ''));
      }
      return info[i].juego;
    };
    const pideCambios = i => {
      if (info[i].eq) return false;
      if (info[i].cambios === undefined) info[i].cambios = CAMBIOS_DRAFTS.test(sinAcentos(textoPropio(info[i].x.getPlainBody() || '')));
      return info[i].cambios;
    };
    // Mensajes del equipo con algún documento adjunto (no imágenes)
    const conDocs = i => {
      if (!info[i].eq) return false;
      if (info[i].docs === undefined) {
        info[i].docs = info[i].x.getAttachments({ includeInlineImages: false })
          .some(a => !/\.(png|jpe?g|gif|bmp)$/i.test(a.getName()) && esAdjuntoDocumento(a.getName()));
      }
      return info[i].docs;
    };
    todos.forEach((m, j) => {
    if (m.getDate() < desde) return;
    const de = direcciones(m.getFrom())[0] || '';
    const texto = textoPropio(m.getPlainBody() || '');
    // Los adjuntos tardan en leerse: solo cuando pueden servir
    const verAdjuntos = MAIL.EQUIPO.indexOf(de) >= 0 || /reymar|allbridges/i.test(de) ||
      (MAIL.FORWARDERS.some(f => de.indexOf(f) >= 0) && /draft|borrador/i.test(m.getSubject() + ' ' + texto));
    msgs.push({
      id: m.getId(),
      hilo: h.getId(),
      fecha: m.getDate().toISOString(),
      asunto: m.getSubject() || '',
      hiloAsunto: h.getFirstMessageSubject() || '',
      de,
      para: direcciones(m.getTo() + ',' + m.getCc()),
      texto,
      adjuntos: verAdjuntos ? m.getAttachments({ includeInlineImages: false }).map(a => a.getName()) : [],
      url: 'https://mail.google.com/mail/#all/' + m.getId(),
      ddeeHilo,
      // Cliente que pide cambios después de que le mandamos drafts en este hilo
      trasDrafts: !info[j].eq && pideCambios(j) && info.some((_, i) => i < j && esJuego(i)),
      // Respuesta del equipo con documentos (todos los drafts o solo el corregido, ej. la
      // factura) después de que el cliente pidió cambios en los drafts que le mandamos
      reenvio: info[j].eq && conDocs(j) && (() => {
        let k = -1;
        for (let i = j - 1; i >= 0; i--) {
          if (conDocs(i)) break;              // ya se había respondido con documentos
          if (pideCambios(i)) { k = i; break; }
        }
        if (k < 0) return false;
        for (let i = k - 1; i >= 0; i--) if (esJuego(i)) return true;
        return false;
      })(),
      draftsPrevios: MAIL.EQUIPO.indexOf(de) < 0 && APROBACION_CORTA.test((texto.split('\n').find(l => l.trim()) || '').trim())
        ? todos.some(x => x.getDate() < m.getDate() && MAIL.EQUIPO.indexOf(direcciones(x.getFrom())[0] || '') >= 0 &&
            esJuegoDrafts(x.getAttachments({ includeInlineImages: false }).map(a => a.getName()), textoPropio(x.getPlainBody() || '')))
        : false,
    });
    });
  });

  // CV de las operaciones terrestres abiertas (para las reglas de All Bridges y del transporte)
  let terrestres = [];
  try {
    terrestres = rpc('op_activas_token', { p_token: prop('TOKEN_SYNC') })
      .filter(o => CONFIG.TERRESTRE.test(o.destino || '')).map(o => o.cv);
  } catch (e) { Logger.log('No se pudieron leer las operaciones terrestres: ' + e.message); }
  const items = analizarMensajes(msgs, terrestres);
  let r = { nuevos: 0, aplicados: 0, pendientes: 0 };
  for (let i = 0; i < items.length; i += 200) {
    const x = rpc('op_mail', { p_token: prop('TOKEN_SYNC'), p_items: items.slice(i, i + 200) });
    r = { nuevos: r.nuevos + x.nuevos, aplicados: r.aplicados + x.aplicados, pendientes: r.pendientes + x.pendientes };
  }
  props.setProperty('MAIL_DESDE', inicio.toISOString());
  Logger.log('Mails leídos: %s · reconocidos: %s · nuevos: %s · pasos marcados: %s · por confirmar: %s',
    msgs.length, items.length, r.nuevos, r.aplicados, r.pendientes);
  try { fechaBookings(); } catch (e) { Logger.log('No se pudo buscar la fecha de los bookings: ' + e.message); }
  return r;
}

// Fecha real del booking: el primer mail que nombra el número de booking.
// Revisa hasta 15 operaciones por corrida (Gmail es lento); las que ya tienen la
// fecha del mail o cargada a mano no se vuelven a buscar.
function fechaBookings() {
  const lista = rpc('op_bookings_token', { p_token: prop('TOKEN_SYNC') }).slice(0, 15);
  const items = [];
  lista.forEach(o => {
    const numeros = String(o.booking).toUpperCase().split(/[\s,;/]+/).filter(n => /^[A-Z0-9-]{6,}$/.test(n) && /\d{5,}/.test(n));
    if (!numeros.length) return;
    let primero = null;
    numeros.forEach(n => {
      // Primero los hilos con el número en el asunto (la confirmación del forwarder
      // suele tenerlo); si no hay, los 50 más recientes que lo nombran.
      let hilos = GmailApp.search('subject:"' + n + '"', 0, 100);
      if (!hilos.length) hilos = GmailApp.search('"' + n + '"', 0, 50);
      hilos.forEach(h => {
        const m = h.getMessages()[0];
        if (!primero || m.getDate() < primero.getDate()) primero = m;
      });
    });
    if (!primero) return;
    items.push({
      id: 'booking:' + o.clave + ':' + numeros.join('/'), fecha: primero.getDate().toISOString(),
      asunto: primero.getSubject() || '', remitente: direcciones(primero.getFrom())[0] || '',
      url: 'https://mail.google.com/mail/#all/' + primero.getId(),
      cv: o.clave.slice(0, 6), lote: o.clave.slice(6), paso: 'booking', seguro: true,
      motivo: 'Primer mail con el booking ' + numeros.join(' / '),
    });
  });
  if (items.length) {
    const x = rpc('op_mail', { p_token: prop('TOKEN_SYNC'), p_items: items });
    Logger.log('Bookings revisados: %s · con fecha del mail: %s', lista.length, x.aplicados);
  }
}

// Para volver a revisar los últimos 60 días desde cero (lo ya registrado no se duplica).
function reiniciarLecturaMails() {
  PropertiesService.getScriptProperties().deleteProperty('MAIL_DESDE');
  return leerMails();
}

// Cargas terrestres (Chile / Uruguay). All Bridges manda el PE (EC01-xxxx),
// el CO digital (cod_visualizer / AR020A….xml), el fito (851-AR-CL-…) y la
// "documentación definitiva" (ARGREEN 3143J.pdf = MIC/CRT). La factura E y el
// PL los mandamos nosotros al cliente. El cruce lo avisa el agente de aduana del cliente
// (y nosotros se lo reenviamos al transporte); la descarga la avisa el transporte.
// Si algo no llega por mail, se toma de la carpeta principal de la operación.
function reglasTerrestres(m, cv, add, delEquipo, terrestres) {
  const esTerrestre = cv && terrestres.indexOf(cv.cv) >= 0;
  const deAllBridges = m.de.indexOf(MAIL.DESPACHANTE_TERRESTRE) >= 0;
  const adj = m.adjuntos || [];
  const tiene = re => adj.some(a => re.test(a));
  if (deAllBridges) {
    if (tiene(/^EC01-/i)) add(m, 'pe', cv, !!cv, cv ? 'All Bridges mandó el PE' : 'PE de All Bridges sin CV en el asunto');
    if (!esTerrestre) return;
    if (tiene(/cod_visualizer|^AR020A\d+|^cod(?![a-z])/i)) add(m, 'doc_co', cv, true, 'All Bridges mandó el certificado de origen (COD)');
    if (tiene(/\d+-AR-[A-Z]{2}-\d+/)) add(m, 'doc_fito', cv, true, 'All Bridges mandó el fito');
    if (tiene(/^argreen\s+\d{3,5}[a-z]\b|^crt(?![a-z])/i)) add(m, 'doc_crt', cv, true, 'All Bridges mandó el CRT definitivo');
    return;
  }
  if (!esTerrestre) return;
  if (delEquipo(m)) {
    // La factura E y el PL se mandan al cliente (o a su despachante): cualquier mail nuestro hacia afuera
    if (m.para.some(e => e.indexOf('@argreen.com.ar') < 0)) {
      if (tiene(/^\d{11}_019_/)) add(m, 'doc_factura', cv, true, 'Factura E enviada (' + m.para.filter(e => e.indexOf('@argreen.com.ar') < 0)[0] + ')');
      if (tiene(/^pl\b|packing/i)) add(m, 'doc_pl', cv, true, 'Packing list enviado (' + m.para.filter(e => e.indexOf('@argreen.com.ar') < 0)[0] + ')');
      // Cuando le mandamos al transporte el OK de cruce ("tienen ok de cruce", "ok para cruzar", "ya cruzó")
      const txt = (m.asunto || '') + ' ' + (m.texto || '');
      if (/\bok\s*(de|para|p\/)?\s*(el\s*)?(cruce|cruzar)\b|\b(cruz[oó]|cruzaron|ya cruz\w*)\b/i.test(txt) &&
          !/\b(no (puede |pudo )?cruz\w*|sin ok)\b/i.test(txt))
        add(m, 'cruce', cv, true, 'Le mandamos el OK de cruce al transporte (' + m.para.filter(e => e.indexOf('@argreen.com.ar') < 0)[0] + ')');
    }
    return;
  }
  // Agente de aduana del cliente (cruce) o transporte (descarga)
  const t = m.texto || '';
  if (/\b(cruz[oó]|cruzaron|ya cruz\w*|ingres[oó] a (chile|uruguay)|aduana de los andes)\b/i.test(t) &&
      !/\b(no (puede |pudo )?cruz\w*)\b/i.test(t))
    add(m, 'cruce', cv, true, 'Avisaron el cruce (' + m.de + ')');
  if (/\b(descargad[oa]s?|descarg[oó]|conformes? de (la )?descarga|adjunto (los )?conformes)\b/i.test(t))
    add(m, 'descarga', cv, true, 'El transporte avisó la descarga (' + m.de + ')');
}

// Recibe los mensajes ya leídos (objetos simples, para poder probarlo sin Gmail)
// y devuelve los pasos reconocidos.
function analizarMensajes(msgs, terrestres) {
  terrestres = terrestres || [];
  const items = [];
  const add = (m, paso, cv, seguro, motivo) => {
    const it = {
      id: m.id + ':' + paso, fecha: m.fecha, asunto: m.asunto, remitente: m.de, url: m.url,
      cv: cv ? cv.cv : null, lote: cv ? cv.lote : '', cv_alt: cv ? cv.alt || null : null, paso, seguro, motivo,
    };
    items.push(it);
    // Si llegó el original, el draft de ese documento también está
    if (DR_DE_DOC[paso]) items.push(Object.assign({}, it, { id: m.id + ':' + DR_DE_DOC[paso], paso: DR_DE_DOC[paso] }));
  };
  const delEquipo = m => MAIL.EQUIPO.indexOf(m.de) >= 0;
  const esProveedor = e => MAIL.PROVEEDORES.some(p => e.split('@')[1] && e.split('@')[1].indexOf(p) >= 0);
  const esCliente = e => e.indexOf('@') > 0 && !esProveedor(e);

  // Por hilo, para buscar la respuesta del cliente después del draft
  const porHilo = {};
  msgs.forEach(m => (porHilo[m.hilo] = porHilo[m.hilo] || []).push(m));
  Object.keys(porHilo).forEach(h => porHilo[h].sort((a, b) => (a.fecha < b.fecha ? -1 : 1)));

  msgs.forEach(m => {
    const asunto = m.hiloAsunto || m.asunto;
    const cvMail = cvDeAsunto(m.asunto) || cvDeAsunto(asunto);

    // 9: proforma / datos para oficializar el PE: "PROFORMA CV 26-131 ...", "CV 26-113 PROFORMA ...", "PE CV 26-132 ..."
    if (delEquipo(m) && m.para.some(e => /reymar/i.test(e)) &&
        (/\bproforma\b|apertura\s+de\s+embarque/i.test(m.asunto) || /^\s*((re|rv|fw|fwd)\s*:\s*)*pe\b/i.test(m.asunto) ||
         (m.adjuntos || []).some(a => /proforma/i.test(a)))) {
      add(m, 'proforma', cvMail, !!cvMail, cvMail ? 'Proforma enviada a Reymar' : 'Proforma enviada sin CV en el asunto');
    }
    // Terrestres: proforma y apertura de embarque adjuntas en el mail a All Bridges
    if (delEquipo(m) && m.para.some(e => e.indexOf(MAIL.DESPACHANTE_TERRESTRE) >= 0) &&
        m.adjuntos.some(a => /proforma|apertura\s+de\s+embarque/i.test(a))) {
      add(m, 'proforma', cvMail, !!cvMail, cvMail ? 'Proforma y apertura de embarque enviadas a All Bridges' : 'Proforma a All Bridges sin CV en el asunto');
    }
    reglasTerrestres(m, cvMail, add, delEquipo, terrestres);

    // Reenvío de drafts corregidos (todos o solo el documento que cambió) después de que
    // el cliente pidió cambios
    if (delEquipo(m) && m.reenvio && m.para.some(esCliente)) {
      const cvR = cvDeAsunto(asunto) || cvMail;
      const doc = m.adjuntos.filter(a => !/\.(png|jpe?g|gif|bmp)$/i.test(a))[0] || '';
      add(Object.assign({}, m, { id: m.id + '-reenvio' }), 'draft_reenviado', cvR, !!cvR,
        cvR ? 'Drafts corregidos reenviados a ' + m.para.filter(esCliente)[0] + (doc ? ' (' + doc + ')' : '')
          : 'Drafts reenviados sin CV en el asunto');
    }

    // Draft del BL mandado a ISB para que haga sus drafts (peso y calidad, fumigación)
    if (delEquipo(m) && m.para.some(e => /isbargentina/i.test(e)) &&
        ((m.adjuntos || []).some(a => esAdjuntoDraftBl(a) || CODIGO_BL.test(a) || /(^|[^a-z])b\/?l([^a-z]|$)/i.test(a)) ||
         /adjunto\s+(el\s+)?(draft\s+(del?\s+)?)?b\/?l\b|drafts?\s+correspondientes/i.test(sinAcentos(m.texto || '')))) {
      add(m, 'bl_a_isb', cvMail, !!cvMail, cvMail ? 'Draft del BL enviado a ISB' : 'BL enviado a ISB sin CV en el asunto');
    }

    // 10: DDEE. Reymar la manda (después del consolidado), se reenvía al cliente y se aprueba
    //     ("DDEE ok", "proceder con draft", "lo veo ok", "adjunto DDEE definitiva", "tomar como válida la DDEE de este correo")
    const tx = sinAcentos(m.texto);
    const hablaDdee = /\b(ddee|decla)\b/i.test(tx) || m.adjuntos.some(a => /ddee/i.test(a));
    if (/reymar/i.test(m.de) && hablaDdee) {
      add(m, 'ddee_recibida', cvMail, !!cvMail, cvMail ? 'Reymar mandó la DDEE' : 'DDEE de Reymar sin CV en el asunto');
    }
    if (delEquipo(m) && hablaDdee && m.para.some(esCliente)) {
      add(m, 'ddee_enviada', cvMail, !!cvMail, cvMail ? 'DDEE enviada a ' + m.para.filter(esCliente)[0] : 'DDEE enviada sin CV en el asunto');
    }
    // El cliente la aprueba: "DDEE ok", "La declaración está ok", "DDEE approved", "Decla confirmada"
    const clienteAprueba = esCliente(m.de) && /\b(ddee|declaracion|decla)\b/i.test(tx) &&
      /\b(ok|okay|aprobad[ao]|approved|correct[ao]|conforme|confirmad[ao]|confirmed)\b/i.test(tx) && !NO_APRUEBA.test(tx);
    if ((DDEE_OK.test(tx) && delEquipo(m) && (hablaDdee || m.ddeeHilo) && m.para.some(e => /reymar/i.test(e))) ||
        clienteAprueba) {
      add(m, 'ddee_aprobada', cvMail, !!cvMail, cvMail ? 'DDEE aprobada (' + m.de + ')' : 'DDEE aprobada sin CV en el asunto');
    }

    // 11: el cliente o broker manda el IP ("Adjunto IP", "Please find attached the import permit")
    if (!delEquipo(m) && IP_ADJUNTO.test(tx)) {
      add(m, 'ip', cvMail, !!cvMail, cvMail ? 'IP recibido (' + m.de + ')' : 'IP recibido sin CV en el asunto');
    }

    // 2 y 3: hilo de Reymar "DRAFT - AG nnn"
    const ag = cvDeAg(asunto, m.fecha);
    if (ag) {
      if (delEquipo(m) && /aprobad|confirmad|avanzar\s+con\s+(los\s+)?originales/i.test(sinAcentos(m.texto)) &&
          !NO_APRUEBA.test(sinAcentos(m.texto))) {
        add(m, 'draft_aprobado', ag, true, 'Documentos aprobados (hilo con Reymar)');
      }
      // GMO: Reymar manda el borrador (y después el original) del GMO
      if (/reymar/i.test(m.de) && m.adjuntos.some(a => /^ogm\b|(^|[^a-z])gmo([^a-z]|$)/i.test(a))) {
        if (/original/i.test(m.texto)) add(m, 'doc_gmo', ag, true, 'Reymar mandó el GMO original');
        else add(m, 'dr_gmo', ag, true, 'Reymar mandó el borrador del GMO');
      }
      if (/reymar/i.test(m.de) && /original/i.test(m.texto)) {
        if (m.adjuntos.some(a => /^(cod|origen|co)\b/i.test(a))) add(m, 'doc_co', ag, true, 'Reymar mandó el certificado de origen original');
        if (m.adjuntos.some(a => /\d+-AR-[A-Z]{2}-\d+|fito/i.test(a) && !/prefito/i.test(a))) {
          add(m, 'doc_fito', ag, true, 'Reymar mandó el fito original');
        }
      }
      return;
    }

    // 8: el forwarder manda el draft de BL ("DRAFT BL - CV 26-116 ...", o un adjunto "draft ... BL")
    if (MAIL.FORWARDERS.some(f => m.de.indexOf(f) >= 0) &&
        (/draft\s*(de\s*)?b\/?l/i.test(m.asunto) || m.adjuntos.some(esAdjuntoDraftBl))) {
      const cv = cvDeAsunto(m.asunto) || cvDeAsunto(asunto);
      add(m, 'dr_bl', cv, !!cv, cv ? 'El forwarder mandó el draft de BL (' + m.de + ')' : 'Draft de BL sin CV en el asunto');
      return;
    }

    // 6: envío de documentos, primer mail del hilo. Asuntos reales:
    //    "ENVIO DOCUMENTACIÓN 26-095", "ENVIO DOCUMENTOS AG 096", "ENVIO DOCUMENTOS LB 077",
    //    "ENVIO LEGJO DOCUMENTOS CV 26-084", "Envio documentos CV 26-088 "B" y "D""
    if (delEquipo(m) && !/^\s*(re|rv|fw|fwd)\s*:/i.test(m.asunto) &&
        (/envio\s+(de\s+)?(la\s+)?(\w+\s+)?(documentacion|documentos|docus)/i.test(sinAcentos(m.asunto)) ||
         /apertura\s+(de\s+)?cobranza/i.test(sinAcentos(m.asunto)))) {   // cobranza bancaria: los documentos van al banco
      const cvs = cvsDeEnvio(m.asunto, m.fecha);
      if (!cvs.length) add(m, 'envio_docs', null, false, 'Envío de documentos sin CV en el asunto');
      cvs.forEach(cv => add(Object.assign({}, m, { id: m.id + (cv.lote ? '-' + cv.lote : '') }), 'envio_docs', cv, true,
        'Mail "' + m.asunto + '"'));
      return;
    }

    // 7: el cliente o broker aprueba los drafts ("Drafts have been approved",
    //    "Proceder con originales"). El CV sale del asunto del hilo.
    if (esCliente(m.de) && (APRUEBA_DRAFTS.test(sinAcentos(m.texto)) || m.draftsPrevios) &&
        (!NO_APRUEBA.test(sinAcentos(m.texto)) || PROCEDER_ORIGINALES.test(sinAcentos(m.texto)))) {
      // El CV puede estar solo en el asunto de la respuesta ("RE: CV 26-110 // MC26652 ...")
      const cv = cvDeAsunto(asunto) || cvDeAsunto(m.asunto);
      // Si lo último que mandamos en el hilo fue solo el draft del BL, lo que aprueban
      // es el BL, no los drafts ("Adjunto draft del BL" -> "El draft está ok").
      const previo = (porHilo[m.hilo] || []).filter(x => x.fecha < m.fecha && delEquipo(x)).pop();
      if (previo && soloDraftBl(previo)) return;
      add(m, 'draft_aprobado', cv, !!cv, cv ? 'El cliente aprobó los drafts (' + m.de + ')' : 'Aprobación de drafts sin CV en el asunto');
      return;
    }

    // 7b: el cliente (o el broker) pide cambios en los drafts que le mandamos
    if (esCliente(m.de) && m.trasDrafts) {
      const cv = cvDeAsunto(asunto) || cvDeAsunto(m.asunto);
      add(m, 'draft_modif', cv, !!cv, cv ? 'El cliente pidió cambios en los drafts (' + m.de + ')' : 'Cambios en drafts sin CV en el asunto');
      return;
    }

    // 4: BL final fechado
    if (/BL\s+FINAL\s+FECHADO/i.test(m.asunto) && !/^\s*(re|rv|fw|fwd)\s*:/i.test(m.asunto)) {
      const cv = cvDeAsunto(m.asunto);
      add(m, 'doc_bl', cv, !!cv, cv ? 'Mail "BL FINAL FECHADO"' : 'BL final fechado sin CV en el asunto');
      return;
    }

    // 5: scan de los originales
    const scans = delEquipo(m) ? m.adjuntos.filter(a => /scan/i.test(a)) : [];
    if (scans.length) {
      const cv = scans.map(cvDeAsunto).filter(Boolean)[0] || cvDeAsunto(asunto) || cvDeAsunto(m.asunto);
      add(m, 'originales', cv, !!cv, cv ? 'Se envió el scan de originales (' + scans[0] + ')'
        : 'Scan enviado sin CV en el nombre ni en el asunto (' + scans[0] + ')');
    }

    // 1: drafts de documentos enviados al cliente. Si va solo el draft de BL no cuenta:
    //    tiene que ir algún otro borrador (origen, prefito, ...) o 3 adjuntos o más.
    const docs = m.adjuntos.filter(a => !/\.(png|jpe?g|gif|bmp)$/i.test(a) && esAdjuntoDocumento(a));
    if (delEquipo(m) && esJuegoDrafts(m.adjuntos, m.texto) && m.para.some(esCliente)) {
      const cv = cvDeAsunto(asunto) || cvDeAsunto(m.asunto);
      const cual = m.adjuntos.filter(esAdjuntoDraft)[0] || docs[0];
      add(m, 'draft_enviado', cv, !!cv, cv ? 'Drafts enviados a ' + m.para.filter(esCliente)[0] + ' (' + cual + ')'
        : 'Drafts enviados a ' + m.para.filter(esCliente)[0] + ' (' + cual + '), sin CV en el asunto');
    }
  });

  // Sin repetidos (el mismo mensaje puede aparecer en dos búsquedas)
  const unicos = {};
  items.forEach(i => { if (!unicos[i.id]) unicos[i.id] = i; });
  return Object.keys(unicos).map(k => unicos[k]);
}

// "Adjunto IP", "adjuntamos el IP", "attached the import permit", "IP adjunto", "SPS Import Clearance"
const IP_ADJUNTO = /\b(adjunto|adjunta|adjuntamos|envio|enviamos|attached|attaching|attach|find)\b[^.\n]{0,25}\b(el\s+|la\s+|the\s+)?(ip|import\s+permit|import\s+clearance|sps[\s-]*ic)\b|\b(ip|import\s+permit)\s+(adjunto|attached)\b/i;

// Drafts de documentos: draft BL, PREFITO, ORIGEN - AG nnn (borrador del CO), "borrador"
// El cliente pide cambios en los drafts: "debe decir", "en lugar de", "no puede figurar",
// "sacar el aprox", "should read", "instead of", "please amend"...
const CAMBIOS_DRAFTS = /\b(debe(n|ria|rian)?\s+(decir|ser|figurar|estar)|en\s+(lugar|vez)\s+de|no\s+(puede|debe)\s+figurar|sacar|quitar|agregar|corregir|correcci|modificar|modificaci|cambiar|cambio|alinear|errores|error|comentarios|should\s+(read|be|say|state|show)|instead\s+of|please\s+(change|correct|amend|modify|revise|add|remove|delete)|amend|correction|mistake|typo|wrong)/i;

const APRUEBA_DRAFTS = /(acepta[nr]?|aceptamos)\s+(proceder|avanzar)|(quedo\s+atent[ao]|aguardo|espero)\s+(al|el|a\s+los|los)\s+(scan\s+de\s+(los\s+)?)?originales|(drafts?|documents?|documento?s|borradores|docs)\b[^.\n]{0,40}\b(approved|aprobad[oa]s?|ok\b|confirmad[oa]s?)|proceder\s+con\s+(los\s+)?originales|proceed\s+(to|with)\s+(the\s+)?originals?|(approve|aprobamos|confirmamos)\s+(the\s+|los\s+)?(drafts?|documents|documentos|borradores)/i;

// "Proceder con originales" es aprobación aunque pida algún retoque en el mismo mail
// ("Solo habría que hacer esas modificaciones y proceder con originales"), salvo que diga
// que se espera a la corrección ("una vez corregido", "cuando esté", "antes de").
const PROCEDER_ORIGINALES = /^(?![\s\S]*\b(una vez|cuando|antes de|no)\s+[^.\n]{0,30}(proced|avanz))[\s\S]*\b(proceder|procedan|procede|avanzar|avancen|seguir)\s+con\s+(los\s+)?originales/i;

// Aprobación a medias: "drafts ok! Aguardo el resto de drafts", "falta el fito", "con estas correcciones"
const DDEE_OK = /\bddee\b[^.\n]{0,20}\b(ok|aprobada|autorizada|correcta|approved)\b|proceder\s+con\s+(el\s+|los\s+)?drafts?|lo\s+veo\s+ok|adjunto\s+(la\s+)?ddee\s+definitiva|tom(a|e|en|ar|as|ad)\s+como\s+valida\s+(la\s+)?ddee/i;
const NO_APRUEBA = /\b(el\s+resto|resto\s+de|demas\s+(drafts|documentos|docs)|aguardo\s+(los\s+)?(otros|demas)|falta|faltan|pendiente|correcci|corregir|comentarios|modificar|modificacion)/i;

function esAdjuntoDraft(nombre) {
  const n = String(nombre).toLowerCase();
  return /draft|prefito|borrador|^origen\s*-\s*ag/.test(n) && !/scan|template/.test(n);
}

// Mail nuestro que manda solo el draft del BL (no el juego de drafts)
function soloDraftBl(m) {
  const t = sinAcentos(m.texto || '').toLowerCase();
  const adj = (m.adjuntos || []).filter(a => !/\.(png|jpe?g|gif)$/i.test(a));
  if (adj.length) return adj.every(a => esAdjuntoDraftBl(a) || /(^|[^a-z])b\/?l([^a-z]|$)/i.test(a)) && adj.length <= 2;
  return /draft\s+(del\s+|de\s+)?b\/?l\b/.test(t) && !/drafts\b/.test(t);
}

// ¿El mail lleva el juego de drafts (no solo el del BL)? Cuenta si:
//  - hay algún draft que no sea el del BL, o un draft y 3 adjuntos o más; o
//  - el mail dice "drafts" y lleva 2 o más documentos aunque los archivos no digan
//    "draft" ("279800055_VerifyCopy.pdf", "Certificado de Peso…", la factura E, el PL).
function esJuegoDrafts(adjuntos, texto) {
  const drafts = adjuntos.filter(esAdjuntoDraft);
  const sinImagenes = adjuntos.filter(a => !/\.(png|jpe?g|gif|bmp)$/i.test(a));
  const docs = sinImagenes.filter(esAdjuntoDocumento);
  return drafts.some(a => !esAdjuntoDraftBl(a)) || (drafts.length > 0 && sinImagenes.length >= 3) ||
    (/\b(drafts?|borradores)\b/i.test(texto || '') && docs.length >= 2 && docs.some(a => !esAdjuntoDraftBl(a)));
}

// Aprobación corta del cliente, sin decir qué aprueba: "Approved, please proceed.", "OK", "Please proceed".
// Cuenta como aprobación de drafts solo si antes, en el mismo hilo, les mandamos el juego de drafts.
const APROBACION_CORTA = /^(?![^\n]*\b(but|pero|change|cambi|correct|corrig|modif|however|except|amend|revise|revis|wrong|error|mistake)\w*)(?:\s*(approved|aprobad[oa]s?|ok(ay)?|confirmed|confirmad[oa]s?|conforme|all\s+(good|ok|fine)|looks\s+good)\b[^\n]{0,60}$|[^\n]*\b(please|pls|plz)\s+proceed\b|[^\n]*\bproceed\s+please\b)/i;

// Archivo que parece un documento de exportación (draft u original)
function esAdjuntoDocumento(nombre) {
  return esAdjuntoDraft(nombre) || /verify\s*copy|solicitud(es)?\s*de\s*certificados?|certificado\s+de\s+(peso|calidad|origen)|quality|weight|fumigat|fumigaci|packing|^pl\b|^\d{11}_019_|origen|(^|[^a-z])(co|bl|gmo)([^a-z]|$)|\.docx?$/i.test(String(nombre));
}

function esAdjuntoDraftBl(nombre) {
  const n = String(nombre).toLowerCase();
  if (/verify\s*copy/.test(n)) return true;            // draft de BL de Maersk ("279800055_VerifyCopy.pdf")
  if (!/draft|borrador/.test(n)) return false;
  if (/(^|[^a-z])b\/?l([^a-z]|$)/.test(n)) return true;
  // "DRAFT BUE600240100.pdf": el draft del BL con el número de booking o de BL, sin decir "BL"
  const resto = String(nombre).replace(/\.pdf$/i, '').replace(/\(\d+\)/g, '').replace(/draft|borrador|\bde\b|\bdel\b/gi, '').replace(/[\s_.-]+$|^[\s_.-]+/g, '').trim();
  return CODIGO_BL.test(resto + '.pdf');
}

// "CV 26-116 // MC26668" -> {cv:'26-116', lote:''}; "CV 26-115 A // ..." -> lote 'A'
function cvDeAsunto(s) {
  const t = String(s).toUpperCase();
  const lote = '(?:\\s?([A-Z])(?![A-Z0-9]))?';
  const m = t.match(new RegExp('CV\\s*(2\\d)\\s*-\\s*(\\d{3})' + lote)) ||
            t.match(new RegExp('(?:^|[^0-9])(2\\d)\\s*-\\s*(\\d{3})(?![0-9])' + lote));
  return m ? { cv: m[1] + '-' + m[2], lote: m[3] || '' } : null;
}

// CV de un mail de envío de documentos: "CV 26-095", "26-095", "AG 096", "LB 077",
// y varios lotes: 'CV 26-088 "B" y "D"' -> 26-088B y 26-088D
function cvsDeEnvio(asunto, fecha) {
  const t = String(asunto).toUpperCase();
  let base = cvDeAsunto(t);
  if (!base) {
    const m = t.match(/(?:AG|LB)\s*(\d{3})\s*([A-Z])?(?![A-Z0-9])/);
    if (m) {
      const anio = new Date(fecha).getFullYear() % 100;
      base = { cv: anio + '-' + m[1], lote: m[2] || '', alt: (anio - 1) + '-' + m[1] };
    }
  }
  if (!base) return [];
  const lotes = (t.match(/"([A-Z])"/g) || []).map(x => x.replace(/"/g, ''));
  return lotes.length ? lotes.map(l => Object.assign({}, base, { lote: l })) : [base];
}

// "DRAFT - AG 088B" -> CV 26-088 lote B. El año no figura: se toma el del mail y,
// si no existe esa operación, el anterior (para cargas de enero de contratos del año previo).
function cvDeAg(s, fecha) {
  const m = String(s).toUpperCase().match(/DRAFT\s*-\s*AG\s*(\d{3})\s*([A-Z])?(?![A-Z0-9])/);
  if (!m) return null;
  const anio = new Date(fecha).getFullYear() % 100;
  return { cv: anio + '-' + m[1], lote: m[2] || '', alt: (anio - 1) + '-' + m[1] };
}

// "Lourdes <lourdes@x.com>, b@y.com" -> ['lourdes@x.com', 'b@y.com']
function direcciones(s) {
  return (String(s || '').match(/[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || []).map(e => e.toLowerCase().replace(/^'+|'+$/g, ''));
}

// Lo que escribió esa persona, sin el mail citado debajo.
function textoPropio(body) {
  const t = '\n' + String(body).replace(/\r/g, '');
  const cortes = [
    /\n\s*(El|On)\s[^\n]{0,160}(\n[^\n]{0,160}){0,2}?(escribi[óo]|wrote)\s*:/i,
    /\n\s*(De|From)\s*:\s/,
    /\n\s*>/,
    /\n-{3,}\s*(Original|Mensaje)/i,
  ];
  let fin = t.length;
  cortes.forEach(re => { const m = t.match(re); if (m && m.index < fin) fin = m.index; });
  return t.slice(1, fin).trim().slice(0, 2000);
}

// ============================================================
// CARPETAS DE DRIVE
// ============================================================
// Carpeta de la operación ("CV 26-095 120 TN ALUBIA ...") > DOCUS EXPO (drafts)
// > Docus Definitivos / Docus Originales / Documentos Originales (originales).
// Por el nombre de cada archivo de originales se marca el documento:
// Archivo que se llama solo con el número de BL o booking de la naviera
// (MEDUWS173567.pdf, BUA0377068.pdf, COSU6472420940.pdf)
// o booking + fecha y hora como lo baja COSCO (6472420940-20261113070005.PDF)
// Admite una letra o sigla al final: "MEDUWS214957_C.PDF" (BL de MSC)
const CODIGO_BL = /^([A-Z]{3,4}[A-Z0-9]*\d{5,}[A-Z0-9]*|\d{5,10}|\d{8,12}-\d{8,14})([_\s-]+[A-Z]{1,3})?(\s*\(\d+\))?\.pdf$/i;

// Peso y calidad (ISB): "Quality & Weight", "Certificado de Peso", "Certificado de Calidad", "Quality report"
 // Reportes de Control Union (Argelia): uno por contenedor ("01-GLDU952623 4.docx.pdf",
// "01 - Report Loading Container MSBU3079146.docx.pdf") y los resúmenes de la carga
const REPORTE_CU = /report\s+loading\s+container|summary\s+of\s+containers|sealing\s+inspection|rejected\s+bags|^\d{2}\s*-\s*[A-Z]{4}\s*\d{6}\s*\d?\b/i;
const CARPETA_CU = /^\s*reportes?\s*(de\s*)?(cu|control\s*union)\b/i;

const PESO_CALIDAD = /quality.*weight|weight.*quality|certificado\s+de\s+(peso|calidad)|quality\s+report|weight\s+(certificate|report)/i;

// GSI (broker MACA): ISB manda el certificado de peso y el de calidad por separado.
// Tiene que coincidir con op_es_gsi() en Supabase y esGsi() en la plataforma.
// En esas operaciones un archivo de peso va a *_peso y uno de calidad a *_calidad.
function separarPesoCalidad(nombre, paso, o) {
  if (!/\bgsi\b/i.test((o && o.cliente) || '') || !/^(dr|doc)_peso$/.test(paso)) return [paso];
  const pre = paso.replace(/peso$/, '');
  const r = [];
  if (/weight|peso/i.test(nombre)) r.push(pre + 'peso');
  if (/quality|calidad/i.test(nombre)) r.push(pre + 'calidad');
  return r.length ? r : [paso];
}

// Cada original cuenta también como su draft
const DR_DE_DOC = {
  doc_calidad: 'dr_calidad', doc_peso: 'dr_peso', doc_fumigacion: 'dr_fumigacion', doc_co: 'dr_co', doc_fito: 'dr_fito', doc_bl: 'dr_bl',
  doc_pl: 'dr_pl', doc_factura: 'dr_factura', doc_factura_silver: 'dr_factura_silver', doc_gmo: 'dr_gmo',
};

// Factura E de Argreen (la de AFIP): "30702409310_019_00005_00000330.pdf", también con
// algo adelante ("FACTURA E 3070…", "Factura E. 3070…", "Copia de 3070…")
const FACTURA_E = /(^|[^0-9])\d{11}_019_/;

const DOCS_DRIVE = [
  { re: PESO_CALIDAD, pasos: ['doc_peso'] },
  { re: /fumigation|fumigaci/i, pasos: ['doc_fumigacion'] },
  { re: /documentos\s+originales/i, pasos: ['doc_co', 'doc_fito'] },
  // COD = certificado de origen digital: "COD_AR020A35260000141600_2026-11-27.pdf", "AR020A….xml/zip"
  { re: /^cod(?![a-z])|certificado de origen|cod_visualizer|^AR020A\d+/i, pasos: ['doc_co'] },
  { re: /\d+-AR-[A-Z]{2}-\d+|^fito/i, pasos: ['doc_fito'] },
  { re: /^pl\b|packing/i, pasos: ['doc_pl'] },
  // Terrestres: MIC/DTA y CRT (carta de porte internacional)
  { re: /(^|[^a-z])(crt|mic)([^a-z]|$)|mic\s*\/?\s*dta|carta de porte internacional|^argreen\s+\d{3,5}[a-z]\b/i, pasos: ['doc_crt'] },
  { re: /^ogm\b|(^|[^a-z])gmo([^a-z]|$)/i, pasos: ['doc_gmo'] },
  { re: FACTURA_E, pasos: ['doc_factura'] },                      // Factura E de Argreen
  { re: /silver\s+invoice/i, pasos: ['doc_factura_silver'] },
  { re: /(^|[^a-z])h?bl([^a-z]|$)|^copy_|bill of lading/i, pasos: ['doc_bl'] },
  { re: CODIGO_BL, pasos: ['doc_bl'] },
];

// Drafts: archivos sueltos en DOCUS EXPO (no en las subcarpetas)
const DRAFTS_DRIVE = [
  { re: PESO_CALIDAD, paso: 'dr_peso' },
  { re: /fumigation|fumigaci/i, paso: 'dr_fumigacion' },
  { re: /^origen\b|origen\s*-\s*ag/i, paso: 'dr_co' },
  { re: /fito/i, paso: 'dr_fito' },
  // Borrador del fito que se baja de SENASA: "SolicitudesDeCertificados-Tramite-1158953-....pdf"
  { re: /solicitud(es)?\s*de\s*certificados?/i, paso: 'dr_fito' },
  { re: /(^|[^a-z])h?bl([^a-z]|$)|^copy_|bill of lading|cme\d{5,}/i, paso: 'dr_bl' },
  { re: CODIGO_BL, paso: 'dr_bl' },
  // "DRAFT BUE600240100.pdf", "Draft 279800055.pdf", "xxx_VerifyCopy.pdf": draft del BL con el número de booking o BL
  { re: { test: n => esAdjuntoDraftBl(n) }, paso: 'dr_bl' },
  { re: /^((draft|borrador)\s*)?pl\b|packing/i, paso: 'dr_pl' },
  { re: /^ogm\b|(^|[^a-z])gmo([^a-z]|$)/i, paso: 'dr_gmo' },
  { re: /^(?!.*(proforma|silver)).*((^|[^0-9])\d{11}_019_|factura|invoice)/i, paso: 'dr_factura' },   // la proforma no cuenta
  { re: /silver\s+invoice/i, paso: 'dr_factura_silver' },
];

// Archivos sueltos en la carpeta de la operación (o del lote)
const RAIZ_DRIVE = [
  // IP: por nombre, o el PDF que baja el sistema de Filipinas (BPI / NSW) con nombre de código: 2264b5…_8018…_m.pdf
  { re: /cert-rlu|(^|[^a-z])ip([^a-z0-9]|$)|import\s*permit|import\s*clearance|sps[\s_-]*ic|^[0-9a-f]{32}_\d+_m\.pdf$/i, paso: 'ip' },
  { re: /^bk\b|booking\s*confirm/i, paso: 'booking' },
  { re: /^ofic_/i, paso: 'pe' },            // PE oficializado
  { re: /^EC01-/i, paso: 'pe' },            // PE que manda All Bridges (terrestres)
  { re: /^cpe-/i, paso: 'camiones' },       // carta de porte electrónica
];

function leerCarpetas() {
  const ops = rpc('op_activas_token', { p_token: prop('TOKEN_SYNC') });
  const porCv = {};
  ops.forEach(o => (porCv[o.cv] = porCv[o.cv] || []).push(o));
  const items = [], carpetas = [], pls = {};
  const zona = 'America/Argentina/Buenos_Aires';

  Object.keys(porCv).forEach(cv => {
    // A veces la carpeta tiene un 0 de más: "CV 026-104"
    const reCv = new RegExp('(^|[^0-9])0?' + cv.replace('-', '\\s*-\\s*') + '(?![0-9])\\s*([A-Z](?:\\s*[-y,/]\\s*[A-Z])*)?(?![A-Za-z])', 'i');
    const it = DriveApp.searchFolders('(title contains "' + cv + '" or title contains "0' + cv + '") and trashed = false');
    const encontradas = [];
    while (it.hasNext()) {
      const f = it.next();
      const m = f.getName().match(reCv);
      if (!m || /docus|definitiv|original/i.test(f.getName())) continue;
      encontradas.push({ f, lotes: (m[2] || '').toUpperCase().replace(/[^A-Z]/g, '').split('') });
    }
    porCv[cv].forEach(o => {
      const lote = (o.lote || '').toUpperCase();
      // La carpeta de ese lote; si no hay, la que no nombra lotes
      const c = encontradas.find(x => lote && x.lotes.indexOf(lote) >= 0) ||
                encontradas.find(x => !x.lotes.length) || (!lote ? encontradas[0] : null);
      if (!c) return;
      // Si la carpeta tiene una subcarpeta por lote, se usa esa: "B (48 TN)", "Lote B",
      // o por número de embarque/cruce: lote A = "1ER EMBARQUE", E = "5TO EMBARQUE"
      const nro = lote ? lote.charCodeAt(0) - 64 : 0;
      const delLote = lote ? subcarpetas(c.f, new RegExp('^\\s*(((lote|embarque|carga|cami[oó]n|env[ií]o)\\s*)?' + lote + '(?![A-Za-z])|' + nro +
        '\\s*(er|ro|do|to|vo|mo|no|°|º)?\\s*(embarque|cruce|carga|env[ií]o))', 'i'))[0] : null;
      const base = delLote || c.f;
      carpetas.push({ clave: o.clave, url: base.getUrl() });
      // Archivos de la carpeta de la operación (IP, booking, CP) y de su subcarpeta de CP
      // ("CPs", "CP", "Cartas de porte"), si la armaron
      const raices = [c.f].concat(delLote ? [delLote] : []);
      raices.slice().forEach(carp => subcarpetas(carp, /^\s*(cpe?s?|cartas?\s+de\s+porte)(?![a-z])/i).forEach(sub => raices.push(sub)));
      // Terrestres: todo va en la carpeta de la operación (o del lote), a veces en una subcarpeta suelta
      if (CONFIG.TERRESTRE.test(o.destino || '')) {
        subcarpetas(base, /.*/).forEach(sub => {
          const otroLote = sub.getName().toUpperCase().match(/^\s*((LOTE|EMBARQUE|CARGA)\s*)?([A-Z])(?![A-Z])/);
          if (otroLote && lote && otroLote[3] !== lote) return;
          if (raices.indexOf(sub) < 0) raices.push(sub);
        });
      }
      raices.forEach(carp => {
        const fs = carp.getFiles();
        while (fs.hasNext()) {
          const a = fs.next();
          const nombre = a.getName();
          const otro = nombre.toUpperCase().match(/(?:AG\s*\d{3}|\d{2}-\d{3})\s?([A-Z])(?![A-Z])/);
          if (otro && lote && otro[1] !== lote) continue;
          RAIZ_DRIVE.forEach(d => {
            if (d.re.test(nombre)) items.push({ clave: o.clave, paso: d.paso, detalle: nombre, url: a.getUrl(),
              fecha: Utilities.formatDate(a.getDateCreated(), zona, 'yyyy-MM-dd') });
          });
          // El draft del BL a veces queda en la carpeta principal ("DRAFT BUE600240100.pdf")
          if (esAdjuntoDraftBl(nombre)) items.push({ clave: o.clave, paso: 'dr_bl', detalle: nombre, url: a.getUrl(),
            fecha: Utilities.formatDate(a.getDateCreated(), zona, 'yyyy-MM-dd') });
          // Terrestres: no arman DOCUS EXPO, los originales van en la carpeta principal.
          // Los borradores (CCET_MERCOSUR, SolicitudesDeCertificados, 26AR…) no cuentan.
          if (CONFIG.TERRESTRE.test(o.destino || '') && !/ccet_mercosur|solicitud(es)?\s*de\s*certificados?|^\d{2}AR\d{6}|draft|borrador/i.test(nombre)) {
            DOCS_DRIVE.forEach(d => {
              if (d.re.test(nombre) && d.pasos.some(p => ['doc_fito', 'doc_co', 'doc_factura', 'doc_crt', 'doc_pl'].indexOf(p) >= 0))
                d.pasos.forEach(p => items.push({ clave: o.clave, paso: p, detalle: nombre, url: a.getUrl(),
                  fecha: Utilities.formatDate(a.getDateCreated(), zona, 'yyyy-MM-dd') }));
            });
            if (DOCS_DRIVE.some(d => d.re.test(nombre) && d.pasos.indexOf('doc_pl') >= 0)) notarPl(pls, o.clave, a, true);
          }
        }
      });
      // Argelia: reportes de Control Union, sueltos (en la carpeta o en DOCUS EXPO) o en "REPORTES CU".
      // Son los definitivos: marcan el draft y el original de "Reportes Control Union".
      if (CONFIG.CU.test(o.destino || '')) {
        const dondeBuscar = raices.concat(subcarpetas(base, /docus\s*expo/i));
        const carpetasCu = [];
        dondeBuscar.forEach(carp => subcarpetas(carp, CARPETA_CU).forEach(x => carpetasCu.push(x)));
        let reporte = null;
        carpetasCu.forEach(carp => {
          const fs = carp.getFiles();
          if (!reporte && fs.hasNext()) reporte = fs.next();
        });
        dondeBuscar.forEach(carp => {
          const fs = carp.getFiles();
          while (!reporte && fs.hasNext()) {
            const a = fs.next();
            if (REPORTE_CU.test(a.getName())) reporte = a;
          }
        });
        if (reporte) ['dr_peso', 'doc_peso'].forEach(p => items.push({ clave: o.clave, paso: p,
          detalle: 'Reportes Control Union: ' + reporte.getName(), url: reporte.getUrl(),
          fecha: Utilities.formatDate(reporte.getDateCreated(), zona, 'yyyy-MM-dd') }));
      }
      subcarpetas(base, /docus\s*expo/i).forEach(expo => {
        const sueltos = expo.getFiles();
        while (sueltos.hasNext()) {
          const a = sueltos.next();
          const nombre = a.getName();
          const otro = nombre.toUpperCase().match(/(?:AG\s*\d{3}|\d{2}-\d{3})\s?([A-Z])(?![A-Z])/);
          if (otro && lote && otro[1] !== lote) continue;
          DRAFTS_DRIVE.forEach(d => {
            if (d.re.test(nombre)) separarPesoCalidad(nombre, d.paso, o).forEach(paso => items.push({ clave: o.clave, paso, detalle: nombre, url: a.getUrl(),
              fecha: Utilities.formatDate(a.getDateCreated(), zona, 'yyyy-MM-dd') }));
          });
          // El BL a veces se guarda con el número de booking (BUA0377068.pdf)
          if (nombraBooking(nombre, o.booking)) items.push({ clave: o.clave, paso: 'dr_bl', detalle: nombre, url: a.getUrl(),
            fecha: Utilities.formatDate(a.getDateCreated(), zona, 'yyyy-MM-dd') });
          if (DRAFTS_DRIVE.some(d => d.paso === 'dr_pl' && d.re.test(nombre))) notarPl(pls, o.clave, a, false);
          // La factura E de AFIP es siempre la definitiva: cuenta como original aunque quede suelta en DOCUS EXPO
          if (FACTURA_E.test(nombre)) items.push({ clave: o.clave, paso: 'doc_factura', detalle: nombre, url: a.getUrl(),
            fecha: Utilities.formatDate(a.getDateCreated(), zona, 'yyyy-MM-dd') });
        }
        // Originales: "Docus Definitivos" / "Docus Originales", o una subcarpeta que quedó
        // con el mismo nombre "DOCUS EXPO" adentro de DOCUS EXPO (CV 26-131)
        subcarpetas(expo, /definitiv|original|docus\s*expo/i).forEach(def => {
          const files = def.getFiles();
          while (files.hasNext()) {
            const a = files.next();
            const nombre = a.getName();
            // Si el archivo nombra otro lote (PL ... 26-088 B, AG 088B), no es de esta operación
            const otro = nombre.toUpperCase().match(/(?:AG\s*\d{3}|\d{2}-\d{3})\s?([A-Z])(?![A-Z])/);
            if (otro && lote && otro[1] !== lote) continue;
            const pasos = [];
            DOCS_DRIVE.forEach(d => { if (d.re.test(nombre)) d.pasos.forEach(p => separarPesoCalidad(nombre, p, o).forEach(x => pasos.push(x))); });
            if (nombraBooking(nombre, o.booking)) pasos.push('doc_bl');
            // Cada original en Docus Definitivos cuenta también como su draft (BL, factura, peso y calidad, fito…)
            pasos.slice().forEach(p => { if (DR_DE_DOC[p] && pasos.indexOf(DR_DE_DOC[p]) < 0) pasos.push(DR_DE_DOC[p]); });
            if (pasos.indexOf('doc_pl') >= 0) notarPl(pls, o.clave, a, true);
            pasos.forEach(paso => items.push({
              clave: o.clave, paso, detalle: nombre, url: a.getUrl(),
              fecha: Utilities.formatDate(a.getDateCreated(), zona, 'yyyy-MM-dd'),
            }));
          }
        });
      });
    });
  });

  // Camiones: una sola entrada por operación con todas las CP de la carpeta
  const cps = {};
  const envio = items.filter(i => {
    if (i.paso !== 'camiones') return true;
    const c = cps[i.clave] || (cps[i.clave] = { fecha: i.fecha, url: i.url, nombres: [] });
    if (i.fecha < c.fecha) c.fecha = i.fecha;
    const n = i.detalle.replace(/\.pdf$/i, '');
    if (c.nombres.indexOf(n) < 0) c.nombres.push(n);
    return false;
  });
  Object.keys(cps).forEach(k => {
    const c = cps[k];
    c.nombres.sort();
    const carpeta = carpetas.filter(x => x.clave === k)[0];
    envio.push({ clave: k, paso: 'camiones', fecha: c.fecha,
      url: c.nombres.length > 1 && carpeta ? carpeta.url : c.url,
      detalle: c.nombres.length + ' CP: ' + c.nombres.join(', ') });
  });

  const r = rpc('op_drive', { p_token: prop('TOKEN_SYNC'), p_items: envio, p_carpetas: carpetas });
  Logger.log('Carpetas encontradas: %s de %s operaciones · documentos vistos: %s · pasos marcados: %s',
    carpetas.length, ops.length, items.length, r.hitos);
  try { enviarPls(pls); } catch (e) { Logger.log('PL: ' + e); }
  return r;
}

// Packing list de cada operación: la plataforma lee el peso neto del PDF y, si es igual
// a las TN del contrato, da por resueltas las diferencias de arribo de las CP de ese CV.
// Se prefiere el original (Docus Definitivos) al draft. Cada PDF se manda una sola vez.
function notarPl(pls, clave, a, original) {
  if (a.getMimeType() !== 'application/pdf') return;
  const ya = pls[clave];
  if (!ya || (original && !ya.original)) pls[clave] = { a, original };
}

function enviarPls(pls) {
  const props = PropertiesService.getScriptProperties();
  const vistos = JSON.parse(props.getProperty('PL_LEIDOS') || '{}');
  let enviados = 0;
  Object.keys(pls).forEach(clave => {
    if (enviados >= 10) return;
    const a = pls[clave].a;
    const marca = a.getId() + '@' + a.getLastUpdated().getTime();
    if (vistos[clave] === marca) return;
    enviados++;
    const r = UrlFetchApp.fetch('https://plataforma-argreen.vercel.app/api/pl', {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      payload: JSON.stringify({ token: prop('TOKEN_SYNC'), clave, nombre: a.getName(),
        base64: Utilities.base64Encode(a.getBlob().getBytes()) }),
    });
    Logger.log('PL %s (%s): %s %s', clave, a.getName(), r.getResponseCode(), r.getContentText().slice(0, 200));
    // 422 = el PDF no tiene el Net Weight: no se reintenta hasta que cambie el archivo
    if (r.getResponseCode() < 300 || r.getResponseCode() === 422) vistos[clave] = marca;
  });
  props.setProperty('PL_LEIDOS', JSON.stringify(vistos));
}

function nombraBooking(nombre, booking) {
  const bk = String(booking || '').toUpperCase().split(/[\s,;/]+/).filter(n => n.length >= 6 && /\d{5,}/.test(n));
  const nom = String(nombre).toUpperCase();
  // El booking completo (COSU6472420940) o solo su número (6472420940)
  return bk.some(n => nom.indexOf(n) >= 0 || (n.match(/\d{6,}/g) || []).some(d => nom.indexOf(d) >= 0));
}

function subcarpetas(padre, re) {
  const out = [];
  const it = padre.getFolders();
  while (it.hasNext()) { const f = it.next(); if (re.test(f.getName())) out.push(f); }
  return out;
}

// ============================================================
// UTILIDADES
// ============================================================
function rpc(fn, body) {
  const url = prop('SUPABASE_URL').replace(/\/$/, '') + '/rest/v1/rpc/' + fn;
  const key = prop('SUPABASE_ANON_KEY');
  const r = UrlFetchApp.fetch(url, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { apikey: key, Authorization: 'Bearer ' + key }, payload: JSON.stringify(body),
  });
  if (r.getResponseCode() >= 300) throw new Error('Supabase ' + r.getResponseCode() + ': ' + r.getContentText().slice(0, 300));
  return JSON.parse(r.getContentText());
}

function prop(k) {
  const v = PropertiesService.getScriptProperties().getProperty(k);
  if (!v && k !== 'APP_URL') throw new Error('Falta la propiedad del script ' + k);
  return v;
}

function col(letra) {
  let n = 0;
  for (const ch of letra) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

// "CV 26-088 E" / "26-115 A" / "26-115A" -> "26-088E"
function norm(v) {
  const s = String(v === null || v === undefined ? '' : v).toUpperCase().replace(/^\s*CV/, '').replace(/\s+/g, '');
  const m = s.match(/^(\d{2}-\d{3})([A-Z])?$/);
  return m ? m[1] + (m[2] || '') : '';
}

function excluir(destino) {
  const d = String(destino || '').toLowerCase();
  return d !== '' && CONFIG.EXCLUIR_DESTINOS.some(x => d.indexOf(x) >= 0);
}

function txt(v) {
  if (v === null || v === undefined) return '';
  const s = String(v).replace(/\s+/g, ' ').trim();
  return s === '-' || s === '—' ? '' : s;
}
function num(v) { const n = Number(v); return v === '' || v === null || v === undefined || isNaN(n) ? null : n; }
function esSi(v) {
  const s = String(v || '').trim().toLowerCase();
  return s === 'si' || s === 'sí' || s === 'yes' || /^s[ií][\s(.,]/.test(s);
}
function esFecha(v) { return v instanceof Date && !isNaN(v.getTime()) && v.getFullYear() > 2000; }
function sinHora(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
function iso(d) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function isoOrNull(v) { return esFecha(v) ? iso(v) : null; }
// Celda de fecha de PROYECCION: puede ser fecha o texto con una o más fechas
// ("10/11/2026\n11/11/2026" = carga en dos días): se toma la primera.
function fechaCelda(v) {
  if (esFecha(v)) return iso(v);
  const m = String(v || '').match(/(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/);
  if (!m) return null;
  const hoy = new Date();
  let a = m[3] ? Number(m[3]) : hoy.getFullYear();
  if (a < 100) a += 2000;
  const d = new Date(a, Number(m[2]) - 1, Number(m[1]));
  return esFecha(d) && d.getDate() === Number(m[1]) ? iso(d) : null;
}
function sinAcentos(s) { return String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

// Para pruebas locales con Node
if (typeof module !== 'undefined') module.exports = { procesarVentasSim, esJuegoDrafts, APROBACION_CORTA, CAMBIOS_DRAFTS, armarCompras, columnasCompras, soloDraftBl, DDEE_OK, PROCEDER_ORIGINALES, NO_APRUEBA, armarMailDiario, armarDatos, norm, CONFIG, analizarMensajes, textoPropio, cvDeAsunto, cvDeAg, esAdjuntoDraftBl, esAdjuntoDraft, direcciones, cvsDeEnvio, APRUEBA_DRAFTS, DOCS_DRIVE, DRAFTS_DRIVE, RAIZ_DRIVE };
