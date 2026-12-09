import {initializeApp} from 'firebase/app';
import {getAuth,onAuthStateChanged,signInWithEmailAndPassword,createUserWithEmailAndPassword,sendPasswordResetEmail,signOut,GoogleAuthProvider,signInWithPopup} from 'firebase/auth';
import {initializeFirestore,persistentLocalCache,persistentMultipleTabManager,collection,doc,setDoc,deleteDoc,onSnapshot} from 'firebase/firestore';
import {firebaseConfig} from './firebase-config.js';
const fb=initializeApp(firebaseConfig);
const auth=getAuth(fb);
const fs=initializeFirestore(fb,{localCache:persistentLocalCache({tabManager:persistentMultipleTabManager()})});
let unsubs=[];

const ZONES=[
 {k:'entrega',n:'Entregas',d:'Cosas con fecha límite de entrega.'},
 {k:'presencial',n:'Presenciales',d:'Clases, citas y reuniones con día, hora y lugar.'},
 {k:'continuo',n:'En curso',d:'Cosas que quiero ir haciendo durante un tiempo, sin fecha fija.'},
 {k:'pendiente',n:'Pendientes',d:'Tareas por hacer, con o sin fecha.'},
 {k:'otro',n:'Otros',d:'Todo lo demás.'}];
const ZN=Object.fromEntries(ZONES.map(z=>[z.k,z.n]));
const PRI={alta:'Prioridad alta',media:'Prioridad media',baja:'Prioridad baja'};
const PRIO={alta:0,media:1,baja:2};
const COLORS=['#ec4a3c','#f08a24','#e8b10e','#3aa757','#1a9e9a','#2f7de1','#5b5bd6','#a347d1','#d6409f','#7a6a58'];
const LS='agenda.v1.';
const S={cals:{},evs:{},groups:{},view:'mes',cur:new Date(),hidden:new Set(),sel:new Set(),panel:'calendario',ready:false};
let uid=null;

// ---- helpers
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pad=n=>String(n).padStart(2,'0');
const ymd=d=>d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
const pd=s=>{if(!s)return null;const[y,m,d]=s.split('-').map(Number);return new Date(y,m-1,d)};
const addD=(d,n)=>{const x=new Date(d);x.setDate(x.getDate()+n);return x};
const monStart=d=>addD(d,-((d.getDay()+6)%7));
const fmt=(d,o)=>d.toLocaleDateString('es-ES',o);
const cap=s=>s.charAt(0).toUpperCase()+s.slice(1);
const nid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,8);
const lsGet=k=>{try{return JSON.parse(localStorage.getItem(LS+k))}catch(e){return null}};
const lsSet=(k,v)=>{try{localStorage.setItem(LS+k,JSON.stringify(v))}catch(e){}};
const cal=id=>S.cals[id]||{name:'Sin calendario',color:'#888',priority:'media'};
const grpList=()=>Object.entries(S.groups).map(([id,g])=>({id,...g})).sort((a,b)=>a.name.localeCompare(b.name));
const calList=()=>Object.entries(S.cals).map(([id,c])=>({id,...c})).sort((a,b)=>(PRIO[a.priority]??1)-(PRIO[b.priority]??1)||a.name.localeCompare(b.name));
const evList=()=>Object.entries(S.evs).map(([id,e])=>({id,...e}));
const today=()=>ymd(new Date());

(lsGet('hidden')||[]).forEach(x=>S.hidden.add(x));
(lsGet('sel')||[]).forEach(x=>S.sel.add(x));
S.view=lsGet('view')||'mes';

// events that fall on a given day
function evOn(key,filter){
 return evList().filter(e=>{
  if(filter&&S.hidden.has(e.cal))return false;
  if(e.zone==='continuo'){if(!e.date&&!e.end)return false;const a=e.date||e.end,b=e.end||e.date;return key>=a&&key<=b}
  return e.date===key;
 }).sort((a,b)=>(a.zone==='continuo')-(b.zone==='continuo')||(a.time||'99').localeCompare(b.time||'99')||(PRIO[cal(a.cal).priority]??1)-(PRIO[cal(b.cal).priority]??1));
}

