/* Encargos UADIIE · aplicación (vistas, edición, capa de datos).
   Datos: Google Apps Script (config.js → apiUrl) con la clave del área; sin apiUrl, modo demostración local. */
(function () {
"use strict";
/* ================= utilidades ================= */
const $=(s,r=document)=>r.querySelector(s), $$=(s,r=document)=>[...r.querySelectorAll(s)];
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const norm=s=>String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
const DAY=864e5;
const toDN=iso=>{const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(iso||'');return m?Date.UTC(+m[1],+m[2]-1,+m[3])/DAY:null;};
const fromDN=dn=>new Date(dn*DAY).toISOString().slice(0,10);
const TODAY=(()=>{const d=new Date();return Date.UTC(d.getFullYear(),d.getMonth(),d.getDate())/DAY;})();
const fmtCache={};
const fmt=(dn,o={day:'numeric',month:'short'})=>{const k=JSON.stringify(o);fmtCache[k]=fmtCache[k]||new Intl.DateTimeFormat('es-PE',{...o,timeZone:'UTC'});return fmtCache[k].format(new Date(dn*DAY)).replace(/\./g,'');};
const fmtY=dn=>fmt(dn)+(new Date(dn*DAY).getUTCFullYear()!==new Date(TODAY*DAY).getUTCFullYear()?' '+new Date(dn*DAY).getUTCFullYear():'');
const dow=dn=>new Date(dn*DAY).getUTCDay();
const lsGet=k=>{try{return JSON.parse(localStorage.getItem(k)||'null');}catch(e){return null;}};
const lsSet=(k,v)=>{try{localStorage.setItem(k,JSON.stringify(v));}catch(e){}};
const cmpCod=(a,b)=>{const x=String(a).split('.'),y=String(b).split('.');for(let i=0;i<Math.max(x.length,y.length);i++){if(x[i]===undefined)return -1;if(y[i]===undefined)return 1;const p=+x[i],q=+y[i];const c=(!isNaN(p)&&!isNaN(q))?p-q:x[i].localeCompare(y[i]);if(c)return c;}return 0;};

const ESTADOS=[['pendiente','Por iniciar'],['curso','En curso'],['riesgo','En riesgo'],['pausa','En pausa'],['completada','Completada']];
const EST_L=Object.fromEntries(ESTADOS);
const EST_W={riesgo:0,curso:1,pendiente:2,pausa:3,completada:4};
const PRIO_L={alta:'Alta',media:'Media',baja:'Baja'}, PRIO_W={alta:0,media:1,baja:2};
const TIPO_L={'':'',continua:'Continua',mensual:'Mensual'};
const COLORS=['#2F6FB3','#8A4FB5','#1F8A7A','#B5651D','#5B6B2E','#B03A6F','#3C5A99','#7A5C3E','#2E7D32','#6D4C9F','#A13D2D','#2B7A8C'];

/* ================= configuración y estado ================= */
const CFG=window.ENCARGOS_CONFIG||{};
const API=String(CFG.apiUrl||'').trim();
const DEMO=!API;
const KEY_UI='encargos-uadiie-ui', KEY_DEMO='encargos-uadiie-demo-v2', KEY_SES='encargos-uadiie-sesion';
const S={tareas:new Map(),personas:new Map(),acts:new Map(),reg:new Map(),etiquetas:['Líder','Apoyo','Coordinación'],area:CFG.area||'UADIIE',areaNombre:CFG.areaNombre||'',horizonte:'',ready:false};
const ready=()=>S.ready;
let VIEW='backlog', SES=null;
const canWrite=true;
const UI=Object.assign({persona:'',act:'',vista:'activas',orden:'codigo',zoom:'mes',agrupar:'tarea',eqOrden:'carga',grupo:'actividad',abiertas:[],hoyCerrado:false},lsGet(KEY_UI)||{});
if(!Array.isArray(UI.abiertas))UI.abiertas=[];
UI.q='';
const saveUI=()=>{const {q,...r}=UI;lsSet(KEY_UI,r);};

/* ================= responsables / tareas ================= */
const UNIDAD_RE=/^[A-ZÁÉÍÓÚÑ]{2,6}$/;
const personas=()=>[...S.personas.values()].sort((a,b)=>(isUnit(a.id)-isUnit(b.id))||norm(a.nombre).localeCompare(norm(b.nombre)));
const pName=id=>S.personas.get(id)?.nombre||id||'—';
const isUnit=id=>{const p=S.personas.get(id);return p?p.tipo==='unidad':UNIDAD_RE.test(id||'');};
const shortName=n=>{n=String(n||'').trim();if(UNIDAD_RE.test(n))return n;const p=n.split(/\s+/);return p.length>1?p[0]+' '+p[1][0]+'.':(p[0]||'—');};
const initials=n=>{n=String(n||'?').trim();if(UNIDAD_RE.test(n))return n.slice(0,3);return n.split(/\s+/).slice(0,2).map(w=>w[0]||'').join('').toUpperCase();};
const pColor=id=>{if(isUnit(id))return '#575756';let h=0;for(const c of String(id))h=(h*31+c.charCodeAt(0))>>>0;return COLORS[h%COLORS.length];};
const avatar=(id,cls='')=>`<span class="av ${cls}${isUnit(id)?' un':''}" style="background:${pColor(id)}" title="${esc(pName(id))}">${esc(initials(pName(id)))}</span>`;
const resp=t=>Array.isArray(t.responsables)?t.responsables:[];
const actOf=t=>t.actividad||String(t.id).split('.')[0]||'0';
const actLabel=n=>{const nm=S.acts.get(String(n));return n==='0'?'Sin actividad':`Actividad ${n}${nm?' · '+nm:''}`;};
const actList=()=>{const s=new Set([...S.acts.keys()]);S.tareas.forEach(t=>s.add(actOf(t)));return [...s].sort(cmpCod);};
const isDone=t=>t.estado==='completada';
const isCont=t=>t.tipo==='continua';
const isMens=t=>t.tipo==='mensual';
const isLate=t=>!isDone(t)&&!isCont(t)&&(isMens(t)?mesesPend(t).length>0:(toDN(t.fin)!=null&&toDN(t.fin)<TODAY));

/* ---- etiquetas de responsables: "Nombre (Etiqueta)" ---- */
const parseResp=s=>{s=String(s??'').replace(/\s+/g,' ').trim();const m=/^(.*?)\s*\(([^()]{1,30})\)\s*$/.exec(s);return m?{n:m[1].trim(),r:m[2].trim()}:{n:s,r:''};};
const rolOf=(t,n)=>(t.roles&&t.roles[n])||'';
const respOut=t=>respSorted(t).map(n=>rolOf(t,n)?`${n} (${rolOf(t,n)})`:n);
function splitResp(list){const names=[],roles={};(list||[]).forEach(x=>{const p=parseResp(x);if(p.n&&!names.some(y=>norm(y)===norm(p.n))){names.push(p.n);if(p.r)roles[p.n]=p.r;}});return{names,roles};}
const ROL_C={'líder':'var(--red)','apoyo':'var(--st-curso)','coordinación':'var(--st-pausa)'};
const rolColor=r=>ROL_C[String(r).toLowerCase()]||'var(--st-ok)';
const rolBadge=r=>r?`<b class="rol" style="--rc:${rolColor(r)}">${esc(r)}</b>`:'';
const leaders=t=>resp(t).filter(n=>norm(rolOf(t,n))==='lider');
/* responsables ordenados: líderes primero */
const respSorted=t=>{const w=n=>{const r=norm(rolOf(t,n));return r==='lider'?0:r?1:2;};return resp(t).slice().sort((a,b)=>w(a)-w(b));};

/* ---- periodos de tareas mensuales y marcas diarias ---- */
const regKey=(id,p)=>id+'|'+p;
const isMarked=(id,p)=>S.reg.has(regKey(id,p));
function addMonths(iso,k){const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(iso||'');if(!m)return null;const y=+m[1],mo=+m[2]-1+k,d=+m[3];const last=new Date(Date.UTC(y,mo+1,0)).getUTCDate();return Date.UTC(y,mo,Math.min(d,last))/DAY;}
/* Tarea mensual: la ventana inicio–fin se repite cada mes (mismo día; si el mes es más corto, el último día)
   hasta el fin del periodo (horizonte). Sin fecha de fin, la ventana dura hasta la víspera del mes siguiente. */
function periodos(t){
  if(!isMens(t)||toDN(t.inicio)==null)return[];
  const hz=horizon(),out=[];
  for(let k=0;k<60;k++){
    const s=addMonths(t.inicio,k);if(s==null||s>hz)break;
    let e=toDN(t.fin)!=null?addMonths(t.fin,k):addMonths(t.inicio,k+1)-1;if(e<s)e=s;
    out.push({s,e,id:fromDN(s),hecho:isMarked(t.id,fromDN(s))});
  }
  return out;
}
const mesesPend=t=>periodos(t).filter(p=>p.e<TODAY&&!p.hecho);
/* La ventana de este mes si hoy cae en ella; si no, la próxima. */
const periodoActual=t=>{const ps=periodos(t);return ps.find(p=>p.s<=TODAY&&TODAY<=p.e)||ps.find(p=>p.s>TODAY)||null;};
/* Lo que toca marcar en «Para hoy»: la ventana más antigua sin marcar ya iniciada. */
const periodoAMarcar=t=>{const p=periodos(t).find(x=>x.s<=TODAY&&!x.hecho);if(p)return p;const c=periodoActual(t);return c&&c.s<=TODAY?c:null;};
const mensTxt=t=>{const s=toDN(t.inicio),f=toDN(t.fin);if(s==null)return 'Mensual';const d1=new Date(s*DAY).getUTCDate(),d2=f!=null?new Date(f*DAY).getUTCDate():null;return d2!=null&&f>s?`Cada mes, del ${d1} al ${d2}`:`Cada mes, día ${d1}`;};
const hechaHoy=t=>isMarked(t.id,fromDN(TODAY));
const stKey=t=>isLate(t)?'atrasada':(EST_L[t.estado]?t.estado:'pendiente');
function horizon(){
  const h=toDN(S.horizonte);if(h!=null)return h;
  let y=new Date(TODAY*DAY).getUTCFullYear();
  S.tareas.forEach(t=>{[t.inicio,t.fin].forEach(d=>{const n=toDN(d);if(n!=null)y=Math.max(y,new Date(n*DAY).getUTCFullYear());});});
  return Date.UTC(y,11,31)/DAY;
}
function due(t){
  const f=toDN(t.fin);
  if(isDone(t))return{c:'ok',t:'Completada'};
  if(isCont(t))return hechaHoy(t)?{c:'ok',t:'Hecha hoy'}:{c:'cont',t:'Continua'};
  if(isMens(t)){
    const pend=mesesPend(t).length;
    if(pend)return{c:'late',t:`${pend} mes${pend===1?'':'es'} sin marcar`};
    const p=periodoActual(t);
    if(!p)return{c:'ok',t:'Meses completos'};
    if(p.s>TODAY)return{c:'mute',t:`Próxima: ${fmtY(p.s)}`};
    if(p.hecho)return{c:'ok',t:'Mes al día'};
    return dueIn(p.e,true);
  }
  if(f==null)return{c:'mute',t:'Sin fecha'};
  return dueIn(f);
}
function dueIn(f,mes){
  const d=f-TODAY;
  if(d<0)return{c:'late',t:`Atrasada ${-d} d`};
  if(d===0)return{c:'late',t:'Vence hoy'};
  if(d===1)return{c:'soon',t:'Vence mañana'};
  if(d<=7)return{c:'soon',t:`En ${d} días`};
  return{c:'mute',t:fmtY(f)};
}
function span(t){
  if(isMens(t)){const ps=periodos(t);if(ps.length)return[ps[0].s,ps[ps.length-1].e];}
  let s=toDN(t.inicio),f=isCont(t)?horizon():toDN(t.fin);
  if(s==null)s=f;if(f==null)f=s;if(s!=null&&f<s)f=s;return[s,f];
}
const tipoTag=t=>t.tipo==='continua'?'<span class="tag cont">Continua</span>':t.tipo==='mensual'?'<span class="tag mens">Mensual</span>':'';

function visibleTasks(){
  let a=[...S.tareas.values()];
  if(UI.q){const q=norm(UI.q);a=a.filter(t=>norm([t.id,t.titulo,t.origen,t.descripcion,...resp(t).map(pName)].join(' ')).includes(q));}
  if(UI.act)a=a.filter(t=>actOf(t)===UI.act);
  if(UI.persona==='__none')a=a.filter(t=>!resp(t).length);
  else if(UI.persona)a=a.filter(t=>resp(t).includes(UI.persona));
  const wk=t=>{const f=toDN(t.fin);return !isDone(t)&&!isCont(t)&&f!=null&&f>=TODAY&&f-TODAY<=7;};
  a=a.filter({activas:t=>!isDone(t),todas:()=>true,atrasadas:isLate,semana:wk,riesgo:t=>t.estado==='riesgo'&&!isDone(t),continuas:t=>isCont(t)&&!isDone(t),completadas:isDone}[UI.vista]||(()=>true));
  return sortTasks(a);
}
function sortTasks(a){
  const fin=t=>isCont(t)?9e8:(toDN(t.fin)??1e9), ini=t=>toDN(t.inicio)??1e9;
  const done=t=>isDone(t)?1:0;
  const byC=(x,y)=>cmpCod(x.id,y.id);
  const cmp={
    'codigo':byC,
    'fin':(x,y)=>done(x)-done(y)||fin(x)-fin(y)||byC(x,y),
    'fin-desc':(x,y)=>done(x)-done(y)||fin(y)-fin(x)||byC(x,y),
    'inicio':(x,y)=>done(x)-done(y)||ini(x)-ini(y)||fin(x)-fin(y)||byC(x,y),
    'prioridad':(x,y)=>done(x)-done(y)||(PRIO_W[x.prioridad]??1)-(PRIO_W[y.prioridad]??1)||fin(x)-fin(y)||byC(x,y),
    'estado':(x,y)=>(isLate(y)-isLate(x))||(EST_W[x.estado]??2)-(EST_W[y.estado]??2)||fin(x)-fin(y)||byC(x,y)
  }[UI.orden]||byC;
  return a.sort(cmp);
}

/* ================= capa de datos ================= */
let pending=0, lastErr=null, CHAIN=Promise.resolve(), lastLoad=0;
const ALIAS={};
const real=id=>{let x=id,n=0;while(ALIAS[x]&&n++<10)x=ALIAS[x];return x;};

async function api(accion,datos){
  const body=JSON.stringify(Object.assign({accion,clave:SES&&SES.clave,usuario:SES&&SES.nombre},datos||{}));
  let r;
  try{r=await fetch(API,{method:'POST',body,cache:'no-store',redirect:'follow',credentials:'omit'});}
  catch(e){const x=new Error('red');x.code='red';throw x;}
  if(!r.ok){const x=new Error('http '+r.status);x.code='red';throw x;}
  let j;try{j=await r.json();}catch(e){const x=new Error('respuesta');x.code='respuesta';throw x;}
  if(!j||!j.ok){const x=new Error((j&&j.error)||'error');x.code=(j&&j.error)||'error';x.detalle=j&&j.detalle;throw x;}
  return j;
}
const MSG={clave:'La clave ya no es válida. Vuelve a ingresar.',bloqueado:'Demasiados intentos con clave errónea. Espera 10 minutos.',ocupado:'La hoja está ocupada con otro cambio. Inténtalo de nuevo.',red:'No hay conexión con la hoja de datos.',no_existe:'Esa tarea ya no existe: quizá otra persona la eliminó.',duplicado:'Ya existe un responsable con ese nombre.'};
function setSync(){
  const el=$('#sync'), sp=el.querySelector('span');
  el.className='sync';
  if(DEMO){sp.textContent='Demostración';el.classList.add('local');return;}
  if(!ready()){sp.textContent='Conectando…';el.classList.add('busy');return;}
  if(lastErr){sp.textContent='No se pudo guardar';el.classList.add('err');return;}
  if(pending>0){sp.textContent='Guardando…';el.classList.add('busy');return;}
  sp.textContent='Guardado';
}
/* Todas las escrituras van en fila, una tras otra, para respetar el orden. */
function enqueue(fn){
  if(DEMO){persistDemo();return Promise.resolve();}
  pending++;lastErr=null;setSync();
  const p=CHAIN.then(fn).catch(e=>{
    lastErr=e;
    if(e.code==='clave'||e.code==='bloqueado'){logout(MSG[e.code]);return;}
    toast((MSG[e.code]||'No se pudo guardar el cambio.')+(e.code==='red'?'':' Se recargarán los datos.'));
    setTimeout(()=>load(true),800);
  }).finally(()=>{pending--;setSync();});
  CHAIN=p;return p;
}
function persistDemo(){lsSet(KEY_DEMO,{tareas:[...S.tareas.values()],personas:[...S.personas.values()],acts:[...S.acts.entries()],reg:[...S.reg.keys()],etiquetas:S.etiquetas});}
/* Responsables con etiqueta: se guardan juntos como "Nombre (Líder)". */
function setResp(id,names,roles){
  const t=S.tareas.get(id);if(!t)return;
  t.responsables=names;t.roles=roles||{};t.actualizada=new Date().toISOString();t.actualizadaPor=SES?SES.nombre:'';
  scheduleRender();
  return enqueue(()=>api('guardar',{codigo:real(id),cambios:{responsables:respOut(t)}}));
}
function marcar(id,tipo,periodo,hecho){
  if(hecho)S.reg.set(regKey(id,periodo),{usuario:SES?SES.nombre:''});else S.reg.delete(regKey(id,periodo));
  scheduleRender();
  return enqueue(()=>api('marcar',{codigo:real(id),tipo,periodo,hecho}));
}
function saveEtiquetas(){scheduleRender();return enqueue(()=>api('etiquetas',{lista:S.etiquetas}));}

function patchTask(id,patch){
  const t=S.tareas.get(id);if(!t)return;
  Object.assign(t,patch,{actualizada:new Date().toISOString(),actualizadaPor:SES?SES.nombre:''});
  scheduleRender();
  return enqueue(()=>api('guardar',{codigo:real(id),cambios:patch}));
}
function nextCode(act){let m=0;S.tareas.forEach(t=>{const c=String(t.id);if(c.startsWith(act+'.')){const n=+c.slice(act.length+1).split('.')[0];if(n>m)m=n;}});return act+'.'+(m+1);}
function createTask(d){
  const act=d.actividad||'0', id=nextCode(act), now=new Date().toISOString();
  const t={id,actividad:act,titulo:d.titulo,origen:d.origen||'',responsables:d.responsables||[],roles:d.roles||{},inicio:d.inicio||fromDN(TODAY),fin:d.tipo==='continua'?'':(d.fin||fromDN(toDN(d.inicio||fromDN(TODAY))+30)),tipo:d.tipo||'',estado:d.estado||'pendiente',prioridad:d.prioridad||'media',avance:+d.avance||0,descripcion:d.descripcion||'',creada:now,actualizada:now};
  S.tareas.set(id,t);
  if(!S.acts.has(act))S.acts.set(act,'');
  t.responsables.forEach(n=>{if(!S.personas.has(n))S.personas.set(n,{id:n,nombre:n,tipo:UNIDAD_RE.test(n)?'unidad':'persona',funcion:'',equipo:''});});
  scheduleRender();
  const {id:_,creada,actualizada,roles,...body}=t;body.codigo=id;body.responsables=respOut(t);
  enqueue(()=>api('crear',{tarea:body}).then(r=>{if(r.codigo&&r.codigo!==id)rekey(id,r.codigo);}));
  return id;
}
function rekey(a,b){
  ALIAS[a]=b;const t=S.tareas.get(a);if(!t)return;
  S.tareas.delete(a);t.id=b;S.tareas.set(b,t);
  if(DR.id===a)DR.id=b;
  scheduleRender();
}
function removeTask(id){S.tareas.delete(id);scheduleRender();return enqueue(()=>api('eliminar',{codigo:real(id)}));}
function setDates(id,ini,fin){
  const t=S.tareas.get(id);if(!t)return;
  let s=toDN(ini),f=toDN(fin);
  if(isCont(t)){patchTask(id,{inicio:s!=null?fromDN(s):t.inicio});return;}
  if(s!=null&&f!=null&&f<s)f=s;
  patchTask(id,{inicio:s!=null?fromDN(s):'',fin:f!=null?fromDN(f):''});
}
function createPersona(d){
  const n=d.nombre.trim();
  S.personas.set(n,{id:n,nombre:n,tipo:d.tipo||(UNIDAD_RE.test(n)?'unidad':'persona'),funcion:d.funcion||'',equipo:d.equipo||''});
  scheduleRender();
  enqueue(()=>api('persona',{nombre:n,datos:{tipo:S.personas.get(n).tipo,funcion:d.funcion||'',equipo:d.equipo||''}}));
  return n;
}
function editPersona(id,f,v){
  const p=S.personas.get(id);if(!p)return;
  if(f==='nombre'){
    if(!v||v===id)return;
    if([...S.personas.keys()].some(k=>k!==id&&norm(k)===norm(v))){toast(MSG.duplicado);scheduleRender();return;}
    S.personas.delete(id);p.id=p.nombre=v;S.personas.set(v,p);
    S.tareas.forEach(t=>{if(!resp(t).includes(id))return;t.responsables=resp(t).map(x=>x===id?v:x);if(t.roles&&t.roles[id]){t.roles[v]=t.roles[id];delete t.roles[id];}});
    if(UI.persona===id)UI.persona=v;
    scheduleRender();
    enqueue(()=>api('renombrarPersona',{de:id,a:v}));
    return;
  }
  p[f]=v;scheduleRender();
  enqueue(()=>api('persona',{nombre:id,datos:{[f]:v}}));
}
function removePersona(id){
  S.personas.delete(id);
  S.tareas.forEach(t=>{if(!resp(t).includes(id))return;t.responsables=resp(t).filter(x=>x!==id);if(t.roles)delete t.roles[id];});
  scheduleRender();
  enqueue(()=>api('eliminarPersona',{nombre:id}));
}
function setActName(n,nombre){S.acts.set(n,nombre);scheduleRender();enqueue(()=>api('actividad',{numero:n,nombre}));}

function applyData(j){
  S.area=j.area||S.area;S.horizonte=j.horizonte||'';S.areaNombre=j.areaNombre||S.areaNombre;
  if(Array.isArray(j.etiquetas)&&j.etiquetas.length)S.etiquetas=j.etiquetas;
  const R=new Map();(j.registros||[]).forEach(r=>{if(r&&r.codigo&&r.periodo)R.set(regKey(r.codigo,r.periodo),{usuario:r.usuario||''});});S.reg=R;
  const T=new Map();(j.tareas||[]).forEach(t=>{if(t&&t.codigo){t.id=t.codigo;const s=splitResp(t.responsables);t.responsables=s.names;t.roles=s.roles;T.set(t.id,t);}});
  const P=new Map();(j.personas||[]).forEach(p=>{if(p&&p.nombre){p.id=p.nombre;P.set(p.id,p);}});
  T.forEach(t=>resp(t).forEach(n=>{if(!P.has(n))P.set(n,{id:n,nombre:n,tipo:UNIDAD_RE.test(n)?'unidad':'persona',funcion:'',equipo:''});}));
  const A=new Map();(j.actividades||[]).forEach(a=>{if(a&&a.numero)A.set(String(a.numero),a.nombre||'');});
  S.tareas=T;S.personas=P;S.acts=A;S.ready=true;lastLoad=Date.now();
  showAreaName();
  if(DR.id&&!S.tareas.has(DR.id))closeDrawer();
  setSync();scheduleRender();
}
let loading=false;
async function load(force){
  if(DEMO||loading)return;
  if(!force&&(pending>0||dragging||document.hidden||editingAny()))return;
  loading=true;
  try{const j=await api('leer');if(pending===0||force)applyData(j);lastErr=null;setSync();}
  catch(e){if(e.code==='clave'||e.code==='bloqueado')logout(MSG[e.code]);else{const el=$('#sync');el.className='sync err';el.querySelector('span').textContent='Sin conexión';}}
  finally{loading=false;}
}
const editingAny=()=>{const a=document.activeElement;return a&&a.offsetParent!==null&&/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)&&!a.closest('#toolbar');};

/* ================= render ================= */
let renderQueued=false, deferRender=false, dragging=null;
function scheduleRender(){if(renderQueued)return;renderQueued=true;setTimeout(()=>{renderQueued=false;render();},16);}
function editingInView(){const a=document.activeElement;return a&&a.closest&&a.closest('main')&&a.offsetParent!==null&&/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)&&!a.closest('#toolbar');}
document.addEventListener('focusout',()=>setTimeout(()=>{if(deferRender&&!editingInView()){deferRender=false;render();}},0));

