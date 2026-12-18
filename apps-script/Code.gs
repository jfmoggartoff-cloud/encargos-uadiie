/**
 * Encargos UADIIE · API de datos (Google Apps Script)
 * ---------------------------------------------------
 * Se pega en Extensiones > Apps Script de la hoja de Google del piloto.
 * Implementación: Aplicación web · Ejecutar como: Yo · Quién tiene acceso: Cualquier usuario.
 *
 * Seguridad:
 *  - Toda llamada exige la clave del área. La clave NO está en este código ni en la hoja:
 *    se guarda como hash SHA-256 con sal en las Propiedades del script (menú Encargos > Establecer clave).
 *  - Tras varios intentos fallidos la API se bloquea 10 minutos.
 *  - Los textos que empiezan con = + - @ se guardan con apóstrofo (evita fórmulas inyectadas).
 *  - Las escrituras usan LockService para que dos cambios no se pisen.
 *  - Cada cambio queda en la pestaña Bitácora.
 */

var VERSION = '1.0';
var MAX_FILAS = 500;
var MAX_TEXTO = 3000;
var MAX_FALLOS = 20;          // intentos con clave errónea antes del bloqueo
var BLOQUEO_SEG = 600;        // 10 minutos

var HOJAS = {
  Tareas: ['Código', 'Actividad', 'Tarea', 'Encargado por', 'Responsables', 'Inicio', 'Fin', 'Tipo', 'Estado', 'Prioridad', 'Avance %', 'Descripción y notas', 'Creada', 'Actualizada', 'Actualizada por'],
  Actividades: ['Número', 'Nombre'],
  Personas: ['Nombre', 'Tipo', 'Función o cargo', 'Equipo'],
  Bitacora: ['Fecha', 'Usuario', 'Acción', 'Código', 'Campo', 'Antes', 'Después'],
  Registro: ['Fecha', 'Código', 'Tipo', 'Periodo', 'Usuario'],
  Config: ['Parámetro', 'Valor']
};
var NOMBRE_HOJA = { Tareas: 'Tareas', Actividades: 'Actividades', Personas: 'Personas', Bitacora: 'Bitácora', Registro: 'Registro', Config: 'Config' };

var ESTADOS = { pendiente: 'Por iniciar', curso: 'En curso', riesgo: 'En riesgo', pausa: 'En pausa', completada: 'Completada' };
var PRIORIDADES = { alta: 'Alta', media: 'Media', baja: 'Baja' };
var TIPOS = { '': '', continua: 'Continua', mensual: 'Mensual' };

/* =============================== menú en la hoja =============================== */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Encargos')
    .addItem('Preparar pestañas', 'prepararHojas')
    .addItem('Establecer clave del área…', 'establecerClave')
    .addToUi();
}