// ---- storage: shared db (synced) or this device only
const tbl=c=>S[c];
async function put(coll,id,data){
 const tgt=tbl(coll);tgt[id]=data;render();
 try{await setDoc(doc(fs,'users',uid,coll,id),data)}catch(e){flash('No se pudo guardar')}
}
async function del(coll,id){
 const tgt=tbl(coll);delete tgt[id];render();
 try{await deleteDoc(doc(fs,'users',uid,coll,id))}catch(e){flash('No se pudo borrar')}
}
function flash(t){const s=document.getElementById('sync');s.textContent=t;}

// ---- rendering
const app=document.getElementById('app');
function render(){
 document.querySelectorAll('#tabs button').forEach(b=>b.setAttribute('aria-current',b.dataset.v===S.panel));
 if(!S.ready){app.innerHTML='<p class="empty">Cargando tu agenda…</p>';return}
 if(S.panel==='eventos')rEvents();else if(S.panel==='calendarios')rCals();else rCal();
}
const chk=on=>on?'<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M5 12l5 5 9-10"/></svg>':'';
const evChip=(e,extra='')=>{const c=cal(e.cal);const rng=e.zone==='continuo';return `<button class="ev${e.done?' done':''}${rng?' range':''}" style="--c:${esc(c.color)}" data-ev="${esc(e.id)}" title="${esc(e.title)}">${e.time&&!rng?esc(e.time)+' ':''}${esc(e.title)}${extra}</button>`};
// grouped chips; mode 'vis' (calendar filter) or 'sel' (events selection)
function chips(mode){
 const cs=calList(),on=id=>mode==='vis'?!S.hidden.has(id):S.sel.has(id);
 const allOn=mode==='vis'?S.hidden.size===0:S.sel.size===0;
 const ch=c=>`<button class="chip" style="--c:${esc(c.color)}" data-chip="${esc(c.id)}" aria-pressed="${on(c.id)}"><span class="dot"></span>${esc(c.name)}</button>`;
 let h=`<div class="chips"><button class="chip all" data-chipall aria-pressed="${allOn}"><span class="dot"></span>Todos</button>`;
 const loose=cs.filter(c=>!c.group||!S.groups[c.group]);h+=loose.map(ch).join('')+'</div>';
 grpList().forEach(g=>{const mine=cs.filter(c=>c.group===g.id);if(!mine.length)return;
  h+=`<div class="chips grp"><button class="chip gchip" data-gchip="${esc(g.id)}" aria-pressed="${mine.every(c=>on(c.id))}"><span class="dot"></span>${esc(g.name)}</button>${mine.map(ch).join('')}</div>`});
 return h;
}
function chipClick(mode,ds){
 const set=mode==='vis'?S.hidden:S.sel,key=mode==='vis'?'hidden':'sel';
 if('chipall' in ds)set.clear();
 else if(ds.chip){set.has(ds.chip)?set.delete(ds.chip):set.add(ds.chip)}
 else if(ds.gchip){const ids=calList().filter(c=>c.group===ds.gchip).map(c=>c.id);
  if(mode==='vis'){const allVis=ids.every(i=>!set.has(i));ids.forEach(i=>allVis?set.add(i):set.delete(i))}
  else{const allSel=ids.every(i=>set.has(i));ids.forEach(i=>allSel?set.delete(i):set.add(i))}}
 lsSet(key,[...set]);render();
}
function noCals(){return `<div class="empty">Aún no tienes calendarios. Crea el primero (por ejemplo «Universidad», «Trabajo» o «Deporte»).<div class="acts" style="justify-content:center"><button class="btn pri" data-act="newcal">Crear calendario</button></div></div>`}