function render(){
  if(dragging){deferRender=true;return;}
  if(editingInView()&&VIEW!=='cargar'){deferRender=true;return;}
  fillFilters();fillDatalists();syncAccToggle();
  if(VIEW==='backlog'||VIEW==='pipeline')renderBacklog();
  else if(VIEW==='gantt')renderGantt();
  else if(VIEW==='equipo')renderEquipo();
  else if(VIEW==='cargar')renderCargar();
  if(DR.id){if(!S.tareas.has(DR.id))closeDrawer();else{drawerMeta();if(!$('#d-resp').contains(document.activeElement))drawerResp();}}
}
function fillFilters(){
  const sel=$('#f-persona');
  if(UI.persona&&UI.persona!=='__none'&&ready()&&!S.personas.has(UI.persona))UI.persona='';
  const pp=personas();
  sel.innerHTML='<option value="">Todos</option>'+pp.map(p=>`<option value="${esc(p.id)}">${esc(p.nombre)}${p.tipo==='unidad'?' (unidad)':''}</option>`).join('')+'<option value="__none">Sin responsable</option>';
  sel.value=UI.persona;
  const sa=$('#f-act'), acts=actList();
  if(UI.act&&ready()&&!acts.includes(UI.act))UI.act='';
  sa.innerHTML='<option value="">Todas</option>'+acts.map(n=>`<option value="${esc(n)}">${esc(actLabel(n))}</option>`).join('');
  sa.value=UI.act;
}
function fillDatalists(){
  const o=new Set(['Presidencia Ejecutiva','Gerencia General']);S.tareas.forEach(t=>t.origen&&o.add(t.origen));
  $('#dl-origen').innerHTML=[...o].map(x=>`<option value="${esc(x)}">`).join('');
  const e=new Set();S.personas.forEach(p=>p.equipo&&e.add(p.equipo));
  $('#dl-equipo').innerHTML=[...e].map(x=>`<option value="${esc(x)}">`).join('');
}
const estOptions=v=>ESTADOS.map(([k,l])=>`<option value="${k}"${v===k?' selected':''}>${l}</option>`).join('');