/** Crea las pestañas y encabezados que falten. No borra datos. */
function prepararHojas() {
  var ss = SpreadsheetApp.getActive();
  Object.keys(HOJAS).forEach(function (k) {
    var sh = ss.getSheetByName(NOMBRE_HOJA[k]) || ss.insertSheet(NOMBRE_HOJA[k]);
    var enc = HOJAS[k];
    if (sh.getLastRow() === 0) {
      sh.getRange(1, 1, 1, enc.length).setValues([enc]).setFontWeight('bold');
      sh.setFrozenRows(1);
    }
    if (k === 'Tareas') {
      sh.getRange('A:A').setNumberFormat('@');      // el código se guarda como texto (1.10 ≠ 1.1)
      sh.getRange('F:G').setNumberFormat('yyyy-mm-dd');
    }
  });
  var cfg = ss.getSheetByName(NOMBRE_HOJA.Config);
  if (cfg.getLastRow() < 2) {
    cfg.getRange(2, 1, 4, 2).setValues([['Área', 'UADIIE'], ['Área (nombre completo)', 'Unidad de Análisis de Datos, Investigación e Inteligencia Estratégica'], ['Horizonte (fin del periodo)', '2027-12-31'], ['Etiquetas', 'Líder; Apoyo; Coordinación']]);
  }
  var hoja1 = ss.getSheetByName('Hoja 1') || ss.getSheetByName('Sheet1');
  if (hoja1 && hoja1.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(hoja1);
  try { SpreadsheetApp.getUi().alert('Pestañas listas.'); } catch (e) {}
}

/** Pide la clave en un cuadro de diálogo y guarda solo su hash. */
function establecerClave() {
  var ui = SpreadsheetApp.getUi();
  var r = ui.prompt('Clave del área', 'Escribe la nueva clave (mínimo 10 caracteres). Se guarda cifrada; no se podrá volver a ver.', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  var clave = r.getResponseText().trim();
  if (clave.length < 10) { ui.alert('La clave debe tener al menos 10 caracteres. No se cambió.'); return; }
  guardarClave_(clave);
  ui.alert('Clave guardada. Compártela solo por un canal interno.');
}

function guardarClave_(clave) {
  var sal = Utilities.getUuid();
  PropertiesService.getScriptProperties().setProperties({ CLAVE_SAL: sal, CLAVE_SHA256: hash_(sal + clave) });
}

function hash_(texto) {
  var b = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, texto, Utilities.Charset.UTF_8);
  return b.map(function (x) { return ('0' + (x & 255).toString(16)).slice(-2); }).join('');
}

/* =============================== API =============================== */

function doGet() {
  return salida_({ ok: true, servicio: 'Encargos UADIIE', version: VERSION });
}

function doPost(e) {
  var p;
  try { p = JSON.parse(e && e.postData && e.postData.contents || '{}'); }
  catch (err) { return salida_({ ok: false, error: 'formato' }); }

  var cache = CacheService.getScriptCache();
  var fallos = +(cache.get('fallos') || 0);
  if (fallos >= MAX_FALLOS) return salida_({ ok: false, error: 'bloqueado' });

  if (!claveValida_(p.clave)) {
    cache.put('fallos', String(fallos + 1), BLOQUEO_SEG);
    Utilities.sleep(1200);
    return salida_({ ok: false, error: 'clave' });
  }

  var usuario = texto_(p.usuario, 60) || 'Sin nombre';
  try {
    switch (p.accion) {
      case 'leer': return salida_(leer_());
      case 'guardar': return salida_(conBloqueo_(function () { return guardarTarea_(p.codigo, p.cambios, usuario); }));
      case 'crear': return salida_(conBloqueo_(function () { return crearTarea_(p.tarea, usuario); }));
      case 'eliminar': return salida_(conBloqueo_(function () { return eliminarTarea_(p.codigo, usuario); }));
      case 'importar': return salida_(conBloqueo_(function () { return importar_(p.filas, p.archivo, usuario, { actividades: p.actividades, personas: p.personas }); }));
      case 'persona': return salida_(conBloqueo_(function () { return guardarPersona_(p.nombre, p.datos, usuario); }));
      case 'renombrarPersona': return salida_(conBloqueo_(function () { return renombrarPersona_(p.de, p.a, usuario); }));
      case 'eliminarPersona': return salida_(conBloqueo_(function () { return eliminarPersona_(p.nombre, usuario); }));
      case 'actividad': return salida_(conBloqueo_(function () { return guardarActividad_(p.numero, p.nombre, usuario); }));
      case 'marcar': return salida_(conBloqueo_(function () { return marcar_(p.codigo, p.tipo, p.periodo, p.hecho, usuario); }));
      case 'etiquetas': return salida_(conBloqueo_(function () { return guardarEtiquetas_(p.lista, usuario); }));
      default: return salida_({ ok: false, error: 'accion' });
    }
  } catch (err) {
    return salida_({ ok: false, error: 'servidor', detalle: String(err && err.message || err).slice(0, 200) });
  }
}

function claveValida_(clave) {
  var pr = PropertiesService.getScriptProperties();
  var sal = pr.getProperty('CLAVE_SAL'), h = pr.getProperty('CLAVE_SHA256');
  if (!sal || !h || typeof clave !== 'string' || !clave) return false;
  var x = hash_(sal + clave);
  if (x.length !== h.length) return false;
  var d = 0;
  for (var i = 0; i < x.length; i++) d |= x.charCodeAt(i) ^ h.charCodeAt(i);
  return d === 0;
}

function salida_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function conBloqueo_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { ok: false, error: 'ocupado' };
  try { return fn(); } finally { lock.releaseLock(); }
}

/* =============================== utilidades =============================== */