function rCal(){
 const cs=calList(),d=S.cur;let title,body;
 if(S.view==='mes'){
  title=cap(fmt(d,{month:'long',year:'numeric'}));
  const first=new Date(d.getFullYear(),d.getMonth(),1),start=monStart(first);
  const weeks=Math.ceil(((first.getDay()+6)%7+new Date(d.getFullYear(),d.getMonth()+1,0).getDate())/7);
  let h=['L','M','X','J','V','S','D'].map((x,i)=>`<div class="dh">${['Lun','Mar','Mié','Jue','Vie','Sáb','Dom'][i]}</div>`).join('');
  for(let i=0;i<weeks*7;i++){const x=addD(start,i),k=ymd(x),es=evOn(k,true),max=3;
   h+=`<div class="cell${x.getMonth()!==d.getMonth()?' out':''}${k===today()?' today':''}" data-day="${k}" role="button" tabindex="0"><span class="n">${x.getDate()}</span>${es.slice(0,max).map(e=>evChip(e)).join('')}${es.length>max?`<span class="more">+${es.length-max} más</span>`:''}</div>`}
  body=`<div class="month">${h}</div>`;
 }else if(S.view==='semana'){
  const s=monStart(d),e=addD(s,6);
  title=`${s.getDate()} ${fmt(s,{month:'short'})} – ${e.getDate()} ${fmt(e,{month:'short',year:'numeric'})}`;
  body='<div class="week">'+[...Array(7)].map((_,i)=>{const x=addD(s,i),k=ymd(x),es=evOn(k,true);
   return `<div class="wd${k===today()?' today':''}"><h3 data-day="${k}">${cap(fmt(x,{weekday:'long'}))}<b>${x.getDate()}</b></h3>${es.map(e=>evChip(e)).join('')||'<span class="more">Nada</span>'}</div>`}).join('')+'</div>';
 }else{
  const k=ymd(d),es=evOn(k,true);
  title=cap(fmt(d,{weekday:'long',day:'numeric',month:'long'}));
  body='<div class="day">'+(es.map(itemRow).join('')||'<div class="empty">Nada para este día.</div>')+'</div>';
 }
 app.innerHTML=`<div class="bar"><h1>${esc(title)}</h1><span class="spacer"></span>
  <div class="seg" role="group" aria-label="Vista">${['dia','semana','mes'].map(v=>`<button data-view="${v}" aria-pressed="${S.view===v}">${{dia:'Día',semana:'Semana',mes:'Mes'}[v]}</button>`).join('')}</div></div>
  <div class="bar"><button class="btn icon" data-nav="-1" aria-label="Anterior">‹</button><button class="btn" data-nav="0">Hoy</button><button class="btn icon" data-nav="1" aria-label="Siguiente">›</button><span class="spacer"></span><button class="btn pri" data-act="newev" data-date="${S.view==='dia'?ymd(d):''}">+ Evento</button></div>
  ${cs.length?`<div data-mode="vis">${chips('vis')}</div>`:''}
  ${cs.length?body:noCals()}`;
}

function itemRow(e){const c=cal(e.cal);
 const meta=[ZN[e.zone],c.name,e.place,e.zone==='continuo'&&(e.date||e.end)?`${e.date?fmt(pd(e.date),{day:'numeric',month:'short'}):'…'} → ${e.end?fmt(pd(e.end),{day:'numeric',month:'short'}):'…'}`:''].filter(Boolean).map(esc).join(' · ');
 return `<div class="item${e.done?' done':''}" style="--c:${esc(c.color)}" data-ev="${esc(e.id)}"><button class="chk${e.done?' on':''}" data-done="${esc(e.id)}" aria-label="Marcar hecho">${chk(e.done)}</button><div><div class="t">${esc(e.title)}</div><div class="m">${meta}</div></div><span class="tm">${esc(e.time||'')}${e.timeEnd?'<br><span class="m">'+esc(e.timeEnd)+'</span>':''}</span></div>`}

function listRow(e){const c=cal(e.cal);
 let when='';if(e.zone==='continuo'){if(e.date||e.end)when=`${e.date?fmt(pd(e.date),{day:'numeric',month:'short'}):'…'} → ${e.end?fmt(pd(e.end),{day:'numeric',month:'short'}):'…'}`}
 else if(e.date){when=fmt(pd(e.date),{weekday:'short',day:'numeric',month:'short'})+(e.time?' · '+e.time:'');if(!e.done&&e.date<today()&&e.zone!=='presencial')when+=' · atrasado'}
 const meta=[c.name,when,e.place].filter(Boolean).map(esc).join(' · ');
 return `<div class="item${e.done?' done':''}" style="--c:${esc(c.color)}" data-ev="${esc(e.id)}"><button class="chk${e.done?' on':''}" data-done="${esc(e.id)}" aria-label="Marcar hecho">${chk(e.done)}</button><div><div class="t">${esc(e.title)}</div><div class="m">${meta}</div></div><span></span></div>`}

