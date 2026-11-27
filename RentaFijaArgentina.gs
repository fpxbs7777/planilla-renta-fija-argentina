/**
 * RENTA FIJA ARGENTINA — datos en vivo para cualquier Google Sheets.
 *
 * Autocontenido: pegá ESTE ÚNICO archivo en Extensiones > Apps Script de cualquier
 * Google Sheets y todo funciona (no depende de esta ni de otra planilla).
 *
 * Fuentes:
 *  · https://renta-fija-argentina.pages.dev — mismo motor y datos en vivo que la app
 *    (precios data912/BYMA, condiciones de emisión, índices BCRA, calificaciones).
 *    Público, solo lectura, sin claves.
 *  · API oficial de IOL (api.invertironline.com, doc: developers.invertironline.com),
 *    con TU usuario y contraseña: los escribís en el panel "IOL" del menú Datos en vivo,
 *    se guardan SOLO en PropertiesService de usuario (nunca en celdas, código ni logs),
 *    y el script llama DIRECTO a IOL (nada pasa por otros servidores). SOLO LECTURA.
 *
 * Contenido educativo. No constituye recomendación de inversión.
 *
 * Instalación:
 *   1) Extensiones > Apps Script > pegar este código > Guardar.
 *   2) Menú "Datos en vivo" > "1. Probar conexión" y autorizar los permisos.
 *   3) Usar las fórmulas. Para IOL: menú "Datos en vivo" > "Conectar IOL".
 *
 * Fórmulas (tasas en fracción: formato de celda "Porcentaje"; "sin dato" = no verificable):
 *   =PRECIO("AL30") =TIR("AL30") =TEM("AL30") =TNA("AL30") =CY("AL30") =PARIDAD("AL30")
 *   =DURACION("AL30") =DURMAC("AL30") =RATING("AL30") =VENCIMIENTO("AL30") =PROXIMOPAGO("AL30")
 *   =BONO("AL30";"tir")   =BONO_FILA(A2)   =BONO_FILA(A2;"precio,tir,rating")
 *   =FLUJO("AL30")   =TIR_DESDE_PRECIO("AL30";84000)   =PRECIO_PARA_TIR("AL30";0,18)
 *   =VALOR_CARTERA(A2:A10;B2:B10)   =LISTA("grupo:ONs")   =RFA_API("AL30")   =RFA_META()
 *   =IOL_COTIZACION("AL30")   =IOL_CARTERA()   =IOL_SALDO()   (requieren conectar IOL)
 */

// ================== CONFIGURACIÓN (editable) ==================
const RFA_URL = 'https://renta-fija-argentina.pages.dev/api/bonos';
const RFA_CACHE_SEG = 300;            // 5 minutos de caché (mismo dato que la app)
const RFA_HOJAS_REFRESH = ['Mi cartera', 'Comparador']; // hojas que actualiza "Actualizar ahora"
const RFA_AUTO_MINUTOS = 10;          // frecuencia de la actualización automática
const RFA_AUTO_HORA_DESDE = 10;       // horario de mercado ART (desde 10:00)
const RFA_AUTO_HORA_HASTA = 17;       // ...hasta 17:59, lunes a viernes
const IOL_BASE = 'https://api.invertironline.com';
// ==============================================================

const RFA_CAMPOS = {
  emisor: b => b.emisor, grupo: b => b.grupo, tipo: b => b.tipo,
  cotiza: b => b.cotiza, paga: b => b.paga,
  precio: b => b.precioVN100,
  tir: b => b.tir, tem: b => b.tem, tna: b => b.tna,
  cy: b => b.cy, paridad: b => b.paridad,
  durmac: b => b.durMac, duracion: b => b.durMod, convexidad: b => b.convex,
  tirpesos: b => b.tirPesoMEP,
  vencimiento: b => b.vencimiento,
  proximopago: b => b.proxPago ? b.proxPago.fecha : null,
  montopago: b => b.proxPago ? b.proxPago.monto : null,
  rating: b => b.rating ? b.rating.lp : null,
  ratingfecha: b => b.rating ? b.rating.fecha : null,
  ratingfuente: b => b.rating ? b.rating.fuente : null,
  operaciones: b => b.opsRueda,
  indice: b => b.indice, tipotasa: b => b.tipoTasa,
  fuenteprecio: b => b.fuentePrecio,
};

const RFA_ORDEN = [
  ['emisor', 'Emisor'], ['grupo', 'Grupo'], ['cotiza', 'Cotiza'],
  ['precio', 'Precio (VN 100)'], ['tir', 'TIR'], ['tem', 'TEM'], ['tna', 'TNA'],
  ['cy', 'CY'], ['paridad', 'Paridad'], ['durmac', 'Dur. Macaulay (años)'],
  ['duracion', 'Dur. modificada (años)'], ['convexidad', 'Convexidad'],
  ['tirpesos', 'TIR $ (MEP impl.)'], ['vencimiento', 'Vencimiento'],
  ['proximopago', 'Próximo pago'], ['montopago', 'Monto próximo pago (VN 1)'],
  ['rating', 'Rating'], ['ratingfecha', 'Rating fecha'], ['ratingfuente', 'Rating fuente'],
  ['operaciones', 'Operaciones rueda'], ['fuenteprecio', 'Fuente precio'],
];

