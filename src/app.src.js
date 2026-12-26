import {initializeApp} from 'firebase/app';
import {getAuth,onAuthStateChanged,signInWithEmailAndPassword,createUserWithEmailAndPassword,sendPasswordResetEmail,signOut,GoogleAuthProvider,signInWithPopup} from 'firebase/auth';
import {initializeFirestore,persistentLocalCache,persistentMultipleTabManager,collection,doc,setDoc,updateDoc,deleteDoc,deleteField,FieldPath,onSnapshot} from 'firebase/firestore';
import {firebaseConfig} from './firebase-config.js';
import Sortable from 'sortablejs';
const fb=initializeApp(firebaseConfig);
const auth=getAuth(fb);
const fs=initializeFirestore(fb,{localCache:persistentLocalCache({tabManager:persistentMultipleTabManager()})});
let unsubs=[];

// categories: built-in defaults (can be renamed, reordered or hidden) + the ones you create
const TYPES={diario:'Cada día (se reinicia a medianoche)',fecha:'Con fecha límite',cita:'Cita con día, hora y lugar',periodo:'Durante un periodo (sin fecha fija)',libre:'Fecha opcional',horario:'Horario semanal (clases; no es una tarea)'};
const WD=['Lun','Mar','Mié','Jue','Vie','Sáb','Dom'];
const DEF_CATS={
 diario:{name:'Diario',type:'diario',desc:'Cosas que hago cada día. Se reinician a medianoche.',order:0},
 entrega:{name:'Entregas',type:'fecha',desc:'Cosas con fecha límite de entrega.',order:1},
 presencial:{name:'Presenciales',type:'cita',desc:'Clases, citas y reuniones.',order:2},
 continuo:{name:'En curso',type:'periodo',desc:'Cosas que quiero ir haciendo durante un tiempo.',order:3},
 pendiente:{name:'Pendientes',type:'libre',desc:'Tareas por hacer, con o sin fecha.',order:4},
 otro:{name:'Otros',type:'libre',desc:'Todo lo demás.',order:5},
 horario:{name:'Horario',type:'horario',desc:'Clases y horarios que se repiten cada semana.',order:6}};
const catAll=()=>{const o={};for(const[k,v] of Object.entries(DEF_CATS))o[k]={...v};for(const[k,v] of Object.entries(S.cats))o[k]={...(o[k]||{}),...v};return o};
const catList=()=>Object.entries(catAll()).filter(([,c])=>!c.deleted).map(([id,c])=>({id,...c})).sort((a,b)=>(a.order??99)-(b.order??99)||a.name.localeCompare(b.name));
const catOf=id=>{const c=catAll()[id];return c&&!c.deleted?c:{name:'Sin tipo',type:'libre',desc:''}};
const isRange=e=>catOf(e.zone).type==='periodo';
const isSched=e=>catOf(e.zone).type==='horario';
// daily events: `log` holds the completed days ({'2026-12-26':true}), `since` the first day, `end` the optional last day
const isDaily=e=>catOf(e.zone).type==='diario';
const sinceOf=e=>e.since||ymd(new Date(e.created||e.updated||Date.now()));
const didOn=(e,k)=>!!(e.log&&e.log[k]);
const dailyOn=(e,k)=>k>=sinceOf(e)&&(!e.end||k<=e.end);
const dailyOver=e=>!!e.end&&e.end<today();
const wdOf=k=>(pd(k).getDay()+6)%7+1; // 1=lunes … 7=domingo
// a class: weekly (days + optional validity) or a single day (repeat:false + date)
const schedOn=(e,key)=>e.repeat===false?e.date===key:(e.days||[]).includes(wdOf(key))&&(!e.date||key>=e.date)&&(!e.end||key<=e.end);
const t2m=t=>{if(!t)return null;const[h,m]=t.split(':').map(Number);return h*60+(m||0)};
const m2t=m=>{m=((m%1440)+1440)%1440;return pad(Math.floor(m/60))+':'+pad(m%60)};
const durTxt=m=>m<60?m+' min':Math.floor(m/60)+' h'+(m%60?' '+(m%60)+' min':'');
const COLORS=['#ec4a3c','#f08a24','#e8b10e','#3aa757','#1a9e9a','#2f7de1','#5b5bd6','#a347d1','#d6409f','#7a6a58'];
const LS='agenda.v1.';
const S={cals:{},evs:{},groups:{},cats:{},view:'mes',cur:new Date(),hidden:new Set(),sel:new Set(),panel:'calendario',ready:false};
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
const cal=id=>S.cals[id]||{name:'Sin calendario',color:'#888'};
const grpList=()=>Object.entries(S.groups).map(([id,g])=>({id,...g})).sort((a,b)=>a.name.localeCompare(b.name));
const calList=()=>Object.entries(S.cals).map(([id,c])=>({id,...c})).sort((a,b)=>a.name.localeCompare(b.name));
// for daily events `done` always means «done today» (or finished for good)
const evList=()=>Object.entries(S.evs).map(([id,e])=>({id,...e,...(isDaily(e)?{done:didOn(e,today())||dailyOver(e)}:{})}));
const today=()=>ymd(new Date());

(lsGet('hidden')||[]).forEach(x=>S.hidden.add(x));
(lsGet('sel')||[]).forEach(x=>S.sel.add(x));
S.view=lsGet('view')||'mes';
S.dens=lsGet('dens')||'normal';
S.sort=lsGet('sort')||'fecha';
S.group=lsGet('group')||'tipo';
S.selT=new Set(lsGet('selT')||[]);