function rEvents(){
 const cs=calList();
 if(!cs.length){app.innerHTML='<div class="bar"><h1>Eventos</h1></div>'+noCals();return}
 [...S.sel].forEach(id=>{if(!S.cals[id])S.sel.delete(id)});
 const sel=S.sel.size?S.sel:new Set(cs.map(c=>c.id));
 const showDone=lsGet('showDone')??false;
 const es=evList().filter(e=>sel.has(e.cal)&&(showDone||!e.done));
 const sorted=z=>es.filter(e=>(e.zone||'otro')===z).sort((a,b)=>(a.done-b.done)||(a.date||'9999').localeCompare(b.date||'9999')||(a.time||'99').localeCompare(b.time||'99')||(PRIO[cal(a.cal).priority]??1)-(PRIO[cal(b.cal).priority]??1));
 app.innerHTML=`<div class="bar"><h1>Eventos</h1><span class="spacer"></span><button class="btn" data-act="showdone">${showDone?'Ocultar hechos':'Ver hechos'}</button></div>
 <p class="note">Elige uno o varios calendarios, o un grupo entero. Los eventos nuevos se guardan en el primero que tengas seleccionado (puedes cambiarlo al crearlos).</p>
 <div data-mode="sel">${chips('sel')}</div>
 <div class="zones">${ZONES.map(z=>{const l=sorted(z.k);return `<section class="zone"><header><h2>${z.n}</h2><span class="cnt">${l.length}</span><span class="spacer"></span><button class="btn" data-act="newev" data-zone="${z.k}">+ Añadir</button></header><p class="d">${z.d}</p>${l.map(listRow).join('')||'<span class="more">Nada por aquí.</span>'}</section>`}).join('')}</div>`;
}

function rCals(){
 const cs=calList(),gs=grpList();
 const card=c=>{const n=evList().filter(e=>e.cal===c.id),p=n.filter(e=>!e.done).length;
  const dates=c.start||c.end?`${c.start?fmt(pd(c.start),{day:'numeric',month:'short',year:'numeric'}):'…'} → ${c.end?fmt(pd(c.end),{day:'numeric',month:'short',year:'numeric'}):'…'}`:'Sin fechas';
  return `<article class="cal" style="--c:${esc(c.color)}"><h2>${esc(c.name)}</h2><div><span class="badge">${PRI[c.priority]||PRI.media}</span></div><div class="m">${esc(dates)}</div><div class="m">${p} pendientes de ${n.length} eventos</div>${c.desc?`<div class="m">${esc(c.desc)}</div>`:''}<div class="acts"><button class="btn" data-editcal="${esc(c.id)}">Editar</button><button class="btn ghost danger" data-delcal="${esc(c.id)}">Eliminar</button></div></article>`};
 const loose=cs.filter(c=>!c.group||!S.groups[c.group]);
 let h=`<div class="bar"><h1>Calendarios</h1><span class="spacer"></span><button class="btn" data-act="newgrp">+ Nuevo grupo</button><button class="btn pri" data-act="newcal">+ Nuevo calendario</button></div>`;
 if(!cs.length&&!gs.length){app.innerHTML=h+noCals();return}
 gs.forEach(g=>{const mine=cs.filter(c=>c.group===g.id);
  h+=`<section class="gsec"><div class="bar"><h2 class="gh">${esc(g.name)}</h2><span class="cnt">${mine.length}</span><span class="spacer"></span><button class="btn" data-newcalin="${esc(g.id)}">+ Calendario</button><button class="btn ghost" data-editgrp="${esc(g.id)}">Renombrar</button><button class="btn ghost danger" data-delgrp="${esc(g.id)}">Eliminar grupo</button></div>${mine.length?`<div class="cals">${mine.map(card).join('')}</div>`:'<p class="empty">Este grupo aún no tiene calendarios.</p>'}</section>`});
 if(loose.length)h+=`<section class="gsec">${gs.length?'<div class="bar"><h2 class="gh">Sin grupo</h2></div>':''}<div class="cals">${loose.map(card).join('')}</div></section>`;
 h+=`<section class="gsec"><div class="bar"><h2 class="gh">Copia de seguridad</h2></div><p class="note">Copia todos tus grupos, calendarios y eventos como texto, o pega una copia para recuperarlos aquí.</p><div class="acts"><button class="btn" data-act="export">Copiar mis datos</button><button class="btn" data-act="import">Importar datos</button></div></section>`;
 app.innerHTML=h;
}
const dump=()=>JSON.stringify({app:'agenda',v:1,groups:S.groups,cals:S.cals,evs:S.evs});
async function exportData(){
 const txt=dump();
 try{await navigator.clipboard.writeText(txt);open(`<h2>Datos copiados</h2><p class="note">Ya están en el portapapeles. Pégalos en «Importar datos» de la otra versión de la app.</p><div class="acts"><button class="btn pri" id="ok">Vale</button></div>`);dlg.querySelector('#ok').onclick=close}
 catch(e){open(`<h2>Copia tus datos</h2><p class="note">Selecciona todo el texto y cópialo.</p><div class="f"><textarea rows="8" readonly id="dt"></textarea></div><div class="acts"><button class="btn" id="ok">Cerrar</button></div>`);const t=dlg.querySelector('#dt');t.value=txt;t.select();dlg.querySelector('#ok').onclick=close}
}
function importData(){
 open(`<h2>Importar datos</h2><p class="note">Pega aquí el texto de «Copiar mis datos» o elige un archivo de copia. Se añadirán a lo que ya tienes; lo que tenga el mismo identificador se sobrescribe.</p><form id="if"><div class="f"><textarea name="txt" rows="7" placeholder='{"app":"agenda", …}'></textarea></div><div class="f"><input type="file" name="file" accept=".json,application/json,text/plain"></div><p class="note" id="ie"></p><div class="acts"><button class="btn pri" type="submit">Importar</button><button class="btn" type="button" id="ix">Cancelar</button></div></form>`);
 const f=dlg.querySelector('#if');dlg.querySelector('#ix').onclick=close;
 f.file.onchange=async()=>{const x=f.file.files[0];if(x)f.txt.value=await x.text()};
 f.onsubmit=async e=>{e.preventDefault();let d;try{d=JSON.parse(f.txt.value)}catch(err){dlg.querySelector('#ie').textContent='Ese texto no es una copia válida.';return}
  if(!d||typeof d!=='object'||!(d.cals||d.evs||d.groups)){dlg.querySelector('#ie').textContent='Ese texto no es una copia válida.';return}
  const btn=f.querySelector('[type=submit]');btn.disabled=true;let n=0;
  for(const c of ['groups','cals','evs'])for(const[id,v] of Object.entries(d[c]||{})){if(v&&typeof v==='object'){await put(c,String(id),v);n++;btn.textContent='Importando… '+n}}
  close();flash(n+' elementos importados');}
}