// Columnas de la pestaña "Mi consulta" (las pedidas por la usuaria):
const RFA_COLS_CONSULTA = 'precio,cotiza,tir,tem,tna,paridad,duracion,cy,vencimiento,proximopago,rating,operaciones';

// ================== núcleo de datos ==================

function rfaFetch_(url) {
  const r = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  if (r.getResponseCode() !== 200)
    throw new Error('El servicio de datos respondió error ' + r.getResponseCode() + '. Probá de nuevo en un minuto.');
  return JSON.parse(r.getContentText());
}

function rfaBono_(ticker) {
  const tk = String(ticker || '').trim().toUpperCase();
  if (!tk) throw new Error('Poné un ticker, por ejemplo AL30');
  const cache = CacheService.getScriptCache();
  const hit = cache.get('rfa1_' + tk);
  if (hit) return JSON.parse(hit);
  const d = rfaFetch_(RFA_URL + '?ticker=' + encodeURIComponent(tk));
  const b = d.bonos && d.bonos[tk];
  if (!b) throw new Error('Ticker sin dato: ' + tk + ' (no figura en el universo de la app)');
  cache.put('rfa1_' + tk, JSON.stringify(b), RFA_CACHE_SEG);
  return b;
}

function rfaTodos_() {
  const cache = CacheService.getScriptCache();
  let s = '';
  for (let i = 0; i < 8; i++) {
    const p = cache.get('rfaTodos_' + i);
    if (p == null) break;
    s += p;
  }
  if (s) { try { return JSON.parse(s); } catch (e) {} }
  const d = rfaFetch_(RFA_URL);
  const txt = JSON.stringify(d);
  const obj = {};
  for (let i = 0; i < 8; i++) obj['rfaTodos_' + i] = txt.slice(i * 90000, (i + 1) * 90000);
  try { cache.putAll(obj, RFA_CACHE_SEG); } catch (e) {}
  return d;
}

function rfaValor_(b, campo) {
  const c = String(campo || '').toLowerCase().replace(/[^a-z]/g, '');
  const f = RFA_CAMPOS[c];
  if (!f) throw new Error('Campo desconocido: "' + campo + '". Opciones: ' + Object.keys(RFA_CAMPOS).join(', '));
  if (b.sinFicha && ['precio', 'fuenteprecio', 'cotiza', 'emisor', 'grupo', 'tipo', 'operaciones'].indexOf(c) < 0)
    return 'sin dato';
  const v = f(b);
  return v == null ? 'sin dato' : v;
}

function rfaCamposElegidos_(campos) {
  if (!campos) return RFA_ORDEN;
  return String(campos).split(',').map(x => x.toLowerCase().replace(/[^a-z]/g, '')).filter(Boolean).map(c => {
    const par = RFA_ORDEN.find(o => o[0] === c);
    if (!par) throw new Error('Columna desconocida: "' + c + '". Opciones: ' + RFA_ORDEN.map(o => o[0]).join(', '));
    return par;
  });
}

// ================== fórmulas RFA ==================

/** =BONO("AL30"; "tir") — un dato de un título. */
function BONO(ticker, campo) { return rfaValor_(rfaBono_(ticker), campo); }

/** =BONO_FILA(A2) o =BONO_FILA(A2; "precio,tir,rating") — fila que se desparrama. */
function BONO_FILA(ticker, campos) {
  const b = rfaBono_(ticker);
  return [rfaCamposElegidos_(campos).map(c => rfaValor_(b, c[0]))];
}

/** =BONO_ENCABEZADOS() — encabezados en el mismo orden que BONO_FILA. */
function BONO_ENCABEZADOS(campos) { return [rfaCamposElegidos_(campos).map(c => c[1])]; }

function PRECIO(t)      { return BONO(t, 'precio'); }
function TIR(t)         { return BONO(t, 'tir'); }
function TEM(t)         { return BONO(t, 'tem'); }
function TNA(t)         { return BONO(t, 'tna'); }
function CY(t)          { return BONO(t, 'cy'); }
function PARIDAD(t)     { return BONO(t, 'paridad'); }
function DURACION(t)    { return BONO(t, 'duracion'); }
function DURMAC(t)      { return BONO(t, 'durmac'); }
function CONVEXIDAD(t)  { return BONO(t, 'convexidad'); }
function RATING(t)      { return BONO(t, 'rating'); }
function RATINGFECHA(t) { return BONO(t, 'ratingfecha'); }
function VENCIMIENTO(t) { return BONO(t, 'vencimiento'); }
function PROXIMOPAGO(t) { return BONO(t, 'proximopago'); }
function EMISOR(t)      { return BONO(t, 'emisor'); }
function TIRPESOS(t)    { return BONO(t, 'tirpesos'); }
function OPERACIONES(t) { return BONO(t, 'operaciones'); }