function hoja_(k) {
  var sh = SpreadsheetApp.getActive().getSheetByName(NOMBRE_HOJA[k]);
  if (!sh) { prepararHojasSinAviso_(); sh = SpreadsheetApp.getActive().getSheetByName(NOMBRE_HOJA[k]); }
  return sh;
}
function prepararHojasSinAviso_() {
  var ss = SpreadsheetApp.getActive();
  Object.keys(HOJAS).forEach(function (k) {
    var sh = ss.getSheetByName(NOMBRE_HOJA[k]) || ss.insertSheet(NOMBRE_HOJA[k]);
    if (sh.getLastRow() === 0) { sh.getRange(1, 1, 1, HOJAS[k].length).setValues([HOJAS[k]]).setFontWeight('bold'); sh.setFrozenRows(1); }
    if (k === 'Tareas') sh.getRange('A:A').setNumberFormat('@');
  });
}
function tz_() { return SpreadsheetApp.getActive().getSpreadsheetTimeZone(); }

/** Lee una pestaña como lista de objetos {fila, valores por encabezado}. */
function filas_(k) {
  var sh = hoja_(k), n = sh.getLastRow() - 1, enc = HOJAS[k];
  if (n < 1) return [];
  var v = sh.getRange(2, 1, n, enc.length).getValues();
  return v.map(function (r, i) { var o = { _fila: i + 2 }; enc.forEach(function (h, j) { o[h] = r[j]; }); return o; });
}

function texto_(v, max) {
  if (v === null || v === undefined) return '';
  return String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max || MAX_TEXTO);
}
/** Evita que un texto se interprete como fórmula. */
function celda_(v) {
  var s = texto_(v);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}
function iso_(v) {
  if (v instanceof Date && !isNaN(v)) return Utilities.formatDate(v, tz_(), 'yyyy-MM-dd');
  var s = texto_(v, 20);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}
function fecha_(iso) {
  if (!iso) return '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) throw new Error('Fecha no válida: ' + iso);
  return Utilities.parseDate(iso, tz_(), 'yyyy-MM-dd');
}
function codigoValido_(c) { return typeof c === 'string' && /^[0-9A-Za-z]{1,6}(\.[0-9A-Za-z]{1,6}){0,3}$/.test(c); }
/* Lectura tolerante: acepta lo que alguien escriba a mano en la hoja. */
function sinTildes_(s) { return texto_(s, 40).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''); }
function estadoDe_(v) {
  var s = sinTildes_(v);
  if (/curso|proceso|ejecuc/.test(s)) return 'curso';
  if (/riesgo/.test(s)) return 'riesgo';
  if (/pausa|suspend/.test(s)) return 'pausa';
  if (/complet|termin|cerrad|finaliz|hecho/.test(s)) return 'completada';
  return 'pendiente';
}
function prioridadDe_(v) { var s = sinTildes_(v); return s.charAt(0) === 'a' ? 'alta' : s.charAt(0) === 'b' ? 'baja' : 'media'; }
function tipoDe_(v) { var s = sinTildes_(v); return /contin|permanen/.test(s) ? 'continua' : /mensual/.test(s) ? 'mensual' : ''; }
/** Separa "Nombre (Etiqueta)" en {n, r}. */
function partesResp_(s) {
  s = texto_(s, 120);
  var m = /^(.*?)\s*\(([^()]{1,30})\)\s*$/.exec(s);
  var n = texto_(m ? m[1] : s, 80);
  var r = m ? texto_(m[2], 30).replace(/[^\wÁÉÍÓÚÜÑáéíóúüñ .\-]/g, '') : '';
  return { n: n, r: r };
}
/** Lista de responsables "Nombre" o "Nombre (Etiqueta)", sin repetir nombres. */
function listaNombres_(v) {
  var a = Array.isArray(v) ? v : String(v || '').split(/;/);
  var vistos = {}, r = [];
  a.forEach(function (x) {
    var p = partesResp_(x), k = p.n.toLowerCase();
    if (p.n && !vistos[k]) { vistos[k] = 1; r.push(p.r ? p.n + ' (' + p.r + ')' : p.n); }
  });
  return r.slice(0, 30);
}
function soloNombres_(lista) { return lista.map(function (x) { return partesResp_(x).n; }); }
function ahora_() { return new Date(); }
function registrar_(usuario, accion, codigo, campo, antes, despues) {
  hoja_('Bitacora').appendRow([ahora_(), celda_(usuario), accion, celda_(codigo), campo || '', celda_(antes), celda_(despues)]);
}

/* =============================== lectura =============================== */