/* ---------- backlog ---------- */
function renderBacklog(){
  const all=[...S.tareas.values()], act=all.filter(t=>!isDone(t));
  const wk=act.filter(t=>{const f=toDN(t.fin);return !isCont(t)&&f!=null&&f>=TODAY&&f-TODAY<=7;}).length;
  const sums=[['activas','activas',act.length],['atrasadas','atrasadas',all.filter(isLate).length],['semana','vencen en 7 días',wk],['riesgo','en riesgo',act.filter(t=>t.estado==='riesgo').length],['continuas','continuas',act.filter(isCont).length]];
  $('#summary').innerHTML=sums.map(([k,l,n])=>`<button type="button" class="sum sum-${k}${UI.vista===k?' on':''}" data-vista="${k}"><b>${n}</b><span>${l}</span></button>`).join('');
  $('#ej-banner').hidden=!all.some(t=>t.ejemplo);
  renderHoy();
  $$('#bl-head [data-sort]').forEach(b=>b.classList.toggle('on',UI.orden===b.dataset.sort));
  $$('#bl-grupo button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.gr===UI.grupo));
  const board=VIEW==='pipeline';
  $('#bl-bar').hidden=!board;
  $('#v-backlog').setAttribute('aria-label',board?'Pipeline':'Backlog');
  $('#bl-listwrap').hidden=board;$('#board').hidden=!board;
  $('#q-new').placeholder=UI.act?`Agregar una tarea a ${actLabel(UI.act)} y pulsar Enter`:'Para agregar rápido, elige primero una actividad en el filtro';
  if(board){renderBoard();return;}
  const box=$('#bl-list'), list=visibleTasks();
  $('#bl-count').textContent=ready()?`${list.length} tarea${list.length===1?'':'s'} en esta vista`:'';
  if(!ready()){box.innerHTML='<div class="empty">Cargando tareas…</div>';return;}
  if(!list.length){
    box.innerHTML=all.length?'<div class="empty">Ninguna tarea coincide con los filtros. <button type="button" class="link" data-act="clear">Quitar filtros</button></div>'
      :'<div class="empty"><b>Aún no hay tareas.</b><br>Entra a <a href="#cargar">Cargar datos</a> y sube el Excel de actividades.</div>';
    return;
  }
  if(UI.grupo==='actividad'){
    const groups=groupByAct(list);
    box.innerHTML=[...groups.keys()].sort(cmpCod).map(a=>{const ts=groups.get(a),open=isOpen(a);
      return grpHead(a,ts,open)+(open?ts.map(rowHTML).join(''):'');}).join('');
  }else box.innerHTML=list.map(rowHTML).join('');
}
/* ---------- acordeón por actividad ---------- */
function groupByAct(list){const g=new Map();list.forEach(t=>{const a=actOf(t);if(!g.has(a))g.set(a,[]);g.get(a).push(t);});return g;}
const isOpen=a=>!!UI.q||UI.act===a||UI.abiertas.includes(a);
function toggleAct(a){const i=UI.abiertas.indexOf(a);if(i<0)UI.abiertas.push(a);else UI.abiertas.splice(i,1);saveUI();render();}
function actStats(ts){
  const av=ts.length?Math.round(ts.reduce((s,t)=>s+(isDone(t)?100:Math.max(0,Math.min(100,+t.avance||0))),0)/ts.length):0;
  let s=1e9,f=-1e9,cont=false;ts.forEach(t=>{const[a,b]=span(t);if(a!=null){s=Math.min(s,a);f=Math.max(f,b);}if(isCont(t))cont=true;});
  const late=ts.filter(isLate).length, done=ts.filter(isDone).length;
  const lid=[...new Set(ts.flatMap(leaders))];
  return{av,s:s<1e9?s:null,f:f>-1e9?f:null,cont,late,done,lid};
}
function grpHead(a,ts,open){
  const nm=S.acts.get(a),st=actStats(ts);
  const rango=st.s==null?'Sin fechas':`${fmtY(st.s)} – ${st.cont&&st.f>=horizon()?'continua':fmtY(st.f)}`;
  return `<button type="button" class="grp acc" data-acc="${esc(a)}" aria-expanded="${open}">
<span class="chev" aria-hidden="true"></span>
<span class="g-tit"><h3>${a==='0'?'Sin actividad':`Actividad ${esc(a)}`}${a!=='0'?(nm?` · ${esc(nm)}`:' <span class="sin-nombre">· sin nombre</span>'):''}</h3>
<span class="g-meta"><span>${ts.length} tarea${ts.length===1?'':'s'}${st.done?` · ${st.done} completada${st.done===1?'':'s'}`:''}</span><span>${esc(rango)}</span>${st.late?`<span class="due due-late">${st.late} atrasada${st.late===1?'':'s'}</span>`:''}</span></span>
<span class="g-lid" title="${esc(st.lid.length?'Líderes: '+st.lid.map(pName).join(', '):'Sin líder asignado')}">${st.lid.slice(0,4).map(id=>avatar(id)).join('')}</span>
<span class="g-av"><span class="prog" aria-hidden="true"><i style="width:${st.av}%"></i></span><b>${st.av}%</b></span>
</button>`;
}
$('#bl-list').addEventListener('click',e=>{const b=e.target.closest('[data-acc]');if(b)toggleAct(b.dataset.acc);});
/* Un solo botón: despliega todas las actividades o, si ya están abiertas, las contrae. */
const allOpen=()=>{const a=actList();return a.length>0&&a.every(x=>UI.abiertas.includes(x));};
function syncAccToggle(){const open=allOpen();$$('[data-acc-toggle]').forEach(b=>{b.setAttribute('aria-expanded',open);b.lastElementChild.textContent=open?'Contraer todas':'Desplegar todas';b.hidden=UI.grupo!=='actividad'||(VIEW==='gantt'&&UI.agrupar!=='tarea');});}
document.addEventListener('click',e=>{if(!e.target.closest('[data-acc-toggle]'))return;UI.abiertas=allOpen()?[]:actList();saveUI();render();});

/* ---------- para hoy: continuas (cada día) y mensuales (cada mes) ---------- */
function renderHoy(){
  const box=$('#hoy');
  let ts=[...S.tareas.values()].filter(t=>!isDone(t)&&(isCont(t)||isMens(t)));
  if(UI.act)ts=ts.filter(t=>actOf(t)===UI.act);
  if(UI.persona&&UI.persona!=='__none')ts=ts.filter(t=>resp(t).includes(UI.persona));
  ts=ts.filter(t=>isCont(t)?(toDN(t.inicio)??0)<=TODAY:(()=>{return !!periodoAMarcar(t);})());
  if(!ready()||!ts.length){box.hidden=true;return;}
  box.hidden=false;
  const cont=ts.filter(isCont).sort((a,b)=>cmpCod(a.id,b.id)), mens=ts.filter(isMens).sort((a,b)=>cmpCod(a.id,b.id));
  const hechas=cont.filter(hechaHoy).length+mens.filter(t=>periodoAMarcar(t).hecho).length;
  const item=(t,tipo)=>{
    const p=tipo==='mensual'?periodoAMarcar(t):null, on=tipo==='mensual'?p.hecho:hechaHoy(t);
    const per=tipo==='mensual'?`${fmt(p.s)} – ${fmt(p.e)}`:'';
    const l=leaders(t)[0];
    return `<label class="hoy-i${on?' on':''}"><input type="checkbox" data-mk="${esc(t.id)}" data-tipo="${tipo}" data-per="${esc(tipo==='mensual'?p.id:fromDN(TODAY))}"${on?' checked':''}${tipo==='mensual'&&p.s>TODAY?' disabled':''}><span class="cod">${esc(t.id)}</span><span class="hoy-t">${esc(t.titulo)}</span>${per?`<small>${esc(per)}</small>`:''}${l?avatar(l):''}<button type="button" class="icon-btn" data-open="${esc(t.id)}" aria-label="Abrir ${esc(t.id)}">›</button></label>`;
  };
  box.innerHTML=`<header><button type="button" class="hoy-h" data-hoy aria-expanded="${!UI.hoyCerrado}"><span class="chev" aria-hidden="true"></span><h2>Para hoy</h2><span class="muted">${fmt(TODAY,{weekday:'long',day:'numeric',month:'long'})} · ${hechas} de ${ts.length} marcadas</span></button></header>
${UI.hoyCerrado?'':`<div class="hoy-b">${cont.length?`<div><h3>Continuas · se renuevan cada día</h3>${cont.map(t=>item(t,'diario')).join('')}</div>`:''}${mens.length?`<div><h3>Mensuales · este mes</h3>${mens.map(t=>item(t,'mensual')).join('')}</div>`:''}</div>`}`;
}
$('#hoy').addEventListener('click',e=>{
  if(e.target.closest('[data-hoy]')){UI.hoyCerrado=!UI.hoyCerrado;saveUI();renderHoy();return;}
  const o=e.target.closest('[data-open]');if(o){e.preventDefault();openDrawer(o.dataset.open);}
});
$('#hoy').addEventListener('change',e=>{const c=e.target.closest('[data-mk]');if(!c)return;marcar(c.dataset.mk,c.dataset.tipo,c.dataset.per,c.checked);toast(c.checked?`${c.dataset.mk} marcada como hecha${c.dataset.tipo==='diario'?' hoy':' este mes'}.`:`${c.dataset.mk} desmarcada.`);});
function rowHTML(t){
  const d=due(t), r=resp(t), av=Math.max(0,Math.min(100,+t.avance||0)), cont=isCont(t);
  return `<div class="row" data-id="${esc(t.id)}">
<div class="c-due"><span class="due due-${d.c}">${esc(d.t)}</span></div>
<div class="c-title"><span class="cod">${esc(t.id)}</span><textarea class="in-title" rows="${t.titulo.length>60?2:1}" data-f="titulo" aria-label="Tarea ${esc(t.id)}">${esc(t.titulo)}</textarea>
<div class="sub">${t.origen?`<span>${esc(t.origen)}</span>`:''}${t.tipo==='mensual'?tipoTag(t):''}${av>0?`<span class="prog" aria-hidden="true"><i style="width:${av}%"></i></span><span>${av}%</span>`:''}${t.ejemplo?'<span class="tag">Ejemplo</span>':''}</div></div>
<div class="c-resp"><button type="button" class="resp-btn" data-act="resp" title="${esc(respOut(t).join(" · ")||"Sin asignar")}" aria-label="Responsables: ${esc(respOut(t).join(", ")||"sin asignar")}">${r.length?respCell(t):"<span class=\"muted\">Sin asignar</span>"}<span class="plus" aria-hidden="true">+</span></button></div>
<label class="c-ini"><span class="lbl">Inicio</span><input type="date" data-f="inicio" value="${esc(t.inicio||'')}"></label>
<label class="c-fin"><span class="lbl">Fin</span>${cont?'<span class="due due-cont" title="Tarea continua: sin fecha de fin">Continua</span>':`<input type="date" data-f="fin" value="${esc(t.fin||'')}">`}</label>
<div class="c-est"><select data-f="estado" class="sel-est est-${stKey(t)}" aria-label="Estado">${estOptions(t.estado)}</select></div>
<div class="c-pri"><select data-f="prioridad" class="sel-pri pri-${esc(t.prioridad||'media')}" aria-label="Prioridad">${Object.entries(PRIO_L).map(([k,l])=>`<option value="${k}"${(t.prioridad||'media')===k?' selected':''}>${l}</option>`).join('')}</select></div>
<div class="c-open"><button type="button" class="icon-btn" data-act="open" aria-label="Abrir detalle">›</button></div>
</div>`;
}
/* Celda compacta: líderes con nombre y etiqueta; el resto como avatares. */
function respCell(t){
  const lid=leaders(t),rest=respSorted(t).filter(n=>!lid.includes(n));
  const chips=lid.map(id=>`<span class="rchip">${avatar(id,'lid')}<span>${esc(shortName(pName(id)))}</span>${rolBadge(rolOf(t,id))}</span>`).join('');
  const stack=rest.length?`<span class="r-stack">${rest.slice(0,6).map(id=>avatar(id)).join('')}${rest.length>6?`<span class="k-more">+${rest.length-6}</span>`:''}</span>`:'';
  const solo=!lid.length&&rest.length===1?`<span class="r-solo">${esc(shortName(pName(rest[0])))}${rolBadge(rolOf(t,rest[0]))}</span>`:'';
  return chips+stack+solo;
}
function onFieldChange(id,f,el){
  const t=S.tareas.get(id);if(!t)return;
  if(f==='titulo'){const v=el.value.replace(/\s+/g,' ').trim();if(!v){el.value=t.titulo;return;}if(v!==t.titulo)patchTask(id,{titulo:v});}
  else if(f==='inicio'){const s=toDN(el.value);if(s==null){el.value=t.inicio||'';return;}const fi=toDN(t.fin);setDates(id,el.value,(fi!=null&&fi<s)?el.value:t.fin);}
  else if(f==='fin'){const fi=toDN(el.value);if(fi==null){el.value=t.fin||'';return;}const s=toDN(t.inicio);setDates(id,(s!=null&&fi<s)?el.value:t.inicio,el.value);}
  else if(f==='estado'){const p={estado:el.value};if(el.value==='completada')p.avance=100;patchTask(id,p);}
  else if(f==='prioridad')patchTask(id,{prioridad:el.value});
  else if(f==='avance')patchTask(id,{avance:+el.value});
  else if(f==='origen')patchTask(id,{origen:el.value.trim()});
  else if(f==='descripcion')patchTask(id,{descripcion:el.value});
  else if(f==='tipo'){
    const v=el.value;if(v===(t.tipo||''))return;
    if(v==='continua')patchTask(id,{tipo:v,fin:''});
    else if(isCont(t)){const s=toDN(t.inicio)??TODAY;patchTask(id,{tipo:v,fin:fromDN(Math.max(s+30,Math.min(horizon(),s+90)))});}
    else patchTask(id,{tipo:v});
  }
}
$('#bl-list').addEventListener('change',e=>{const el=e.target,row=el.closest('.row');if(row&&el.dataset.f)onFieldChange(row.dataset.id,el.dataset.f,el);});
$('#bl-list').addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.classList.contains('in-title')){e.preventDefault();e.target.blur();}if(e.key==='Escape'&&e.target.classList.contains('in-title')){const t=S.tareas.get(e.target.closest('.row').dataset.id);if(t)e.target.value=t.titulo;e.target.blur();}});
$('#bl-list').addEventListener('click',e=>{
  const b=e.target.closest('[data-act]');if(!b)return;
  const row=b.closest('.row');
  if(b.dataset.act==='open')openDrawer(row.dataset.id);
  else if(b.dataset.act==='resp')openRespPop(b,row.dataset.id);
  else if(b.dataset.act==='clear'){UI.q='';UI.persona='';UI.act='';UI.vista='todas';$('#f-q').value='';syncToolbar();saveUI();render();}
});
$('#summary').addEventListener('click',e=>{const b=e.target.closest('[data-vista]');if(!b)return;UI.vista=UI.vista===b.dataset.vista&&b.dataset.vista!=='activas'?'activas':b.dataset.vista;syncToolbar();saveUI();render();});
$('#bl-head').addEventListener('click',e=>{const b=e.target.closest('[data-sort]');if(!b)return;UI.orden=(UI.orden==='fin'&&b.dataset.sort==='fin')?'fin-desc':b.dataset.sort;syncToolbar();saveUI();render();});
$('#bl-grupo').addEventListener('click',e=>{const b=e.target.closest('[data-gr]');if(!b)return;UI.grupo=b.dataset.gr;saveUI();render();});
function needAct(){if(UI.act)return true;toast('Primero elige la actividad en el filtro «Actividad».');$('#f-act').focus();return false;}
$('#quick').addEventListener('submit',e=>{
  e.preventDefault();const inp=$('#q-new'),v=inp.value.replace(/\s+/g,' ').trim();if(!v||!needAct())return;
  const id=createTask({titulo:v,actividad:UI.act,responsables:UI.persona&&UI.persona!=='__none'?[UI.persona]:[]});
  inp.value='';toast(`Tarea ${id} agregada. Completa responsables y fechas.`);openDrawer(id);
});