/** =FLUJO("AL30") — cronograma de pagos futuros (fecha, pago, renta, amortización, residual, estimado). */
function FLUJO(ticker) {
  const b = rfaBono_(ticker);
  if (b.sinFicha || !b.flujos || !b.flujos.length) return [['sin dato']];
  const filas = [['Fecha', 'Pago total (VN 1)', 'Renta', 'Amortización', 'Residual antes', 'Estimado']];
  for (const x of b.flujos)
    filas.push([x.fecha, x.monto, x.renta, x.amort, x.residualAntes, x.estimado ? 'sí (tasa estimada)' : 'no']);
  return filas;
}

// ---- cálculo inverso (mismo motor que la app: NPV ACT/365 sobre precio sucio) ----

function rfaPfMetricas_(b, precioVN100) {
  const vn = b.vnFactor || 1;
  const precioVN1 = precioVN100 / (100 * vn);
  const usdFlow = b.monedaFlujo === 'USD';
  const pxUSD = b.cotizaUSD;
  let pf = precioVN1;
  if (usdFlow && !pxUSD) {
    if (b.parEspeciePx != null) pf = b.parEspeciePx / (100 * vn);
    else if (b.fxRef) pf = precioVN1 / b.fxRef;
  }
  if (!usdFlow && pxUSD && b.mep) pf = precioVN1 * b.mep;
  return b.ratioIndice ? pf / b.ratioIndice : pf;
}

function rfaPrecioDesdePf_(b, pfMetricas) {
  const vn = b.vnFactor || 1;
  const pf = b.ratioIndice ? pfMetricas * b.ratioIndice : pfMetricas;
  let precioVN1 = pf;
  if (b.monedaFlujo === 'USD' && !b.cotizaUSD && b.fxRef) precioVN1 = pf * b.fxRef;
  return precioVN1 * 100 * vn;
}

function rfaNpv_(tir, flujos, fechaLiq) {
  const t0 = new Date(fechaLiq);
  let v = 0;
  for (const f of flujos) {
    const t = (new Date(f.fecha + 'T00:00:00Z') - t0) / 86400000 / 365;
    if (t <= 0) continue;
    v += f.monto / Math.pow(1 + tir, t);
  }
  return v;
}

/** =TIR_DESDE_PRECIO("AL30"; 84000) — TIR si pagaras ese precio (VN 100, moneda de pantalla). */
function TIR_DESDE_PRECIO(ticker, precio) {
  const b = rfaBono_(ticker);
  if (b.sinFicha || !b.flujos || !b.flujos.length) return 'sin dato';
  const objetivo = rfaPfMetricas_(b, Number(precio));
  if (!(objetivo > 0)) return 'sin dato';
  let lo = -0.95, hi = 10;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (rfaNpv_(mid, b.flujos, b.fechaLiq) > objetivo) lo = mid; else hi = mid;
  }
  const tir = (lo + hi) / 2;
  return Math.abs(rfaNpv_(tir, b.flujos, b.fechaLiq) - objetivo) / objetivo > 0.001 ? 'no converge' : tir;
}

/** =PRECIO_PARA_TIR("AL30"; 0,18) — precio (VN 100, moneda de pantalla) que implica esa TIR. */
function PRECIO_PARA_TIR(ticker, tir) {
  const b = rfaBono_(ticker);
  if (b.sinFicha || !b.flujos || !b.flujos.length) return 'sin dato';
  return rfaPrecioDesdePf_(b, rfaNpv_(Number(tir), b.flujos, b.fechaLiq));
}

/** =VALOR_CARTERA(A2:A10; B2:B10) — tickers y valores nominales: valor por posición y total por moneda. */
function VALOR_CARTERA(rangoTickers, rangoCantidades) {
  const tks = (Array.isArray(rangoTickers) ? rangoTickers : [[rangoTickers]]).map(r => Array.isArray(r) ? r[0] : r);
  const vns = (Array.isArray(rangoCantidades) ? rangoCantidades : [[rangoCantidades]]).map(r => Array.isArray(r) ? r[0] : r);
  const filas = [['Ticker', 'VN', 'Precio (VN 100)', 'Moneda', 'Valor de mercado']];
  for (let i = 0; i < tks.length; i++) {
    const tk = String(tks[i] || '').trim();
    if (!tk) continue;
    const b = rfaBono_(tk);
    const vn = Number(vns[i]) || 0;
    if (b.precioVN100 == null) { filas.push([tk.toUpperCase(), vn, 'sin dato', b.cotiza || 'sin dato', 'sin dato']); continue; }
    filas.push([tk.toUpperCase(), vn, b.precioVN100, b.cotiza || 'sin dato', b.precioVN100 / 100 * vn]);
  }
  const porMoneda = {};
  for (let i = 1; i < filas.length; i++)
    if (typeof filas[i][4] === 'number') porMoneda[filas[i][3]] = (porMoneda[filas[i][3]] || 0) + filas[i][4];
  for (const m of Object.keys(porMoneda)) filas.push(['TOTAL ' + m, '', '', '', porMoneda[m]]);
  return filas;
}