function tareaDeFila_(r) {
  return {
    codigo: texto_(r['Código'], 30),
    actividad: texto_(r['Actividad'], 10),
    titulo: texto_(r['Tarea']),
    origen: texto_(r['Encargado por'], 200),
    responsables: listaNombres_(r['Responsables']),
    inicio: iso_(r['Inicio']),
    fin: iso_(r['Fin']),
    tipo: tipoDe_(r['Tipo']),
    estado: estadoDe_(r['Estado']),
    prioridad: prioridadDe_(r['Prioridad']),
    avance: Math.max(0, Math.min(100, +r['Avance %'] || 0)),
    descripcion: texto_(r['Descripción y notas']),
    creada: r['Creada'] instanceof Date ? r['Creada'].toISOString() : '',
    actualizada: r['Actualizada'] instanceof Date ? r['Actualizada'].toISOString() : '',
    actualizadaPor: texto_(r['Actualizada por'], 60)
  };
}

function leer_() {
  var cfg = {};
  filas_('Config').forEach(function (r) { cfg[texto_(r['Parámetro'], 60)] = r['Valor'] instanceof Date ? iso_(r['Valor']) : texto_(r['Valor'], 200); });
  return {
    ok: true,
    area: cfg['Área'] || '',
    areaNombre: cfg['Área (nombre completo)'] || '',
    etiquetas: String(cfg['Etiquetas'] || 'Líder; Apoyo').split(';').map(function (x) { return texto_(x, 30); }).filter(String),
    registros: leerRegistros_(),
    horizonte: /^\d{4}-\d{2}-\d{2}$/.test(cfg['Horizonte (fin del periodo)'] || '') ? cfg['Horizonte (fin del periodo)'] : '',
    tareas: filas_('Tareas').filter(function (r) { return texto_(r['Código']); }).map(tareaDeFila_),
    actividades: filas_('Actividades').filter(function (r) { return texto_(r['Número']); }).map(function (r) { return { numero: texto_(r['Número'], 10), nombre: texto_(r['Nombre'], 200) }; }),
    personas: filas_('Personas').filter(function (r) { return texto_(r['Nombre']); }).map(function (r) {
      return { nombre: texto_(r['Nombre'], 80), tipo: /unidad/i.test(texto_(r['Tipo'])) ? 'unidad' : 'persona', funcion: texto_(r['Función o cargo'], 120), equipo: texto_(r['Equipo'], 80) };
    }),
    leido: new Date().toISOString()
  };
}

/* =============================== tareas =============================== */

/** Convierte un objeto de la web en valores de celda, validando cada campo. */
var CAMPOS = {
  actividad: { col: 'Actividad', a: function (v) { var s = texto_(v, 10); if (s && !/^[0-9A-Za-z]{1,6}$/.test(s)) throw new Error('Actividad no válida'); return s; } },
  titulo: { col: 'Tarea', a: function (v) { var s = texto_(v); if (!s) throw new Error('La tarea necesita un nombre'); return celda_(s); } },
  origen: { col: 'Encargado por', a: function (v) { return celda_(texto_(v, 200)); } },
  responsables: { col: 'Responsables', a: function (v) { return celda_(listaNombres_(v).join('; ')); } },
  inicio: { col: 'Inicio', a: function (v) { return fecha_(texto_(v, 10)); } },
  fin: { col: 'Fin', a: function (v) { return fecha_(texto_(v, 10)); } },
  tipo: { col: 'Tipo', a: function (v) { var s = texto_(v, 20); if (!(s in TIPOS)) throw new Error('Tipo no válido'); return TIPOS[s]; } },
  estado: { col: 'Estado', a: function (v) { var s = texto_(v, 20); if (!ESTADOS[s]) throw new Error('Estado no válido'); return ESTADOS[s]; } },
  prioridad: { col: 'Prioridad', a: function (v) { var s = texto_(v, 10); if (!PRIORIDADES[s]) throw new Error('Prioridad no válida'); return PRIORIDADES[s]; } },
  avance: { col: 'Avance %', a: function (v) { var n = Math.round(+v); if (isNaN(n) || n < 0 || n > 100) throw new Error('Avance no válido'); return n; } },
  descripcion: { col: 'Descripción y notas', a: function (v) { return celda_(v); } }
};

function buscarTarea_(codigo) {
  var t = filas_('Tareas');
  for (var i = 0; i < t.length; i++) if (texto_(t[i]['Código']) === codigo) return t[i];
  return null;
}