// events that fall on a given day (daily ones only when asked for, so they don't fill the week, month and year)
function evOn(key,filter,daily){
 return evList().filter(e=>{
  if(filter&&S.hidden.has(e.cal))return false;
  if(isDaily(e))return !!daily&&dailyOn(e,key);
  if(isSched(e))return schedOn(e,key);
  if(isRange(e)){if(!e.date&&!e.end)return false;const a=e.date||e.end,b=e.end||e.date;return key>=a&&key<=b}
  return e.date===key;
 }).sort((a,b)=>isRange(a)-isRange(b)||(a.time||'99').localeCompare(b.time||'99')||a.title.localeCompare(b.title));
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
// mark as done / not done; daily events are marked for one day (today unless said otherwise)
function toggleDone(id,k=today()){
 const x=S.evs[id];if(!x)return;
 if(!isDaily(x)){put('evs',id,{...x,done:!x.done,updated:Date.now()});return}
 if(k>today())return;
 if(!dailyOn(x,k)){flash('Este evento diario ya terminó');return}
 const on=!didOn(x,k),log={...(x.log||{})},now=Date.now();if(on)log[k]=true;else delete log[k];
 S.evs[id]={...x,log,updated:now};render();
 // only this day is written, so a day marked from the widget or another device is never overwritten
 updateDoc(doc(fs,'users',uid,'evs',id),new FieldPath('log',k),on?true:deleteField(),'updated',now).catch(()=>flash('No se pudo guardar'));
}
function flash(t){const s=document.getElementById('sync');s.textContent=t;}

// ---- rendering
const app=document.getElementById('app');
function render(){
 document.querySelectorAll('#tabs button').forEach(b=>b.setAttribute('aria-current',b.dataset.v===S.panel));
 document.body.classList.toggle('ev-panel',S.panel==='eventos');
 if(!S.ready){app.innerHTML='<p class="empty">Cargando tu agenda…</p>';return}
 if(S.panel==='eventos')rEvents();else if(S.panel==='registro')rLog();else if(S.panel==='calendarios')rCals();else rCal();
}
const chk=on=>on?'<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3"><path d="M5 12l5 5 9-10"/></svg>':'';
const evChip=e=>{const c=cal(e.cal),rng=isRange(e);
 const det=S.dens==='detallado'?`<small>${[!rng&&e.time?e.time+(e.timeEnd?'–'+e.timeEnd:''):'',c.name,catOf(e.zone).name,e.place].filter(Boolean).map(esc).join(' · ')}</small>`:'';
 return `<button class="ev${e.done?' done':''}${rng?' range':''}" style="--c:${esc(c.color)}" data-ev="${esc(e.id)}" title="${esc(e.title)}">${e.time&&!rng&&S.dens!=='detallado'?esc(e.time)+' ':''}<span>${esc(e.title)}</span>${det}</button>`};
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
  const max={compacto:4,normal:3,detallado:99}[S.dens];
  for(let i=0;i<weeks*7;i++){const x=addD(start,i),k=ymd(x),es=evOn(k,true);
   h+=`<div class="cell${x.getMonth()!==d.getMonth()?' out':''}${k===today()?' today':''}" data-day="${k}" role="button" tabindex="0"><span class="n">${x.getDate()}</span>${es.slice(0,max).map(e=>evChip(e)).join('')}${es.length>max?`<span class="more">+${es.length-max} más</span>`:''}</div>`}
  body=`<div class="month">${h}</div>`;
 }else if(S.view==='año'){
  const y=d.getFullYear();title=String(y);
  body='<div class="year">'+[...Array(12)].map((_,m)=>{const first=new Date(y,m,1),off=(first.getDay()+6)%7,n=new Date(y,m+1,0).getDate();
   let g='<span class="yd">L</span><span class="yd">M</span><span class="yd">X</span><span class="yd">J</span><span class="yd">V</span><span class="yd">S</span><span class="yd">D</span>'+'<span></span>'.repeat(off);
   for(let i=1;i<=n;i++){const k=ymd(new Date(y,m,i)),es=evOn(k,true);
    g+=`<button class="yc${k===today()?' today':''}${es.length?' has':''}" data-day="${k}" title="${es.length?es.length+' eventos':''}" style="${es[0]?'--c:'+esc(cal(es[0].cal).color):''}"><span>${i}</span>${es.length?`<i>${es.slice(0,3).map(e=>`<b style="--c:${esc(cal(e.cal).color)}"></b>`).join('')}</i>`:''}</button>`}
   return `<section class="ym"><h3><button data-month="${m}">${cap(fmt(first,{month:'long'}))}</button></h3><div class="yg">${g}</div></section>`}).join('')+'</div>';
 }else if(S.view==='semana'){
  const s=monStart(d),e=addD(s,6);
  title=`${s.getDate()} ${fmt(s,{month:'short'})} – ${e.getDate()} ${fmt(e,{month:'short',year:'numeric'})}`;
  body='<div class="week">'+[...Array(7)].map((_,i)=>{const x=addD(s,i),k=ymd(x),es=evOn(k,true);
   return `<div class="wd${k===today()?' today':''}"><h3 data-day="${k}">${cap(fmt(x,{weekday:'long'}))}<b>${x.getDate()}</b></h3>${es.map(e=>evChip(e)).join('')||'<span class="more">Nada</span>'}</div>`}).join('')+'</div>';
 }else{
  const k=ymd(d),es=evOn(k,true,true);
  title=cap(fmt(d,{weekday:'long',day:'numeric',month:'long'}));
  body='<div class="day">'+(es.map(e=>itemRow(isDaily(e)?{...e,done:didOn(e,k)}:e,k)).join('')||'<div class="empty">Nada para este día.</div>')+'</div>';
 }
 app.innerHTML=`<div class="bar"><h1>${esc(title)}</h1><span class="spacer"></span>
  <div class="seg" role="group" aria-label="Vista">${['dia','semana','mes','año'].map(v=>`<button data-view="${v}" aria-pressed="${S.view===v}">${{dia:'Día',semana:'Semana',mes:'Mes','año':'Año'}[v]}</button>`).join('')}</div></div>
  <div class="bar"><button class="btn icon" data-nav="-1" aria-label="Anterior">‹</button><button class="btn" data-nav="0">Hoy</button><button class="btn icon" data-nav="1" aria-label="Siguiente">›</button><span class="spacer"></span><label class="sel"><span>Formato</span><select data-dens aria-label="Formato de los eventos">${['compacto','normal','detallado'].map(x=>`<option value="${x}"${S.dens===x?' selected':''}>${cap(x)}</option>`).join('')}</select></label><button class="btn pri" data-act="newev" data-date="${S.view==='dia'?ymd(d):''}">+ Evento</button></div>
  ${cs.length?`<div data-mode="vis">${chips('vis')}</div>`:''}
  ${cs.length?`<div class="dens-${S.dens}">${body}</div>`:noCals()}`;
}

function itemRow(e,k){const c=cal(e.cal);
 if(isSched(e))return `<div class="item sched" style="--c:${esc(c.color)}" data-ev="${esc(e.id)}"><span class="clk">🕑</span><div><div class="t">${esc(e.title)}</div><div class="m">${[catOf(e.zone).name,c.name,e.place].filter(Boolean).map(esc).join(' · ')}</div></div><span class="tm">${esc(e.time||'')}${e.timeEnd?'<br><span class="m">'+esc(e.timeEnd)+'</span>':''}</span></div>`;
 const meta=[catOf(e.zone).name,c.name,e.place,isRange(e)&&(e.date||e.end)?`${e.date?fmt(pd(e.date),{day:'numeric',month:'short'}):'…'} → ${e.end?fmt(pd(e.end),{day:'numeric',month:'short'}):'…'}`:''].filter(Boolean).map(esc).join(' · ');
 const dk=isDaily(e)?` data-dk="${k}"${k>today()?' disabled':''}`:'';
 return `<div class="item${e.done?' done':''}" style="--c:${esc(c.color)}" data-ev="${esc(e.id)}"><button class="chk${e.done?' on':''}" data-done="${esc(e.id)}"${dk} aria-label="Marcar hecho">${chk(e.done)}</button><div><div class="t">${esc(e.title)}</div><div class="m">${meta}</div>${S.dens==='detallado'&&e.notes?`<div class="m nt">${esc(e.notes)}</div>`:''}</div><span class="tm">${esc(e.time||'')}${e.timeEnd?'<br><span class="m">'+esc(e.timeEnd)+'</span>':''}</span></div>`}

const dailyTxt=e=>e.end?(dailyOver(e)?'terminó el ':'hasta el ')+fmt(pd(e.end),{day:'numeric',month:'short'}):'';
function listRow(e,manual){const c=cal(e.cal),t=catOf(e.zone).type;
 let when='';if(t==='diario')when=dailyTxt(e)||'cada día';else if(t==='periodo'){if(e.date||e.end)when=`${e.date?fmt(pd(e.date),{day:'numeric',month:'short'}):'…'} → ${e.end?fmt(pd(e.end),{day:'numeric',month:'short'}):'…'}`}
 else if(e.date){when=fmt(pd(e.date),{weekday:'short',day:'numeric',month:'short'})+(e.time?' · '+e.time:'');if(!e.done&&e.date<today()&&t!=='cita')when+=' · atrasado'}
 const meta=[c.name,when,e.place].filter(Boolean).map(esc).join(' · ');
 return `<div class="item${e.done?' done':''}" style="--c:${esc(c.color)}" data-ev="${esc(e.id)}"><button class="chk${e.done?' on':''}" data-done="${esc(e.id)}" aria-label="Marcar hecho">${chk(e.done)}</button><div><div class="t">${esc(e.title)}</div><div class="m">${meta}</div></div>${manual?'<span class="grip" aria-label="Arrastrar para ordenar"><svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg></span>':'<span></span>'}</div>`}