/**
 * =LISTA("grupo:ONs") — universo filtrado. Criterios por coma:
 *   grupo:ONs|Soberanos|Provinciales|Letras · moneda:$|u$s · rating:AAA (contiene) · minops:20
 * Devuelve ticker, emisor, grupo, cotiza, precio, TIR, rating — ordenado por liquidez (operaciones).
 */
function LISTA(criterios) {
  const d = rfaTodos_();
  const crit = String(criterios || '').toLowerCase().split(',').map(x => x.trim()).filter(Boolean);
  let arr = Object.keys(d.bonos).map(k => d.bonos[k]);
  for (const c of crit) {
    const [k, v] = c.split(':').map(x => x.trim());
    if (k === 'grupo') arr = arr.filter(b => (b.grupo || '').toLowerCase().indexOf(v) >= 0);
    else if (k === 'moneda') arr = arr.filter(b => (b.cotiza || '') === v.replace('us$', 'u$s'));
    else if (k === 'rating') arr = arr.filter(b => b.rating && b.rating.lp && b.rating.lp.toLowerCase().indexOf(v) >= 0);
    else if (k === 'minops') arr = arr.filter(b => (b.opsRueda || 0) >= Number(v));
  }
  arr.sort((a, b2) => (b2.opsRueda || 0) - (a.opsRueda || 0));
  const filas = [['Ticker', 'Emisor', 'Grupo', 'Cotiza', 'Precio (VN 100)', 'TIR', 'Rating']];
  for (const b of arr)
    filas.push([b.ticker, b.emisor, b.grupo, b.cotiza || 'sin dato',
      b.precioVN100 != null ? b.precioVN100 : 'sin dato',
      b.tir != null ? b.tir : 'sin dato',
      b.rating ? b.rating.lp : 'sin dato']);
  return filas;
}

/** =RFA_API("AL30") — JSON crudo del API (un ticker) o =RFA_API() el universo. Para armar lo que quieras. */
function RFA_API(ticker) {
  return JSON.stringify(ticker ? rfaBono_(ticker) : rfaTodos_(), null, 1);
}

/** =RFA_META() — fecha de liquidación T+1, MEP implícito, fuentes. */
function RFA_META() {
  const d = rfaTodos_();
  return [['Fecha de liquidación (T+1)', d.meta.fechaLiquidacion],
          ['MEP implícito (AL30/AL30D)', d.meta.mep],
          ['Datos generados', d.meta.generado],
          ['Fuentes', d.meta.fuentes]];
}

// ================== actualización de hojas ==================

// Columnas de la planilla que se rellenan con datos en vivo (por nombre de encabezado):
const RFA_MAPA_COLS = {
  'precio (vn 100)': 'precio', 'tir anual': 'tir', 'tir $ (mep impl.)': 'tirpesos',
  'paridad': 'paridad', 'dur. mod.': 'duracion', 'vencimiento': 'vencimiento',
  'próximo cobro': 'proximopago', 'rating': 'rating', 'ops rueda': 'operaciones',
};

/** Menú "Actualizar ahora": reescribe las columnas de datos de las hojas configuradas. */
function RFA_REFRESH() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  CacheService.getScriptCache().removeAll(['rfa1_', 'rfaTodos_']);
  const d = rfaTodos_();
  const ahora = Utilities.formatDate(new Date(), 'America/Argentina/Buenos_Aires', 'dd/MM/yyyy HH:mm');
  let hojas = 0, celdas = 0;
  for (const nombre of RFA_HOJAS_REFRESH) {
    const h = ss.getSheetByName(nombre);
    if (!h) continue;
    const datos = h.getDataRange().getValues();
    let filaEnc = -1;
    for (let i = 0; i < Math.min(datos.length, 12); i++)
      if (String(datos[i][0]).trim().toLowerCase() === 'ticker') { filaEnc = i; break; }
    if (filaEnc < 0) continue;
    const enc = datos[filaEnc].map(x => String(x).trim().toLowerCase());
    const colTicker = 0;
    const colVN = enc.indexOf('vn');
    const colValor = enc.indexOf('valor de mercado');
    const colMonto = enc.indexOf('monto próx. cobro');
    const colMap = {};
    enc.forEach((e, i) => { if (RFA_MAPA_COLS[e]) colMap[i] = RFA_MAPA_COLS[e]; });
    const ultimaCol = Math.max.apply(null, Object.keys(colMap).map(Number).concat([colValor, colMonto]).filter(x => x >= 0));
    for (let i = filaEnc + 1; i < datos.length; i++) {
      const tk = String(datos[i][colTicker] || '').trim().toUpperCase();
      if (!tk || !/^[A-Z0-9]{3,10}$/.test(tk)) continue;
      const b = d.bonos[tk];
      if (!b) continue;
      const vn = colVN >= 0 ? Number(datos[i][colVN]) || 0 : 0;
      const escribir = (col, valor) => { if (col >= 0 && valor !== undefined) { h.getRange(i + 1, col + 1).setValue(valor == null ? 'sin dato' : valor); celdas++; } };
      for (const col in colMap) {
        let v = rfaValor_(b, colMap[col]);
        escribir(Number(col), v === 'sin dato' ? 'sin dato' : v);
      }
      if (colValor >= 0 && b.precioVN100 != null) escribir(colValor, b.precioVN100 / 100 * vn);
      if (colMonto >= 0) escribir(colMonto, b.proxPago ? b.proxPago.monto * vn : 'sin dato');
    }
    h.getRange(filaEnc + 1, ultimaCol + 3).setValue('Actualizado: ' + ahora + ' (datos en vivo)');
    hojas++;
  }
  SpreadsheetApp.getActiveSpreadsheet().toast(
    hojas + ' hoja(s) actualizadas, ' + celdas + ' celdas. Liquidación T+1: ' + d.meta.fechaLiquidacion,
    'Datos en vivo');
}