function guardarTarea_(codigo, cambios, usuario) {
  if (!codigoValido_(codigo)) return { ok: false, error: 'codigo' };
  var r = buscarTarea_(codigo);
  if (!r) return { ok: false, error: 'no_existe' };
  var sh = hoja_('Tareas'), enc = HOJAS.Tareas, n = 0;
  Object.keys(cambios || {}).forEach(function (k) {
    var c = CAMPOS[k]; if (!c) return;
    var nuevo = c.a(cambios[k]), col = enc.indexOf(c.col) + 1, antes = r[c.col];
    sh.getRange(r._fila, col).setValue(nuevo);
    registrar_(usuario, 'Editar', codigo, c.col, antes instanceof Date ? iso_(antes) : antes, nuevo instanceof Date ? iso_(nuevo) : nuevo);
    n++;
  });
  if (n) {
    sh.getRange(r._fila, enc.indexOf('Actualizada') + 1, 1, 2).setValues([[ahora_(), celda_(usuario)]]);
    if (cambios.responsables) asegurarPersonas_(listaNombres_(cambios.responsables), usuario);
  }
  return { ok: true, cambios: n };
}

function siguienteCodigo_(actividad, existentes) {
  var max = 0, pref = actividad + '.';
  existentes.forEach(function (c) { if (c.indexOf(pref) === 0) { var n = +c.slice(pref.length).split('.')[0]; if (n > max) max = n; } });
  return pref + (max + 1);
}

function filaTarea_(t, codigo, usuario) {
  var enc = HOJAS.Tareas, fila = enc.map(function () { return ''; });
  fila[0] = "'" + codigo;
  Object.keys(CAMPOS).forEach(function (k) { if (t[k] !== undefined && t[k] !== '') fila[enc.indexOf(CAMPOS[k].col)] = CAMPOS[k].a(t[k]); });
  if (!fila[enc.indexOf('Estado')]) fila[enc.indexOf('Estado')] = ESTADOS.pendiente;
  if (!fila[enc.indexOf('Prioridad')]) fila[enc.indexOf('Prioridad')] = PRIORIDADES.media;
  if (fila[enc.indexOf('Avance %')] === '') fila[enc.indexOf('Avance %')] = 0;
  fila[enc.indexOf('Creada')] = ahora_();
  fila[enc.indexOf('Actualizada')] = ahora_();
  fila[enc.indexOf('Actualizada por')] = celda_(usuario);
  return fila;
}

function crearTarea_(t, usuario) {
  t = t || {};
  if (!texto_(t.titulo)) return { ok: false, error: 'titulo' };
  var act = texto_(t.actividad, 10) || '0';
  if (!/^[0-9A-Za-z]{1,6}$/.test(act)) return { ok: false, error: 'actividad' };
  t.actividad = act;
  var codigos = filas_('Tareas').map(function (r) { return texto_(r['Código']); });
  var codigo = codigoValido_(t.codigo) && codigos.indexOf(t.codigo) < 0 ? t.codigo : siguienteCodigo_(act, codigos);
  hoja_('Tareas').appendRow(filaTarea_(t, codigo, usuario));
  asegurarPersonas_(listaNombres_(t.responsables), usuario);
  asegurarActividades_([act]);
  registrar_(usuario, 'Crear', codigo, 'Tarea', '', texto_(t.titulo));
  return { ok: true, codigo: codigo };
}

function eliminarTarea_(codigo, usuario) {
  if (!codigoValido_(codigo)) return { ok: false, error: 'codigo' };
  var r = buscarTarea_(codigo);
  if (!r) return { ok: true, cambios: 0 };
  hoja_('Tareas').deleteRow(r._fila);
  registrar_(usuario, 'Eliminar', codigo, 'Tarea', r['Tarea'], '');
  return { ok: true, cambios: 1 };
}