/* ---------- pipeline (kanban) ---------- */
const COLS=[['pendiente','Por iniciar','--st-pend'],['curso','En curso','--st-curso'],['riesgo','En riesgo','--st-riesgo'],['pausa','En pausa','--st-pausa'],['completada','Completadas','--st-ok']];
let KD=null;
function boardTasks(){const v=UI.vista;if(v==='activas')UI.vista='todas';const r=visibleTasks();UI.vista=v;return r;}
function renderBoard(){
  const el=$('#board');
  if(!ready()){el.innerHTML='<div class="empty">Cargando tareas…</div>';return;}
  const keep=el.scrollLeft, ts=boardTasks();
  el.innerHTML=COLS.map(([k,l,c])=>{
    let list=ts.filter(t=>(EST_L[t.estado]?t.estado:'pendiente')===k);
    if(k==='completada')list=list.reverse();
    return `<section class="col" data-col="${k}" aria-label="${l}"><header><i style="background:var(${c})"></i>${l}<span class="n">${list.length}</span></header><div class="col-body">${list.map(cardHTML).join('')||'<p class="col-empty">Sin tareas</p>'}</div><button type="button" class="col-add" data-add="${k}">+ Añadir tarea</button></section>`;
  }).join('');
  el.scrollLeft=keep;
}
function cardHTML(t){
  const d=due(t),r=resp(t),av=Math.max(0,Math.min(100,+t.avance||0)),s=toDN(t.inicio),f=toDN(t.fin);
  const dates=s==null?'Sin fechas':isCont(t)?`Desde ${fmtY(s)}`:isMens(t)?mensTxt(t):(f!=null&&f>s?`${fmt(s)} – ${fmtY(f)}`:fmtY(s));
  return `<article class="kcard" data-id="${esc(t.id)}" tabindex="0" role="button" draggable="true" aria-label="${esc(t.id+' '+t.titulo)}">
<div class="k-top"><span class="cod">${esc(t.id)}</span><span class="due due-${d.c}">${esc(d.t)}</span>${t.prioridad==='alta'?'<span class="k-pri">Prioridad alta</span>':''}${t.tipo==='mensual'?tipoTag(t):''}${t.ejemplo?'<span class="tag">Ejemplo</span>':''}</div>
<h4 class="k-t">${esc(t.titulo)}</h4>
<div class="k-act">${esc(actLabel(actOf(t)))}</div>
${av>0&&!isDone(t)?`<div class="k-prog"><span class="prog" aria-hidden="true"><i style="width:${av}%"></i></span>${av}%</div>`:''}
<div class="k-bot"><span>${esc(dates)}</span><button type="button" class="k-av" data-act="resp" aria-label="Responsables: ${esc(r.map(pName).join(', ')||'sin asignar')}">${r.length?respSorted(t).slice(0,4).map(id=>avatar(id,norm(rolOf(t,id))==='lider'?'lid':'')).join('')+(r.length>4?`<span class="k-more">+${r.length-4}</span>`:''):'<span class="k-none">Asignar</span>'}</button></div></article>`;
}
function openColForm(btn){
  if(!needAct())return;
  const k=btn.dataset.add,f=document.createElement('form');
  f.className='col-form';f.autocomplete='off';
  f.innerHTML=`<textarea rows="2" placeholder="Nueva tarea en ${esc(actLabel(UI.act))}" aria-label="Nueva tarea en ${esc(EST_L[k])}"></textarea><div class="cf-a"><button class="btn" type="submit">Agregar</button><button type="button" class="icon-btn" data-act="cancel" aria-label="Cancelar">×</button></div>`;
  btn.replaceWith(f);
  const ta=f.querySelector('textarea');ta.focus();
  $$('button',f).forEach(b=>b.addEventListener('pointerdown',e=>e.preventDefault()));
  ta.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();f.requestSubmit();}if(e.key==='Escape'){ta.blur();render();}});
  f.addEventListener('submit',e=>{e.preventDefault();const v=ta.value.replace(/\s+/g,' ').trim();if(!v)return;const id=createTask({titulo:v,actividad:UI.act,estado:k,avance:k==='completada'?100:0,responsables:UI.persona&&UI.persona!=='__none'?[UI.persona]:[]});ta.value='';ta.focus();toast(`Tarea ${id} agregada a «${EST_L[k]}». Escribe otra o pulsa Esc.`);});
}
const bd=$('#board');
bd.addEventListener('click',e=>{
  if(e.target.closest('.col-form')){if(e.target.closest('[data-act="cancel"]')){document.activeElement.blur();render();}return;}
  const r=e.target.closest('[data-act="resp"]');
  if(r){openRespPop(r,r.closest('.kcard').dataset.id);return;}
  const a=e.target.closest('[data-add]');if(a){openColForm(a);return;}
  const c=e.target.closest('.kcard');if(c)openDrawer(c.dataset.id);
});
bd.addEventListener('keydown',e=>{const c=e.target.closest('.kcard');if(c&&e.target===c&&(e.key==='Enter'||e.key===' ')){e.preventDefault();openDrawer(c.dataset.id);}});
bd.addEventListener('dragstart',e=>{const c=e.target.closest('.kcard');if(!c)return;KD=c.dataset.id;dragging={kan:true};closePop();e.dataTransfer.setData('text/plain',KD);e.dataTransfer.effectAllowed='move';setTimeout(()=>c.classList.add('drag'),0);});
bd.addEventListener('dragover',e=>{const col=e.target.closest('.col');if(!col||!KD)return;e.preventDefault();e.dataTransfer.dropEffect='move';$$('.col.over',bd).forEach(x=>x!==col&&x.classList.remove('over'));col.classList.add('over');});
bd.addEventListener('dragleave',e=>{const col=e.target.closest('.col');if(col&&!col.contains(e.relatedTarget))col.classList.remove('over');});
bd.addEventListener('drop',e=>{
  const col=e.target.closest('.col');if(!col||!KD)return;e.preventDefault();
  const id=KD,k=col.dataset.col;endKDrag();
  const t=S.tareas.get(id);
  if(t&&(EST_L[t.estado]?t.estado:'pendiente')!==k){const p={estado:k};if(k==='completada')p.avance=100;patchTask(id,p);toast(`${t.id} pasó a ${EST_L[k]}.`);}
});
bd.addEventListener('dragend',endKDrag);
function endKDrag(){if(!KD&&!(dragging&&dragging.kan))return;KD=null;if(dragging&&dragging.kan)dragging=null;$$('.col.over,.kcard.drag',bd).forEach(x=>x.classList.remove('over','drag'));deferRender=false;render();}

/* ---------- popover responsables ---------- */
let POP=null;
function openRespPop(anchor,id){
  closePop();
  const pop=$('#pop'),t=S.tareas.get(id);if(!t)return;
  const list=personas();
  pop.innerHTML=`<header><span>Responsables · ${esc(t.id)}</span><button type="button" class="icon-btn" data-act="x" aria-label="Cerrar">×</button></header>
<div class="pl">${list.length?respEditor(t):'<div class="empty" style="padding:16px">Todavía no hay responsables.</div>'}</div>
<footer><a href="#cargar">Agregar o editar responsables y etiquetas</a></footer>`;
  pop.hidden=false;
  const mobile=innerWidth<=760;
  pop.classList.toggle('sheet',mobile);
  if(!mobile){const r=anchor.getBoundingClientRect();const top=Math.min(r.bottom+4,innerHeight-pop.offsetHeight-8);pop.style.top=Math.max(8,top)+'px';pop.style.left=Math.max(8,Math.min(r.left,innerWidth-296))+'px';}
  else{pop.style.top='';pop.style.left='';}
  POP={id};
  pop.onchange=e=>onRespEditor(pop,id,e);
  pop.onclick=e=>{if(e.target.closest('[data-act="x"]')||e.target.closest('a'))closePop();};
  setTimeout(()=>{const f=pop.querySelector('input');f&&f.focus();},0);
}
function closePop(){const p=$('#pop');p.hidden=true;p.onchange=null;POP=null;}
/* Editor de responsables: casilla para asignar y etiqueta (Líder, Apoyo o propia) por persona. */
function respEditor(t){
  const r=resp(t),ids=[...personas().map(p=>p.id),...r.filter(id=>!S.personas.has(id))];
  const opts=sel=>`<option value="">Sin etiqueta</option>${S.etiquetas.map(x=>`<option${x===sel?' selected':''}>${esc(x)}</option>`).join('')}${sel&&!S.etiquetas.includes(sel)?`<option selected>${esc(sel)}</option>`:''}<option value="__nueva">Nueva etiqueta…</option>`;
  return ids.map(id=>{const p=S.personas.get(id)||{},on=r.includes(id),rol=rolOf(t,id);
    return `<div class="rr${on?' on':''}"><label><input type="checkbox" value="${esc(id)}"${on?' checked':''}>${avatar(id)}<span>${esc(pName(id))}<small>${esc([p.tipo==='unidad'?'Unidad':'',p.funcion,p.equipo].filter(Boolean).join(' · '))}</small></span></label><select class="rol-sel" data-rol="${esc(id)}" aria-label="Etiqueta de ${esc(pName(id))}"${on?'':' disabled'}>${opts(rol)}</select></div>`;}).join('');
}
function onRespEditor(box,id,e){
  const t=S.tareas.get(id);if(!t)return;
  const s=e.target.closest('.rol-sel');
  if(s&&s.value==='__nueva'){
    const n=(prompt('Nombre de la nueva etiqueta (por ejemplo, Revisor):')||'').replace(/[^\wÁÉÍÓÚÜÑáéíóúüñ .\-]/g,'').replace(/\s+/g,' ').trim().slice(0,30);
    if(!n){s.value=rolOf(t,s.dataset.rol);return;}
    if(!S.etiquetas.some(x=>norm(x)===norm(n))){S.etiquetas.push(n);saveEtiquetas();}
    const o=document.createElement('option');o.textContent=n;s.insertBefore(o,s.lastElementChild);s.value=n;
  }
  const names=[],roles={};
  $$('.rr',box).forEach(row=>{const c=row.querySelector('input'),sel=row.querySelector('select');row.classList.toggle('on',c.checked);sel.disabled=!c.checked;if(c.checked){names.push(c.value);if(sel.value&&sel.value!=='__nueva')roles[c.value]=sel.value;}});
  setResp(id,names,roles);
}
document.addEventListener('pointerdown',e=>{if(POP&&!e.target.closest('#pop')&&!e.target.closest('[data-act="resp"]'))closePop();});

/* ---------- panel de detalle ---------- */
const DR={id:null};
$('#d-estado').innerHTML=estOptions('pendiente');$('#nf-estado').innerHTML=estOptions('pendiente');
function openDrawer(id){
  const t=S.tareas.get(id);if(!t)return;
  closePop();DR.id=id;
  $('#drawer').hidden=false;
  fillDrawer(t);
  setTimeout(()=>$('#drawer .dr-panel header .icon-btn').focus(),0);
}
function fillDrawer(t){
  $('#d-cod').textContent=`${t.id} · ${actLabel(actOf(t))}`;
  $('#d-titulo').value=t.titulo||'';$('#d-origen').value=t.origen||'';
  $('#d-tipo').value=t.tipo||'';
  $('#d-inicio').value=t.inicio||'';$('#d-fin').value=t.fin||'';$('#d-fin-l').hidden=isCont(t);
  $('#d-estado').value=EST_L[t.estado]?t.estado:'pendiente';$('#d-prioridad').value=t.prioridad||'media';
  $('#d-avance').value=+t.avance||0;$('#d-av-v').textContent=(+t.avance||0)+'%';
  $('#d-desc').value=t.descripcion||'';
  $('#d-del').innerHTML='<button type="button" class="btn ghost danger" data-act="del">Eliminar</button>';
  drawerResp();drawerMeta();
}
function drawerResp(){
  const t=S.tareas.get(DR.id);if(!t)return;
  $('#d-resp').innerHTML=S.personas.size||resp(t).length?respEditor(t):'<span class="muted">Agrega responsables en <a href="#cargar">Cargar datos</a>.</span>';
  drawerRec();
}
/* Casilleros del panel: continuas (últimos 35 días) y mensuales (cada mes del rango). */
function drawerRec(){
  const t=S.tareas.get(DR.id),box=$('#d-rec');if(!t)return;
  if(isCont(t)){
    const dias=[...Array(35)].map((_,i)=>TODAY-34+i),hechos=dias.filter(d=>isMarked(t.id,fromDN(d))).length;
    let ult=null;S.reg.forEach((v,k)=>{const[c,p]=k.split('|');if(c===t.id&&(!ult||p>ult))ult=p;});
    box.hidden=false;
    box.innerHTML=`<span class="lbl2">Registro diario</span><label class="hoy-i${hechaHoy(t)?' on':''}"><input type="checkbox" data-mk="${esc(t.id)}" data-tipo="diario" data-per="${fromDN(TODAY)}"${hechaHoy(t)?' checked':''}><span class="hoy-t">Hecha hoy (${esc(fmt(TODAY,{weekday:'long',day:'numeric',month:'short'}))})</span></label>
<div class="cal" aria-label="Últimos 35 días">${dias.map(d=>`<i class="${isMarked(t.id,fromDN(d))?'ok':''}${d===TODAY?' hoy':''}" title="${esc(fmt(d,{weekday:'short',day:'numeric',month:'short'}))}${isMarked(t.id,fromDN(d))?': hecha':''}"></i>`).join('')}</div>
<p class="meta">${hechos} de los últimos 35 días · Última vez: ${ult?esc(fmtY(toDN(ult))):'nunca'}</p>`;
  }else if(isMens(t)){
    const ps=periodos(t);
    box.hidden=false;
    box.innerHTML=`<span class="lbl2">${esc(mensTxt(t))} · marca cada mes cuando se cumpla</span>${ps.length?`<div class="meses">${ps.map(p=>`<label class="mes${p.hecho?' on':''}${!p.hecho&&p.e<TODAY?' late':''}${p.s<=TODAY&&TODAY<=p.e?' cur':''}" title="${esc(fmt(p.s)+' – '+fmt(p.e))}"><input type="checkbox" data-mk="${esc(t.id)}" data-tipo="mensual" data-per="${p.id}"${p.hecho?' checked':''}${p.s>TODAY?' disabled':''}>${esc(fmt(p.s,{month:'short'}))}${new Date(p.s*DAY).getUTCFullYear()!==new Date(TODAY*DAY).getUTCFullYear()?' '+String(new Date(p.s*DAY).getUTCFullYear()).slice(2):''}<small>${new Date(p.s*DAY).getUTCDate()}–${esc(fmt(p.e,{day:'numeric',month:'short'}))}</small></label>`).join('')}</div>`:'<p class="meta">Define inicio y fin para ver los meses.</p>'}`;
  }else{box.hidden=true;box.innerHTML='';}
}
$('#d-rec').addEventListener('change',e=>{const c=e.target.closest('[data-mk]');if(!c)return;e.stopPropagation();marcar(c.dataset.mk,c.dataset.tipo,c.dataset.per,c.checked);drawerRec();});
function drawerMeta(){
  const t=S.tareas.get(DR.id);if(!t)return;
  const d=due(t),u=t.actualizada?new Date(t.actualizada):null,s=toDN(t.inicio),f=toDN(t.fin);
  $('#d-cod').textContent=`${t.id} · ${actLabel(actOf(t))}`;
  $('#d-meta').textContent=`${d.t}${!isCont(t)&&s!=null&&f!=null?` · ${f-s+1} días de trabajo`:''}${u&&!isNaN(u)?` · Última modificación: ${u.toLocaleString('es-PE',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}${t.actualizadaPor?' por '+t.actualizadaPor:''}`:''}`;
}
function closeDrawer(){
  const a=document.activeElement;if(a&&a.closest('#drawer'))a.blur();
  $('#drawer').hidden=true;DR.id=null;scheduleRender();
}
$('#drawer').addEventListener('change',e=>{
  const el=e.target;if(!DR.id)return;
  if(el.closest('#d-resp')){onRespEditor($('#d-resp'),DR.id,e);return;}
  if(el.closest('#d-rec'))return;
  const f=el.dataset.f;if(!f)return;
  if(f==='estado'&&el.value==='completada'){$('#d-avance').value=100;$('#d-av-v').textContent='100%';}
  onFieldChange(DR.id,f,el);
  const t=S.tareas.get(DR.id);if(t){$('#d-inicio').value=t.inicio||'';$('#d-fin').value=t.fin||'';$('#d-fin-l').hidden=isCont(t);}
  drawerMeta();
});
$('#d-avance').addEventListener('input',e=>$('#d-av-v').textContent=e.target.value+'%');
$('#drawer').addEventListener('click',e=>{
  const b=e.target.closest('[data-act],[data-shift]');if(!b)return;
  if(b.dataset.shift){const t=S.tareas.get(DR.id);if(!t)return;const n=+b.dataset.shift;const s=toDN(t.inicio),f=toDN(t.fin);if(s==null)return;setDates(DR.id,fromDN(s+n),f!=null?fromDN(f+n):'');const u=S.tareas.get(DR.id);$('#d-inicio').value=u.inicio;$('#d-fin').value=u.fin||'';drawerMeta();return;}
  const a=b.dataset.act;
  if(a==='close')closeDrawer();
  else if(a==='del')$('#d-del').innerHTML='<div class="del-confirm"><span>¿Eliminar esta tarea?</span><button type="button" class="btn" data-act="del-yes">Sí, eliminar</button><button type="button" class="btn ghost" data-act="del-no">No</button></div>';
  else if(a==='del-no')$('#d-del').innerHTML='<button type="button" class="btn ghost danger" data-act="del">Eliminar</button>';
  else if(a==='del-yes'){const id=DR.id;closeDrawer();removeTask(id);toast(`Tarea ${id} eliminada. Queda registrada en la bitácora.`);}
});
$('#d-titulo').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();e.target.blur();}});
document.addEventListener('keydown',e=>{if(e.key==='Escape'){if(POP)closePop();else if(DR.id)closeDrawer();}});

