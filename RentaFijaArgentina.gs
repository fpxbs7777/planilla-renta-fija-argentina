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
 * Cotizaciones: NO hay ningún precio escrito en el código. Todo se pide en vivo al servicio de la app
 * (data912/BYMA; caché de 5 minutos) y funciona SIN usuario ni contraseña. Conectar IOL es opcional y
 * sirve solo para ver TU cuenta (cartera, saldo, cotización IOL). Lo único fijo son las dos celdas de
 * capital de ejemplo (1.000.000 $ y 1.000 u$s) que podés editar.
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
 *   =FLUJO("AL30")   =FLUJOS_CONSULTA('Mi consulta'!A2:A31;1000000;1000)   =COBROS_MENSUALES('Mi consulta'!A2:A31;1000000;1000)   =TIR_DESDE_PRECIO("AL30";84000)   =PRECIO_PARA_TIR("AL30";0,18)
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
  // ficha del título (datos de la ficha técnica oficial que publica el servicio)
  valortecnico: b => b.vt, devengado: b => b.devengado, monedaflujo: b => b.monedaFlujo,
  // derivados del cronograma oficial de pagos (no se inventa nada: sin flujo = "sin dato")
  npagos: b => rfaFl_(b) ? b.flujos.length : null,
  primerpago: b => rfaFl_(b) ? b.flujos[0].fecha : null,
  ultimopago: b => rfaFl_(b) ? b.flujos[b.flujos.length - 1].fecha : null,
  frecuencia: b => rfaFrecuencia_(b),
  cuponperiodo: b => rfaFl_(b) && b.flujos[0].residualAntes ? b.flujos[0].renta / b.flujos[0].residualAntes : null,
  amortizacion: b => rfaAmort_(b),
  // ficha oficial ampliada (el servicio devuelve "s/d" cuando no la tiene)
  emision: b => rfaSd_(b.emision), cuponnominal: b => b.cuponNominalAnual == null ? null : b.cuponNominalAnual,
  base: b => rfaSd_(b.base), jurisdiccion: b => rfaSd_(b.jurisdiccion), ley: b => rfaSd_(b.leyAplicable),
  denominacionminima: b => rfaSd_(b.denominacionMinima), agentepago: b => rfaSd_(b.agentePago),
  monedacotizacion: b => rfaMonedaCotiza_(b),
  fuentemoneda: b => rfaSd_(b.monedaCotizacionFuente),
  fuentefila: b => 'App Renta Fija Argentina · ' + (b.fuentePrecio || 'sin dato') + ' · generado ' + (b._gen ? Utilities.formatDate(new Date(b._gen), 'America/Argentina/Buenos_Aires', 'dd/MM/yyyy HH:mm') : 'sin dato') + ' ART',
};

function rfaSd_(v) { return v == null || v === '' || v === 's/d' ? null : v; }

function rfaFl_(b) { return b && !b.sinFicha && b.flujos && b.flujos.length > 0; }

function rfaFrecuencia_(b) {
  if (b.frecuenciaMeses) return ({ 1: 'Mensual', 3: 'Trimestral', 6: 'Semestral', 12: 'Anual' })[b.frecuenciaMeses] || ('Cada ' + b.frecuenciaMeses + ' meses');
  if (!rfaFl_(b)) return null;
  if (b.flujos.length < 2) return 'Pago único';
  const f = b.flujos, gaps = [];
  for (let i = 1; i < f.length; i++) gaps.push((new Date(f[i].fecha) - new Date(f[i - 1].fecha)) / 86400000);
  gaps.sort((x, y) => x - y);
  const m = Math.round(gaps[Math.floor(gaps.length / 2)] / 30.4375);
  return ({ 1: 'Mensual', 3: 'Trimestral', 6: 'Semestral', 12: 'Anual' })[m] || ('Cada ' + m + ' meses');
}

function rfaAmort_(b) {
  if (!rfaFl_(b)) return null;
  const n = b.flujos.filter(x => x.amort > 1e-9).length;
  if (n === 0) return 'sin dato';
  if (n === 1 && b.flujos[b.flujos.length - 1].amort > 1e-9) return 'Al vencimiento';
  return 'En ' + n + ' cuotas';
}

const RFA_ORDEN = [
  ['emisor', 'Emisor'], ['grupo', 'Grupo'], ['cotiza', 'Cotiza'],
  ['precio', 'Precio (VN 100)'], ['tir', 'TIR'], ['tem', 'TEM'], ['tna', 'TNA'],
  ['cy', 'CY'], ['paridad', 'Paridad'], ['durmac', 'Dur. Macaulay (años)'],
  ['duracion', 'Dur. modificada (años)'], ['convexidad', 'Convexidad'],
  ['tirpesos', 'TIR $ (MEP impl.)'], ['vencimiento', 'Vencimiento'],
  ['proximopago', 'Próximo pago'], ['montopago', 'Monto próximo pago (VN 1)'],
  ['rating', 'Rating'], ['ratingfecha', 'Rating fecha'], ['ratingfuente', 'Rating fuente'],
  ['operaciones', 'Operaciones rueda'], ['fuenteprecio', 'Fuente precio'],
  ['tipo', 'Tipo'], ['paga', 'Moneda de pago'], ['tipotasa', 'Tipo de tasa'], ['indice', 'Índice'],
  ['valortecnico', 'Valor técnico (VN 1)'], ['devengado', 'Interés corrido (VN 1)'],
  ['monedaflujo', 'Moneda del flujo'], ['monedacotizacion', 'Moneda de cotización'],
  ['emision', 'Fecha de emisión'], ['cuponnominal', 'Cupón nominal anual'], ['base', 'Base de cálculo'],
  ['jurisdiccion', 'Jurisdicción'], ['ley', 'Ley aplicable'], ['denominacionminima', 'Denominación mínima'],
  ['agentepago', 'Agente de pago'], ['fuentemoneda', 'Fuente moneda cotización'], ['fuentefila', 'Fuente y hora de los datos'], ['frecuencia', 'Frecuencia de pago'],
  ['cuponperiodo', 'Cupón del próx. período (s/ residual)'], ['amortizacion', 'Amortización'],
  ['npagos', 'Pagos restantes'], ['primerpago', 'Primer pago'], ['ultimopago', 'Último pago'],
];