/** Trigger: corre solo en horario de mercado ART (lunes a viernes). */
function RFA_AUTO() {
  const ahora = new Date();
  const art = new Date(ahora.toLocaleString('en-US', { timeZone: 'America/Argentina/Buenos_Aires' }));
  const dia = art.getDay(), hora = art.getHours();
  if (dia === 0 || dia === 6) return;
  if (hora < RFA_AUTO_HORA_DESDE || hora > RFA_AUTO_HORA_HASTA) return;
  RFA_REFRESH();
}

/** Menú: activa la actualización automática cada RFA_AUTO_MINUTOS en horario de mercado. */
function RFA_AUTO_ON() {
  RFA_AUTO_OFF();
  ScriptApp.newTrigger('RFA_AUTO').timeBased().everyMinutes(RFA_AUTO_MINUTOS).create();
  SpreadsheetApp.getActiveSpreadsheet().toast(
    'Actualización automática activada: cada ' + RFA_AUTO_MINUTOS + ' min en horario de mercado (lun-vie ' +
    RFA_AUTO_HORA_DESDE + '-' + (RFA_AUTO_HORA_HASTA + 1) + ' h).', 'Datos en vivo');
}

/** Menú: desactiva la actualización automática. */
function RFA_AUTO_OFF() {
  for (const t of ScriptApp.getProjectTriggers())
    if (t.getHandlerFunction() === 'RFA_AUTO') ScriptApp.deleteTrigger(t);
}

// ================== instaladores de pestañas ==================

/** Crea/repara la pestaña "Mi consulta": tickers en A, columnas solas a la derecha. */
function RFA_CREAR_MI_CONSULTA() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let h = ss.getSheetByName('Mi consulta');
  if (!h) h = ss.insertSheet('Mi consulta');
  h.clearContents().clearFormats();
  const cols = rfaCamposElegidos_(RFA_COLS_CONSULTA);
  h.getRange(1, 1).setValue('Ticker');
  h.getRange(1, 2, 1, cols.length).setValues([cols.map(c => c[1])]);
  const formula = '=IF($A2="","",BONO_FILA($A2,"' + RFA_COLS_CONSULTA + '"))';
  for (let i = 2; i <= 60; i++) h.getRange(i, 2).setFormula(formula.replace(/\$A2/g, '$A' + i));
  h.getRange(1, 1, 1, cols.length + 1).setFontWeight('bold').setBackground('#123b33').setFontColor('#ffffff');
  h.setFrozenRows(1);
  // formato porcentaje a TIR/TEM/TNA/CY/Paridad
  cols.forEach((c, i) => {
    if (['tir', 'tem', 'tna', 'cy', 'paridad'].indexOf(c[0]) >= 0)
      h.getRange(2, i + 2, 59, 1).setNumberFormat('0.00%');
  });
  h.getRange(1, 1, 60, 1).setBackground('#f3faf7');
  h.getRange(64, 1).setValue('Escribí un ticker en la columna A (ej.: AL30) y las columnas se completan solas con datos en vivo. Fuentes y fechas: menú Datos en vivo > Probar conexión, o =RFA_META(). Contenido educativo. No constituye recomendación de inversión.');
  h.setColumnWidth(1, 110);
  h.autoResizeColumns(2, cols.length);
  ss.setActiveSheet(h);
}