/* ---------- gantt ---------- */
const G={ppd:9,lo:0,lw:270};
function renderGantt(){
  $$('#g-zoom button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.z===UI.zoom));
  $$('#g-group button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.g===UI.agrupar));
  $('#g-hint').textContent='Arrastra una barra para mover fechas; sus bordes cambian inicio o fin. En el celular, toca la barra para editar.';
  const sc=$('#g-scroll'), keep=sc.firstChild?{l:sc.scrollLeft,t:sc.scrollTop}:null;
  if(!ready()){sc.innerHTML='<div class="empty">Cargando tareas…</div>';return;}
  const tasks=visibleTasks().filter(t=>span(t)[0]!=null);
  const ppd=G.ppd={semana:34,mes:10,trimestre:3.6}[UI.zoom]||10;
  const lw=G.lw=innerWidth<=760?150:300;
  let lo=TODAY-21,hi=TODAY+90;
  tasks.forEach(t=>{const[s,f]=span(t);lo=Math.min(lo,s-7);hi=Math.max(hi,f+14);});
  const a=new Date(lo*DAY);lo=Date.UTC(a.getUTCFullYear(),a.getUTCMonth(),1)/DAY;
  const b=new Date(hi*DAY);hi=Date.UTC(b.getUTCFullYear(),b.getUTCMonth()+1,1)/DAY-1;
  G.lo=lo;
  const days=hi-lo+1,W=Math.round(days*ppd),X=dn=>Math.round((dn-lo)*ppd);
  let months='',ticks='',grid='';
  for(let y=a.getUTCFullYear(),m=a.getUTCMonth();;m++){
    const s=Date.UTC(y,m,1)/DAY;if(s>hi)break;const e=Date.UTC(y,m+1,1)/DAY;
    const w=(e-s)*ppd;
    const label=w>70?fmt(s,{month:'long',year:'numeric'}):fmt(s,{month:'short'});
    months+=`<div class="g-m" style="left:${X(s)}px;width:${Math.round(w)}px">${esc(label.charAt(0).toUpperCase()+label.slice(1))}</div>`;
    grid+=`<div class="ml" style="left:${X(s)}px"></div>`;
  }
  if(UI.zoom==='semana'){
    for(let d=lo;d<=hi;d++){const w=dow(d),we=w===0||w===6;ticks+=`<div class="g-d${we?' we':''}${d===TODAY?' td':''}" style="left:${X(d)}px;width:${Math.round(ppd)}px;padding-left:0;justify-content:center">${new Date(d*DAY).getUTCDate()}</div>`;if(we)grid+=`<div class="we" style="left:${X(d)}px;width:${Math.ceil(ppd)}px"></div>`;}
  }else{
    let d=lo;while(dow(d)!==1)d++;
    for(;d<=hi;d+=7){ticks+=`<div class="g-d" style="left:${X(d)}px;width:${Math.round(7*ppd)}px">${UI.zoom==='mes'?new Date(d*DAY).getUTCDate():''}</div>`;}
  }
  grid+=`<div class="today" style="left:${X(TODAY)+Math.round(ppd/2)}px" title="Hoy"></div>`;
  let rows='';
  const lane=36;
  const bar=(t,top,txtMode)=>{
    const[s,f]=span(t),l=X(s),w=Math.max(Math.round((f-s+1)*ppd),8),k=stKey(t),av=Math.max(0,Math.min(100,+t.avance||0)),cont=isCont(t),mens=isMens(t);
    const txt=txtMode==='titulo'?`${t.id} ${t.titulo}`:cont?`Continua desde ${fmt(s)}`:mens?mensTxt(t):(f>s?`${fmt(s)} – ${fmt(f)}`:fmt(s));
    const short=w<(txtMode==='titulo'?110:90);
    const fin=cont?'continua':fmt(f,{day:'numeric',month:'short',year:'numeric'});
    return `<div class="bar st-${k}${cont?' cont':''}${mens?' mens':''}${short?' short':''}" data-id="${esc(t.id)}" style="left:${l}px;width:${w}px;top:${top}px" title="${esc(t.id+' '+t.titulo)} · ${esc(fmt(s,{day:'numeric',month:'short',year:'numeric'}))} → ${esc(fin)} · ${esc(EST_L[t.estado]||'Por iniciar')}" tabindex="0" role="button"><span class="bf" style="width:${av}%"></span>${isMens(t)?periodos(t).map(p=>`<span class="pseg${p.hecho?' ok':p.e<TODAY?' late':''}" style="left:${Math.round((p.s-s)*ppd)}px;width:${Math.max(2,Math.round((p.e-p.s+1)*ppd)-1)}px"></span>`).join(''):''}<span class="bt">${esc(txt)}</span>${mens?'':'<i class="h h-l"></i>'}${cont||mens?'':'<i class="h h-r"></i>'}</div>`;
  };
  if(UI.agrupar==='tarea'){
    const row=t=>{const d=due(t),r=resp(t);return `<div class="g-row"><button type="button" class="g-label" data-open="${esc(t.id)}"><span class="gt"><span class="cod">${esc(t.id)}</span> ${esc(t.titulo)}</span><span class="gm">${respSorted(t).slice(0,4).map(id=>avatar(id,norm(rolOf(t,id))==='lider'?'lid':'')).join('')}${r.length>4?`<span style="margin-left:8px">+${r.length-4}</span>`:''}<span class="due due-${d.c}">${esc(d.t)}</span></span></button><div class="g-track" style="width:${W}px;height:46px">${bar(t,9,'fechas')}</div></div>`;};
    if(UI.grupo==='actividad'){
      const groups=new Map();tasks.forEach(t=>{const a=actOf(t);if(!groups.has(a))groups.set(a,[]);groups.get(a).push(t);});
      rows=[...groups.keys()].sort(cmpCod).map(a=>{const ts=groups.get(a),st=actStats(ts),open=isOpen(a);const sb=st.s==null?"":`<div class="sumbar" style="left:${X(st.s)}px;width:${Math.max(8,X(st.f)-X(st.s)+Math.round(ppd))}px" title="${esc(actLabel(a))} · avance ${st.av}%"><i style="width:${st.av}%"></i></div>`;return `<div class="g-row g-sep"><button type="button" class="g-label" data-acc="${esc(a)}" aria-expanded="${open}"><span class="chev" aria-hidden="true"></span><span class="gt">${esc(actLabel(a))}</span><span class="g-n">${ts.length} · ${st.av}%</span></button><div class="g-track" style="width:${W}px;height:38px">${sb}</div></div>`+(open?ts.map(row).join(""):"");}).join("");
    }else rows=tasks.map(row).join('');
  }else{
    let groups=personas().map(p=>({id:p.id,name:p.nombre,sub:[p.tipo==='unidad'?'Unidad':'',p.funcion,p.equipo].filter(Boolean).join(' · '),ts:tasks.filter(t=>resp(t).includes(p.id))})).filter(g=>g.ts.length||!(UI.act||UI.q||UI.persona));
    if(UI.persona&&UI.persona!=='__none')groups=groups.filter(g=>g.id===UI.persona);
    const un=tasks.filter(t=>!resp(t).length);
    if(un.length&&(!UI.persona||UI.persona==='__none'))groups.push({id:null,name:'Sin responsable',sub:'',ts:un});
    if(UI.persona==='__none')groups=groups.filter(g=>g.id===null);
    rows=groups.map(g=>{
      const ends=[];const placed=g.ts.slice().sort((x,y)=>span(x)[0]-span(y)[0]).map(t=>{const[s,f]=span(t);let i=ends.findIndex(e=>e<s);if(i<0){i=ends.length;ends.push(f);}else ends[i]=f;return{t,i};});
      const h=Math.max(1,ends.length)*lane+10;
      const act=g.ts.filter(t=>!isDone(t)).length;
      return `<div class="g-row"><div class="g-label person" style="min-height:${h}px">${g.id?avatar(g.id):'<span class="av" style="background:var(--st-pend)">?</span>'}<span><span class="pn">${esc(g.name)}</span><br><span class="pc">${act} activa${act===1?'':'s'}${g.sub?' · '+esc(g.sub):''}</span></span></div><div class="g-track" style="width:${W}px;height:${h}px">${placed.map(({t,i})=>bar(t,6+i*lane,'titulo')).join('')}</div></div>`;
    }).join('');
  }
  const empty=!tasks.length?`<div class="empty" style="position:sticky;left:0;width:min(100%,600px)">No hay tareas con fechas en esta vista.</div>`:'';
  sc.innerHTML=`<div class="gantt" style="--lw:${lw}px;width:${lw+W}px"><div class="g-head"><div class="g-corner">${UI.agrupar==='tarea'?'Tarea':'Responsable'}</div><div class="g-scale" style="width:${W}px">${months}${ticks}</div></div><div class="g-body"><div class="g-grid" style="left:${lw}px;width:${W}px">${grid}</div>${rows}${empty}</div></div>`;
  if(keep&&G.keepScroll!==false){sc.scrollLeft=keep.l;sc.scrollTop=keep.t;}else scrollToday();
  G.keepScroll=true;
}
function scrollToday(){const sc=$('#g-scroll');sc.scrollLeft=Math.max(0,(TODAY-G.lo)*G.ppd-Math.min(160,sc.clientWidth*0.2));}
$('#g-zoom').addEventListener('click',e=>{const b=e.target.closest('[data-z]');if(!b)return;UI.zoom=b.dataset.z;saveUI();G.keepScroll=false;render();});
$('#g-group').addEventListener('click',e=>{const b=e.target.closest('[data-g]');if(!b)return;UI.agrupar=b.dataset.g;saveUI();render();});
$('#g-today').addEventListener('click',scrollToday);
const sc=$('#g-scroll');
sc.addEventListener('click',e=>{
  if(G.suppress){G.suppress=false;return;}
  const ac=e.target.closest('[data-acc]');if(ac){toggleAct(ac.dataset.acc);return;}
  const o=e.target.closest('[data-open]');if(o){openDrawer(o.dataset.open);return;}
  const b=e.target.closest('.bar');if(b)openDrawer(b.dataset.id);
});
sc.addEventListener('keydown',e=>{const b=e.target.closest('.bar');if(b&&(e.key==='Enter'||e.key===' ')){e.preventDefault();openDrawer(b.dataset.id);}});
sc.addEventListener('pointerdown',e=>{
  const b=e.target.closest('.bar');if(!b||e.pointerType==='touch'||e.button!==0)return;
  const t=S.tareas.get(b.dataset.id);if(!t)return;
  const[s,f]=span(t);
  const mode=e.target.classList.contains('h-l')?'l':e.target.classList.contains('h-r')?'r':'m';
  dragging={id:t.id,el:b,mode,x0:e.clientX,s,f,ns:s,nf:f,moved:false,cont:isCont(t),mens:isMens(t)};
  b.setPointerCapture(e.pointerId);e.preventDefault();
});
sc.addEventListener('pointermove',e=>{
  const d=dragging;if(!d||d.kan)return;
  const dx=e.clientX-d.x0;if(!d.moved&&Math.abs(dx)<4)return;
  if(!d.moved){d.moved=true;d.el.classList.add('dragging');}
  const dd=Math.round(dx/G.ppd);
  let ns=d.s,nf=d.f;
  if(d.cont){ns=Math.min(d.s+dd,d.f);}
  else if(d.mens){ns=d.s+dd;nf=d.f+dd;d.dd=dd;}
  else if(d.mode==='m'){ns=d.s+dd;nf=d.f+dd;}else if(d.mode==='l'){ns=Math.min(d.s+dd,d.f);}else{nf=Math.max(d.f+dd,d.s);}
  d.ns=ns;d.nf=nf;
  d.el.style.left=Math.round((ns-G.lo)*G.ppd)+'px';d.el.style.width=Math.max(8,Math.round((nf-ns+1)*G.ppd))+'px';
  const tip=$('#tip');tip.hidden=false;tip.textContent=d.cont?`Desde ${fmt(ns)} · continua`:`${fmt(ns)} → ${fmt(nf)} · ${nf-ns+1} días`;
  tip.style.left=Math.min(e.clientX+14,innerWidth-200)+'px';tip.style.top=(e.clientY-36)+'px';
});
function endDrag(cancel){
  const d=dragging;if(!d||d.kan)return;dragging=null;$('#tip').hidden=true;d.el.classList.remove('dragging');
  if(d.moved){G.suppress=true;setTimeout(()=>G.suppress=false,300);if(!cancel&&(d.ns!==d.s||d.nf!==d.f)){if(d.mens){const t=S.tareas.get(d.id),dd=d.ns-d.s;setDates(d.id,fromDN(toDN(t.inicio)+dd),toDN(t.fin)!=null?fromDN(toDN(t.fin)+dd):'');}else setDates(d.id,fromDN(d.ns),d.cont?'':fromDN(d.nf));toast(d.cont?`Inicio movido al ${fmt(d.ns)}`:`Fechas actualizadas: ${fmt(d.ns)} → ${fmt(d.nf)}`);}else render();}
  if(deferRender){deferRender=false;render();}
}
sc.addEventListener('pointerup',()=>endDrag(false));
sc.addEventListener('pointercancel',()=>endDrag(true));

/* ---------- equipo ---------- */
const lvl=n=>n===0?0:n<=3?1:n<=6?2:n<=9?3:4;
function renderEquipo(){
  $$('#eq-orden button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.o===UI.eqOrden));
  $('#eq-leyenda').innerHTML='Carga mensual (tareas activas a la vez): <i style="background:var(--h0)"></i>0 <i style="background:var(--h1)"></i>1–3 <i style="background:var(--h2)"></i>4–6 <i style="background:var(--h3)"></i>7–9 <i style="background:var(--h4)"></i>10+';
  if(!ready()){$('#pgrid').innerHTML='<div class="empty">Cargando equipo…</div>';$('#tiles').innerHTML='';return;}
  const all=[...S.tareas.values()],act=all.filter(t=>!isDone(t));
  let m0=TODAY;const firstStart=Math.min(...act.map(t=>toDN(t.inicio)??1e9));
  if(firstStart<1e9&&firstStart>TODAY)m0=firstStart;
  const d0=new Date(m0*DAY),months=[...Array(12)].map((_,i)=>{const s=Date.UTC(d0.getUTCFullYear(),d0.getUTCMonth()+i,1)/DAY,e=Date.UTC(d0.getUTCFullYear(),d0.getUTCMonth()+i+1,1)/DAY-1;return{s,e};});
  const ppl=personas().map(p=>{const ts=sortFin(act.filter(t=>resp(t).includes(p.id)));return{p,ts,late:ts.filter(isLate).length};});
  const heavy=ppl.filter(x=>x.ts.length>=5).length, free=ppl.filter(x=>!x.ts.length).length, un=act.filter(t=>!resp(t).length);
  $('#tiles').innerHTML=[
    ['',act.length,'tareas activas'],['alert',all.filter(isLate).length,'atrasadas'],
    ['',heavy,'responsables con 5 o más tareas'],['',free,'responsables sin tareas activas']
  ].map(([c,n,l])=>`<div class="tile ${c}"><b>${n}</b><span>${l}</span></div>`).join('');
  if(UI.eqOrden==='carga')ppl.sort((a,b)=>(isUnit(a.p.id)-isUnit(b.p.id))||b.ts.length-a.ts.length||norm(a.p.nombre).localeCompare(norm(b.p.nombre)));
  const mLabel=m=>{const l=fmt(m.s,{month:'short',year:'numeric'});return l.charAt(0).toUpperCase()+l.slice(1);};
  const loadStrip=ts=>months.map(m=>{const n=ts.filter(t=>{const[s,f]=span(t);return s!=null&&s<=m.e&&f>=m.s;}).length;return `<i class="l${lvl(n)}" title="${esc(mLabel(m))}: ${n} tarea${n===1?'':'s'}"></i>`;}).join('');
  const taskLi=t=>{const d=due(t);return `<li><button type="button" data-open="${esc(t.id)}"><span class="due due-${d.c}">${esc(d.t)}</span><span class="pt-t"><b class="cod">${esc(t.id)}</b> ${esc(t.titulo)}</span></button></li>`;};
  const card=(head,ts,pid)=>`<article class="pcard">${head}
<div class="load" aria-label="Carga de los próximos 12 meses">${loadStrip(ts)}</div><div class="load-axis"><span>${esc(mLabel(months[0]))}</span><span>${esc(mLabel(months[11]))}</span></div>
${ts.length?`<ul class="ptasks">${ts.slice(0,6).map(taskLi).join('')}</ul>`:'<p class="muted" style="margin:0;font-size:13.5px">Sin tareas activas: disponible para asignar.</p>'}
<footer><span class="muted">${ts.length>6?`y ${ts.length-6} más`:''}</span>${pid!==undefined?`<button type="button" class="link" data-gantt="${esc(pid)}">Ver en Gantt</button>`:''}</footer></article>`;
  const head=({p,ts,late})=>`<header>${avatar(p.id,'lg')}<div style="min-width:0"><h3>${esc(p.nombre)}</h3><p>${esc([p.tipo==='unidad'?'Unidad':'',p.funcion,p.equipo].filter(Boolean).join(' · ')||(p.tipo==='unidad'?'':'Sin cargo registrado'))}</p>${rolesLine(p.id,ts)}</div><div class="pc-n${late?' warn':''}"><b>${ts.length}</b><span>${late?`${late} atrasada${late===1?'':'s'}`:'activas'}</span></div></header>`;
  const per=ppl.filter(x=>!isUnit(x.p.id)),uni=ppl.filter(x=>isUnit(x.p.id));
  let html='';
  if(per.length)html+=(uni.length?'<h3 class="eq-sec">Personas</h3>':'')+per.map(x=>card(head(x),x.ts,x.p.id)).join('');
  if(uni.length)html+='<h3 class="eq-sec">Unidades</h3>'+uni.map(x=>card(head(x),x.ts,x.p.id)).join('');
  if(un.length)html+=card(`<header><span class="av lg" style="background:var(--st-pend)">?</span><div><h3>Sin responsable</h3><p>Tareas por asignar</p></div><div class="pc-n"><b>${un.length}</b><span>activas</span></div></header>`,sortFin(un),'__none');
  $('#pgrid').innerHTML=html||'<div class="empty"><b>Aún no hay responsables.</b><br>Se agregan solos al subir el Excel.</div>';
}
/* "Líder en 3 · Apoyo en 5": cuenta las etiquetas de la persona en sus tareas activas. */
function rolesLine(id,ts){
  const c={};let sin=0;ts.forEach(t=>{const r=rolOf(t,id);if(r)c[r]=(c[r]||0)+1;else sin++;});
  const parts=Object.keys(c).sort((a,b)=>(norm(a)==='lider'?-1:norm(b)==='lider'?1:c[b]-c[a])).map(r=>`${rolBadge(r)} en ${c[r]}`);
  if(sin&&parts.length)parts.push(`sin etiqueta en ${sin}`);
  return parts.length?`<p class="roles-l">${parts.join(' · ')}</p>`:'';
}
const sortFin=a=>a.slice().sort((x,y)=>((isCont(x)?9e8:toDN(x.fin)??1e9)-(isCont(y)?9e8:toDN(y.fin)??1e9))||cmpCod(x.id,y.id));
$('#pgrid').addEventListener('click',e=>{
  const o=e.target.closest('[data-open]');if(o){openDrawer(o.dataset.open);return;}
  const g=e.target.closest('[data-gantt]');if(g){UI.persona=g.dataset.gantt;UI.agrupar='persona';saveUI();syncToolbar();location.hash='gantt';}
});
$('#eq-orden').addEventListener('click',e=>{const b=e.target.closest('[data-o]');if(!b)return;UI.eqOrden=b.dataset.o;saveUI();render();});

/* ---------- cargar datos ---------- */
function renderCargar(){
  renderEtiquetas();
  const a=document.activeElement;
  // actividades
  if(!(a&&a.closest&&a.closest('#acts'))){
    const acts=actList().filter(n=>n!=='0');
    const cnt=n=>[...S.tareas.values()].filter(t=>actOf(t)===n).length;
    $('#acts').innerHTML=acts.length?acts.map(n=>`<div class="arow" data-an="${esc(n)}"><span class="cod">${esc(n)}</span><input value="${esc(S.acts.get(n)||'')}" placeholder="Nombre de la actividad ${esc(n)}" aria-label="Nombre de la actividad ${esc(n)}" maxlength="200"><span class="n">${cnt(n)} tarea${cnt(n)===1?'':'s'}</span></div>`).join(''):'<p class="muted" style="margin:0">Aparecerán cuando subas el Excel.</p>';
  }
  const sel=$('#nf-act'),cur=sel.value,acts=actList().filter(n=>n!=='0');
  sel.innerHTML='<option value="">Elige…</option>'+acts.map(n=>`<option value="${esc(n)}">${esc(actLabel(n))}</option>`).join('')+'<option value="__nueva">Nueva actividad</option>';
  sel.value=cur||UI.act||'';
  // responsables del formulario
  const box=$('#nf-resp'),checked=new Set($$('input:checked',box).map(i=>i.value));
  const list=personas();
  box.innerHTML=list.length?list.map(p=>`<label class="chip"><input type="checkbox" value="${esc(p.id)}"${checked.has(p.id)?' checked':''}>${avatar(p.id)}${esc(p.nombre)}</label>`).join(''):'<span class="muted">Agrega responsables en la sección de abajo.</span>';
  if(!(a&&a.closest&&a.closest('#ppl'))){
    const cnt=id=>[...S.tareas.values()].filter(t=>!isDone(t)&&resp(t).includes(id)).length;
    $('#ppl').innerHTML=list.length?`<div class="prow ppl-head"><span></span><span>Nombre</span><span>Tipo</span><span>Función o cargo</span><span>Equipo</span><span class="n">Activas</span><span></span></div>`+list.map(p=>`<div class="prow" data-pid="${esc(p.id)}">${avatar(p.id)}<input data-pf="nombre" value="${esc(p.nombre)}" aria-label="Nombre" maxlength="80"><select data-pf="tipo" aria-label="Tipo"><option value="persona"${p.tipo!=='unidad'?' selected':''}>Persona</option><option value="unidad"${p.tipo==='unidad'?' selected':''}>Unidad</option></select><input data-pf="funcion" value="${esc(p.funcion||'')}" placeholder="Función" aria-label="Función o cargo" maxlength="120"><input data-pf="equipo" value="${esc(p.equipo||'')}" list="dl-equipo" placeholder="Equipo" aria-label="Equipo" maxlength="80"><span class="n">${cnt(p.id)}</span><span><button type="button" class="icon-btn" data-pdel aria-label="Quitar a ${esc(p.nombre)}">×</button></span></div>`).join(''):'<p class="muted" style="margin:0">Aún no hay responsables registrados.</p>';
  }
  const z=$('#ej-zone');
  if(DEMO&&!z.querySelector('.del-confirm'))z.innerHTML='<button type="button" class="btn ghost danger" data-ej>Restablecer la demostración</button>';
}
/* etiquetas de responsables */
const FIJAS=['líder','apoyo'];
function renderEtiquetas(){
  const uso=e=>{let n=0;S.tareas.forEach(t=>resp(t).forEach(id=>{if(norm(rolOf(t,id))===norm(e))n++;}));return n;};
  $('#etqs').innerHTML=S.etiquetas.map(e=>`<span class="etq">${rolBadge(e)}<small>${uso(e)} asignaci${uso(e)===1?'ón':'ones'}</small>${FIJAS.includes(e.toLowerCase())?'':`<button type="button" class="icon-btn" data-etq-x="${esc(e)}" aria-label="Quitar la etiqueta ${esc(e)}">×</button>`}</span>`).join('');
}
$('#ef').addEventListener('submit',e=>{
  e.preventDefault();const n=$('#ef-n').value.replace(/[^\wÁÉÍÓÚÜÑáéíóúüñ .\-]/g,'').replace(/\s+/g,' ').trim().slice(0,30);if(!n)return;
  if(S.etiquetas.some(x=>norm(x)===norm(n))){toast('Esa etiqueta ya existe.');return;}
  S.etiquetas.push(n);saveEtiquetas();$('#ef-n').value='';toast(`Etiqueta «${n}» agregada.`);
});
$('#etqs').addEventListener('click',e=>{
  const b=e.target.closest('[data-etq-x]');if(!b)return;const n=b.dataset.etqX;
  S.etiquetas=S.etiquetas.filter(x=>x!==n);saveEtiquetas();
  toast(`Etiqueta «${n}» quitada de la lista. Las tareas que ya la tienen la conservan.`);
});
$('#acts').addEventListener('change',e=>{const r=e.target.closest('[data-an]');if(!r)return;const v=e.target.value.replace(/\s+/g,' ').trim();if(v!==(S.acts.get(r.dataset.an)||''))setActName(r.dataset.an,v);});
$('#acts').addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.tagName==='INPUT'){e.preventDefault();e.target.blur();}});
function initNewForm(){$('#nf-inicio').value=fromDN(TODAY);$('#nf-fin').value=fromDN(TODAY+30);$('#nf-estado').value='pendiente';$('#nf-tipo').value='';$('#nf-fin').disabled=false;}
initNewForm();
$('#nf-tipo').addEventListener('change',e=>{$('#nf-fin').disabled=e.target.value==='continua';});
$('#nf-inicio').addEventListener('change',()=>{const s=toDN($('#nf-inicio').value),f=toDN($('#nf-fin').value);if(s!=null&&(f==null||f<s))$('#nf-fin').value=fromDN(s+30);});
$('#nf-act').addEventListener('change',e=>{
  if(e.target.value!=='__nueva')return;
  const nums=actList().map(Number).filter(n=>!isNaN(n));const n=String((nums.length?Math.max(...nums):0)+1);
  S.acts.set(n,'');renderCargar();$('#nf-act').value=n;toast(`Se usará la actividad ${n}. Ponle nombre en la sección Actividades.`);
});
$('#nf').addEventListener('submit',e=>{
  e.preventDefault();
  const titulo=$('#nf-titulo').value.replace(/\s+/g,' ').trim();if(!titulo)return;
  const actividad=$('#nf-act').value;if(!actividad||actividad==='__nueva'){toast('Elige la actividad.');$('#nf-act').focus();return;}
  const tipo=$('#nf-tipo').value;
  let s=$('#nf-inicio').value,f=tipo==='continua'?'':$('#nf-fin').value;if(f&&toDN(f)<toDN(s))f=s;
  const id=createTask({titulo,actividad,tipo,origen:$('#nf-origen').value.trim(),prioridad:$('#nf-prioridad').value,estado:$('#nf-estado').value,inicio:s,fin:f,descripcion:$('#nf-desc').value,responsables:$$('#nf-resp input:checked').map(i=>i.value)});
  $('#nf').reset();initNewForm();$$('#nf-resp input').forEach(i=>i.checked=false);$('#nf-act').value=actividad;
  $('#nf-msg').textContent=`Guardada como ${id}: «${titulo}».`;toast(`Tarea ${id} guardada.`);
  $('#nf-titulo').focus();
});
$('#pf').addEventListener('submit',e=>{
  e.preventDefault();
  const nombre=$('#pf-nombre').value.replace(/\s+/g,' ').trim();if(!nombre)return;
  if([...S.personas.keys()].some(k=>norm(k)===norm(nombre))){toast('Ese responsable ya está registrado.');return;}
  createPersona({nombre,tipo:$('#pf-tipo').value,funcion:$('#pf-funcion').value.trim(),equipo:$('#pf-equipo').value.trim()});
  $('#pf').reset();$('#pf-nombre').focus();toast(`${nombre} se agregó.`);
});
$('#pf-nombre').addEventListener('input',e=>{if(UNIDAD_RE.test(e.target.value.trim()))$('#pf-tipo').value='unidad';});
$('#ppl').addEventListener('change',e=>{
  const i=e.target,row=i.closest('[data-pid]');if(!row||!i.dataset.pf)return;
  const v=i.value.replace(/\s+/g,' ').trim(),id=row.dataset.pid,p=S.personas.get(id);if(!p)return;
  if(i.dataset.pf==='nombre'&&!v){i.value=p.nombre;return;}
  if(i.dataset.pf==='nombre'){i.blur();}
  editPersona(id,i.dataset.pf,v);
});
$('#ppl').addEventListener('click',e=>{
  const row=e.target.closest('[data-pid]');if(!row)return;const id=row.dataset.pid;
  if(e.target.closest('[data-pdel]')){const last=row.lastElementChild;last.innerHTML='<span class="confirm">¿Quitar? <button type="button" class="btn" data-py style="padding:5px 10px">Sí</button><button type="button" class="btn ghost" data-pn style="padding:5px 10px">No</button></span>';}
  else if(e.target.closest('[data-pn]'))renderCargar();
  else if(e.target.closest('[data-py]')){const name=pName(id);removePersona(id);toast(`${name} se quitó de la lista y de sus tareas.`);}
});
$('#ej-zone').addEventListener('click',e=>{
  const z=$('#ej-zone');
  if(e.target.closest('[data-ej]'))z.innerHTML='<span class="del-confirm">¿Volver a los datos de ejemplo? Se pierden los cambios de esta demostración. <button type="button" class="btn" data-ejy>Sí</button><button type="button" class="btn ghost" data-ejn>No</button></span>';
  else if(e.target.closest('[data-ejn]')){z.innerHTML='';renderCargar();}
  else if(e.target.closest('[data-ejy]')){z.innerHTML='';try{localStorage.removeItem(KEY_DEMO);}catch(x){}loadDemo();toast('Demostración restablecida.');}
});