function grpForm(id){
 const g=id?S.groups[id]:{name:''};
 open(`<h2>${id?'Renombrar grupo':'Nuevo grupo'}</h2><form id="gf"><div class="f"><label for="gn">Nombre del grupo</label><input id="gn" name="gname" required maxlength="40" value="${esc(g.name)}" placeholder="Ej.: Uni"></div>
 <p class="note">Después añade dentro un calendario por cada asignatura o tema, cada uno con su color.</p>
 <div class="acts"><button class="btn pri" type="submit">Guardar</button><button class="btn" type="button" id="gx">Cancelar</button></div></form>`);
 const f=dlg.querySelector('#gf');dlg.querySelector('#gx').onclick=close;
 f.onsubmit=e=>{e.preventDefault();const name=f.gname.value.trim();if(!name)return;put('groups',id||nid(),{name,updated:Date.now()});close()};
}

// ---- dialogs
const ov=document.getElementById('ov'),dlg=document.getElementById('dlg');
const close=()=>{ov.hidden=true;dlg.innerHTML=''};
ov.addEventListener('click',e=>{if(e.target===ov)close()});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!ov.hidden)close()});
function open(html){dlg.innerHTML=html;ov.hidden=false;const f=dlg.querySelector('input,select,textarea');if(f&&matchMedia('(hover:hover)').matches)f.focus()}
function confirmBox(msg,yes,fn){open(`<h2>${esc(msg)}</h2><div class="acts"><button class="btn danger" id="cy">${esc(yes)}</button><button class="btn" id="cn">Cancelar</button></div>`);
 dlg.querySelector('#cy').onclick=()=>{close();fn()};dlg.querySelector('#cn').onclick=close}