/** Upsert por código: actualiza las tareas existentes y agrega las nuevas. */
function importar_(filas, archivo, usuario, extra) {
  extra = extra || {};
  filas = Array.isArray(filas) ? filas : [];
  var hayExtra = (Array.isArray(extra.actividades) && extra.actividades.length) || (Array.isArray(extra.personas) && extra.personas.length);
  if (!filas.length && !hayExtra) return { ok: false, error: 'sin_filas' };
  if (filas.length > MAX_FILAS) return { ok: false, error: 'demasiadas_filas' };
  var sh = hoja_('Tareas'), enc = HOJAS.Tareas, existentes = filas_('Tareas');
  var porCodigo = {};
  existentes.forEach(function (r) { porCodigo[texto_(r['Código'])] = r; });
  var codigos = Object.keys(porCodigo), nuevas = [], actualizadas = 0, errores = [], nombres = [], acts = [];

  filas.forEach(function (t, i) {
    try {
      t = t || {};
      if (!texto_(t.titulo)) throw new Error('Falta el nombre de la tarea');
      var act = texto_(t.actividad, 10) || (codigoValido_(t.codigo) ? t.codigo.split('.')[0] : '0');
      t.actividad = act;
      var codigo = codigoValido_(t.codigo) ? t.codigo : siguienteCodigo_(act, codigos);
      var r = porCodigo[codigo];
      if (r) {
        var cambios = 0;
        Object.keys(CAMPOS).forEach(function (k) {
          if (t[k] === undefined || t[k] === null) return;
          var c = CAMPOS[k], nuevo = c.a(t[k]);
          var antes = r[c.col], a = antes instanceof Date ? iso_(antes) : String(antes), b = nuevo instanceof Date ? iso_(nuevo) : String(nuevo);
          if (a.replace(/^'/, '') === b.replace(/^'/, '')) return;
          sh.getRange(r._fila, enc.indexOf(c.col) + 1).setValue(nuevo);
          registrar_(usuario, 'Importar', codigo, c.col, a, b);
          cambios++;
        });
        if (cambios) { sh.getRange(r._fila, enc.indexOf('Actualizada') + 1, 1, 2).setValues([[ahora_(), celda_(usuario)]]); actualizadas++; }
      } else {
        nuevas.push(filaTarea_(t, codigo, usuario));
        codigos.push(codigo);
        porCodigo[codigo] = { _nueva: true };
      }
      nombres = nombres.concat(listaNombres_(t.responsables));
      acts.push(act);
    } catch (err) {
      errores.push({ fila: i + 1, error: String(err.message || err).slice(0, 120) });
    }
  });

  if (nuevas.length) sh.getRange(sh.getLastRow() + 1, 1, nuevas.length, enc.length).setValues(nuevas);
  var nuevasPersonas = asegurarPersonas_(nombres, usuario);
  asegurarActividades_(acts);
  var ext = importarExtra_(extra, usuario);
  registrar_(usuario, 'Importar Excel', '', texto_(archivo, 120), '', nuevas.length + ' nuevas, ' + actualizadas + ' actualizadas, ' + errores.length + ' con error');
  return { ok: true, nuevas: nuevas.length, actualizadas: actualizadas, personas: nuevasPersonas, actividadesNombradas: ext.actividades, personasActualizadas: ext.personas, errores: errores };
}

/* =============================== personas y actividades =============================== */

function esUnidad_(n) { return /^[A-ZÁÉÍÓÚÑ]{2,6}$/.test(n); }

function asegurarPersonas_(nombres, usuario) {
  nombres = soloNombres_(nombres);
  if (!nombres.length) return 0;
  var sh = hoja_('Personas'), hay = {};
  filas_('Personas').forEach(function (r) { hay[texto_(r['Nombre']).toLowerCase()] = 1; });
  var nuevas = [];
  nombres.forEach(function (n) { var k = n.toLowerCase(); if (!hay[k]) { hay[k] = 1; nuevas.push([celda_(n), esUnidad_(n) ? 'Unidad' : 'Persona', '', '']); } });
  if (nuevas.length) {
    sh.getRange(sh.getLastRow() + 1, 1, nuevas.length, HOJAS.Personas.length).setValues(nuevas);
    nuevas.forEach(function (p) { registrar_(usuario, 'Agregar responsable', '', 'Nombre', '', p[0]); });
  }
  return nuevas.length;
}

function asegurarActividades_(nums) {
  var sh = hoja_('Actividades'), hay = {};
  filas_('Actividades').forEach(function (r) { hay[texto_(r['Número'])] = 1; });
  var nuevas = [];
  nums.forEach(function (n) { n = texto_(n, 10); if (n && !hay[n]) { hay[n] = 1; nuevas.push(["'" + n, '']); } });
  nuevas.sort(function (a, b) { return (parseInt(a[0].slice(1), 10) || 0) - (parseInt(b[0].slice(1), 10) || 0); });
  if (nuevas.length) sh.getRange(sh.getLastRow() + 1, 1, nuevas.length, 2).setValues(nuevas);
}