/** Crea/repara la pestaña "Ayuda" con la documentación de cada función. */
function RFA_CREAR_AYUDA() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let h = ss.getSheetByName('Ayuda');
  if (!h) h = ss.insertSheet('Ayuda');
  h.clearContents();
  const filas = [
    ['Renta Fija Argentina — funciones de esta planilla', ''],
    ['Los datos vienen del mismo motor que la app https://renta-fija-argentina.pages.dev (precios data912/BYMA en vivo, liquidación T+1). "sin dato" = no verificable, no se infiere. Contenido educativo. No constituye recomendación de inversión.', ''],
    ['', ''],
    ['FUNCIÓN', 'EJEMPLO Y QUÉ DEVUELVE'],
    ['=PRECIO(ticker)', '=PRECIO("AL30") → precio técnico por VN 100, moneda de pantalla'],
    ['=TIR(ticker)', '=TIR("AL30") → TIR anual (fracción: dar formato Porcentaje)'],
    ['=TEM(ticker) / =TNA(ticker)', '=TEM("S30N6") → TEM = (1+TIR)^(1/12)−1; TNA = TEM×12'],
    ['=CY(ticker)', 'Renta anual vigente sobre precio limpio'],
    ['=PARIDAD(ticker)', 'Precio / valor técnico (fracción)'],
    ['=DURACION(ticker) / =DURMAC(ticker)', 'Duration modificada y Macaulay, en años'],
    ['=RATING(ticker)', 'Calificación (de clase si difiere de la del emisor), con agencia y fecha en =BONO(t;"ratingfecha") y =BONO(t;"ratingfuente")'],
    ['=VENCIMIENTO(ticker)', 'Fecha de vencimiento'],
    ['=PROXIMOPAGO(ticker)', 'Fecha del próximo pago'],
    ['=BONO(ticker; campo)', '=BONO("AL30";"tir") → cualquier campo: ' + Object.keys(RFA_CAMPOS).join(', ')],
    ['=BONO_FILA(ticker; columnas)', '=BONO_FILA(A2;"precio,tir,rating") → fila con las columnas elegidas (vacío = todas)'],
    ['=FLUJO(ticker)', '=FLUJO("AL30") → cronograma de pagos futuros como tabla'],
    ['=TIR_DESDE_PRECIO(ticker; precio)', '=TIR_DESDE_PRECIO("AL30";84000) → TIR si pagaras ese precio'],
    ['=PRECIO_PARA_TIR(ticker; tir)', '=PRECIO_PARA_TIR("AL30";0,18) → precio que implica esa TIR'],
    ['=VALOR_CARTERA(tickers; cantidades)', '=VALOR_CARTERA(A2:A10;B2:B10) → valor de mercado por posición y total por moneda'],
    ['=LISTA(criterios)', '=LISTA("grupo:ONs,minops:100") → universo filtrado (grupo/moneda/rating/minops), ordenado por liquidez'],
    ['=RFA_API(ticker?)', 'JSON crudo del servicio para armar lo que quieras'],
    ['=RFA_META()', 'Fecha de liquidación T+1, MEP implícito y fuentes'],
    ['', ''],
    ['IOL (tu cuenta, solo lectura)', 'Menú Datos en vivo > Conectar IOL. Usuario y contraseña se guardan SOLO en las propiedades de tu usuario de esta planilla. =IOL_COTIZACION("AL30"), =IOL_CARTERA() (solo renta fija), =IOL_SALDO()'],
    ['Actualización', 'Menú Datos en vivo > Actualizar ahora reescribe las columnas de datos de Mi cartera y Comparador. "Activar actualización automática" la repite cada ' + RFA_AUTO_MINUTOS + ' min en horario de mercado.'],
  ];
  h.getRange(1, 1, filas.length, 2).setValues(filas.map(r => r.map(v => typeof v === 'string' && v.charAt(0) === '=' ? "'" + v : v)));
  h.getRange(1, 1).setFontWeight('bold').setFontSize(13);
  h.getRange(4, 1, 1, 2).setFontWeight('bold').setBackground('#123b33').setFontColor('#ffffff');
  h.setColumnWidth(1, 260); h.setColumnWidth(2, 700);
}

// ================== IOL (API oficial, solo lectura) ==================

function iolProp_() { return PropertiesService.getUserProperties(); }

/** Sidebar: ella escribe usuario y contraseña acá; nunca por chat. */
function IOL_ABRIR_PANEL() {
  const html = HtmlService.createHtmlOutput(IOL_PANEL_HTML)
    .setTitle('Conectar IOL (solo lectura)');
  SpreadsheetApp.getUi().showSidebar(html);
}

/** Llamada desde el panel. Guarda en PropertiesService de USUARIO (no celdas, no código, no logs). */
function IOL_GUARDAR_CRED(usuario, clave) {
  if (!usuario || !clave) return 'Completá usuario y contraseña.';
  const r = UrlFetchApp.fetch(IOL_BASE + '/token', {
    method: 'post',
    contentType: 'application/x-www-form-urlencoded',
    payload: 'grant_type=password&username=' + encodeURIComponent(usuario) + '&password=' + encodeURIComponent(clave),
    muteHttpExceptions: true,
  });
  if (r.getResponseCode() !== 200) return 'IOL rechazó el usuario o la contraseña (o la cuenta no tiene la API habilitada: Mi Cuenta > Personalización > APIs en invertironline.com).';
  const t = JSON.parse(r.getContentText());
  iolProp_().setProperties({
    iol_user: usuario, iol_pass: clave,
    iol_token: t.access_token, iol_refresh: t.refresh_token || '',
    iol_exp: String(Date.now() + (t.expires_in || 899) * 1000),
  }, true);
  return 'ok';
}