function calForm(id,grp){
 const c=id?S.cals[id]:{name:'',color:COLORS[Object.keys(S.cals).length%COLORS.length],priority:'media',start:'',end:'',desc:'',group:grp||''};
 open(`<h2>${id?'Editar calendario':'Nuevo calendario'}</h2><form id="cf">
 <div class="f"><label for="cn1">Nombre</label><input id="cn1" name="name" required maxlength="60" value="${esc(c.name)}" placeholder="Ej.: Universidad"></div>
 <div class="f"><label for="cg">Grupo</label><select id="cg" name="group"><option value="">Sin grupo</option>${grpList().map(g=>`<option value="${esc(g.id)}"${g.id===c.group?' selected':''}>${esc(g.name)}</option>`).join('')}<option value="__new">Crear grupo nuevo…</option></select><input name="newgroup" maxlength="40" placeholder="Nombre del grupo nuevo, p. ej. Uni" hidden></div>
 <div class="f"><label>Color</label><div class="sw">${COLORS.map(x=>`<button type="button" style="--c:${x}" data-col="${x}" aria-label="Color ${x}" aria-pressed="${x===c.color}"></button>`).join('')}<input type="color" name="color" value="${esc(c.color)}" style="width:48px;padding:2px;min-height:36px" aria-label="Otro color"></div></div>
 <div class="f"><label for="cp">Prioridad</label><select id="cp" name="priority">${Object.keys(PRI).map(k=>`<option value="${k}"${c.priority===k?' selected':''}>${PRI[k]}</option>`).join('')}</select></div>
 <div class="row2"><div class="f"><label for="cs">Desde</label><input type="date" id="cs" name="start" value="${esc(c.start)}"></div><div class="f"><label for="ce">Hasta</label><input type="date" id="ce" name="end" value="${esc(c.end)}"></div></div>
 <div class="f"><label for="cd">Descripción</label><textarea id="cd" name="desc" rows="2">${esc(c.desc)}</textarea></div>
 <div class="acts"><button class="btn pri" type="submit">Guardar</button><button class="btn" type="button" id="cx">Cancelar</button></div></form>`);
 const f=dlg.querySelector('#cf');
 dlg.querySelectorAll('[data-col]').forEach(b=>b.onclick=()=>{f.color.value=b.dataset.col;dlg.querySelectorAll('[data-col]').forEach(x=>x.setAttribute('aria-pressed',x===b))});
 f.color.oninput=()=>dlg.querySelectorAll('[data-col]').forEach(x=>x.setAttribute('aria-pressed',x.dataset.col===f.color.value));
 dlg.querySelector('#cx').onclick=close;
 f.group.onchange=()=>{f.newgroup.hidden=f.group.value!=='__new';if(!f.newgroup.hidden)f.newgroup.focus()};
 f.onsubmit=e=>{e.preventDefault();const name=f.name.value.trim();if(!name)return;
  let group=f.group.value;
  if(group==='__new'){const gn=f.newgroup.value.trim();if(!gn){f.newgroup.focus();return}group=nid();put('groups',group,{name:gn,updated:Date.now()})}
  put('cals',id||nid(),{name,color:f.color.value,priority:f.priority.value,start:f.start.value,end:f.end.value,desc:f.desc.value.trim(),group,updated:Date.now()});close()};
}