const SORTS={fecha:'Por fecha',calendario:'Por calendario',nombre:'Alfabético',reciente:'Últimos añadidos',manual:'Manual (arrastrando)'};
function sortEvs(l){
 const day=e=>(isDaily(e)?today():e.date)||'9999';
 const byDate=(a,b)=>day(a).localeCompare(day(b))||(a.time||'99').localeCompare(b.time||'99');
 const f={fecha:byDate,
  calendario:(a,b)=>cal(a.cal).name.localeCompare(cal(b.cal).name)||byDate(a,b),
  nombre:(a,b)=>a.title.localeCompare(b.title),
  reciente:(a,b)=>(b.created||b.updated||0)-(a.created||a.updated||0),
  manual:(a,b)=>(a.order??1e15)-(b.order??1e15)||byDate(a,b)}[S.sort]||byDate;
 return l.sort((a,b)=>(a.done-b.done)||f(a,b));
}
// how the whole list is split into sections
const GROUPS={fecha:'Por fecha',tipo:'Por tipo',calendario:'Por calendario',grupo:'Por grupo',nada:'Todo seguido'};
const groupBy=()=>S.group==='grupo'&&!grpList().length?'calendario':GROUPS[S.group]?S.group:'tipo';
// the day that matters for an event: periods already started count by their end
function keyDate(e){if(isDaily(e))return dailyOver(e)?e.end:today();if(!isRange(e))return e.date||'';return e.date&&e.date>today()?e.date:(e.end||'')}
const isLate=e=>{const k=keyDate(e);return !e.done&&!!k&&k<today()&&catOf(e.zone).type!=='cita'};
function dateSecs(l){
 const t=today(),tm=ymd(addD(new Date(),1)),sun=ymd(addD(monStart(new Date()),6)),sun2=ymd(addD(monStart(new Date()),13));
 const B=[['late','Atrasado'],['hoy','Hoy'],['tm','Mañana'],['wk','Esta semana'],['wk2','La semana que viene'],['mas','Más adelante'],['sin','Sin fecha'],['old','Ya pasados'],['done','Hechos']].map(([k,name])=>({k,name,l:[]}));
 const by=Object.fromEntries(B.map(b=>[b.k,b]));
 l.forEach(e=>{const k=keyDate(e);by[e.done?'done':!k?'sin':isLate(e)?'late':k<t?'old':k===t?'hoy':k===tm?'tm':k<=sun?'wk':k<=sun2?'wk2':'mas'].l.push(e)});
 B.forEach(b=>b.l.sort((a,c)=>keyDate(a).localeCompare(keyDate(c))||(a.time||'99').localeCompare(c.time||'99')||a.title.localeCompare(c.title)));
 by.hoy.add={date:t};by.tm.add={date:tm};
 return B;
}
function listSecs(es){
 const g=groupBy();
 if(g==='fecha')return dateSecs(es);
 if(g==='nada')return [{name:'',l:sortEvs(es)}];
 if(g==='tipo'){const cats=catList(),known=new Set(cats.map(c=>c.id));
  return [...cats.filter(c=>c.type!=='horario').map(c=>({name:c.name,add:{zone:c.id},l:sortEvs(es.filter(e=>e.zone===c.id))})),{name:'Sin tipo',l:sortEvs(es.filter(e=>!known.has(e.zone)))}];}
 const cs=calList();
 if(g==='calendario')return cs.map(c=>({name:c.name,color:c.color,add:{cal:c.id},l:sortEvs(es.filter(e=>e.cal===c.id))}));
 return [...grpList().map(x=>({name:x.name,l:sortEvs(es.filter(e=>cal(e.cal).group===x.id))})),{name:'Sin grupo',l:sortEvs(es.filter(e=>!S.groups[cal(e.cal).group]))}];
}
function whenTxt(e){
 if(isDaily(e)){const x=dailyTxt(e)||(groupBy()==='tipo'?'':'cada día');return x?`<span class="lw">${esc(x)}</span>`:''}
 const k=keyDate(e),t=today();if(!k)return '';
 const d=pd(k),far=Math.abs(d-new Date())>300*864e5,day=fmt(d,{day:'numeric',month:'short',...(far?{year:'2-digit'}:{})});
 if(isLate(e))return `<span class="lw now">${groupBy()==='tipo'?'atrasado · ':''}${esc(day)}</span>`;
 if(isRange(e))return `<span class="lw${k===t&&k===e.end?' now':''}">${k===e.end?'hasta':'desde'} ${k===t?'hoy':esc(day)}</span>`;
 if(k===t)return `<span class="lw now">hoy${e.time?' '+esc(e.time):''}</span>`;
 if(k===ymd(addD(new Date(),1)))return `<span class="lw">mañana${e.time?' '+esc(e.time):''}</span>`;
 return `<span class="lw">${k>t&&!far?esc(fmt(d,{weekday:'short'}))+' ':''}${esc(day)}</span>`;
}
const GRIP='<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>';
// one line per event, like the list widget
function lineRow(e,manual){const c=cal(e.cal),g=groupBy();
 return `<div class="ln${e.done?' done':''}" style="--c:${esc(c.color)}" data-ev="${esc(e.id)}"><button class="lc${e.done?' on':''}" data-done="${esc(e.id)}" aria-pressed="${!!e.done}" aria-label="Marcar «${esc(e.title)}» como hecho"><i>${e.done?'✓':''}</i></button><button class="lt" data-ev="${esc(e.id)}" title="${esc(e.title+' · '+c.name)}">${esc(e.title)}</button>${g==='tipo'?'':`<span class="lk">${esc(catOf(e.zone).name)}</span>`}${whenTxt(e)}${manual?`<span class="grip" aria-label="Arrastrar para ordenar">${GRIP}</span>`:''}</div>`}
// row height (and columns on wide screens) so that as many events as possible fit without scrolling
function fitList(){
 const el=app.querySelector('.lst');if(!el)return;
 const rows=el.querySelectorAll('.ln').length,heads=el.querySelectorAll('.lh').length,units=rows+heads*.95;if(!units)return;
 const bottom=matchMedia('(max-width:760px)').matches?document.getElementById('tabs').offsetHeight:16;
 const avail=innerHeight-(el.getBoundingClientRect().top+scrollY)-bottom-8;
 const cols=Math.max(1,Math.min(Math.floor((el.clientWidth+28)/348),Math.ceil(units*34/avail)));
 const rh=Math.max(28,Math.min(38,Math.floor(avail*cols/(units+(cols>1?cols:0)))));
 el.style.setProperty('--rh',rh+'px');el.style.setProperty('--fs',(14+(rh-28)*.2).toFixed(1)+'px');
 el.style.columnCount=cols;el.classList.toggle('one',cols===1);
}
addEventListener('resize',()=>{if(S.panel==='eventos')fitList()});
const selName=(set,all,get,many)=>!set.size?all:set.size===1?get([...set][0]):set.size+' '+many;
let sortables=[];
function rEvents(){
 sortables.forEach(x=>x.destroy());sortables=[];
 const cs=calList();
 if(!cs.length){app.innerHTML='<div class="bar"><h1>Eventos</h1></div>'+noCals();return}
 [...S.sel].forEach(id=>{if(!S.cals[id])S.sel.delete(id)});
 const sel=S.sel.size?S.sel:new Set(cs.map(c=>c.id));
 const showDone=lsGet('showDone')??false,g=groupBy(),manual=S.sort==='manual'&&g!=='fecha';
 const allCats=catList(),tids=new Set(allCats.filter(c=>c.type!=='horario').map(c=>c.id));
 if(allCats.length)[...S.selT].forEach(id=>{if(!tids.has(id))S.selT.delete(id)});
 const es=evList().filter(e=>sel.has(e.cal)&&!isSched(e)&&(showDone||!e.done)&&(!S.selT.size||S.selT.has(e.zone)));
 const secs=listSecs(es).filter(x=>x.l.length);
 const sched=evList().filter(e=>isSched(e)),schedCat=allCats.find(c=>c.type==='horario');
 const wk=monStart(S.schedWeek||new Date()),wkEnd=addD(wk,6);
 const pill=(act,label,on)=>`<button class="pill${on?' on':''}" data-act="${act}" aria-haspopup="dialog"><span>${esc(label)}</span><svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M2 3.5l3 3 3-3"/></svg></button>`;
 app.innerHTML=`<h1 class="sr">Eventos</h1><div class="fbar">${pill('fcal',selName(S.sel,'Calendarios',id=>cal(id).name,'calendarios'),S.sel.size)}${pill('ftype',selName(S.selT,'Tipos',id=>catOf(id).name,'tipos'),S.selT.size)}${pill('fview',GROUPS[g],false)}<button class="addb" data-act="newev" aria-label="Añadir evento" title="Añadir evento">+</button></div>
 ${es.length?`<div class="lst">${secs.map(z=>`<section>${z.name?`<header class="lh">${z.color?`<i style="--c:${esc(z.color)}"></i>`:''}<h2>${esc(z.name)} · ${z.l.length}</h2>${z.add?`<button data-act="newev"${Object.entries(z.add).map(([k,v])=>` data-${k}="${esc(v)}"`).join('')} aria-label="Añadir en ${esc(z.name)}" title="Añadir en ${esc(z.name)}">+</button>`:''}</header>`:''}<div class="zl2">${z.l.map(e=>lineRow(e,manual)).join('')}</div></section>`).join('')}</div>`
  :`<div class="empty">${S.sel.size||S.selT.size?'No hay eventos con estos filtros.<div class="acts" style="justify-content:center"><button class="btn" data-act="fclear">Quitar filtros</button></div>':'Nada pendiente. Añade un evento con el botón +.'}</div>`}
 ${schedCat?`<section class="schedsec"><div class="bar"><h2 class="gh">Horario semanal</h2><span class="spacer"></span><button class="btn pri" data-act="newev" data-zone="${esc(schedCat.id)}">+ Añadir clase</button></div>
 <div class="bar"><button class="btn icon" data-wk="-1" aria-label="Semana anterior">‹</button><button class="btn" data-wk="0">Esta semana</button><button class="btn icon" data-wk="1" aria-label="Semana siguiente">›</button><span class="wkl">${wk.getDate()} ${esc(fmt(wk,{month:'short'}))} – ${wkEnd.getDate()} ${esc(fmt(wkEnd,{month:'short'}))}</span></div>
 <p class="note">Tus clases de todos los calendarios. Salen en el calendario y en su widget (solo la semana actual), nunca como tareas.</p>
 <div class="sched">${WD.map((n,i)=>{const k=ymd(addD(wk,i)),l=sched.filter(e=>schedOn(e,k)).sort((a,b)=>(a.time||'').localeCompare(b.time||''));return `<div class="sd${k===today()?' today':''}"><h3>${n} <span>${addD(wk,i).getDate()}</span></h3>${l.map(e=>`<button class="sb" style="--c:${esc(cal(e.cal).color)}" data-ev="${esc(e.id)}"><b>${esc(e.time||'')}${e.timeEnd?'–'+esc(e.timeEnd):''}</b><span>${esc(e.title)}</span>${e.place?`<small>${esc(e.place)}</small>`:''}</button>`).join('')||'<span class="more">—</span>'}</div>`}).join('')}</div></section>`:''}`;
 fitList();
 if(manual)app.querySelectorAll('.zl2').forEach(el=>sortables.push(Sortable.create(el,{handle:'.grip',animation:150,ghostClass:'dragging',onEnd:()=>{
  [...el.children].forEach((n,i)=>{const id=n.dataset.ev,x=S.evs[id];if(x&&x.order!==i*1000){x.order=i*1000;setDoc(doc(fs,'users',uid,'evs',id),{...x}).catch(()=>flash('No se pudo guardar'))}});
 }})));
}