// Columnas de la pestaña "Mi consulta" (las pedidas por la usuaria):
const RFA_FILAS_CONSULTA = 30;
const RFA_COLS_CONSULTA = 'precio,cotiza,tir,tem,tna,paridad,duracion,cy,vencimiento,proximopago,montopago,rating,operaciones,emisor,grupo,tipo,paga,tipotasa,indice,valortecnico,devengado,frecuencia,cuponnominal,cuponperiodo,amortizacion,npagos,primerpago,ultimopago,emision,base,jurisdiccion,ley,denominacionminima,agentepago,monedacotizacion,fuentefila';

// ================== núcleo de datos ==================

function rfaFetch_(url) {
  const r = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
  if (r.getResponseCode() !== 200)
    throw new Error('El servicio de datos respondió error ' + r.getResponseCode() + '. Probá de nuevo en un minuto.');
  return JSON.parse(r.getContentText());
}

/** Token de versión de la caché: "Actualizar ahora" lo cambia y TODAS las claves viejas quedan
 *  inalcanzables (CacheService no permite borrar por prefijo). Si el token expira, simplemente
 *  se vuelve a pedir al servicio: nunca sirve datos viejos como si fueran nuevos. */
function rfaV_() {
  return CacheService.getScriptCache().get('rfaV') || '';
}
function RFA_INVALIDAR_() {
  try { CacheService.getScriptCache().put('rfaV', String(Date.now()), 21600); } catch (e) {}
}

function rfaBono_(ticker) {
  const tk = String(ticker || '').trim().toUpperCase();
  if (!tk) throw new Error('Poné un ticker, por ejemplo AL30');
  const cache = CacheService.getScriptCache();
  const hit = cache.get('rfa1_' + rfaV_() + '_' + tk);
  if (hit) return JSON.parse(hit);
  const d = rfaFetch_(RFA_URL + '?ticker=' + encodeURIComponent(tk));
  const b = d.bonos && d.bonos[tk];
  if (!b) throw new Error('Ticker sin dato: ' + tk + ' (no figura en el universo de la app)');
  if (d.meta) { b._gen = d.meta.generado; if (d.meta.fechaLiquidacion) b._liq = d.meta.fechaLiquidacion; }
  cache.put('rfa1_' + rfaV_() + '_' + tk, JSON.stringify(b), RFA_CACHE_SEG);
  return b;
}