function evForm(id,preset={}){
 const cs=calList();if(!cs.length){calForm();return}
 const firstSel=calList().find(c=>S.sel.has(c.id))||cs[0];
 const e=id?{...S.evs[id]}:{title:'',cal:firstSel.id,zone:preset.zone||'pendiente',date:preset.date||'',time:'',timeEnd:'',end:'',place:'',notes:'',done:false};
 open(`<h2>${id?'Editar evento':'Nuevo evento'}</h2><form id="ef">
 <div class="f"><label for="et">Título</label><input id="et" name="title" required maxlength="120" value="${esc(e.title)}" placeholder="Ej.: Entregar práctica 2"></div>
 <div class="row2"><div class="f"><label for="ec">Calendario</label><select id="ec" name="cal">${cs.map(c=>`<option value="${esc(c.id)}"${c.id===e.cal?' selected':''}>${esc(c.name)}</option>`).join('')}</select></div>
 <div class="f"><label for="ez">Zona</label><select id="ez" name="zone">${ZONES.map(z=>`<option value="${z.k}"${z.k===e.zone?' selected':''}>${z.n}</option>`).join('')}</select></div></div>
 <div class="row2"><div class="f"><label for="ed" id="edl">Fecha</label><input type="date" id="ed" name="date" value="${esc(e.date)}"></div>
 <div class="f" data-z="continuo"><label for="ee">Hasta</label><input type="date" id="ee" name="end" value="${esc(e.end)}"></div>
 <div class="f" data-z="entrega presencial pendiente otro"><label for="eh" id="ehl">Hora</label><input type="time" id="eh" name="time" value="${esc(e.time)}"></div></div>
 <div class="row2" data-z="presencial"><div class="f"><label for="eh2">Hora de fin</label><input type="time" id="eh2" name="timeEnd" value="${esc(e.timeEnd)}"></div><div class="f"><label for="ep">Lugar</label><input id="ep" name="place" value="${esc(e.place)}"></div></div>
 <div class="f"><label for="en">Notas</label><textarea id="en" name="notes" rows="3">${esc(e.notes)}</textarea></div>
 <div class="acts"><button class="btn pri" type="submit">Guardar</button><button class="btn" type="button" id="ex">Cancelar</button>${id?`<span class="spacer"></span><button class="btn ghost danger" type="button" id="edel">Eliminar</button>`:''}</div></form>`);
 const f=dlg.querySelector('#ef');
 const sync=()=>{const z=f.zone.value;dlg.querySelectorAll('[data-z]').forEach(x=>x.hidden=!x.dataset.z.split(' ').includes(z));
  dlg.querySelector('#edl').textContent={entrega:'Fecha de entrega',presencial:'Día',continuo:'Desde (opcional)',pendiente:'Para cuándo (opcional)',otro:'Fecha (opcional)'}[z];
  dlg.querySelector('#ehl').textContent=z==='presencial'?'Hora de inicio':'Hora (opcional)';
  f.date.required=z==='entrega'||z==='presencial'};
 f.zone.onchange=sync;sync();
 dlg.querySelector('#ex').onclick=close;
 const d=dlg.querySelector('#edel');if(d)d.onclick=()=>confirmBox('¿Eliminar «'+e.title+'»?','Eliminar',()=>del('evs',id));
 f.onsubmit=ev=>{ev.preventDefault();const z=f.zone.value,title=f.title.value.trim();if(!title)return;
  const o={title,cal:f.cal.value,zone:z,date:f.date.value,time:z==='continuo'?'':f.time.value,timeEnd:z==='presencial'?f.timeEnd.value:'',end:z==='continuo'?f.end.value:'',place:z==='presencial'?f.place.value.trim():'',notes:f.notes.value.trim(),done:!!e.done,updated:Date.now()};
  if(o.end&&o.date&&o.end<o.date)[o.date,o.end]=[o.end,o.date];
  put('evs',id||nid(),o);close()};
}

// ---- events
document.getElementById('tabs').addEventListener('click',e=>{const b=e.target.closest('button');if(b)location.hash=b.dataset.v});
app.addEventListener('click',e=>{
 const t=e.target.closest('button,[data-day],[data-ev]');if(!t)return;const ds=t.dataset;
 if(ds.done){const x=S.evs[ds.done];if(x)put('evs',ds.done,{...x,done:!x.done,updated:Date.now()});return}
 if(ds.ev){e.stopPropagation();evForm(ds.ev);return}
 if(ds.view){S.view=ds.view;lsSet('view',S.view);render();return}
 if(ds.nav!==undefined){const n=+ds.nav;if(!n)S.cur=new Date();else if(S.view==='mes')S.cur=new Date(S.cur.getFullYear(),S.cur.getMonth()+n,1);else S.cur=addD(S.cur,n*(S.view==='semana'?7:1));render();return}
 if(ds.day){S.cur=pd(ds.day);S.view='dia';lsSet('view','dia');render();return}
 if(ds.chip||ds.gchip||'chipall' in ds){chipClick(t.closest('[data-mode]').dataset.mode,ds);return}
 if(ds.act==='newgrp'){grpForm();return}
 if(ds.editgrp){grpForm(ds.editgrp);return}
 if(ds.newcalin){calForm(null,ds.newcalin);return}
 if(ds.delgrp){const id=ds.delgrp,mine=calList().filter(c=>c.group===id);confirmBox(`¿Eliminar el grupo «${S.groups[id].name}»?${mine.length?' Sus calendarios no se borran, pasan a «Sin grupo».':''}`,'Eliminar grupo',()=>{mine.forEach(c=>{const{id:cid,...rest}=c;put('cals',cid,{...rest,group:'',updated:Date.now()})});del('groups',id)});return}
 if(ds.editcal){calForm(ds.editcal);return}
 if(ds.delcal){const id=ds.delcal,n=evList().filter(x=>x.cal===id);confirmBox(`¿Eliminar «${S.cals[id].name}»${n.length?` y sus ${n.length} eventos`:''}?`,'Eliminar',()=>{n.forEach(x=>del('evs',x.id));del('cals',id)});return}
 if(ds.act==='newcal'){calForm();return}
 if(ds.act==='export'){exportData();return}
 if(ds.act==='import'){importData();return}
 if(ds.act==='newev'){evForm(null,{zone:ds.zone,date:ds.date});return}
 if(ds.act==='showdone'){lsSet('showDone',!(lsGet('showDone')??false));render();return}
});
app.addEventListener('keydown',e=>{if((e.key==='Enter'||e.key===' ')&&e.target.dataset&&e.target.dataset.day){e.preventDefault();e.target.click()}});
function route(){const h=location.hash.slice(1);S.panel=['calendario','eventos','calendarios'].includes(h)?h:'calendario';render();window.scrollTo(0,0)}
window.addEventListener('hashchange',route);route();