// ---- log of daily events: one small month per event, with the days done and missed
const dayState=(e,k)=>!dailyOn(e,k)||k>today()?'':didOn(e,k)?'ok':k===today()?'now':'no';
function streak(e){let k=dailyOver(e)?e.end:today(),n=0;if(k===today()&&!didOn(e,k))k=ymd(addD(pd(k),-1));
 while(dailyOn(e,k)&&didOn(e,k)){n++;k=ymd(addD(pd(k),-1))}return n}
function rLog(){
 const m=S.logCur||new Date(),y=m.getFullYear(),mo=m.getMonth(),first=new Date(y,mo,1),len=new Date(y,mo+1,0).getDate(),off=(first.getDay()+6)%7;
 const a=ymd(first),b=ymd(new Date(y,mo,len)),cat=catList().find(c=>c.type==='diario');
 const all=evList().filter(isDaily),l=all.filter(e=>sinceOf(e)<=b&&(!e.end||e.end>=a)).sort((x,z)=>dailyOver(x)-dailyOver(z)||x.title.localeCompare(z.title));
 const TXT={ok:'cumplido',no:'sin cumplir',now:'pendiente'};
 const card=e=>{let ok=0,no=0,g='';
  for(let i=1;i<=len;i++){const k=ymd(new Date(y,mo,i)),st=dayState(e,k);if(st==='ok')ok++;if(st==='no')no++;
   g+=st?`<button class="ld ${st}" data-done="${esc(e.id)}" data-dk="${k}" aria-pressed="${st==='ok'}" aria-label="${i} de ${esc(fmt(first,{month:'long'}))}: ${TXT[st]}"><span>${i}</span><b>${st==='ok'?'✓':st==='no'?'✕':''}</b></button>`:`<span class="ld"><span>${i}</span></span>`}
  const n=streak(e),c=cal(e.cal);
  return `<article class="lcard" style="--c:${esc(c.color)}"><h2><button data-ev="${esc(e.id)}">${esc(e.title)}</button></h2><div class="m">${esc([c.name,dailyTxt(e)||'sin fecha límite'].join(' · '))}</div>
  <div class="lstat">${ok+no?`<span><b>${ok}</b> de ${ok+no} ${ok+no===1?'día':'días'}</span>`:'<span>Aún sin días que contar</span>'}${n?`<span><b>${n}</b> ${n===1?'día seguido':'días seguidos'}</span>`:''}</div>
  <div class="lg">${WD.map(d=>`<span class="yd">${d[0]==='M'&&d!=='Mar'?'X':d[0]}</span>`).join('')}${'<span></span>'.repeat(off)}${g}</div></article>`};
 app.innerHTML=`<div class="bar"><h1>${esc(cap(fmt(first,{month:'long',year:'numeric'})))}</h1><span class="spacer"></span>${cat?`<button class="btn pri" data-act="newev" data-zone="${esc(cat.id)}">+ Diario</button>`:''}</div>
 <div class="bar"><button class="btn icon" data-lm="-1" aria-label="Mes anterior">‹</button><button class="btn" data-lm="0">Este mes</button><button class="btn icon" data-lm="1" aria-label="Mes siguiente">›</button></div>
 ${l.length?`<p class="note">✓ cumplido, ✕ sin cumplir. Toca un día para corregirlo.</p><div class="lcards">${l.map(card).join('')}</div>`:`<div class="empty">${all.length?'No había eventos diarios este mes.':'Aún no tienes eventos diarios. Cuando añadas uno, aquí verás qué días lo cumples.'}</div>`}`;
}

// ---- widget de lista: qué categorías y calendarios se muestran (se guarda en tu cuenta)
function wprefsDlg(){
 const ex=S.prefs||{},xc=new Set(ex.wExCats||[]),xl=new Set(ex.wExCals||[]);
 const cats=catList().filter(c=>c.type!=='horario');
 const box=(name,id,label,color,on)=>`<label class="ck"><input type="checkbox" name="${name}" value="${esc(id)}"${on?' checked':''}>${color?`<i style="--c:${esc(color)}"></i>`:''}<span>${esc(label)}</span></label>`;
 open(`<h2>Widget de lista</h2><p class="note">Marca lo que quieres ver en el widget de lista del iPhone. Los tipos y calendarios nuevos aparecen marcados. Los horarios nunca salen en la lista.</p><form id="wf">
 <h3 class="sh">Tipos</h3><div class="cks">${cats.map(c=>box('cat',c.id,c.name,'',!xc.has(c.id))).join('')}</div>
 <h3 class="sh">Calendarios</h3><div class="cks">${calList().map(c=>box('cal',c.id,c.name,c.color,!xl.has(c.id))).join('')}</div>
 <div class="acts"><button class="btn pri" type="submit">Guardar</button><button class="btn" type="button" id="wx">Cancelar</button></div></form>`);
 const f=dlg.querySelector('#wf');dlg.querySelector('#wx').onclick=close;
 f.onsubmit=e=>{e.preventDefault();const un=n=>[...f.querySelectorAll(`[name=${n}]`)].filter(x=>!x.checked).map(x=>x.value);
  S.prefs={...(S.prefs||{}),wExCats:un('cat'),wExCals:un('cal')};
  setDoc(doc(fs,'users',uid,'prefs','ui'),{wExCats:S.prefs.wExCats,wExCals:S.prefs.wExCals,updated:Date.now()},{merge:true}).then(()=>flash('Widget actualizado'),()=>flash('No se pudo guardar'));close()};
}