function buscarPersona_(nombre) {
  var k = texto_(nombre, 80).toLowerCase(), p = filas_('Personas');
  for (var i = 0; i < p.length; i++) if (texto_(p[i]['Nombre']).toLowerCase() === k) return p[i];
  return null;
}

function guardarPersona_(nombre, datos, usuario) {
  nombre = texto_(nombre, 80);
  if (!nombre) return { ok: false, error: 'nombre' };
  datos = datos || {};
  var sh = hoja_('Personas'), r = buscarPersona_(nombre);
  var tipo = datos.tipo === 'unidad' ? 'Unidad' : (datos.tipo === 'persona' ? 'Persona' : null);
  if (!r) {
    sh.appendRow([celda_(nombre), tipo || (esUnidad_(nombre) ? 'Unidad' : 'Persona'), celda_(texto_(datos.funcion, 120)), celda_(texto_(datos.equipo, 80))]);
    registrar_(usuario, 'Agregar responsable', '', 'Nombre', '', nombre);
    return { ok: true, creada: true };
  }
  var mapa = { tipo: 'Tipo', funcion: 'Función o cargo', equipo: 'Equipo' };
  Object.keys(mapa).forEach(function (k) {
    if (datos[k] === undefined) return;
    var v = k === 'tipo' ? tipo : celda_(texto_(datos[k], 120));
    if (v === null) return;
    sh.getRange(r._fila, HOJAS.Personas.indexOf(mapa[k]) + 1).setValue(v);
    registrar_(usuario, 'Editar responsable', '', mapa[k] + ' · ' + nombre, r[mapa[k]], v);
  });
  return { ok: true };
}

function renombrarPersona_(de, a, usuario) {
  de = texto_(de, 80); a = texto_(a, 80);
  if (!de || !a) return { ok: false, error: 'nombre' };
  var r = buscarPersona_(de);
  if (!r) return { ok: false, error: 'no_existe' };
  if (de.toLowerCase() !== a.toLowerCase() && buscarPersona_(a)) return { ok: false, error: 'duplicado' };
  hoja_('Personas').getRange(r._fila, 1).setValue(celda_(a));
  reemplazarEnTareas_(de, a);
  registrar_(usuario, 'Renombrar responsable', '', 'Nombre', de, a);
  return { ok: true };
}

function eliminarPersona_(nombre, usuario) {
  nombre = texto_(nombre, 80);
  var r = buscarPersona_(nombre);
  if (!r) return { ok: true };
  hoja_('Personas').deleteRow(r._fila);
  reemplazarEnTareas_(nombre, null);
  registrar_(usuario, 'Quitar responsable', '', 'Nombre', nombre, '');
  return { ok: true };
}

/** Cambia (o quita, si a es null) un nombre en la columna Responsables de todas las tareas. */
function reemplazarEnTareas_(de, a) {
  var sh = hoja_('Tareas'), col = HOJAS.Tareas.indexOf('Responsables') + 1, n = sh.getLastRow() - 1;
  if (n < 1) return;
  var rg = sh.getRange(2, col, n, 1), v = rg.getValues(), k = de.toLowerCase(), cambio = false;
  v = v.map(function (fila) {
    var l = listaNombres_(fila[0]), m = [];
    l.forEach(function (x) { var p = partesResp_(x); if (p.n.toLowerCase() === k) { cambio = true; if (a) m.push(p.r ? a + ' (' + p.r + ')' : a); } else m.push(x); });
    return [celda_(listaNombres_(m).join('; '))];
  });
  if (cambio) rg.setValues(v);
}

/* =============================== registro diario y mensual =============================== */

/** Marcas de los últimos 400 días: [{codigo, tipo, periodo, usuario}] */
function leerRegistros_() {
  var desde = Utilities.formatDate(new Date(Date.now() - 400 * 864e5), tz_(), 'yyyy-MM-dd');
  return filas_('Registro').map(function (r) {
    return { codigo: texto_(r['Código'], 30), tipo: texto_(r['Tipo'], 10).toLowerCase(), periodo: iso_(r['Periodo']), usuario: texto_(r['Usuario'], 60) };
  }).filter(function (x) { return x.codigo && x.periodo && x.periodo >= desde; });
}