/* ---------- subir Excel ---------- */
let IMP=null;
function parseDate(v,f1904){
  if(typeof v==='number')return window.ExcelUADIIE.serialAFecha(v,f1904);
  const s=String(v??'').trim();if(!s)return'';
  const mk=(y,mo,d)=>{if(mo<1||mo>12||d<1||d>31)return null;const dt=new Date(Date.UTC(y,mo-1,d));return dt.getUTCMonth()===mo-1?fromDN(dt.getTime()/DAY):null;};
  let m=/^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);if(m)return mk(+m[1],+m[2],+m[3]);
  m=/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/.exec(s);
  if(m){let y=+m[3];if(y<100)y+=2000;return mk(y,+m[2],+m[1]);}
  if(/^\d{5}$/.test(s))return window.ExcelUADIIE.serialAFecha(+s,f1904);
  return null;
}
const mapPrio=s=>{s=norm(s);return s.startsWith('a')?'alta':s.startsWith('b')?'baja':'media';};
const mapEst=s=>{s=norm(s);if(/curso|proceso|ejecuc/.test(s))return'curso';if(/riesgo/.test(s))return'riesgo';if(/pausa|suspend/.test(s))return'pausa';if(/complet|termin|cerrad|finaliz|hecho/.test(s))return'completada';return'pendiente';};
const mapTipo=s=>{s=norm(s);return /contin|permanen/.test(s)?'continua':/mensual/.test(s)?'mensual':'';};
function colKey(h){
  h=norm(h).replace(/\s+/g,' ');
  if(/^(tareas?|encargos?)$/.test(h))return'titulo';
  if(/^(codigo|cod\.?|n°|no\.?|nro\.?|item)$/.test(h))return'codigo';
  if(/^actividad(es)?$/.test(h))return'actividad';
  if(/^(encargad[oa] por|origen|solicitad[oa] por)$/.test(h))return'origen';
  if(/^responsables?$/.test(h))return'resp';
  if(/^(inicio|fecha (de )?inicio)$/.test(h))return'inicio';
  if(/^(fin|fecha (de )?fin|plazo|fecha limite|vence)$/.test(h))return'fin';
  if(/^prioridad$/.test(h))return'prioridad';
  if(/^estado$/.test(h))return'estado';
  if(/avance/.test(h))return'avance';
  if(/^(descripcion|notas|observaciones)/.test(h))return'descripcion';
  if(/^(tipo|periodicidad|frecuencia)$/.test(h))return'tipo';
  return null;
}
function findTable(hojas){
  const cands=[];
  hojas.forEach(h=>{for(let r=0;r<Math.min(15,h.filas.length);r++){const keys=(h.filas[r]||[]).map(colKey);if(keys.includes('titulo')){cands.push({h,r,keys,score:keys.filter(Boolean).length+(/encargo|tarea/i.test(h.nombre)?2:0)});break;}}});
  cands.sort((a,b)=>b.score-a.score);
  return cands[0]||null;
}
function rowsFromTable(tb){
  const {h,r,keys}=tb, out=[], seen=new Set(), has=k=>keys.includes(k);
  for(let i=r+1;i<h.filas.length;i++){
    const c=h.filas[i]||[];const get=k=>{const j=keys.indexOf(k);return j<0?undefined:c[j];};
    if(!c.some(v=>String(v??'').trim()))continue;
    let titulo=String(get('titulo')??'').replace(/\s+/g,' ').trim(),codigo=String(get('codigo')??'').trim();
    const m=/^(\d{1,4}(?:\.\d{1,4}){0,3})[.)]?\s+(.+)$/.exec(titulo);
    if(m){if(!codigo)codigo=m[1];titulo=m[2];}
    if(typeof get('codigo')==='number')codigo=String(get('codigo'));
    const o={fila:i+1,codigo,titulo,errores:[]};
    if(!titulo)o.errores.push('Falta el nombre');
    if(codigo&&!/^[0-9A-Za-z]{1,6}(\.[0-9A-Za-z]{1,6}){0,3}$/.test(codigo)){o.errores.push('Código no válido');codigo='';o.codigo='';}
    if(codigo){if(seen.has(codigo))o.errores.push('Código repetido en el archivo');seen.add(codigo);}
    o.actividad=has('actividad')&&String(get('actividad')??'').trim()?String(get('actividad')).trim().split(/[\s.]/)[0]:(codigo?codigo.split('.')[0]:'');
    if(!o.actividad&&!codigo)o.errores.push('Sin código ni actividad');
    if(has('origen'))o.origen=String(get('origen')??'').trim();
    if(has("resp")){const s=splitResp(String(get("resp")??"").split(/[;\n]|,(?![^(]*\))/));o.responsables=s.names.map(n=>s.roles[n]?`${n} (${s.roles[n]})`:n);}
    if(has('tipo'))o.tipo=mapTipo(get('tipo'));
    if(has('inicio')){o.inicio=parseDate(get('inicio'),h.fecha1904);if(o.inicio===null){o.errores.push('Inicio no válido');}}
    if(has('fin')){o.fin=parseDate(get('fin'),h.fecha1904);if(o.fin===null){o.errores.push('Fin no válido');}}
    if(o.tipo==='continua')o.fin='';
    if(o.inicio===''&&o.fin)o.inicio=o.fin;
    if(!o.inicio&&o.inicio!==null)o.errores.push('Falta la fecha de inicio');
    if(o.inicio&&o.fin&&toDN(o.fin)<toDN(o.inicio))o.errores.push('El fin es anterior al inicio');
    if(has('prioridad'))o.prioridad=mapPrio(get('prioridad'));
    if(has('estado'))o.estado=mapEst(get('estado'));
    if(has('avance')){let v=get('avance');v=typeof v==='number'?v:parseFloat(String(v??'').replace('%','').replace(',','.'));if(isNaN(v))v=0;if(v>0&&v<1)v=v*100;o.avance=Math.max(0,Math.min(100,Math.round(v)));}
    if(has('descripcion'))o.descripcion=String(get('descripcion')??'').trim();
    out.push(o);
  }
  return out;
}
const CMP_F=[['titulo','Tarea'],['origen','Encargado por'],['responsables','Responsables'],['inicio','Inicio'],['fin','Fin'],['tipo','Tipo'],['estado','Estado'],['prioridad','Prioridad'],['avance','Avance'],['descripcion','Descripción']];
function diffRow(o,keepProgress){
  const t=o.codigo&&S.tareas.get(o.codigo);if(!t)return{st:'nueva',cambios:[]};
  const cambios=[];
  CMP_F.forEach(([k,l])=>{
    if(o[k]===undefined)return;
    if(keepProgress&&(k==='estado'||k==='avance'))return;
    const a=k==='responsables'?respOut(t).join('; '):String(t[k]??''),b=k==='responsables'?o[k].join('; '):String(o[k]??'');
    if(norm(a)!==norm(b)||(k==='titulo'&&a!==b))cambios.push(l);
  });
  return{st:cambios.length?'act':'igual',cambios};
}
/* Hojas opcionales «Actividades» (Número, Nombre) y «Responsables» (Nombre, Tipo, Función o cargo, Equipo). */
function extraSheets(hojas){
  const out={actividades:[],personas:[]};
  const find=re=>hojas.find(h=>re.test(norm(h.nombre)));
  const head=h=>{for(let r=0;r<Math.min(10,h.filas.length);r++){const k=(h.filas[r]||[]).map(x=>norm(x));if(k.includes('nombre'))return{r,k};}return null;};
  const ha=find(/^actividades?$/);
  if(ha){const hd=head(ha);if(hd){const iN=hd.k.findIndex(x=>/^(numero|n°|nro\.?|codigo|actividad)$/.test(x)),iM=hd.k.indexOf('nombre');
    if(iN>=0)ha.filas.slice(hd.r+1).forEach(f=>{const n=String(f[iN]??'').trim().split(/[\s.]/)[0],m=String(f[iM]??'').replace(/\s+/g,' ').trim();if(/^[0-9A-Za-z]{1,6}$/.test(n)&&m)out.actividades.push({numero:n,nombre:m});});}}
  const hp=find(/^(responsables|personas|equipo)$/);
  if(hp){const hd=head(hp);if(hd){const i=re=>hd.k.findIndex(x=>re.test(x)),iN=hd.k.indexOf('nombre'),iT=i(/^tipo$/),iF=i(/^(funcion|cargo|funcion o cargo)$/),iE=i(/^equipo$/);
    hp.filas.slice(hd.r+1).forEach(f=>{const n=String(f[iN]??'').replace(/\s+/g,' ').trim();if(!n)return;const p={nombre:n};
      if(iT>=0&&String(f[iT]??'').trim())p.tipo=/unidad/i.test(f[iT])?'unidad':'persona';
      if(iF>=0&&String(f[iF]??'').trim())p.funcion=String(f[iF]).trim();
      if(iE>=0&&String(f[iE]??'').trim())p.equipo=String(f[iE]).trim();
      if(p.tipo||p.funcion||p.equipo)out.personas.push(p);});}}
  // solo lo que cambia
  out.actividades=out.actividades.filter(a=>(S.acts.get(a.numero)||'')!==a.nombre);
  out.personas=out.personas.filter(p=>{const x=S.personas.get(p.nombre);return !x||(p.funcion&&p.funcion!==x.funcion)||(p.equipo&&p.equipo!==x.equipo)||(p.tipo&&p.tipo!==x.tipo);});
  return out;
}
async function handleFile(file){
  if(!file)return;
  $('#drop-n').textContent=`Leyendo «${file.name}»…`;
  try{
    if(!/\.xlsx$/i.test(file.name))throw new Error('Solo se aceptan archivos .xlsx. Si tienes un .xls o .csv, ábrelo en Excel y guárdalo como .xlsx.');
    if(file.size>8*1024*1024)throw new Error('El archivo pesa más de 8 MB.');
    const hojas=await window.ExcelUADIIE.leer(await file.arrayBuffer());
    const tb=findTable(hojas);
    if(!tb)throw new Error('No encontré una hoja con la columna «Tareas» o «Encargo».');
    const rows=rowsFromTable(tb);
    if(!rows.length)throw new Error('La hoja no tiene filas con datos.');
    if(rows.length>500)throw new Error('El archivo tiene más de 500 tareas. Divídelo en partes.');
    IMP={archivo:file.name,hoja:tb.h.nombre,rows,cols:tb.keys.filter(Boolean),extra:extraSheets(hojas)};
    $('#drop-n').textContent=`«${file.name}» · hoja «${tb.h.nombre}» · ${rows.length} filas. Elige otro archivo para reemplazarlo.`;
    renderImport();
  }catch(err){
    IMP=null;$('#imp-pv').innerHTML='';$('#imp-act').hidden=true;
    $('#drop-n').textContent=err.message||'No se pudo leer el archivo.';toast(err.message||'No se pudo leer el archivo.');
  }
}
function renderImport(){
  if(!IMP){$('#imp-pv').innerHTML='';$('#imp-act').hidden=true;return;}
  const keep=IMP.keep!==false, anyExisting=IMP.rows.some(o=>o.codigo&&S.tareas.has(o.codigo));
  IMP.rows.forEach(o=>{o.d=o.errores.length?{st:'error',cambios:[]}:diffRow(o,keep&&anyExisting);});
  const n={nueva:0,act:0,igual:0,error:0};IMP.rows.forEach(o=>n[o.d.st]++);
  const fdate=d=>d?esc(fmt(toDN(d),{day:'numeric',month:'short',year:'numeric'})):'';
  const stL={nueva:'Nueva',act:'Actualiza',igual:'Sin cambios',error:'Error'};
  $('#imp-pv').innerHTML=`<div class="pv-res">${n.nueva?`<span class="sum"><b>${n.nueva}</b><span>nuevas</span></span>`:''}${n.act?`<span class="sum"><b>${n.act}</b><span>se actualizan</span></span>`:''}${n.igual?`<span class="sum"><b>${n.igual}</b><span>sin cambios</span></span>`:''}${n.error?`<span class="sum sum-atrasadas"><b>${n.error}</b><span>con error (no se registran)</span></span>`:''}</div>
${anyExisting&&(IMP.cols.includes('estado')||IMP.cols.includes('avance'))?`<label class="chk"><input type="checkbox" id="imp-keep"${keep?' checked':''}><span>Conservar el <b>estado</b> y el <b>avance</b> que ya están registrados en la herramienta (recomendado si el Excel es la versión original). Las tareas nuevas sí toman el estado y avance del archivo.</span></label>`:''}
<div class="pv"><table><thead><tr><th>Resultado</th><th>Código</th><th>Tarea</th><th>Responsables</th><th>Inicio</th><th>Fin</th><th>Estado</th><th>Detalle</th></tr></thead><tbody>${IMP.rows.map(o=>`<tr class="${o.d.st==='igual'?'dim':''}"><td class="st st-${o.d.st}${o.d.st==='error'?' bad':''}">${stL[o.d.st]}</td><td>${esc(o.codigo||'(nuevo)')}</td><td class="wrap">${esc(o.titulo)}</td><td class="wrap">${esc((o.responsables||[]).join(', '))}</td><td>${o.inicio===null?'—':fdate(o.inicio)}</td><td>${o.tipo==='continua'?'Continua':o.fin===null?'—':fdate(o.fin)}</td><td>${o.estado?EST_L[o.estado]:''}</td><td class="wrap ${o.d.st==='error'?'bad':''}">${esc(o.d.st==='error'?o.errores.join('; ')+` (fila ${o.fila})`:o.d.cambios.length?'Cambia: '+o.d.cambios.join(', '):'')}</td></tr>`).join('')}</tbody></table></div>`;
  const ex=IMP.extra||{actividades:[],personas:[]},nx=ex.actividades.length+ex.personas.length;
  if(nx)$('#imp-pv').insertAdjacentHTML('afterbegin',`<p class="muted" style="margin:10px 0 0">Además se ${ex.actividades.length?`nombrarán ${ex.actividades.length} actividad${ex.actividades.length===1?'':'es'}`:''}${ex.actividades.length&&ex.personas.length?' y se ':''}${ex.personas.length?`actualizará${ex.personas.length===1?'':'n'} ${ex.personas.length} responsable${ex.personas.length===1?'':'s'} (${esc(ex.personas.map(p=>p.nombre+(p.funcion?': '+p.funcion:'')).join('; '))})`:''}.</p>`);
  const go=n.nueva+n.act;
  $('#imp-act').hidden=false;
  $('#imp-go').disabled=!(go||nx);
  $('#imp-go').textContent=go?`Registrar ${go} tarea${go===1?'':'s'}`:nx?'Registrar actividades y responsables':'No hay cambios que registrar';
  $('#imp-msg').textContent='';
  const k=$('#imp-keep');if(k)k.onchange=()=>{IMP.keep=k.checked;renderImport();};
}
async function doImport(){
  if(!IMP)return;
  const keep=IMP.keep!==false;
  const rows=IMP.rows.filter(o=>o.d.st==='nueva'||o.d.st==='act');
  const ex=IMP.extra||{actividades:[],personas:[]};
  if(!rows.length&&!ex.actividades.length&&!ex.personas.length)return;
  const filas=rows.map(o=>{const f={codigo:o.codigo||undefined,actividad:o.actividad||undefined,titulo:o.titulo};
    ['origen','responsables','inicio','fin','tipo','prioridad','descripcion'].forEach(k=>{if(o[k]!==undefined)f[k]=o[k];});
    if(!(keep&&o.d.st==='act')){if(o.estado!==undefined)f.estado=o.estado;if(o.avance!==undefined)f.avance=o.avance;}
    return f;});
  const btn=$('#imp-go');btn.disabled=true;btn.textContent='Registrando…';
  try{
    let r;
    if(DEMO)r=importLocal(filas,ex);
    else{
      await CHAIN;pending++;setSync();
      try{r=await api('importar',{filas,archivo:IMP.archivo,actividades:ex.actividades,personas:ex.personas});}finally{pending--;setSync();}
      await load(true);
    }
    const parts=[];if(r.actividadesNombradas)parts.push(`${r.actividadesNombradas} actividad${r.actividadesNombradas===1?'':'es'} con nombre`);if(r.personasActualizadas)parts.push(`${r.personasActualizadas} responsable${r.personasActualizadas===1?'':'s'} con datos`);if(r.nuevas)parts.push(`${r.nuevas} nueva${r.nuevas===1?'':'s'}`);if(r.actualizadas)parts.push(`${r.actualizadas} actualizada${r.actualizadas===1?'':'s'}`);if(r.personas)parts.push(`${r.personas} responsable${r.personas===1?'':'s'} nuevo${r.personas===1?'':'s'}`);
    const err=(r.errores||[]).length;
    IMP=null;renderImport();$('#drop-n').textContent='Listo. Puedes subir otro archivo cuando quieras.';
    $('#imp-act').hidden=false;$('#imp-go').hidden=true;$('#imp-x').textContent='Cerrar';
    $('#imp-msg').textContent=`Registrado: ${parts.join(', ')||'sin cambios'}${err?`. ${err} fila(s) rechazadas por la hoja: ${(r.errores||[]).map(e=>'fila '+e.fila+': '+e.error).join('; ')}`:''}.`;
    toast('Excel registrado.');
  }catch(e){
    if(e.code==='clave'||e.code==='bloqueado'){logout(MSG[e.code]);return;}
    btn.disabled=false;btn.textContent='Reintentar';
    $('#imp-msg').textContent=(MSG[e.code]||'No se pudo registrar.')+(e.detalle?' ('+e.detalle+')':'');
  }
}
function importLocal(filas,ex){
  let nuevas=0,act=0,pers=0;
  filas.forEach(f=>{
    const code=f.codigo||nextCode(f.actividad||'0');
    const g=Object.assign({},f);if(g.responsables){const s=splitResp(g.responsables);g.responsables=s.names;g.roles=s.roles;}
    const t=S.tareas.get(code);
    if(t){Object.keys(g).forEach(k=>{if(k!=='codigo'&&g[k]!==undefined)t[k]=g[k];});t.actualizada=new Date().toISOString();act++;}
    else{S.tareas.set(code,Object.assign({id:code,actividad:code.split('.')[0],estado:'pendiente',prioridad:'media',avance:0,responsables:[],roles:{},descripcion:'',origen:'',tipo:'',creada:new Date().toISOString()},g,{id:code}));nuevas++;}
    (g.responsables||[]).forEach(n=>{if(!S.personas.has(n)){S.personas.set(n,{id:n,nombre:n,tipo:UNIDAD_RE.test(n)?'unidad':'persona',funcion:'',equipo:''});pers++;}});
    const a=code.split('.')[0];if(!S.acts.has(a))S.acts.set(a,'');
  });
  ex=ex||{};
  (ex.actividades||[]).forEach(a=>S.acts.set(a.numero,a.nombre));
  (ex.personas||[]).forEach(p=>{const x=S.personas.get(p.nombre)||{id:p.nombre,nombre:p.nombre,tipo:UNIDAD_RE.test(p.nombre)?'unidad':'persona',funcion:'',equipo:''};['tipo','funcion','equipo'].forEach(k=>{if(p[k])x[k]=p[k];});S.personas.set(p.nombre,x);});
  persistDemo();scheduleRender();
  return{nuevas,actualizadas:act,personas:pers,actividadesNombradas:(ex.actividades||[]).length,personasActualizadas:(ex.personas||[]).length,errores:[]};
}
$('#xls').addEventListener('change',e=>{handleFile(e.target.files[0]);e.target.value='';});
const drop=$('#drop');
drop.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();$('#xls').click();}});
['dragenter','dragover'].forEach(ev=>drop.addEventListener(ev,e=>{e.preventDefault();drop.classList.add('over');}));
['dragleave','drop'].forEach(ev=>drop.addEventListener(ev,e=>{e.preventDefault();drop.classList.remove('over');}));
drop.addEventListener('drop',e=>{const f=e.dataTransfer.files&&e.dataTransfer.files[0];handleFile(f);});
$('#imp-go').addEventListener('click',doImport);
$('#imp-x').addEventListener('click',()=>{IMP=null;renderImport();$('#imp-go').hidden=false;$('#imp-x').textContent='Cancelar';$('#imp-msg').textContent='';$('#drop-n').textContent='Se lee la hoja que tenga la columna «Tareas» o «Encargo».';});