const RFA_TODOS_CHUNKS = 40; // hasta ~3,6 MB de universo (hoy ~1,7 MB y crece con cada emisión)
function rfaTodos_() {
  const cache = CacheService.getScriptCache();
  const base = 'rfaTodos_' + rfaV_() + '_';
  const n = Number(cache.get(base + 'n') || 0);
  if (n > 0) {
    let s = '', ok = true;
    for (let i = 0; i < n; i++) {
      const p = cache.get(base + i);
      if (p == null) { ok = false; break; }
      s += p;
    }
    if (ok) { try { return JSON.parse(s); } catch (e) {} }
  }
  const d = rfaFetch_(RFA_URL);
  const txt = JSON.stringify(d);
  const partes = Math.min(RFA_TODOS_CHUNKS, Math.ceil(txt.length / 90000) || 1);
  const obj = {};
  obj[base + 'n'] = String(partes);
  for (let i = 0; i < partes; i++) obj[base + i] = txt.slice(i * 90000, (i + 1) * 90000);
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


/** Moneda en la que COTIZA el título, tal como la informa el servicio (campo "monedaCotizacion" del servicio). Sin mapeo por ticker.
 *  Devuelve "$", "u$s" o null (el servicio no la informa: se muestra "sin dato", no se adivina). */
function rfaMonedaCotiza_(b) {
  if (b.monedaCotizacion === 'ARS') return '$';
  if (b.monedaCotizacion === 'USD') return 'u$s';
  return null;
}

/** Moneda en la que se COBRA el flujo (campo "monedaFlujo" del servicio, o "paga" si falta). */
function rfaMonedaCobro_(b) {
  // monedaPago del servicio (USD|ARS|null): null = sin dato, no se infiere
  if (Object.prototype.hasOwnProperty.call(b, 'monedaPago')) return b.monedaPago === 'USD' ? 'u$s' : b.monedaPago === 'ARS' ? '$' : null;
  if (b.monedaFlujo === 'USD') return 'u$s';
  if (b.monedaFlujo === 'ARS') return '$';
  return b.paga === '$' || b.paga === 'u$s' ? b.paga : null;
}
function rfaNota_(b) {
  if (b.monedaFlujo === 'USD' && b.monedaPago === 'ARS') return 'Denominado en dólares pero se paga en pesos (ej. BOPREAL)';
  if (b.monedaFlujo === 'UVA') return 'Se ajusta por UVA y se cobra en pesos';
  return '';
}

/** VN que alcanza con un capital (en la moneda de cotización del título): capital / (precio por VN 100 / 100). */
function rfaVnConCapital_(b, capARS, capUSD) {
  const mc = rfaMonedaCotiza_(b);
  const cap = mc === '$' ? capARS : mc === 'u$s' ? capUSD : null;
  if (!cap || !(cap > 0) || !(b.precioVN100 > 0)) return null;
  return cap / b.precioVN100 * 100;
}

function rfaLista_(tickers) {
  const celdas = Array.isArray(tickers) ? [].concat.apply([], tickers) : [tickers];
  const vistos = {}, out = [];
  for (const x of celdas) {
    const tk = String(x === null || x === undefined ? '' : x).trim().toUpperCase();
    if (tk && !vistos[tk]) { vistos[tk] = true; out.push(tk); }
  }
  return out;
}

/** =FLUJOS_CONSULTA('Mi consulta'!A2:A31; capital_$; capital_u$s) — cobros de TODOS los tickers, apilados.
 *  Columnas: Ticker, Fecha, Pago total (VN 1), Renta, Amortización, Residual antes, Estimado,
 *  Moneda de cobro, Moneda de cotización, VN con tu capital, Cobro estimado.
 *  El capital se toma en la moneda en que cotiza cada título (campo del servicio). "sin dato" = no verificable. */
/** Grupos por moneda de cotización (en qué moneda se compra) y moneda de pago (en cuál se cobra). */
const RFA_GRUPOS = [['$', '$'], ['$', 'u$s'], ['u$s', '$'], ['u$s', 'u$s']];
function rfaGrupoTit_(g) {
  const n = function (m) { return m === '$' ? 'pesos' : m === 'u$s' ? 'dólares' : 'sin dato'; };
  return 'Se compra en ' + n(g[0]) + ' y paga en ' + n(g[1]);
}
/** Devuelve [[cotiza, paga, ticker, bono]] ordenado por grupo (las 4 combinaciones y al final "sin dato"). */
function rfaPorGrupo_(tickers) {
  const lista = [];
  for (const tk of rfaLista_(tickers)) {
    let b = null;
    try { b = rfaBono_(tk); } catch (e) { b = null; }
    const ok = b && !b.sinFicha && b.flujos && b.flujos.length;
    lista.push({ tk: tk, b: ok ? b : null, mc: ok ? rfaMonedaCotiza_(b) : null, mf: ok ? rfaMonedaCobro_(b) : null });
  }
  const orden = RFA_GRUPOS.map(function (g) { return { g: g, items: lista.filter(function (x) { return x.mc === g[0] && x.mf === g[1]; }) }; });
  const sd = lista.filter(function (x) { return !(x.mc && x.mf); });
  orden.push({ g: [null, null], items: sd });
  return orden.filter(function (o) { return o.items.length; });
}

/** =FLUJOS_CONSULTA('Mi consulta'!A2:A31; capital_$; capital_u$s) — cobros de TODOS los tickers en UNA tabla,
 *  separada automáticamente en bloques por moneda de cotización y moneda de PAGO (fila de título "▶ Se compra en ... y paga en ..." y una fila en blanco entre bloques).
 *  Columnas: Ticker, Fecha, Pago total (VN 1), Renta, Amortización, Residual antes, Estimado, Moneda de pago, Moneda de cotización, VN con tu capital, Cobro estimado.
 *  El capital se toma en la moneda en que cotiza cada título (campo del servicio). "sin dato" = no verificable. */
function FLUJOS_CONSULTA(tickers, capARS, capUSD) {
  const out = [], vacio = ['', '', '', '', '', '', '', '', '', '', '', ''];
  const grupos = rfaPorGrupo_(tickers);
  grupos.forEach(function (o, gi) {
    if (gi > 0) out.push(vacio);
    out.push(['▶ ' + (o.g[0] ? rfaGrupoTit_(o.g) : 'Moneda de cotización o de pago sin dato (no se infiere)')].concat(vacio.slice(1)));
    o.items.forEach(function (x) {
      if (!x.b) { out.push([x.tk, 'sin dato', '', '', '', '', '', x.mf || 'sin dato', x.mc || 'sin dato', '', '', '']); return; }
      const vn = rfaVnConCapital_(x.b, Number(capARS), Number(capUSD));
      x.b.flujos.forEach(function (f) {
        out.push([x.tk, f.fecha, f.monto, f.renta, f.amort, f.residualAntes, f.estimado ? 'sí (tasa estimada)' : 'no',
          x.mf, x.mc, vn === null ? 'sin dato' : vn, vn === null ? 'sin dato' : vn * f.monto, rfaNota_(x.b)]);
      });
    });
  });
  return out.length ? out : [vacio];
}

/** =COBROS_MENSUALES('Mi consulta'!A2:A31; capital_$; capital_u$s) — mes a mes cuánto cobrás con ese capital.
 *  Una columna por ticker, agrupadas por moneda de cotización y de pago (fila de grupo arriba, columna vacía entre grupos),
 *  más "Total en $" y "Total en u$s" (por moneda de PAGO; no se suman monedas distintas).
 *  Si un ticker no se puede valuar (sin ficha, sin precio o sin moneda de cotización): columna con "sin dato". */
function COBROS_MENSUALES(tickers, capARS, capUSD) {
  const grupos = rfaPorGrupo_(tickers), meses = {}, cols = [];
  grupos.forEach(function (o, gi) {
    if (gi > 0) cols.push({ sep: true });
    o.items.forEach(function (x, i) {
      const vn = x.b ? rfaVnConCapital_(x.b, Number(capARS), Number(capUSD)) : null;
      const col = { tk: x.tk, ok: vn !== null && !!x.mf, mf: x.mf, v: {}, grupo: i === 0 ? (o.g[0] ? rfaGrupoTit_(o.g) : 'Moneda sin dato') : '' };
      if (col.ok) x.b.flujos.forEach(function (f) { const m = String(f.fecha).slice(0, 7); meses[m] = true; col.v[m] = (col.v[m] || 0) + vn * f.monto; });
      cols.push(col);
    });
  });
  if (!cols.length) return [['']];
  const ms = Object.keys(meses).sort();
  const g1 = [''].concat(cols.map(function (c) { return c.sep ? '' : c.grupo; }), ['', '']);
  const enc = ['Mes'].concat(cols.map(function (c) { return c.sep ? '' : c.tk; }), ['Total en $', 'Total en u$s']);
  const filas = [g1, enc];
  ms.forEach(function (m) {
    let tp = 0, td = 0; const fila = [m];
    cols.forEach(function (c) {
      if (c.sep) { fila.push(''); return; }
      if (!c.ok) { fila.push('sin dato'); return; }
      const v = c.v[m] || 0; fila.push(v || '');
      if (c.mf === '$') tp += v; else td += v;
    });
    filas.push(fila.concat([tp || '', td || '']));
  });
  if (!ms.length) filas.push(['sin dato'].concat(cols.map(function (c) { return c.sep ? '' : 'sin dato'; }), ['', '']));
  return filas;
}

// ---- cálculo inverso (mismo motor que la app: NPV ACT/365 sobre precio sucio) ----

function rfaPfMetricas_(b, precioVN100) {
  const vn = b.vnFactor || 1;
  const precioVN1 = precioVN100 / (100 * vn);
  const usdFlow = b.monedaFlujo === 'USD';
  const pxUSD = b.cotizaUSD;
  let pf = precioVN1;
  // Es un "qué pasa si pago ESTE precio": el precio escrito manda. Si el flujo es en dólares y el
  // precio está en pesos, se convierte con el TC de referencia del servicio (MEP implícito o
  // mayorista según la ficha). La especie dólar (parEspeciePx) queda como último recurso si no hay TC:
  // usarla antes ignoraría el precio que la persona acaba de escribir.
  if (usdFlow && !pxUSD) {
    if (b.fxRef) pf = precioVN1 / b.fxRef;
    else if (b.parEspeciePx != null) pf = b.parEspeciePx / (100 * vn);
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

/** Liquidación al DÍA (medianoche UTC), convención de mercado y misma regla que la app:
 *  el servicio manda fechaLiq con la hora de generación; con la hora, la TIR cambia según
 *  el momento del día y se distorsiona en bonos cortos. Se prefiere meta.fechaLiquidacion (solo fecha). */
function rfaLiq_(b) {
  const s = b._liq || String(b.fechaLiq || '').slice(0, 10);
  return s ? s + 'T00:00:00Z' : null;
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

/** =TIR_DESDE_PRECIO("AL30"; 84000) — TIR si pagaras ese precio (VN 100, moneda de pantalla).
 *  Si el título paga en dólares y escribís el precio en pesos, se convierte con el TC de referencia
 *  del servicio. (La TIR mostrada por =TIR() usa la especie dólar cuando existe: es otra pregunta.) */
function TIR_DESDE_PRECIO(ticker, precio) {
  const b = rfaBono_(ticker);
  if (b.sinFicha || !b.flujos || !b.flujos.length) return 'sin dato';
  const liq = rfaLiq_(b);
  if (!liq) return 'sin dato';
  const objetivo = rfaPfMetricas_(b, Number(precio));
  if (!(objetivo > 0)) return 'sin dato';
  let lo = -0.95, hi = 10;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    if (rfaNpv_(mid, b.flujos, liq) > objetivo) lo = mid; else hi = mid;
  }
  const tir = (lo + hi) / 2;
  return Math.abs(rfaNpv_(tir, b.flujos, liq) - objetivo) / objetivo > 0.001 ? 'no converge' : tir;
}

/** =PRECIO_PARA_TIR("AL30"; 0,18) — precio (VN 100, moneda de pantalla) que implica esa TIR. */
function PRECIO_PARA_TIR(ticker, tir) {
  const b = rfaBono_(ticker);
  if (b.sinFicha || !b.flujos || !b.flujos.length) return 'sin dato';
  const liq = rfaLiq_(b);
  if (!liq) return 'sin dato';
  return rfaPrecioDesdePf_(b, rfaNpv_(Number(tir), b.flujos, liq));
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
  RFA_INVALIDAR_(); // cambia el token: las claves viejas quedan inalcanzables y todo se pide de nuevo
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
  // Mi consulta y Flujo de consulta son fórmulas: se vuelven a evaluar con la caché limpia
  const stamp = (nombre, celda, formulaCelda, rangoFormulas) => {
    const h = ss.getSheetByName(nombre);
    if (!h) return;
    const r = h.getRange(rangoFormulas);
    const fs = r.getFormulas();
    r.clearContent();
    SpreadsheetApp.flush();
    r.setFormulas(fs);
    h.getRange(celda).setValue('Actualizado: ' + ahora + ' (datos en vivo)');
    hojas++;
  };
  (function () {
    const h = ss.getSheetByName('Mi consulta'); if (!h || h.getLastColumn() < 2) return;
    const r = h.getRange(2, 2, RFA_FILAS_CONSULTA, h.getLastColumn() - 1);
    const fs = r.getFormulas(), vs = r.getValues();
    const mix = fs.map(function (fila, i) { return fila.map(function (f, j) { return f || vs[i][j]; }); });
    r.clearContent(); SpreadsheetApp.flush(); r.setValues(mix);
    h.getRange('A' + (RFA_FILAS_CONSULTA + 3)).setValue('Actualizado: ' + ahora + ' (datos en vivo)'); hojas++;
  })();
  stamp('Flujo de consulta', 'N6', null, 'A2:A2');
  stamp('Cobros por mes', 'A3', null, 'A4:A4');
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
function rfaFormulaCelda_(key, fila) { return '=IF($A' + fila + '="","",IFERROR(BONO($A' + fila + ',"' + key + '"),"sin dato"))'; }

/** Menú: abre el selector de columnas visibles de "Mi consulta" (oculta/muestra, no borra nada). */
function RFA_ELEGIR_COLUMNAS() {
  const h = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Mi consulta');
  if (!h) { SpreadsheetApp.getUi().alert('Primero creá la pestaña "Mi consulta" desde el menú.'); return; }
  const html = HtmlService.createHtmlOutput(
    '<div style="font:13px Arial;padding:8px"><b>Columnas visibles de Mi consulta</b><p style="color:#555">Tildá las que querés ver. Ocultar no borra datos ni rompe fórmulas.</p><div id="l">Cargando...</div><p><button onclick="t(true)">Todas</button> <button onclick="t(false)">Ninguna</button> <button onclick="ap()" style="background:#123b33;color:#fff">Aplicar</button></p></div>' +
    '<script>var N=[];function t(v){document.querySelectorAll("input").forEach(function(i){i.checked=v})}' +
    'google.script.run.withSuccessHandler(function(r){N=r;document.getElementById("l").innerHTML=r.map(function(c,i){return "<label><input type=checkbox "+(c.v?"checked":"")+" data-i="+i+"> "+c.n+"</label><br>"}).join("")}).RFA_COLUMNAS_ESTADO();' +
    'function ap(){var m={};document.querySelectorAll("input").forEach(function(i){m[N[i.dataset.i].n]=i.checked});google.script.run.withSuccessHandler(function(){google.script.host.close()}).RFA_APLICAR_COLUMNAS(m)}</script>'
  ).setTitle('Columnas visibles').setWidth(300);
  SpreadsheetApp.getUi().showSidebar(html);
}
function RFA_COLUMNAS_ESTADO() {
  const h = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Mi consulta');
  const enc = h.getRange(1, 2, 1, Math.max(1, h.getLastColumn() - 1)).getValues()[0];
  return enc.map(function (n, i) { return { n: String(n), v: !h.isColumnHiddenByUser(i + 2) }; }).filter(function (c) { return c.n; });
}
/** Oculta o muestra columnas de Mi consulta por NOMBRE de encabezado (la columna A, Ticker, siempre queda visible). */
function RFA_APLICAR_COLUMNAS(mapa) {
  const h = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Mi consulta');
  const enc = h.getRange(1, 2, 1, Math.max(1, h.getLastColumn() - 1)).getValues()[0];
  enc.forEach(function (n, i) {
    const k = String(n); if (!k || !(k in mapa)) return;
    if (mapa[k]) h.showColumns(i + 2); else h.hideColumns(i + 2);
  });
}
/** Vuelve a agregar, al final y por nombre, las columnas que borraste de Mi consulta. No toca las que existen. */
function RFA_RESTAURAR_COLUMNAS() {
  const h = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Mi consulta');
  if (!h) return RFA_CREAR_MI_CONSULTA();
  const cols = rfaCamposElegidos_(RFA_COLS_CONSULTA);
  const enc = h.getRange(1, 1, 1, h.getLastColumn()).getValues()[0].map(String);
  let n = 0;
  cols.forEach(function (c) {
    if (enc.indexOf(c[1]) >= 0) return;
    const col = h.getLastColumn() + 1;
    h.getRange(1, col).setValue(c[1]).setFontWeight('bold').setBackground('#123b33').setFontColor('#ffffff');
    for (let i = 2; i <= RFA_FILAS_CONSULTA + 1; i++) h.getRange(i, col).setFormula(rfaFormulaCelda_(c[0], i));
    n++;
  });
  SpreadsheetApp.getActiveSpreadsheet().toast(n + ' columna(s) restauradas al final.', 'Mi consulta');
}

function RFA_CREAR_MI_CONSULTA() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let h = ss.getSheetByName('Mi consulta');
  // Si la pestaña ya existe, se conservan los tickers que la persona escribió (reparar no borra).
  let tickersPrev = [];
  if (h) tickersPrev = h.getRange(2, 1, RFA_FILAS_CONSULTA, 1).getValues();
  if (!h) h = ss.insertSheet('Mi consulta');
  h.clearContents().clearFormats();
  if (tickersPrev.some(function (r) { return r[0]; })) h.getRange(2, 1, RFA_FILAS_CONSULTA, 1).setValues(tickersPrev);
  const cols = rfaCamposElegidos_(RFA_COLS_CONSULTA);
  h.getRange(1, 1).setValue('Ticker');
  h.getRange(1, 2, 1, cols.length).setValues([cols.map(c => c[1])]);
  // Una fórmula por celda, con el campo escrito en la fórmula (no por posición): borrar, ocultar o mover
  // columnas no rompe las demás ni borra sus datos.
  cols.forEach(function (c, j) { for (let i = 2; i <= RFA_FILAS_CONSULTA + 1; i++) h.getRange(i, j + 2).setFormula(rfaFormulaCelda_(c[0], i)); });
  h.getRange(1, 1, 1, cols.length + 1).setFontWeight('bold').setBackground('#123b33').setFontColor('#ffffff');
  h.setFrozenRows(1);
  // formato porcentaje a TIR/TEM/TNA/CY/Paridad
  cols.forEach((c, i) => {
    if (['tir', 'tem', 'tna', 'cy', 'paridad', 'cuponperiodo', 'cuponnominal'].indexOf(c[0]) >= 0)
      h.getRange(2, i + 2, RFA_FILAS_CONSULTA, 1).setNumberFormat('0.00%');
  });
  h.getRange(1, 1, RFA_FILAS_CONSULTA + 1, 1).setBackground('#f3faf7');
  h.getRange(RFA_FILAS_CONSULTA + 4, 1).setValue('Escribí un ticker en la columna A (ej.: AL30) y las columnas se completan solas con datos en vivo (precio, TIR, ficha del título y frecuencia, cupón y amortización). Los cobros de cada ticker (fechas, renta, amortización, total) salen en la pestaña "Flujo de consulta". Fuentes y fechas: menú Datos en vivo > Probar conexión, o =RFA_META(). Contenido educativo. No constituye recomendación de inversión.');
  h.setColumnWidth(1, 110);
  h.autoResizeColumns(2, cols.length);
  RFA_CREAR_FLUJO_CONSULTA();
  ss.setActiveSheet(h);
}

/** Crea/repara las pestañas "Flujo de consulta" (cobros apilados) y "Cobros por mes" (mes a mes),
 *  con las celdas de capital: una en pesos y otra en dólares. Cada ticker usa la de su moneda de cotización. */
function RFA_CREAR_FLUJO_CONSULTA() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss.getSheetByName('Mi consulta')) RFA_CREAR_MI_CONSULTA();
  const capNota = 'Capital a invertir: editá las dos celdas amarillas. Cada título usa el capital de la moneda en que cotiza (campo del servicio, sin mapeo por ticker). VN = capital / (precio por VN 100 / 100). Los cobros salen en la moneda de pago de cada título y la tabla se separa sola en bloques por moneda de cotización y de pago (un bloque por combinación, con una fila de título y una fila en blanco entre bloques; podés borrar columnas). "sin dato" = no verificable (sin ficha oficial, sin precio o sin moneda de cotización): no se inventa. Contenido educativo. No constituye recomendación de inversión.';
  const capitales = (h, col) => {
    h.getRange(col + '1').setValue('Capital en pesos ($)'); h.getRange(col + '2').setValue('Capital en dólares (u$s)');
    h.getRange(col + '1:' + col + '2').setFontWeight('bold');
    return h;
  };
  // --- Flujo de consulta
  let h = ss.getSheetByName('Flujo de consulta');
  // Conservar los capitales que la persona editó (reparar no borra).
  let capPrev = null;
  if (h) {
    const v = h.getRange('O1:O2').getValues();
    if (Number(v[0][0]) > 0 || Number(v[1][0]) > 0) capPrev = v;
  }
  if (!h) h = ss.insertSheet('Flujo de consulta');
  h.clearContents().clearFormats();
  const enc = ['Ticker', 'Fecha', 'Pago total (VN 1)', 'Renta', 'Amortización', 'Residual antes', 'Estimado', 'Moneda de pago', 'Moneda de cotización', 'VN con tu capital', 'Cobro estimado', 'Nota'];
  h.getRange(1, 1, 1, enc.length).setValues([enc]).setFontWeight('bold').setBackground('#123b33').setFontColor('#ffffff');
  capitales(h, 'N'); h.getRange('N1').setValue('Capital en pesos ($)');
  h.getRange('O1').setValue(capPrev ? capPrev[0][0] : 1000000); h.getRange('O2').setValue(capPrev ? capPrev[1][0] : 1000);
  h.getRange('N2').setValue('Capital en dólares (u$s)');
  h.getRange('O1:O2').setBackground('#fff2a8').setNumberFormat('#,##0');
  h.getRange(2, 1).setFormula("=FLUJOS_CONSULTA('Mi consulta'!A2:A31,$O$1,$O$2)");
  h.setConditionalFormatRules([SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=LEFT($A2,1)="▶"')
    .setBackground('#d9ead3').setBold(true).setRanges([h.getRange(2, 1, 998, 12)]).build()]);
  h.getRange(2, 3, 998, 4).setNumberFormat('0.0000');
  h.getRange(2, 10, 998, 2).setNumberFormat('#,##0.00');
  h.setFrozenRows(1);
  h.getRange('N4').setValue(capNota);
  h.setColumnWidth(1, 90); h.setColumnWidth(2, 100); h.setColumnWidth(3, 130);
  h.setColumnWidths(4, 4, 110); h.setColumnWidth(7, 150); h.setColumnWidths(8, 4, 140); h.setColumnWidth(12, 330); h.setColumnWidth(14, 180); h.setColumnWidth(15, 110);
  // --- Cobros por mes (usa las mismas celdas de capital de Flujo de consulta)
  let m = ss.getSheetByName('Cobros por mes');
  if (!m) m = ss.insertSheet('Cobros por mes');
  m.clearContents().clearFormats();
  m.getRange('A1').setValue('Cobros por mes').setFontWeight('bold').setFontSize(13);
  m.getRange('A2').setValue("Capital: se edita en 'Flujo de consulta' (celdas amarillas O1 en pesos y O2 en dólares). Una columna por ticker de 'Mi consulta', agrupadas y separadas por moneda de cotización y de pago; los totales van por moneda de pago.");
  m.getRange('A4').setFormula("=COBROS_MENSUALES('Mi consulta'!A2:A31,'Flujo de consulta'!$O$1,'Flujo de consulta'!$O$2)");
  m.getRange(6, 2, 500, 40).setNumberFormat('#,##0.00');
  m.getRange('A4:AZ4').setFontStyle('italic').setFontColor('#1f4e79');
  m.getRange('A5:AZ5').setFontWeight('bold');
  m.setColumnWidth(1, 90);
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
    ['=FLUJOS_CONSULTA(tickers; capital $; capital u$s)', "=FLUJOS_CONSULTA('Mi consulta'!A2:A31;1000000;1000) → cobros de todos los tickers, apilados, con VN y cobro estimado según tu capital (cada título usa el capital de su moneda de cotización). 'sin dato' si no hay ficha oficial"],
    ['=COBROS_MENSUALES(tickers; capital $; capital u$s)', "Mes a mes cuánto cobrás con ese capital: una columna por ticker y totales separados por moneda de cobro (pestaña Cobros por mes)"],
    ['=CAUCIONES_IOL(efectivo $; efectivo u$s)', 'Pestaña Cauciones y efectivo. Cauciones del panel IOL (TNA, plazo, TIR efectiva, flujo único al vencimiento): necesitan conectar IOL y están sin probar en vivo hasta conectarlo; sin sesión dicen "sin dato". Efectivo: monto que cargás, tasa 0, sin fuente.'],
    ['Columnas de Mi consulta', 'Menú Datos en vivo > Mi consulta: elegir columnas visibles (oculta o muestra sin borrar). Podés ocultar o borrar columnas: cada celda se calcula por nombre de campo, así que no se rompen las demás. Si borrás una y la querés de vuelta: Mi consulta: restaurar columnas borradas. Hasta 30 tickers (A2:A31).'],
    ['=TIR_DESDE_PRECIO(ticker; precio)', '=TIR_DESDE_PRECIO("AL30";84000) → TIR si pagaras ese precio'],
    ['=PRECIO_PARA_TIR(ticker; tir)', '=PRECIO_PARA_TIR("AL30";0,18) → precio que implica esa TIR'],
    ['=VALOR_CARTERA(tickers; cantidades)', '=VALOR_CARTERA(A2:A10;B2:B10) → valor de mercado por posición y total por moneda'],
    ['=LISTA(criterios)', '=LISTA("grupo:ONs,minops:100") → universo filtrado (grupo/moneda/rating/minops), ordenado por liquidez'],
    ['=RFA_API(ticker?)', 'JSON crudo del servicio para armar lo que quieras'],
    ['=RFA_META()', 'Fecha de liquidación T+1, MEP implícito y fuentes'],
    ['', ''],
    ['Cotizaciones en vivo (sin usuario ni contraseña)', 'Ningún precio está escrito en el código ni en celdas fijas: todo se pide en vivo al servicio de la app (data912/BYMA, caché de ' + Math.round(RFA_CACHE_SEG / 60) + ' min) y funciona SIN conectar IOL. Cotizaciones, TIR y paridad vienen en vivo del panel BYMA vía data912 sin conectar IOL; conectar IOL es opcional y sirve solo para ver tu cuenta (cartera, saldo, cotización IOL). Cada fila de Mi consulta declara su fuente y hora. Las celdas de capital (Flujo de consulta O1 y O2) son ejemplos editables.'],
    ['IOL (tu cuenta, solo lectura)', 'Menú Datos en vivo > Conectar IOL. Usuario y contraseña se guardan SOLO en las propiedades de tu usuario de esta planilla. =IOL_COTIZACION("AL30"), =IOL_CARTERA() (solo renta fija), =IOL_SALDO()'],
    ['Actualización', 'Menú Datos en vivo > Actualizar ahora reescribe las columnas de datos de Mi cartera y Comparador. "Activar actualización automática" la repite cada ' + RFA_AUTO_MINUTOS + ' min en horario de mercado.'],
  ];
  h.getRange(1, 1, filas.length, 2).setValues(filas.map(r => r.map(v => typeof v === 'string' && v.charAt(0) === '=' ? "'" + v : v)));
  h.getRange(1, 1).setFontWeight('bold').setFontSize(13);
  h.getRange(4, 1, 1, 2).setFontWeight('bold').setBackground('#123b33').setFontColor('#ffffff');
  h.setColumnWidth(1, 260); h.setColumnWidth(2, 700);
}