/** Marca (hecho=true) o desmarca una tarea continua (periodo = día) o mensual (periodo = inicio del mes de la tarea). */
function marcar_(codigo, tipo, periodo, hecho, usuario) {
  if (!codigoValido_(codigo)) return { ok: false, error: 'codigo' };
  if (tipo !== 'diario' && tipo !== 'mensual') return { ok: false, error: 'tipo' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(periodo || '')) return { ok: false, error: 'periodo' };
  if (!buscarTarea_(codigo)) return { ok: false, error: 'no_existe' };
  var sh = hoja_('Registro'), filas = filas_('Registro').filter(function (r) { return texto_(r['Código']) === codigo && iso_(r['Periodo']) === periodo; });
  if (hecho) {
    if (!filas.length) sh.appendRow([ahora_(), "'" + codigo, tipo === 'diario' ? 'Diario' : 'Mensual', fecha_(periodo), celda_(usuario)]);
  } else {
    filas.sort(function (a, b) { return b._fila - a._fila; }).forEach(function (r) { sh.deleteRow(r._fila); });
  }
  registrar_(usuario, hecho ? 'Marcar hecho' : 'Desmarcar', codigo, tipo === 'diario' ? 'Día' : 'Mes', '', periodo);
  return { ok: true };
}

/** Lista de etiquetas de responsables (Líder, Apoyo y las propias). */
function guardarEtiquetas_(lista, usuario) {
  if (!Array.isArray(lista)) return { ok: false, error: 'formato' };
  var v = [], vistos = {};
  lista.forEach(function (x) { var s = texto_(x, 30).replace(/[^\wÁÉÍÓÚÜÑáéíóúüñ .\-]/g, ''); if (s && !vistos[s.toLowerCase()]) { vistos[s.toLowerCase()] = 1; v.push(s); } });
  v = v.slice(0, 15).join('; ');
  var sh = hoja_('Config'), fila = 0, antes = '';
  filas_('Config').forEach(function (r) { if (texto_(r['Parámetro']) === 'Etiquetas') { fila = r._fila; antes = r['Valor']; } });
  if (fila) sh.getRange(fila, 2).setValue(v); else sh.appendRow(['Etiquetas', v]);
  registrar_(usuario, 'Etiquetas', '', 'Etiquetas', antes, v);
  return { ok: true };
}

function guardarActividad_(numero, nombre, usuario) {
  numero = texto_(numero, 10);
  if (!/^[0-9A-Za-z]{1,6}$/.test(numero)) return { ok: false, error: 'actividad' };
  var sh = hoja_('Actividades'), fila = 0, antes = '';
  filas_('Actividades').forEach(function (r) { if (texto_(r['Número']) === numero) { fila = r._fila; antes = r['Nombre']; } });
  var v = celda_(texto_(nombre, 200));
  if (fila) sh.getRange(fila, 2).setValue(v); else sh.appendRow(["'" + numero, v]);
  registrar_(usuario, 'Nombrar actividad', numero, 'Nombre', antes, v);
  return { ok: true };
}

/** Hojas opcionales del Excel: «Actividades» (número y nombre) y «Responsables» (tipo, función, equipo).
    Solo escribe los valores no vacíos, para no borrar lo que se completó en la herramienta. */
function importarExtra_(extra, usuario) {
  var nA = 0, nP = 0;
  (Array.isArray(extra.actividades) ? extra.actividades : []).slice(0, 100).forEach(function (a) {
    var num = texto_(a && a.numero, 10), nom = texto_(a && a.nombre, 200);
    if (!/^[0-9A-Za-z]{1,6}$/.test(num) || !nom) return;
    var actual = '';
    filas_('Actividades').forEach(function (r) { if (texto_(r['Número']) === num) actual = texto_(r['Nombre'], 200); });
    if (actual !== nom) { guardarActividad_(num, nom, usuario); nA++; }
  });
  (Array.isArray(extra.personas) ? extra.personas : []).slice(0, 200).forEach(function (p) {
    var nombre = texto_(p && p.nombre, 80); if (!nombre) return;
    var r = buscarPersona_(nombre), datos = {};
    ['tipo', 'funcion', 'equipo'].forEach(function (k) { if (p[k]) datos[k] = p[k]; });
    if (!r) { guardarPersona_(nombre, datos, usuario); nP++; return; }
    var cambia = (datos.funcion && datos.funcion !== texto_(r['Función o cargo'])) || (datos.equipo && datos.equipo !== texto_(r['Equipo'])) ||
      (datos.tipo && (datos.tipo === 'unidad') !== /unidad/i.test(texto_(r['Tipo'])));
    if (cambia) { guardarPersona_(nombre, datos, usuario); nP++; }
  });
  return { actividades: nA, personas: nP };
}