/* ---------- descargar Excel ---------- */
$('#exp').addEventListener('click',()=>{
  const cols=[{t:'Tareas',w:70},{t:'Encargado por',w:22},{t:'Responsables',w:36},{t:'Inicio',w:12,fecha:true},{t:'Fin',w:12,fecha:true},{t:'Prioridad',w:10},{t:'Estado',w:13},{t:'Avance %',w:10},{t:'Descripción y notas',w:50},{t:'Tipo',w:11}];
  const filas=[...S.tareas.values()].sort((x,y)=>cmpCod(x.id,y.id)).map(t=>[`${t.id} ${t.titulo}`,t.origen||'',respOut(t).join('; '),t.inicio||'',isCont(t)?'':(t.fin||''),PRIO_L[t.prioridad]||'Media',EST_L[t.estado]||'Por iniciar',+t.avance||0,t.descripcion||'',TIPO_L[t.tipo||'']||'']);
  const acts=actList().filter(n=>n!=='0').map(n=>[n,S.acts.get(n)||'']);
  const pers=personas().map(p=>[p.nombre,p.tipo==='unidad'?'Unidad':'Persona',p.funcion||'',p.equipo||'']);
  const blob=window.ExcelUADIIE.escribir([
    {nombre:'Encargos',columnas:cols,filas},
    {nombre:'Actividades',columnas:[{t:'Número',w:10},{t:'Nombre',w:60}],filas:acts},
    {nombre:'Responsables',columnas:[{t:'Nombre',w:30},{t:'Tipo',w:10},{t:'Función o cargo',w:34},{t:'Equipo',w:22}],filas:pers}
  ]);
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=`encargos-${norm(S.area).replace(/[^a-z0-9]+/g,'-')}-${fromDN(TODAY)}.xlsx`;
  document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove();},1000);toast('Excel descargado.');
});