/** Borra credenciales y tokens (botón "Cerrar sesión" del panel). */
function IOL_SALIR() {
  iolProp_().deleteAllProperties();
  return 'ok';
}

function IOL_ESTADO() {
  return iolProp_().getProperty('iol_token') ? 'Conectada como ' + iolProp_().getProperty('iol_user') : 'Sin conectar';
}

function iolToken_() {
  const p = iolProp_();
  let tok = p.getProperty('iol_token');
  const exp = Number(p.getProperty('iol_exp') || 0);
  if (tok && Date.now() < exp - 30000) return tok;
  const r = UrlFetchApp.fetch(IOL_BASE + '/token', {
    method: 'post',
    contentType: 'application/x-www-form-urlencoded',
    payload: 'grant_type=refresh_token&refresh_token=' + encodeURIComponent(p.getProperty('iol_refresh') || ''),
    muteHttpExceptions: true,
  });
  if (r.getResponseCode() === 200) {
    const t = JSON.parse(r.getContentText());
    p.setProperties({ iol_token: t.access_token, iol_refresh: t.refresh_token || '', iol_exp: String(Date.now() + (t.expires_in || 899) * 1000) });
    return t.access_token;
  }
  // refresh vencido: re-login con lo guardado en el panel
  const u = p.getProperty('iol_user'), c = p.getProperty('iol_pass');
  if (!u || !c) throw new Error('IOL no conectada: menú Datos en vivo > Conectar IOL.');
  const r2 = UrlFetchApp.fetch(IOL_BASE + '/token', {
    method: 'post',
    contentType: 'application/x-www-form-urlencoded',
    payload: 'grant_type=password&username=' + encodeURIComponent(u) + '&password=' + encodeURIComponent(c),
    muteHttpExceptions: true,
  });
  if (r2.getResponseCode() !== 200) throw new Error('IOL: sesión vencida y no se pudo renovar. Volvé a conectar desde el menú Datos en vivo > Conectar IOL.');
  const t2 = JSON.parse(r2.getContentText());
  p.setProperties({ iol_token: t2.access_token, iol_refresh: t2.refresh_token || '', iol_exp: String(Date.now() + (t2.expires_in || 899) * 1000) });
  return t2.access_token;
}

function iolGet_(path) {
  const r = UrlFetchApp.fetch(IOL_BASE + path, {
    headers: { Authorization: 'Bearer ' + iolToken_() },
    muteHttpExceptions: true,
  });
  if (r.getResponseCode() === 401) throw new Error('IOL: credenciales rechazadas. Conectá de nuevo desde el menú.');
  if (r.getResponseCode() !== 200) throw new Error('IOL respondió error ' + r.getResponseCode() + '.');
  return JSON.parse(r.getContentText());
}

/** =IOL_COTIZACION("AL30") — último precio de IOL. Campos extra: =IOL_COTIZACION("AL30";"puntas") */
function IOL_COTIZACION(ticker, campo) {
  const d = iolGet_('/api/v2/bCBA/Titulos/' + encodeURIComponent(String(ticker).toUpperCase()) + '/Cotizacion');
  const c = String(campo || 'ultimoprecio').toLowerCase();
  if (c === 'json') return JSON.stringify(d, null, 1);
  const mapa = { ultimoprecio: d.ultimoPrecio, precio: d.ultimoPrecio, apertura: d.apertura, maximo: d.maximo, minimo: d.minimo, cierreanterior: d.cierreAnterior, volumen: d.volumenNominal, operaciones: d.cantidadOperaciones, puntas: d.puntas ? JSON.stringify(d.puntas) : 'sin puntas', fecha: d.fechaHora };
  return mapa[c] != null ? mapa[c] : 'sin dato';
}

/** =IOL_SALDO() — estado de cuenta: disponible, comprometido y total por moneda. */
function IOL_SALDO() {
  const d = iolGet_('/api/v2/estadocuenta');
  const filas = [['Moneda', 'Disponible', 'Comprometido', 'Saldo total']];
  for (const c of (d.cuentas || []))
    filas.push([c.moneda, c.disponible, c.comprometido, c.saldo]);
  return filas.length > 1 ? filas : [['sin dato']];
}

/**
 * =IOL_CARTERA() — TU cartera, SOLO renta fija (títulos públicos, letras, ONs, provinciales),
 * cruzada con TIR, paridad y duration del motor de la app.
 * Los FCI van aparte: la API no distingue cuáles son de renta fija.
 * Acciones y CEDEARs no se muestran.
 */