// ---- filter sheets: they apply on the spot, the list refreshes behind
function calSheet(){
 open(`<div class="dh2"><h2>Calendarios</h2><button class="btn pri" id="sok">Listo</button></div><p class="note">Elige uno o varios, o un grupo entero.</p><div class="sheet">${chips('sel')}</div>`);
 dlg.querySelector('#sok').onclick=close;
 dlg.querySelector('.sheet').onclick=e=>{const b=e.target.closest('button');if(b){chipClick('sel',b.dataset);calSheet()}};
}
function savePref(k,v){lsSet(k,v);if(uid)setDoc(doc(fs,'users',uid,'prefs','ui'),{[k]:v,updated:Date.now()},{merge:true}).catch(()=>{})}
function viewSheet(){
 const g=groupBy(),opt=(n,k,v,on)=>`<label class="opt"><input type="radio" name="${n}" value="${k}"${on?' checked':''}><span>${esc(v)}</span></label>`;
 open(`<div class="dh2"><h2>Cómo ver la lista</h2><button class="btn pri" id="sok">Listo</button></div><form id="vf">
 <div class="grp"><div class="gl">Separar</div><div class="opts">${Object.entries(GROUPS).filter(([k])=>k!=='grupo'||grpList().length).map(([k,v])=>opt('group',k,k==='grupo'?'Por grupo de calendarios':v,g===k)).join('')}</div></div>
 <div class="grp"><div class="gl">Ordenar</div>${g==='fecha'?'<p class="note">Al separar por fecha, los eventos van siempre por día y hora.</p>':`<div class="opts">${Object.entries(SORTS).map(([k,v])=>opt('sort',k,v,S.sort===k)).join('')}</div>${S.sort==='manual'?'<p class="note" style="margin-top:8px">Arrastra cada evento por el asa ⋮⋮ de la derecha.</p>':''}`}</div>
 <label class="ck"><input type="checkbox" name="sd"${lsGet('showDone')?' checked':''}><span>Mostrar también los hechos</span></label></form>
 <div class="acts"><button class="btn" id="wp">Elegir qué sale en el widget</button></div>`);
 dlg.querySelector('#sok').onclick=close;dlg.querySelector('#wp').onclick=wprefsDlg;
 dlg.querySelector('#vf').onchange=e=>{const t=e.target;
  if(t.name==='sd')lsSet('showDone',t.checked);else{S[t.name]=t.value;savePref(t.name,t.value)}
  render();if(t.name!=='sd')viewSheet()};
}
// ---- event types: filter, add, edit, reorder and delete, all in one place
let typeSort=null;
function catsDlg(){
 const cs=catList(),all=evList(),n=id=>all.filter(e=>e.zone===id&&!e.done).length;
 open(`<div class="dh2"><h2>Tipos de eventos</h2><button class="btn pri" id="sok">Listo</button></div>
 <div class="gl">Ver solo</div><div class="chips"><button class="chip all" data-t="" aria-pressed="${!S.selT.size}"><span class="dot"></span>Todos</button>${cs.filter(c=>c.type!=='horario').map(c=>`<button class="chip" style="--c:var(--ink)" data-t="${esc(c.id)}" aria-pressed="${S.selT.has(c.id)}"><span class="dot"></span>${esc(c.name)}</button>`).join('')}</div>
 <div class="dh2 tth"><div class="gl">Tus tipos</div><button class="btn" id="cnew">+ Añadir tipo</button></div>
 <div class="clist">${cs.map(c=>`<div class="crow" data-id="${esc(c.id)}"><span class="grip" aria-label="Arrastrar para ordenar">${GRIP}</span><div><b>${esc(c.name)}</b><div class="m">${esc(TYPES[c.type]||TYPES.libre)}${c.type==='horario'?'':' · '+n(c.id)+' por hacer'}</div></div><button class="btn" data-ec="${esc(c.id)}" aria-label="Editar ${esc(c.name)}">Editar</button><button class="btn icon ghost danger" data-dc="${esc(c.id)}" aria-label="Eliminar ${esc(c.name)}" title="Eliminar"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/></svg></button></div>`).join('')}</div>`);
 dlg.querySelector('#cnew').onclick=()=>catForm();dlg.querySelector('#sok').onclick=close;
 dlg.querySelectorAll('[data-t]').forEach(b=>b.onclick=()=>{const t=b.dataset.t;if(!t)S.selT.clear();else S.selT.has(t)?S.selT.delete(t):S.selT.add(t);lsSet('selT',[...S.selT]);render();catsDlg()});
 dlg.querySelectorAll('[data-ec]').forEach(b=>b.onclick=()=>catForm(b.dataset.ec));
 dlg.querySelectorAll('[data-dc]').forEach(b=>b.onclick=()=>delType(b.dataset.dc));
 if(typeSort)typeSort.destroy();
 const list=dlg.querySelector('.clist');
 typeSort=Sortable.create(list,{handle:'.grip',animation:150,ghostClass:'dragging',onEnd:()=>{const now=catAll();
  [...list.children].forEach((r,i)=>{const id=r.dataset.id;if(!now[id]||now[id].order===i+1)return;
   S.cats[id]={...now[id],order:i+1};setDoc(doc(fs,'users',uid,'cats',id),S.cats[id]).catch(()=>flash('No se pudo guardar'))});render()}});
}
// deleting a type never deletes its events: they move to another type (or stay as «Sin tipo»)
function delType(id){
 const c=catOf(id),mine=evList().filter(e=>e.zone===id),sch=c.type==='horario';
 const rest=catList().filter(x=>x.id!==id&&(x.type==='horario')===sch);
 if(!sch&&!rest.length){open(`<h2>No se puede eliminar «${esc(c.name)}»</h2><p class="note">Es el único tipo que te queda. Añade otro antes de eliminarlo.</p><div class="acts"><button class="btn pri" id="dx">Volver</button></div>`);dlg.querySelector('#dx').onclick=catsDlg;return}
 open(`<h2>¿Eliminar el tipo «${esc(c.name)}»?</h2>${mine.length?`<div class="f"><label for="mv">${mine.length===1?'Tiene 1 evento, que no se borra. Pasarlo a':`Tiene ${mine.length} eventos, que no se borran. Pasarlos a`}</label><select id="mv">${rest.map(x=>`<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}<option value="">Dejar sin tipo</option></select></div>`:'<p class="note">No tiene ningún evento.</p>'}
 <div class="acts"><button class="btn danger" id="dy">Eliminar</button><button class="btn" id="dx">Cancelar</button></div>`);
 dlg.querySelector('#dx').onclick=catsDlg;
 dlg.querySelector('#dy').onclick=()=>{const to=mine.length?dlg.querySelector('#mv').value:'';
  if(to){const toRange=catOf(to).type==='periodo';mine.forEach(({id:eid})=>{const e=S.evs[eid];put('evs',eid,{...e,zone:to,...(catOf(to).type==='diario'&&c.type!=='diario'?{since:today(),date:'',end:''}:{}),...(c.type==='diario'&&catOf(to).type!=='diario'?{end:''}:{}),...(c.type==='periodo'&&!toRange?{date:catOf(to).type==='diario'?'':e.end||e.date||'',end:''}:{}),updated:Date.now()})})}
  if(DEF_CATS[id])put('cats',id,{...(S.cats[id]||{}),deleted:true});else del('cats',id);
  catsDlg()};
}
function catForm(id){
 const c=id?catOf(id):{name:'',type:'libre',desc:''};
 open(`<h2>${id?'Editar tipo':'Nuevo tipo'}</h2><form id="kf">
 <div class="f"><label for="kn">Nombre</label><input id="kn" name="kname" required maxlength="40" value="${esc(c.name)}" placeholder="Ej.: Exámenes"></div>
 <div class="f"><label for="kt">Qué fecha lleva</label><select id="kt" name="ktype">${Object.entries(TYPES).map(([k,v])=>`<option value="${k}"${c.type===k?' selected':''}>${v}</option>`).join('')}</select></div>
 <div class="f"><label for="kd">Descripción</label><input id="kd" name="kdesc" maxlength="120" value="${esc(c.desc||'')}"></div>
 <div class="acts"><button class="btn pri" type="submit">Guardar</button><button class="btn" type="button" id="kx">Volver</button>${id?'<span class="spacer"></span><button class="btn ghost danger" type="button" id="kdel">Eliminar</button>':''}</div></form>`);
 const f=dlg.querySelector('#kf');dlg.querySelector('#kx').onclick=catsDlg;
 const d=dlg.querySelector('#kdel');if(d)d.onclick=()=>delType(id);
 f.onsubmit=e=>{e.preventDefault();const name=f.kname.value.trim();if(!name)return;
  const k=id||nid();
  if(f.ktype.value==='diario'&&id&&c.type!=='diario')evList().filter(x=>x.zone===id).forEach(x=>put('evs',x.id,{...S.evs[x.id],since:today(),date:'',end:''}));
  put('cats',k,{...(S.cats[k]||{}),name,type:f.ktype.value,desc:f.kdesc.value.trim(),order:id?(c.order??99):Math.max(0,...catList().map(x=>x.order??0))+1,updated:Date.now()});catsDlg()};
}

function rCals(){
 const cs=calList(),gs=grpList();
 const card=c=>{const n=evList().filter(e=>e.cal===c.id),p=n.filter(e=>!e.done).length;
  const dates=c.start||c.end?`${c.start?fmt(pd(c.start),{day:'numeric',month:'short',year:'numeric'}):'…'} → ${c.end?fmt(pd(c.end),{day:'numeric',month:'short',year:'numeric'}):'…'}`:'Sin fechas';
  return `<article class="cal" style="--c:${esc(c.color)}"><h2>${esc(c.name)}</h2><div class="m">${esc(dates)}</div><div class="m">${p} pendientes de ${n.length} eventos</div>${c.desc?`<div class="m">${esc(c.desc)}</div>`:''}<div class="acts"><button class="btn pri" data-newevcal="${esc(c.id)}">+ Evento</button><button class="btn" data-editcal="${esc(c.id)}">Editar</button><button class="btn ghost danger" data-delcal="${esc(c.id)}">Eliminar</button></div></article>`};
 const loose=cs.filter(c=>!c.group||!S.groups[c.group]);
 let h=`<div class="bar"><h1>Calendarios</h1><span class="spacer"></span><button class="btn" data-act="newgrp">+ Nuevo grupo</button><button class="btn pri" data-act="newcal">+ Nuevo calendario</button></div>`;
 if(!cs.length&&!gs.length){app.innerHTML=h+noCals();return}
 gs.forEach(g=>{const mine=cs.filter(c=>c.group===g.id);
  h+=`<section class="gsec"><div class="bar"><h2 class="gh">${esc(g.name)}</h2><span class="cnt">${mine.length}</span><span class="spacer"></span><button class="btn" data-newcalin="${esc(g.id)}">+ Calendario</button><button class="btn ghost" data-editgrp="${esc(g.id)}">Renombrar</button><button class="btn ghost danger" data-delgrp="${esc(g.id)}">Eliminar grupo</button></div>${mine.length?`<div class="cals">${mine.map(card).join('')}</div>`:'<p class="empty">Este grupo aún no tiene calendarios.</p>'}</section>`});
 if(loose.length)h+=`<section class="gsec">${gs.length?'<div class="bar"><h2 class="gh">Sin grupo</h2></div>':''}<div class="cals">${loose.map(card).join('')}</div></section>`;
 h+=`<section class="gsec"><div class="bar"><h2 class="gh">Copia de seguridad</h2></div><p class="note">Copia todos tus grupos, calendarios y eventos como texto, o pega una copia para recuperarlos aquí.</p><div class="acts"><button class="btn" data-act="export">Copiar mis datos</button><button class="btn" data-act="import">Importar datos</button></div></section>`;
 app.innerHTML=h;
}
const dump=()=>JSON.stringify({app:'agenda',v:1,groups:S.groups,cals:S.cals,evs:S.evs,cats:S.cats});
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
  for(const c of ['groups','cats','cals','evs'])for(const[id,v] of Object.entries(d[c]||{})){if(v&&typeof v==='object'){await put(c,String(id),v);n++;btn.textContent='Importando… '+n}}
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
 const c=id?S.cals[id]:{name:'',color:COLORS[Object.keys(S.cals).length%COLORS.length],start:'',end:'',desc:'',group:grp||''};
 const mine=id?sortEvs(evList().filter(e=>e.cal===id&&!e.done&&!isSched(e))):[];
 open(`<h2>${id?'Editar calendario':'Nuevo calendario'}</h2><form id="cf">
 <div class="f"><label for="cn1">Nombre</label><input id="cn1" name="name" required maxlength="60" value="${esc(c.name)}" placeholder="Ej.: Universidad"></div>
 <div class="f"><label for="cg">Grupo</label><select id="cg" name="group"><option value="">Sin grupo</option>${grpList().map(g=>`<option value="${esc(g.id)}"${g.id===c.group?' selected':''}>${esc(g.name)}</option>`).join('')}<option value="__new">Crear grupo nuevo…</option></select><input name="newgroup" maxlength="40" placeholder="Nombre del grupo nuevo, p. ej. Uni" hidden></div>
 <div class="f"><label>Color</label><div class="sw">${COLORS.map(x=>`<button type="button" style="--c:${x}" data-col="${x}" aria-label="Color ${x}" aria-pressed="${x===c.color}"></button>`).join('')}<input type="color" name="color" value="${esc(c.color)}" style="width:48px;padding:2px;min-height:36px" aria-label="Otro color"></div></div>
 <div class="row2"><div class="f"><label for="cs">Desde</label><input type="date" id="cs" name="start" value="${esc(c.start)}"></div><div class="f"><label for="ce">Hasta</label><input type="date" id="ce" name="end" value="${esc(c.end)}"></div></div>
 <div class="f"><label for="cd">Descripción</label><textarea id="cd" name="desc" rows="2">${esc(c.desc)}</textarea></div>
 <div class="acts"><button class="btn pri" type="submit">Guardar</button><button class="btn" type="button" id="cx">Cancelar</button></div></form>
 ${id?`<div class="calevs"><div class="bar"><h3>Eventos pendientes (${mine.length})</h3><span class="spacer"></span><button class="btn" id="caddev">+ Añadir evento</button></div>${mine.map(e=>listRow(e)).join('')||'<p class="note">Este calendario no tiene eventos pendientes.</p>'}</div>`:''}`);
 const f=dlg.querySelector('#cf');
 const ca=dlg.querySelector('#caddev');if(ca)ca.onclick=()=>evForm(null,{cal:id,back:id});
 dlg.querySelectorAll('.calevs [data-done]').forEach(b=>b.onclick=ev=>{ev.stopPropagation();if(S.evs[b.dataset.done]){toggleDone(b.dataset.done);calForm(id)}});
 dlg.querySelectorAll('.calevs [data-ev]').forEach(n=>n.onclick=()=>evForm(n.dataset.ev,{back:id}));
 dlg.querySelectorAll('[data-col]').forEach(b=>b.onclick=()=>{f.color.value=b.dataset.col;dlg.querySelectorAll('[data-col]').forEach(x=>x.setAttribute('aria-pressed',x===b))});
 f.color.oninput=()=>dlg.querySelectorAll('[data-col]').forEach(x=>x.setAttribute('aria-pressed',x.dataset.col===f.color.value));
 dlg.querySelector('#cx').onclick=close;
 f.group.onchange=()=>{f.newgroup.hidden=f.group.value!=='__new';if(!f.newgroup.hidden)f.newgroup.focus()};
 f.onsubmit=e=>{e.preventDefault();const name=f.name.value.trim();if(!name)return;
  let group=f.group.value;
  if(group==='__new'){const gn=f.newgroup.value.trim();if(!gn){f.newgroup.focus();return}group=nid();put('groups',group,{name:gn,updated:Date.now()})}
  put('cals',id||nid(),{...(id?S.cals[id]:{}),name,color:f.color.value,start:f.start.value,end:f.end.value,desc:f.desc.value.trim(),group,updated:Date.now()});close()};
}

// ---- event form
const DURS=[15,30,45,60,75,90,105,120,150,180,210,240,300,360,480];
function timePick(name,val,optional){
 const [h,m]=(val||'').split(':');const mins=[...Array(12)].map((_,i)=>pad(i*5));if(m&&!mins.includes(m))mins.push(m),mins.sort();
 return `<div class="tp" data-tp="${name}"><select data-h aria-label="Hora">${optional?`<option value="">--</option>`:''}${[...Array(24)].map((_,i)=>`<option value="${pad(i)}"${h===pad(i)?' selected':''}>${pad(i)}</option>`).join('')}</select><b>:</b><select data-m aria-label="Minutos">${mins.map(x=>`<option value="${x}"${(m||'00')===x?' selected':''}>${x}</option>`).join('')}</select>${optional?`<button type="button" class="btn ghost xs" data-clear>Sin hora</button>`:''}</div>`;
}
function readTime(f,name){const tp=f.querySelector(`[data-tp="${name}"]`);const h=tp.querySelector('[data-h]').value;return h?h+':'+tp.querySelector('[data-m]').value:''}
function evForm(id,preset={}){
 const cs=calList();if(!cs.length){calForm();return}
 const cats=catList();
 const firstSel=(preset.cal&&S.cals[preset.cal]?{id:preset.cal}:null)||calList().find(c=>S.sel.has(c.id))||cs[0];
 const defCat=preset.zone||(catAll().pendiente&&!catAll().pendiente.deleted?'pendiente':(cats[0]||{}).id||'');
 const e=id?{...S.evs[id]}:{title:'',cal:firstSel.id,zone:defCat,date:preset.date||'',time:'',timeEnd:'',end:'',place:'',notes:'',done:false,days:preset.date?[wdOf(preset.date)]:[],repeat:true};
 const dur0=e.time&&e.timeEnd?((t2m(e.timeEnd)-t2m(e.time))+1440)%1440||60:60;
 if(!DURS.includes(dur0))DURS.push(dur0),DURS.sort((a,b)=>a-b);
 const back=()=>preset.back&&S.cals[preset.back]?calForm(preset.back):close();
 const t0=catOf(e.zone).type;
 const opt=(x,on)=>`<option value="${esc(x.id)}"${on?' selected':''}>${esc(x.name)}</option>`;
 const inGrp=g=>cs.filter(c=>g?c.group===g:!S.groups[c.group]).map(c=>opt(c,c.id===e.cal)).join('');
 const calOpts=inGrp('')+grpList().map(g=>{const o=inGrp(g.id);return o&&`<optgroup label="${esc(g.name)}">${o}</optgroup>`}).join('');
 const quick=`<div class="qd"><button type="button" class="qchip" data-q="0">Hoy</button><button type="button" class="qchip" data-q="1">Mañana</button><button type="button" class="qchip" data-q="7">En una semana</button><button type="button" class="qchip" data-q="">Sin fecha</button></div>`;
 open(`<div class="dh2"><h2>${id?'Editar evento':'Nuevo evento'}</h2><button type="button" class="btn icon ghost" id="ex" aria-label="Cerrar">✕</button></div><form id="ef" novalidate>
 <input class="big" id="et" name="title" required maxlength="120" value="${esc(e.title)}" placeholder="¿Qué tienes que hacer?" autocomplete="off">
 <div class="row2"><div class="f"><label for="ec">Calendario</label><div class="csel"><i></i><select id="ec" name="cal">${calOpts}</select></div></div>
  <div class="f"><label for="ez">Tipo</label><select id="ez" name="zone">${cats.some(z=>z.id===e.zone)?'':'<option value="" selected>Elige un tipo…</option>'}${cats.map(z=>opt(z,z.id===e.zone)).join('')}</select></div></div>
 <div class="grp when"><div class="gl">Cuándo</div>
  <div data-z="diario"><div class="seg2"><label><input type="radio" name="lim" value="no"${t0==='diario'&&e.end?'':' checked'}><span>Sin fecha límite</span></label><label><input type="radio" name="lim" value="yes"${t0==='diario'&&e.end?' checked':''}><span>Hasta una fecha</span></label></div></div>
  <div class="f" data-z="diario-yes"><label for="dl">Último día</label><input type="date" id="dl" name="dlimit" value="${esc(t0==='diario'?e.end:'')}"></div>
  <p class="note endt" data-z="diario" id="dnote"></p>
  <div data-z="horario"><div class="seg2"><label><input type="radio" name="rep" value="week"${e.repeat!==false?' checked':''}><span>Cada semana</span></label><label><input type="radio" name="rep" value="once"${e.repeat===false?' checked':''}><span>Solo un día</span></label></div></div>
  <div class="f" data-z="horario-week"><label>Días de la semana</label><div class="wdays">${WD.map((n,i)=>`<label><input type="checkbox" name="wd" value="${i+1}"${(e.days||[]).includes(i+1)?' checked':''}><span>${n}</span></label>`).join('')}</div></div>
  <div class="f" data-z="fecha cita libre horario-once"><label for="ed" id="edl">Fecha</label>${quick}<input type="date" id="ed" name="date" value="${esc(e.repeat===false||t0!=='horario'?e.date:'')}"></div>
  <div class="row2" data-z="periodo"><div class="f"><label for="rs">Desde (opcional)</label><input type="date" id="rs" name="rstart" value="${esc(t0==='periodo'?e.date:'')}"></div><div class="f"><label for="re">Hasta (opcional)</label><input type="date" id="re" name="rend" value="${esc(t0==='periodo'?e.end:'')}"></div></div>
  <div class="row2"><div class="f full" data-z="fecha libre"><label>Hora (opcional)</label>${timePick('topt',e.time,true)}</div>
   <div class="f" data-z="cita horario"><label>Hora de inicio</label>${timePick('time',e.time||'09:00',false)}</div>
   <div class="f" data-z="cita horario"><label for="du">Duración</label><select id="du" name="dur">${DURS.map(d=>`<option value="${d}"${d===dur0?' selected':''}>${durTxt(d)}</option>`).join('')}</select></div></div>
  <p class="note endt" data-z="cita horario" id="endt"></p>
  <div class="f" data-z="cita horario"><label for="ep">Lugar (opcional)</label><input id="ep" name="place" value="${esc(e.place)}" placeholder="Ej.: Aula 3.2"></div>
  <details data-z="horario-week"${t0==='horario'&&(e.date||e.end)?' open':''}><summary>Válido solo entre unas fechas</summary><div class="row2"><div class="f"><label for="vs">Desde</label><input type="date" id="vs" name="vstart" value="${esc(t0==='horario'&&e.repeat!==false?e.date:'')}"></div><div class="f"><label for="ve">Hasta</label><input type="date" id="ve" name="vend" value="${esc(t0==='horario'&&e.repeat!==false?e.end:'')}"></div></div></details>
 </div>
 <div class="f"><label for="en">Notas</label><textarea id="en" name="notes" rows="2" placeholder="Opcional">${esc(e.notes)}</textarea></div>
 <p class="err" id="eerr" role="alert"></p>
 <div class="foot">${id?`<button class="btn ghost danger" type="button" id="edel">Eliminar</button>`:''}<span class="spacer"></span><button class="btn" type="button" id="ex2">Cancelar</button><button class="btn pri" type="submit">Guardar</button></div></form>`);
 const f=dlg.querySelector('#ef'),err=dlg.querySelector('#eerr');
 const val=n=>(f.querySelector(`[name="${n}"]:checked`)||{}).value;
 const sync=()=>{const t=f.zone.value?catOf(f.zone.value).type:'',rep=val('rep')||'week';const tok=new Set([t,t==='horario'?'horario-'+rep:t==='diario'?'diario-'+val('lim'):'']);
  dlg.querySelector('.when').hidden=!t;dlg.querySelector('.csel').style.setProperty('--c',cal(f.cal.value).color);
  dlg.querySelector('#dnote').textContent='Vuelve a salir cada día a las 12 de la noche'+(val('lim')==='yes'?', hasta el último día incluido.':', hasta que lo elimines.');
  dlg.querySelectorAll('[data-z]').forEach(x=>x.hidden=!x.dataset.z.split(' ').some(z=>tok.has(z)));
  dlg.querySelector('#edl').textContent={fecha:'Fecha límite',cita:'Día',libre:'Fecha (opcional)',horario:'Día'}[t]||'Fecha';
  dlg.querySelector('.qd [data-q=""]').hidden=t!=='libre';
  const st=t2m(readTime(f,'time')),d=+f.dur.value;dlg.querySelector('#endt').textContent=st==null?'':'Termina a las '+m2t(st+d);
  err.textContent=''};
 f.addEventListener('change',sync);sync();
 dlg.querySelectorAll('[data-q]').forEach(b=>b.onclick=()=>{f.date.value=b.dataset.q===''?'':ymd(addD(new Date(),+b.dataset.q));sync()});
 dlg.querySelectorAll('[data-clear]').forEach(b=>b.onclick=()=>{b.parentNode.querySelector('[data-h]').value='';sync()});
 dlg.querySelector('#ex').onclick=back;dlg.querySelector('#ex2').onclick=back;
 const d=dlg.querySelector('#edel');if(d)d.onclick=()=>confirmBox('¿Eliminar «'+e.title+'»?'+(t0==='diario'?' También se borra su registro de días. Para conservarlo, ponle una fecha límite.':''),'Eliminar',()=>{del('evs',id);if(preset.back)setTimeout(back,0)});
 const fail=(m,el)=>{err.textContent=m;if(el){el.focus&&el.focus();el.scrollIntoView({block:'center',behavior:'smooth'})}};
 f.onsubmit=ev=>{ev.preventDefault();const z=f.zone.value,t=catOf(z).type,title=f.title.value.trim(),calId=f.cal.value;
  if(!title)return fail('Ponle un título.',f.title);
  if(!z)return fail('Elige un tipo.',f.zone);
  const o={...(id?S.evs[id]:{created:Date.now()}),title,cal:calId,zone:z,notes:f.notes.value.trim(),done:!!e.done,updated:Date.now(),date:'',end:'',time:'',timeEnd:'',place:'',days:[],repeat:true};
  const st=readTime(f,'time'),dur=+f.dur.value;
  if(t==='fecha'||t==='libre'){o.date=f.date.value;o.time=readTime(f,'topt');if(t==='fecha'&&!o.date)return fail('Elige la fecha límite.',f.date)}
  else if(t==='diario'){o.done=false;o.since=id&&t0==='diario'?sinceOf(e):today();
   if(val('lim')==='yes'){o.end=f.dlimit.value;if(!o.end)return fail('Elige el último día o deja «Sin fecha límite».',f.dlimit);
    if(o.end<o.since)return fail('El último día no puede ser anterior al primero ('+fmt(pd(o.since),{day:'numeric',month:'long'})+').',f.dlimit)}}
  else if(t==='cita'){o.date=f.date.value;if(!o.date)return fail('Elige el día.',f.date);o.time=st;o.timeEnd=m2t(t2m(st)+dur);o.place=f.place.value.trim()}
  else if(t==='periodo'){o.date=f.rstart.value;o.end=f.rend.value;if(o.end&&o.date&&o.end<o.date)[o.date,o.end]=[o.end,o.date]}
  else if(t==='horario'){o.time=st;o.timeEnd=m2t(t2m(st)+dur);o.place=f.place.value.trim();o.done=false;
   if((val('rep')||'week')==='once'){o.repeat=false;o.date=f.date.value;if(!o.date)return fail('Elige el día de la clase.',f.date)}
   else{o.days=[...f.querySelectorAll('[name=wd]:checked')].map(x=>+x.value);if(!o.days.length)return fail('Elige al menos un día de la semana.',f.querySelector('.wdays'));o.date=f.vstart.value;o.end=f.vend.value;if(o.end&&o.date&&o.end<o.date)[o.date,o.end]=[o.end,o.date]}}
  put('evs',id||nid(),o);back();
  if(t==='horario'&&!preset.back)flash('Clase guardada en tu horario semanal')};
}

// ---- events
document.getElementById('tabs').addEventListener('click',e=>{const b=e.target.closest('button');if(b)location.hash=b.dataset.v});
app.addEventListener('click',e=>{
 const t=e.target.closest('button,[data-day],[data-ev]');if(!t)return;const ds=t.dataset;
 if(ds.done){toggleDone(ds.done,ds.dk);return}
 if(ds.lm!==undefined){const n=+ds.lm,b=S.logCur||new Date();S.logCur=n?new Date(b.getFullYear(),b.getMonth()+n,1):new Date();render();return}
 if(ds.ev){e.stopPropagation();evForm(ds.ev);return}
 if(ds.view){S.view=ds.view;lsSet('view',S.view);render();return}
 if(ds.month!==undefined){S.cur=new Date(S.cur.getFullYear(),+ds.month,1);S.view='mes';lsSet('view','mes');render();return}
 if(ds.nav!==undefined){const n=+ds.nav;if(!n)S.cur=new Date();else if(S.view==='año')S.cur=new Date(S.cur.getFullYear()+n,0,1);else if(S.view==='mes')S.cur=new Date(S.cur.getFullYear(),S.cur.getMonth()+n,1);else S.cur=addD(S.cur,n*(S.view==='semana'?7:1));render();return}
 if(ds.day){S.cur=pd(ds.day);S.view='dia';lsSet('view','dia');render();return}
 if(ds.chip||ds.gchip||'chipall' in ds){chipClick(t.closest('[data-mode]').dataset.mode,ds);return}
 if(ds.act==='newgrp'){grpForm();return}
 if(ds.editgrp){grpForm(ds.editgrp);return}
 if(ds.newcalin){calForm(null,ds.newcalin);return}
 if(ds.delgrp){const id=ds.delgrp,mine=calList().filter(c=>c.group===id);confirmBox(`¿Eliminar el grupo «${S.groups[id].name}»?${mine.length?' Sus calendarios no se borran, pasan a «Sin grupo».':''}`,'Eliminar grupo',()=>{mine.forEach(c=>{const{id:cid,...rest}=c;put('cals',cid,{...rest,group:'',updated:Date.now()})});del('groups',id)});return}
 if(ds.editcal){calForm(ds.editcal);return}
 if(ds.delcal){const id=ds.delcal,n=evList().filter(x=>x.cal===id);confirmBox(`¿Eliminar «${S.cals[id].name}»${n.length?` y sus ${n.length} eventos`:''}?`,'Eliminar',()=>{n.forEach(x=>del('evs',x.id));del('cals',id)});return}
 if(ds.act==='newcal'){calForm();return}
 if(ds.newevcal){evForm(null,{cal:ds.newevcal});return}
 if(ds.act==='ftype'){catsDlg();return}
 if(ds.act==='fcal'){calSheet();return}
 if(ds.act==='fview'){viewSheet();return}
 if(ds.act==='fclear'){S.sel.clear();S.selT.clear();lsSet('sel',[]);lsSet('selT',[]);render();return}
 if(ds.wk!==undefined){const n=+ds.wk;S.schedWeek=n?addD(monStart(S.schedWeek||new Date()),7*n):new Date();render();return}
 if(ds.act==='export'){exportData();return}
 if(ds.act==='import'){importData();return}
 if(ds.act==='newev'){evForm(null,{zone:ds.zone||(S.panel==='eventos'&&S.selT.size===1?[...S.selT][0]:''),date:ds.date,cal:ds.cal});return}
});
app.addEventListener('change',e=>{const t=e.target;
 if(t.matches('[data-dens]')){S.dens=t.value;lsSet('dens',S.dens);render()}});
app.addEventListener('keydown',e=>{if((e.key==='Enter'||e.key===' ')&&e.target.dataset&&e.target.dataset.day){e.preventDefault();e.target.click()}});
function route(){let h=location.hash.slice(1);
 const V={dia:'dia',semana:'semana',mes:'mes',ano:'año'};
 if(V[h]){S.view=V[h];S.cur=new Date();lsSet('view',S.view);h='calendario';history.replaceState(null,'','#calendario')}
 S.panel=['calendario','eventos','registro','calendarios'].includes(h)?h:'calendario';render();window.scrollTo(0,0)}
window.addEventListener('hashchange',route);route();
// at midnight the daily events come back: redraw when the day changes, also when the app wakes up
let dayNow=today();
function dayTick(){const t=today();if(t===dayNow)return;if(ymd(S.cur)===dayNow)S.cur=new Date();dayNow=t;render()}
setInterval(dayTick,15000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)dayTick()});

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
 unsubs.forEach(f=>f());unsubs=[];S.cals={};S.evs={};S.groups={};S.cats={};S.ready=false;
 if(!u){uid=null;login.hidden=false;document.body.classList.add('out');syncEl.textContent='';render();return}
 uid=u.uid;login.hidden=true;document.body.classList.remove('out');syncEl.textContent='Cargando…';render();
 const got={};
 for(const c of ['cals','evs','groups','cats'])unsubs.push(onSnapshot(collection(fs,'users',uid,c),{includeMetadataChanges:true},snap=>{
  const o={};snap.docs.forEach(x=>{o[x.id]=x.data()});S[c]=o;got[c]=true;
  if(got.cals&&got.evs&&got.groups&&got.cats){S.ready=true;syncEl.textContent=snap.metadata.fromCache?'Sin conexión':'Sincronizado'}
  render()},err=>{syncEl.textContent='Error de sincronización';console.error(err)}));
 unsubs.push(onSnapshot(doc(fs,'users',uid,'prefs','ui'),snap=>{const p=snap.exists()?snap.data():null;S.prefs=p||{};let ch=false;for(const k of ['sort','group'])if(p&&p[k]&&p[k]!==S[k]){S[k]=p[k];lsSet(k,S[k]);ch=true}if(ch)render()},()=>{}));
});
// look for a new version when opening the app and when coming back to it (never with a form open, because updating reloads)
if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js',{updateViaCache:'none'}).then(reg=>{
 document.addEventListener('visibilitychange',()=>{if(!document.hidden&&ov.hidden)reg.update().catch(()=>{})});
}).catch(()=>{});