// ================== CAUCIONES Y EFECTIVO ==================
/** =CAUCIONES_IOL(efectivo_$; efectivo_u$s) — efectivo (monto que cargás, tasa 0, sin fuente) y cauciones del panel IOL.
 *  Cada caución: flujo único al vencimiento por VN 1: monto = 1 + TNA/100 x plazo/365. TIR efectiva = (1+TNA/100 x plazo/365)^(365/plazo) - 1.
 *  REQUIERE conectar IOL (no hay fuente pública). Sin sesión IOL devuelve "sin dato". SIN PROBAR EN VIVO hasta conectar IOL: la forma del payload se confirma con la primera llamada real. */
function CAUCIONES_IOL(efectivoARS, efectivoUSD) {
  const enc = ['Tipo', 'Moneda', 'Monto / VN', 'Plazo (días)', 'Vencimiento', 'TNA', 'TIR efectiva', 'Cobro al vencimiento por VN 1', 'Renta por VN 1', 'Paridad', 'Fuente y hora'];
  const out = [enc];
  [['$', efectivoARS], ['u$s', efectivoUSD]].forEach(function (e) {
    const m = Number(e[1]);
    out.push(['efectivo', e[0], isFinite(m) && e[1] !== '' && e[1] != null ? m : 'sin dato', 0, '', 0, 0, 1, 0, 1, 'carga manual, tasa 0']);
  });
  let d;
  try { d = iolGet_('/api/v2/Cotizaciones/cauciones/todas/argentina'); }
  catch (e) { out.push(['caucion', 'sin dato', 'sin dato', 'sin dato', 'sin dato', 'sin dato', 'sin dato', 'sin dato', 'sin dato', 'sin dato', 'panel cauciones IOL: requiere conectar IOL (' + e.message + ')']); return out; }
  const lista = Array.isArray(d) ? d : (d && (d.titulos || d.cauciones)) || [];
  const hora = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'dd/MM/yyyy HH:mm');
  lista.forEach(function (c) {
    const plazo = Number(c.plazo != null ? c.plazo : c.plazoDias);
    const tna = Number(c.ultimoPrecio != null ? c.ultimoPrecio : c.tasaTNA);
    const mon = String(c.monedaCotizacion || c.moneda || '').toUpperCase();
    const monLbl = mon.indexOf('USD') >= 0 || mon.indexOf('DOLAR') >= 0 ? 'u$s' : (mon.indexOf('ARS') >= 0 || mon.indexOf('PESO') >= 0 ? '$' : 'sin dato');
    if (!isFinite(plazo) || plazo <= 0 || !isFinite(tna)) {
      out.push(['caucion', monLbl, 'sin dato', isFinite(plazo) ? plazo : 'sin dato', 'sin dato', 'sin dato', 'sin dato', 'sin dato', 'sin dato', 'sin dato', 'panel cauciones IOL ' + hora]);
      return;
    }
    const renta = tna / 100 * plazo / 365;
    const venc = c.vencimiento ? c.vencimiento : Utilities.formatDate(new Date(Date.now() + plazo * 86400000), Session.getScriptTimeZone(), 'dd/MM/yyyy');
    out.push(['caucion', monLbl, 1, plazo, venc, tna / 100, Math.pow(1 + renta, 365 / plazo) - 1, 1 + renta, renta, 1, 'panel cauciones IOL ' + hora]);
  });
  return out;
}