function IOL_CARTERA() {
  const d = iolGet_('/api/v2/portafolio/argentina');
  const universo = rfaTodos_().bonos;
  const filas = [['Ticker', 'Descripción', 'Tipo IOL', 'Tenencia', 'Precio IOL', 'Valuación', 'Moneda', 'TIR', 'Paridad', 'Dur. mod.']];
  const fci = [];
  for (const a of (d.activos || [])) {
    const t = a.titulo || {};
    const tk = (t.simbolo || '').toUpperCase();
    const tipo = t.tipo || '';
    const esRF = !!universo[tk];
    if (!esRF) {
      if (/fondo/i.test(tipo)) fci.push([tk, t.descripcion, tipo, a.cantidad, a.ultimoPrecio, a.valorizado, t.moneda]);
      continue;
    }
    const b = universo[tk];
    filas.push([tk, t.descripcion, tipo, a.cantidad, a.ultimoPrecio, a.valorizado, t.moneda,
      b.tir != null ? b.tir : 'sin dato',
      b.paridad != null ? b.paridad : 'sin dato',
      b.durMod != null ? b.durMod : 'sin dato']);
  }
  if (fci.length) {
    filas.push(['', '', '', '', '', '', '', '', '', '']);
    filas.push(['FCI (la API no distingue renta fija)', '', '', '', '', '', '', '', '', '']);
    for (const x of fci) filas.push(x.concat(['', '', '']));
  }
  return filas.length > 1 ? filas : [['sin posiciones de renta fija']];
}

// Panel lateral (HTML embebido para que este archivo siga siendo autocontenido):
const IOL_PANEL_HTML = `<!DOCTYPE html><html><head><base target="_top"><style>
body{font-family:Roboto,Arial,sans-serif;padding:14px;color:#123b33}
input{width:100%;box-sizing:border-box;margin:4px 0 10px;padding:8px;border:1px solid #9dbfb6;border-radius:6px}
button{width:100%;padding:9px;border:0;border-radius:6px;background:#123b33;color:#fff;cursor:pointer;margin-top:6px}
button.sec{background:#fff;color:#123b33;border:1px solid #123b33}
small{color:#56756d}#estado{margin-top:12px;font-size:13px}
</style></head><body>
<h3>Conectar IOL (solo lectura)</h3>
<small>Usuario y contraseña de invertironline.com. Se guardan solo en las propiedades de TU usuario de esta planilla (nunca en celdas, código ni logs). El script habla directo con la API oficial de IOL; nada pasa por otros servidores. Requiere la API habilitada: Mi Cuenta &gt; Personalización &gt; APIs.</small>
<label>Usuario</label><input id="u" autocomplete="off">
<label>Contraseña</label><input id="p" type="password" autocomplete="off">
<button onclick="guardar()">Conectar</button>
<button class="sec" onclick="salir()">Cerrar sesión / borrar credenciales</button>
<div id="estado"></div>
<script>
function guardar(){
  document.getElementById('estado').textContent='Conectando...';
  google.script.run.withSuccessHandler(function(r){
    document.getElementById('estado').textContent = r==='ok' ? 'Conectada. Ya podés usar =IOL_COTIZACION, =IOL_CARTERA, =IOL_SALDO.' : r;
  }).IOL_GUARDAR_CRED(document.getElementById('u').value, document.getElementById('p').value);
}
function salir(){
  google.script.run.withSuccessHandler(function(){
    document.getElementById('estado').textContent='Sesión cerrada y credenciales borradas.';
  }).IOL_SALIR();
}
google.script.run.withSuccessHandler(function(r){document.getElementById('estado').textContent=r;}).IOL_ESTADO();
</script></body></html>`;

// ================== menú ==================

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Datos en vivo')
    .addItem('1. Probar conexión', 'RFA_ACTIVAR')
    .addItem('Actualizar ahora', 'RFA_REFRESH')
    .addItem('Activar actualización automática (cada ' + RFA_AUTO_MINUTOS + ' min)', 'RFA_AUTO_ON')
    .addItem('Desactivar actualización automática', 'RFA_AUTO_OFF')
    .addSeparator()
    .addItem('Crear pestaña "Mi consulta"', 'RFA_CREAR_MI_CONSULTA')
    .addItem('Crear pestaña "Ayuda"', 'RFA_CREAR_AYUDA')
    .addSeparator()
    .addItem('Conectar IOL', 'IOL_ABRIR_PANEL')
    .addItem('Cerrar sesión IOL', 'IOL_SALIR')
    .addToUi();
}

/** Paso 1 del menú: autoriza y prueba la conexión con el servicio de datos. */
function RFA_ACTIVAR() {
  const t = TIR('AL30');
  SpreadsheetApp.getActiveSpreadsheet().toast('Servicio conectado. AL30 TIR: ' +
    (typeof t === 'number' ? (t * 100).toFixed(2) + '%' : t), 'Datos en vivo');
}

/** Borra la caché (los datos se vuelven a pedir al servicio). */
function RFA_ACTUALIZAR() {
  CacheService.getScriptCache().removeAll(['rfa1_', 'rfaTodos_']);
  SpreadsheetApp.getActiveSpreadsheet().toast('Listo: los datos se vuelven a pedir al servicio.', 'Datos en vivo');
}