// ---- auth + sync
const login=document.getElementById('login'),syncEl=document.getElementById('sync');
document.getElementById('logout').onclick=()=>confirmBox('¿Cerrar sesión en este dispositivo?','Cerrar sesión',()=>signOut(auth));
const lf=document.getElementById('lf'),lerr=document.getElementById('lerr');
const authMsg=e=>({'auth/invalid-credential':'Correo o contraseña incorrectos.','auth/invalid-email':'Ese correo no es válido.','auth/email-already-in-use':'Ya hay una cuenta con ese correo. Pulsa «Entrar».','auth/weak-password':'La contraseña debe tener al menos 6 caracteres.','auth/missing-password':'Escribe la contraseña.','auth/too-many-requests':'Demasiados intentos. Espera un poco.','auth/network-request-failed':'Sin conexión a internet.','auth/popup-closed-by-user':'Has cerrado la ventana de Google.','auth/operation-not-allowed':'Este método de acceso no está activado en Firebase.'}[e.code]||('No se pudo: '+(e.code||e.message)));
async function go(fn){lerr.textContent='';lf.querySelectorAll('button').forEach(b=>b.disabled=true);try{await fn()}catch(e){lerr.textContent=authMsg(e)}finally{lf.querySelectorAll('button').forEach(b=>b.disabled=false)}}
lf.onsubmit=e=>{e.preventDefault();go(()=>signInWithEmailAndPassword(auth,lf.em.value.trim(),lf.pw.value))};
document.getElementById('lnew').onclick=()=>go(()=>createUserWithEmailAndPassword(auth,lf.em.value.trim(),lf.pw.value));
document.getElementById('lreset').onclick=()=>{if(!lf.em.value.trim()){lerr.textContent='Escribe primero tu correo.';return}go(async()=>{await sendPasswordResetEmail(auth,lf.em.value.trim());lerr.textContent='Te he enviado un correo para cambiar la contraseña.'})};
document.getElementById('lgoogle').onclick=()=>go(()=>signInWithPopup(auth,new GoogleAuthProvider()));
onAuthStateChanged(auth,u=>{
 unsubs.forEach(f=>f());unsubs=[];S.cals={};S.evs={};S.groups={};S.ready=false;
 if(!u){uid=null;login.hidden=false;document.body.classList.add('out');syncEl.textContent='';render();return}
 uid=u.uid;login.hidden=true;document.body.classList.remove('out');syncEl.textContent='Cargando…';render();
 const got={};
 for(const c of ['cals','evs','groups'])unsubs.push(onSnapshot(collection(fs,'users',uid,c),{includeMetadataChanges:true},snap=>{
  const o={};snap.docs.forEach(x=>{o[x.id]=x.data()});S[c]=o;got[c]=true;
  if(got.cals&&got.evs&&got.groups){S.ready=true;syncEl.textContent=snap.metadata.fromCache?'Sin conexión':'Sincronizado'}
  render()},err=>{syncEl.textContent='Error de sincronización';console.error(err)}));
});
if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