/** Crea la pestaña "Cauciones y efectivo". */
function RFA_CREAR_CAUCIONES() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let h = ss.getSheetByName('Cauciones y efectivo');
  // Conservar el efectivo que la persona cargó (reparar no borra).
  let efPrev = null;
  if (h) {
    const v = h.getRange('B1:B2').getValues();
    if (v[0][0] !== '' || v[1][0] !== '') efPrev = v;
  }
  if (!h) h = ss.insertSheet('Cauciones y efectivo');
  h.clear();
  h.getRange('A1:B1').setValues([['Efectivo en pesos ($)', efPrev ? efPrev[0][0] : 1000000]]).setBackground('#fff2cc');
  h.getRange('A2:B2').setValues([['Efectivo en dólares (u$s)', efPrev ? efPrev[1][0] : 1000]]).setBackground('#fff2cc');
  h.getRange('A3').setValue('Cauciones: requieren conectar IOL (menú Datos en vivo). El efectivo es una carga manual a tasa 0, sin fuente. Contenido educativo.');
  h.getRange(5, 1).setFormula('=CAUCIONES_IOL($B$1,$B$2)');
  h.getRange(6, 1, 1, 11).setFontWeight('bold');
  h.getRange('F6:G200').setNumberFormat('0.00%');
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
    .addItem('Crear pestañas "Flujo de consulta" y "Cobros por mes"', 'RFA_CREAR_FLUJO_CONSULTA')
    .addItem('Mi consulta: elegir columnas visibles', 'RFA_ELEGIR_COLUMNAS')
    .addItem('Mi consulta: restaurar columnas borradas', 'RFA_RESTAURAR_COLUMNAS')
    .addItem('Crear pestaña "Cauciones y efectivo"', 'RFA_CREAR_CAUCIONES')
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
  RFA_INVALIDAR_();
  SpreadsheetApp.getActiveSpreadsheet().toast('Listo: los datos se vuelven a pedir al servicio.', 'Datos en vivo');
}