/* ================= barra de filtros / navegación ================= */
function syncToolbar(){$('#f-persona').value=UI.persona;$('#f-act').value=UI.act;$('#f-vista').value=UI.vista;$('#f-orden').value=UI.orden;}
let qT;
$('#f-q').addEventListener('input',e=>{clearTimeout(qT);qT=setTimeout(()=>{UI.q=e.target.value;render();},120);});
$('#f-persona').addEventListener('change',e=>{UI.persona=e.target.value;saveUI();render();});
$('#f-act').addEventListener('change',e=>{UI.act=e.target.value;saveUI();render();});
$('#f-vista').addEventListener('change',e=>{UI.vista=e.target.value;saveUI();render();});
$('#f-orden').addEventListener('change',e=>{UI.orden=e.target.value;saveUI();render();});
function route(){
  let v=(location.hash||'').slice(1);
  if(!['backlog','pipeline','gantt','equipo','cargar'].includes(v))v='backlog';
  const changed=v!==VIEW;VIEW=v;
  if(changed){const ae=document.activeElement;if(ae&&ae.closest&&ae.closest('main'))ae.blur();}
  $$('.view').forEach(s=>s.hidden=s.id!=='v-'+(v==='pipeline'?'backlog':v));
  $$('[data-v]').forEach(a=>{if(a.dataset.v===v)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');});
  $('#toolbar').hidden=v==='cargar'||v==='equipo';
  closePop();
  if(changed&&v==='gantt')G.keepScroll=false;
  render();
  if(changed)window.scrollTo(0,0);
}
addEventListener('hashchange',route);
addEventListener('resize',()=>{if(VIEW==='gantt'&&(innerWidth<=760)!==(G.lw===150))render();});
function showAreaName(){
  $('#app-h').textContent='Encargos '+S.area;document.title='Encargos '+S.area;
  $('#app-h').title=S.areaNombre?S.areaNombre+' ('+S.area+')':'';
  const lp=$('#login-area');if(lp)lp.textContent=S.areaNombre||'';
}
function showBanner(txt,cls){const b=$('#b-mode');b.className='banner'+(cls?' '+cls:'');b.textContent=txt;b.hidden=false;}
let toastT;
function toast(msg){const t=$('#toast');t.textContent=msg;t.hidden=false;clearTimeout(toastT);toastT=setTimeout(()=>t.hidden=true,3600);}

/* ================= ingreso ================= */
function showLogin(msg){
  $('#login').hidden=false;$('#login-msg').textContent=msg||'';
  $('#login-h').textContent='Encargos '+(S.area||CFG.area||'');
  const n=lsGet('encargos-uadiie-nombre');if(n&&!$('#login-nombre').value)$('#login-nombre').value=n;
  setTimeout(()=>$('#login-clave').focus(),0);
}
function logout(msg){
  SES=null;try{sessionStorage.removeItem(KEY_SES);}catch(e){}
  S.tareas=new Map();S.personas=new Map();S.acts=new Map();S.ready=false;closeDrawer();render();
  $('#salir').hidden=true;showLogin(msg);
}
$('#login-f').addEventListener('submit',async e=>{
  e.preventDefault();
  const clave=$('#login-clave').value,nombre=$('#login-nombre').value.replace(/\s+/g,' ').trim();
  if(!clave||!nombre)return;
  const btn=$('#login-btn');btn.disabled=true;btn.textContent='Verificando…';$('#login-msg').textContent='';
  SES={clave,nombre};
  try{
    const j=await api('leer');
    try{sessionStorage.setItem(KEY_SES,JSON.stringify(SES));}catch(x){}
    lsSet('encargos-uadiie-nombre',nombre);
    $('#login-clave').value='';$('#login').hidden=true;$('#salir').hidden=false;
    applyData(j);
  }catch(err){
    SES=null;
    $('#login-msg').textContent=err.code==='clave'?'Clave incorrecta.':err.code==='bloqueado'?MSG.bloqueado:err.code==='red'?'No se pudo conectar con la hoja de datos. Revisa tu conexión.':'No se pudo ingresar ('+(err.code||'error')+').';
  }finally{btn.disabled=false;btn.textContent='Ingresar';}
});
$('#salir').addEventListener('click',()=>logout(''));

/* ================= demostración ================= */
function sampleData(){
  const d=n=>fromDN(TODAY+n);
  const P=(nombre,tipo,funcion,equipo)=>({id:nombre,nombre,tipo,funcion,equipo});
  const T=(id,titulo,responsables,i,f,estado,prioridad,avance,tipo,descripcion)=>({id,actividad:id.split('.')[0],titulo,origen:'Presidencia Ejecutiva',responsables,inicio:d(i),fin:tipo==='continua'?'':d(f),tipo:tipo||'',estado,prioridad,avance,descripcion:descripcion||'',ejemplo:true});
  return{acts:[['1','Ejemplo: Organización del área'],['2','Ejemplo: Base de datos de inversión'],['3','Ejemplo: Coordinación interinstitucional']],
  personas:[P('Especialista Uno','persona','Especialista','Ejemplo'),P('Especialista Dos','persona','Analista','Ejemplo'),P('Analista Tres','persona','Analista','Ejemplo'),P('Coordinación Cuatro','persona','Coordinación','Ejemplo'),P('DSI','unidad','',''),P('TI','unidad','',''),P('OPP','unidad','','')],
  tareas:[
    T('1.1','Ejemplo: Precisar las funciones del área',['Coordinación Cuatro (Líder)','DSI (Apoyo)'],-20,25,'curso','alta',40),
    T('1.2','Ejemplo: Proponer el perfil del personal requerido',['Coordinación Cuatro (Líder)','OPP (Apoyo)'],10,70,'pendiente','media',0),
    T('1.3','Ejemplo: Seguimiento mensual del plan de trabajo',['Coordinación Cuatro (Líder)'],-35,-29,'curso','media',10,'mensual'),
    T('2.1','Ejemplo: Definir la estructura de la base de datos',['Especialista Uno (Líder)','TI (Apoyo)'],-35,-3,'riesgo','alta',70,'','Ejemplo de tarea atrasada.'),
    T('2.2','Ejemplo: Cargar la información histórica',['Especialista Uno','Especialista Dos'],0,60,'pendiente','media',0),
    T('2.3','Ejemplo: Actualizar la base de datos',['Especialista Dos (Líder)'],-30,0,'pendiente','media',0,'continua','Ejemplo de tarea continua: no tiene fecha de fin.'),
    T('2.4','Ejemplo: Validar las fuentes de información',['Analista Tres'],-60,-25,'completada','baja',100),
    T('3.1','Ejemplo: Firmar convenios de intercambio de información',['DSI (Líder)','Analista Tres (Coordinación)'],-5,5,'curso','alta',60),
    T('3.2','Ejemplo: Reuniones de coordinación con entidades',['Analista Tres','Especialista Uno'],-10,0,'curso','baja',0,'continua'),
    T('3.3','Ejemplo: Informe de resultados del primer semestre',['Especialista Dos','Coordinación Cuatro'],120,150,'pausa','media',0)
  ],reg:['2.3|'+d(-1),'2.3|'+d(-2),'3.2|'+d(-1),'1.3|'+d(-35)]};
}
function loadDemo(){
  let L=lsGet(KEY_DEMO);
  if(!L){L=sampleData();lsSet(KEY_DEMO,L);}
  S.tareas=new Map((L.tareas||[]).filter(t=>t&&t.id).map(t=>[t.id,t]));
  S.personas=new Map((L.personas||[]).filter(p=>p&&p.id).map(p=>[p.id,p]));
  S.tareas.forEach(t=>{if(!t.roles){const s=splitResp(t.responsables);t.responsables=s.names;t.roles=s.roles;}});
  S.reg=new Map((L.reg||[]).map(k=>[k,{usuario:''}]));if(Array.isArray(L.etiquetas)&&L.etiquetas.length)S.etiquetas=L.etiquetas;
  S.acts=new Map(L.acts||[]);S.ready=true;
  setSync();scheduleRender();
}

/* ================= inicio ================= */
function init(){
  document.querySelectorAll('[data-logo]').forEach(el=>el.replaceWith($('#tpl-logo').content.firstElementChild.cloneNode(true)));
  showAreaName();
  syncToolbar();route();
  if(DEMO){
    showBanner('Versión de demostración con datos de ejemplo: los cambios se guardan solo en este navegador. Para usar datos reales, el administrador debe configurar la conexión con la hoja (config.js).','info');
    loadDemo();return;
  }
  try{SES=JSON.parse(sessionStorage.getItem(KEY_SES)||'null');}catch(e){SES=null;}
  setSync();
  if(!SES){showLogin();return;}
  $('#salir').hidden=false;
  load(true);
}
// sondeo cada 60 s mientras haya sesión
let pollStarted=false;
const startPoll=()=>{if(pollStarted||DEMO)return;pollStarted=true;setInterval(()=>{if(SES)load(false);},60000);document.addEventListener('visibilitychange',()=>{if(!document.hidden&&SES&&Date.now()-lastLoad>30000)load(false);});};
init();
if(!DEMO)startPoll();
})();
