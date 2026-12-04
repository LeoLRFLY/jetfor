/* ==========================================================================
   JetFor · Mapa de Controle de Manutenção — lógica do app (Fase 2 dinâmica)
   ========================================================================== */
'use strict';

// ---------- estado ----------
let STATE = null;           // {aeronave, contadores, tarefas}
let DB = null;              // firestore (se conectado)
let AUTH = null;            // firebase auth (se ligado)
let DOCREF = null;
let ONLINE = false;
let SUPPRESS = false;       // evita loop de escrita durante snapshot
const LSKEY = 'jetfor_mapa_PTLJQ';

// ---------- unidades / rótulos ----------
const BASE_LABEL = {
  celula_horas:'Célula · h', celula_pousos:'Célula · pousos', celula_ciclos:'Célula · ciclos',
  motor1_tsn:'Motor 1 · TSN', motor1_tso:'Motor 1 · TSO', motor1_csn:'Motor 1 · CSN', motor1_cso:'Motor 1 · CSO',
  motor2_tsn:'Motor 2 · TSN', motor2_tso:'Motor 2 · TSO', motor2_csn:'Motor 2 · CSN', motor2_cso:'Motor 2 · CSO',
  helice1_tsn:'Hélice 1 · TSN', helice1_tso:'Hélice 1 · TSO', helice2_tsn:'Hélice 2 · TSN', helice2_tso:'Hélice 2 · TSO',
  // legados (mantidos p/ compatibilidade de exibição)
  motor1_horas:'Motor 1 · h', motor1_ciclos:'Motor 1 · ciclos', motor2_horas:'Motor 2 · h', motor2_ciclos:'Motor 2 · ciclos',
  helice1_horas:'Hélice 1 · h', helice2_horas:'Hélice 2 · h', helice_horas:'Hélice · h', calendario:'Calendário',
  apu_horas:'APU · h'
};
function baseUnit(base){
  if(!base||base==='calendario') return '';
  if(base.endsWith('_pousos')) return 'pou';
  if(base.endsWith('_ciclos')||base.endsWith('_csn')||base.endsWith('_cso')) return 'cic';
  return 'h';   // horas, TSN, TSO
}
const CAT_LABEL={celula:'Célula',motor:'Motor',helice:'Hélice',ica:'ICA'};
const TIPO_LABEL={horas:'Horas',ciclos:'Ciclos',pousos:'Pousos',calendario:'Calendário',oc:'OC',na:'N/A'};
// limiar de "próximo do vencimento" por unidade
const WARN = { h:50, pou:100, cic:100, dias:60 };

// ---------- helpers ----------
const $ = s => document.querySelector(s);
const num = v => (v===''||v==null||isNaN(parseFloat(v))) ? null : parseFloat(v);
function fmtN(v,dec=1){ if(v==null) return '—'; return v.toLocaleString('pt-BR',{minimumFractionDigits:0,maximumFractionDigits:dec}); }
function todayISO(){ const d=new Date(); return d.toISOString().slice(0,10); }
function addMonths(iso,m){ if(!iso||m==null) return null; const d=new Date(iso+'T00:00:00'); d.setMonth(d.getMonth()+parseInt(m)); return d; }
function daysBetween(fromISO,toDate){ if(!toDate) return null; const a=new Date(fromISO+'T00:00:00'); return Math.round((toDate-a)/86400000); }
function fmtDate(d){ if(!d) return '—'; return d.toLocaleDateString('pt-BR'); }
function toast(msg){ const t=$('#toast'); t.textContent=msg; t.classList.add('show'); clearTimeout(t._h); t._h=setTimeout(()=>t.classList.remove('show'),2200); }

// ---------- CÁLCULO (replica as fórmulas do Excel) ----------
function compute(task){ return computeWith(task, STATE.contadores, STATE.hoje||todayISO()); }
// TSO/CSO "NEW": motor/hélice que ainda não fez o 1º overhaul → o tempo desde overhaul é o tempo desde novo.
// Ex.: TBO 3.600 FH, TSN 3.000, TSO NEW → saldo 600 FH. Depois do overhaul, digita o TSO real e ele passa a valer.
function isNew(v){ return typeof v==='string' && v.trim().toUpperCase()==='NEW'; }
function newFallback(base){ const m=/^(motor|helice)(\d+)_(tso|cso)$/.exec(base||''); return m ? m[1]+m[2]+'_'+(m[3]==='tso'?'tsn':'csn') : null; }
function ctrVal(CT, base){
  CT=CT||{}; const v=CT[base];
  if(isNew(v)){ const fb=newFallback(base); return fb ? num(CT[fb]) : null; }
  return (v==null||v==='') ? null : num(v);
}
function computeWith(task, CT, hoje){
  CT = CT||{}; hoje = hoje||todayISO();
  const r = { num:null, cal:null, status:'ok' };
  // parte numérica (horas/pousos/ciclos)
  if(task.base && task.base!=='calendario'){
    const counter = ctrVal(CT, task.base);   // resolve TSO/CSO NEW → TSN/CSN
    let venc = null;
    if(task.intervalo!=null && task.exec!=null) venc = task.exec + task.intervalo;   // VENC = EXEC + INTERVALO
    else if(task.vencFixo!=null) venc = task.vencFixo;                                // limite fixo (LLP)
    const unit = baseUnit(task.base) || 'h';
    const disp = (venc!=null && counter!=null) ? +(venc - counter).toFixed(1) : null; // DISP = VENC − contador
    r.num = { venc, disp, unit };
  }
  // parte calendário (co-limite ou tarefa só-calendário)
  // v77: data alvo (cal.alvo) — vale o que chegar primeiro: últ. exec. + meses ou a data alvo
  if(task.cal && (task.cal.exec || task.cal.alvo)){
    let vd = task.cal.exec ? addMonths(task.cal.exec, task.cal.meses) : null, alvo=false;
    if(task.cal.alvo){ const a=new Date(task.cal.alvo+'T00:00:00'); if(!isNaN(a) && (!vd || a<vd)){ vd=a; alvo=true; } }
    const dd = daysBetween(hoje, vd);
    r.cal = { venc:vd, disp:dd, alvo:alvo };
  }
  // status = pior caso entre numérico e calendário
  const cands=[];
  if(r.num && r.num.disp!=null) cands.push({disp:r.num.disp, warn:WARN[r.num.unit]||50});
  if(r.cal && r.cal.disp!=null) cands.push({disp:r.cal.disp, warn:WARN.dias});
  let st='ok';
  for(const c of cands){
    if(c.disp<0){ st='od'; break; }
    if(c.disp<=c.warn) st='wn';
  }
  r.status=st;
  return r;
}

// ---------- PERSISTÊNCIA (multi-aeronave) ----------
// STATE.acmaps = { 'PT-LJQ':{aeronave,contadores,tarefas,da}, ... }
// STATE.contadores/tarefas apontam para a aeronave ativa (STATE.currentAC).
function cur(){ return STATE.acmaps[STATE.currentAC]; }
function saveLocal(){ try{ localStorage.setItem('jetfor_mapa_v2', JSON.stringify({acmaps:STATE.acmaps,frota:STATE.frota,hoje:STATE.hoje,currentAC:STATE.currentAC,osProx:STATE.osProx,docsGeral:STATE.docsGeral,docCatsGeral:STATE.docCatsGeral,oficinas:STATE.oficinas,confiab:STATE.confiab,confiabCfg:STATE.confiabCfg,rsiEnvios:STATE.rsiEnvios})); }catch(e){} }
function loadLocal(){ try{ const s=localStorage.getItem('jetfor_mapa_v2'); return s?JSON.parse(s):null; }catch(e){ return null; } }
function acDoc(ac){ return DB.collection(window.FIRESTORE_COLECAO||'mapas').doc(ac); }

// Registro de auditoria: grava o que o usuário faz (coleção 'logs').
function logAction(acao, detalhe){
  try{
    if(!DB || !ONLINE || !window.CURRENT_USER) return;
    DB.collection('logs').add({
      ts:new Date().toISOString(),
      uid:window.CURRENT_USER.uid, nome:window.CURRENT_USER.nome||'', email:window.CURRENT_USER.email||'',
      papel:window.CURRENT_USER.papel||'', acao:String(acao||''), detalhe:String(detalhe||''),
      ac:(STATE&&STATE.currentAC)||''
    }).catch(()=>{});
  }catch(e){}
}

async function saveAll(){
  // v71: sem nenhuma permissão de alteração, não grava nada (nem no aparelho)
  if(typeof podeAlgumaAlteracao==='function' && window.AUTH_ENABLED && !podeAlgumaAlteracao()){ toast('🔒 Seu acesso é só de leitura. Nada foi salvo.'); return; }
  saveLocal();
  if(ONLINE && DB){
    try{
      SUPPRESS=true;
      const m=cur(), ac=STATE.currentAC, now=new Date().toISOString();
      const P=(typeof pode==='function')?{
        mapa:podeAlterar('mapa',ac), docs:podeAlterar('docsac',ac), geral:podeAlterar('geral'),
        mapaG:podeAlterar('mapa'), frota:podeAlterar('frota'), of:podeAlterar('oficinas')
      }:{mapa:true,docs:true,geral:true,mapaG:true,frota:true,of:true};
      // documento da aeronave
      const fMapa={aeronave:m.aeronave,contadores:m.contadores,tarefas:m.tarefas,da:m.da,osHistorico:(m.osHistorico||[]),grupos:(m.grupos||[]),baixas:(m.baixas||[]),horasHist:(m.horasHist||[])};
      const fDocs={docs:(m.docs||[]),docCatsExtra:(m.docCatsExtra||[])};
      if(P.mapa && P.docs) await acDoc(ac).set(Object.assign({},fMapa,fDocs,{updatedAt:now}));
      else if(P.mapa) await acDoc(ac).update(Object.assign({},fMapa,{updatedAt:now}));
      else if(P.docs) await acDoc(ac).update(Object.assign({},fDocs,{updatedAt:now}));
      // merge:true → regrava só estes campos; NÃO apaga confiab, confiabCfg e rsiEnvios gravados por outras telas
      const g={};
      if(P.frota) g.frota=STATE.frota;
      if(P.mapaG){ g.hoje=STATE.hoje; g.osProx=(STATE.osProx||{}); }
      if(P.geral){ g.docsGeral=(STATE.docsGeral||[]); g.docCatsGeral=(STATE.docCatsGeral||[]); }
      if(Object.keys(g).length){ g.updatedAt=now; await acDoc('_geral').set(g,{merge:true}); }
      if(P.of) await acDoc('_oficinas').set({oficinas:(STATE.oficinas||[]),updatedAt:now});
      SUPPRESS=false;
      toast('✔ Salvo no Firebase (nuvem)');
    }catch(e){ SUPPRESS=false; toast('⚠ Erro ao salvar na nuvem — salvo local'); console.error(e); }
  } else {
    toast('✔ Salvo neste navegador');
  }
}

// ---------- FIREBASE ----------
let SNAP_UNSUB=null;
function initFirebase(){
  const cfg = window.FIREBASE_CONFIG || {};
  if(!cfg.apiKey || !cfg.projectId){ setBadge(false); return; }
  try{
    firebase.initializeApp(cfg);
    DB = firebase.firestore();
    ONLINE = true; setBadge(true);
    initStorage();
    // Autenticação: se ligada, os dados só carregam após o login (ver auth.js)
    if(window.AUTH_ENABLED && firebase.auth && typeof authInit==='function'){
      AUTH = firebase.auth();
      authInit();
    } else {
      loadCloudData();
    }
  }catch(e){ console.error(e); ONLINE=false; setBadge(false); }
}
let _cloudLoaded=false;
function loadCloudData(){
  if(_cloudLoaded || !DB) return; _cloudLoaded=true;
  // dados gerais (frota/hoje)
  acDoc('_geral').get().then(snap=>{
    if(!snap.exists){ if(typeof podeAlterar==='function' && !podeAlterar('mapa')) return; acDoc('_geral').set({frota:STATE.frota,hoje:STATE.hoje,osProx:(STATE.osProx||{}),docsGeral:(STATE.docsGeral||[]),updatedAt:new Date().toISOString()}); }
    else { const d=snap.data()||{}; if(d.osProx) STATE.osProx=d.osProx; if(d.docsGeral) STATE.docsGeral=d.docsGeral; if(d.docCatsGeral) STATE.docCatsGeral=d.docCatsGeral; if(Array.isArray(d.confiab)) STATE.confiab=d.confiab; if(d.confiabCfg) STATE.confiabCfg=d.confiabCfg; if(d.rsiEnvios){ STATE.rsiEnvios=d.rsiEnvios; if($('#view-inicio').dataset.done) drawFleet(); } if(d.frota){ STATE.frota=d.frota; if($('#view-inicio').dataset.done) drawFleet(); if(typeof carregarMapasExtras==='function') carregarMapasExtras(); } if($('#view-geral') && $('#view-geral').style.display!=='none') renderDocsGeral(); const cv=$('#view-confiab'); if(cv && cv.style.display!=='none') renderConfiabList(); }
  }).catch(()=>{});
  acDoc('_oficinas').get().then(snap=>{
    if(snap.exists){ const d=snap.data()||{}; if(d.oficinas){ STATE.oficinas=d.oficinas; if($('#view-oficinas').style.display!=='none') renderOficinas(); } }
  }).catch(()=>{});
  seedAllAC();
  subscribeAC(STATE.currentAC);
}
// grava no Firestore o doc completo de CADA aeronave que ainda não existe na nuvem
function seedAllAC(){
  if(!ONLINE||!DB) return;
  Object.keys(STATE.acmaps||{}).forEach(ac=>{
    if(typeof acVisivel==='function' && !acVisivel(ac)) return;
    acDoc(ac).get().then(snap=>{
      if(!snap.exists){
        if(typeof podeAlterar==='function' && !podeAlterar('mapa',ac)) return;
        const m=STATE.acmaps[ac];
        acDoc(ac).set({aeronave:m.aeronave,contadores:m.contadores,tarefas:m.tarefas,da:m.da,osHistorico:(m.osHistorico||[]),updatedAt:new Date().toISOString()})
          .catch(e=>console.error('seed '+ac,e));
      } else if(ac!==STATE.currentAC){
        // carrega os dados reais (contadores + baixas) das OUTRAS aeronaves p/ o status do card ficar correto
        const d=snap.data()||{}; const m=STATE.acmaps[ac]; if(!m) return;
        if(d.contadores) m.contadores=d.contadores;
        if(d.tarefas) m.tarefas=d.tarefas;
        if(d.da) m.da=d.da;
        if(d.horasHist) m.horasHist=d.horasHist;
        applyMiccaReplace(m,ac); fixMiccaAlvo(m,ac); migrateEngineCounters(m); applyFullRebuild(m,ac); reclassIca(m); applyTaskPatch(m,ac); reclassGroups(m,ac); restoreEmptyDA(m,ac);
        persistMicca(ac); persistDA(ac);
        if($('#view-inicio').dataset.done) drawFleet();
      }
    }).catch(e=>console.error('seed get '+ac,e));
  });
}
function subscribeAC(ac){
  if(!ONLINE||!DB) return;
  if(SNAP_UNSUB){ SNAP_UNSUB(); SNAP_UNSUB=null; }
  if(typeof acVisivel==='function' && !acVisivel(ac)) return;
  acDoc(ac).get().then(snap=>{
    if(!snap.exists){ if(typeof podeAlterar==='function' && !podeAlterar('mapa',ac)) return; const m=STATE.acmaps[ac]; acDoc(ac).set({aeronave:m.aeronave,contadores:m.contadores,tarefas:m.tarefas,da:m.da,updatedAt:new Date().toISOString()}); }
  }).catch(()=>{});
  SNAP_UNSUB=acDoc(ac).onSnapshot(snap=>{
    if(SUPPRESS) return;
    const d=snap.data(); if(!d) return;
    const m=STATE.acmaps[ac];
    if(d.contadores) m.contadores=d.contadores;
    if(d.tarefas) m.tarefas=d.tarefas;
    if(d.aeronave) m.aeronave=d.aeronave;
    if(d.da) m.da=d.da;
    if(d.osHistorico) m.osHistorico=d.osHistorico;
    if(d.docs) m.docs=d.docs;
    if(d.docCatsExtra) m.docCatsExtra=d.docCatsExtra;
    if(d.grupos) m.grupos=d.grupos;
    if(d.baixas) m.baixas=d.baixas;
    if(d.horasHist) m.horasHist=d.horasHist;
    applyMiccaReplace(m,ac); fixMiccaAlvo(m,ac); migrateEngineCounters(m); applyFullRebuild(m,ac); reclassIca(m); applyTaskPatch(m,ac); reclassGroups(m,ac); restoreEmptyDA(m,ac);
    const _daNovo=!!m._daPendente;
    persistMicca(ac); persistDA(ac);
    if(ac===STATE.currentAC){ STATE.contadores=m.contadores; STATE.tarefas=m.tarefas; renderCounters(); renderTable(); if(_daNovo){ try{ buildMapaSubtabs(); }catch(e){} } }
  });
}
// v67: o status do Firebase só aparece quando NÃO há conexão (aviso vermelho)
function setBadge(on){
  const b=$('#connBadge'); if(!b) return;
  const off = !on || (typeof navigator!=='undefined' && navigator.onLine===false);
  b.className='badge conn-off'; b.hidden=!off;
  b.textContent = !on ? '⚠ Sem conexão com o Firebase: as alterações ficam só neste aparelho.'
                      : '⚠ Sem internet: as alterações ficam neste aparelho até a conexão voltar.';
}
window.addEventListener('online',()=>setBadge(ONLINE));
window.addEventListener('offline',()=>setBadge(ONLINE));

// ---------- CONTADORES (render) — grupos derivados do cadastro (nº motores/hélices) ----------
// ---------- migração: motor TSN/TSO/CSN/CSO, hélice TSN/TSO ----------
function remapEngineBase(base,t){
  if(!base) return base;
  const txt=(((t&&t.nome)||'')+' '+((t&&t.grupo)||'')).toUpperCase();
  const ov=/OVERHAUL|\bHSI\b|HOT\s*SECTION|\bMINOR\b|\bMAJOR\b|\bTBO\b|REV\.?\s*GERAL|REVIS[ÃA]O\s*GERAL/.test(txt);
  let m;
  if((m=/^motor(\d+)_horas$/.exec(base))) return 'motor'+m[1]+'_'+(ov?'tso':'tsn');
  if((m=/^motor(\d+)_ciclos$/.exec(base))) return 'motor'+m[1]+'_'+(ov?'cso':'csn');
  if((m=/^motor(\d+)_pousos$/.exec(base))) return 'motor'+m[1]+'_tsn';
  if((m=/^helice(\d+)_horas$/.exec(base))) return 'helice'+m[1]+'_'+(ov?'tso':'tsn');
  if((m=/^helice(\d+)_ciclos$/.exec(base))) return 'helice'+m[1]+'_'+(ov?'tso':'tsn');
  return base;
}
function migrateEngineCounters(m){
  if(!m) return;
  const c = m.contadores = m.contadores || {};
  for(let i=1;i<=4;i++){
    const mh=c['motor'+i+'_horas'], mc=c['motor'+i+'_ciclos'], hh=c['helice'+i+'_horas'];
    if(mh!=null){ if(c['motor'+i+'_tsn']==null) c['motor'+i+'_tsn']=mh; if(c['motor'+i+'_tso']==null) c['motor'+i+'_tso']=mh; }
    if(mc!=null){ if(c['motor'+i+'_csn']==null) c['motor'+i+'_csn']=mc; if(c['motor'+i+'_cso']==null) c['motor'+i+'_cso']=mc; }
    if(hh!=null){ if(c['helice'+i+'_tsn']==null) c['helice'+i+'_tsn']=hh; if(c['helice'+i+'_tso']==null) c['helice'+i+'_tso']=hh; }
  }
  (m.tarefas||[]).forEach(t=>{ if(t && t.base) t.base=remapEngineBase(t.base,t); });
}
function migrateAllEngineCounters(){ Object.keys(STATE.acmaps||{}).forEach(k=>migrateEngineCounters(STATE.acmaps[k])); }
function normName(s){ s=(s==null?'':String(s)).toUpperCase(); try{ s=s.normalize('NFD').replace(/[̀-ͯ]/g,''); }catch(e){} return s.replace(/\s+/g,' ').trim(); }
// ICA vira grupo no mapa (categoria normal, preserva grupo com o nome da ICA)
function reclassIca(m){
  (m.tarefas||[]).forEach(t=>{ if(t && t.categoria==='ica'){
    t.categoria = (t.base&&t.base.indexOf('motor')===0)?'motor':((t.base&&t.base.indexOf('helice')===0)?'helice':'celula');
  }});
}
// adiciona itens faltantes do patch SEM tocar nos existentes (preserva baixas)
function applyTaskPatch(m, ac){
  if(!window.JETFOR_PATCH || !window.JETFOR_PATCH[ac]) return;
  m.tarefas = m.tarefas || [];
  const have = new Set(m.tarefas.map(t=>normName(t.nome)));
  window.JETFOR_PATCH[ac].forEach(pt=>{ const kn=normName(pt.nome); if(!have.has(kn)){ m.tarefas.push(JSON.parse(JSON.stringify(pt))); have.add(kn); } });
}
// corrige APENAS a organização (grupo + lado LH/RH + categoria + base do contador)
// sem tocar em execução/cal/histórico/obs → preserva 100% das baixas. Idempotente.
function reclassGroups(m, ac){
  if(!window.JETFOR_RECLASS || !window.JETFOR_RECLASS[ac]) return;
  const map = window.JETFOR_RECLASS[ac];
  const c = m.contadores = m.contadores || {};
  let usesH2=false;
  (m.tarefas||[]).forEach(t=>{
    if(!t) return;
    const fix = map[normName(t.nome)];
    if(!fix) return;
    if(fix.grupo!=null)     t.grupo = fix.grupo;
    if(fix.categoria!=null) t.categoria = fix.categoria;
    if(fix.unidade!==undefined) t.unidade = fix.unidade;
    if(fix.base!=null)      t.base = fix.base;   // ex.: helice2_tsn
    if(fix.base && /^helice2_/.test(fix.base)) usesH2=true;
  });
  // garante contador da Hélice 2 (mesma referência da Hélice 1 / célula)
  if(usesH2){
    const ref = c.helice1_tsn!=null?c.helice1_tsn:(c.celula_horas!=null?c.celula_horas:null);
    if(ref!=null){ if(c.helice2_tsn==null) c.helice2_tsn=ref; if(c.helice2_tso==null) c.helice2_tso=ref; if(c.helice2_horas==null) c.helice2_horas=ref; }
  }
}
// reconstrói o mapa IDÊNTICO ao Excel (window.JETFOR_FULL[ac]) preservando as baixas do usuário.
// Substitui m.tarefas pela lista fiel; transfere exec/cal/obs/hist de quem já tem baixa (por nome + ordem de ocorrência).
// v76: troca o mapa INTEIRO pela MICCA (window.JETFOR_MICCA[ac]), uma única vez.
// Reconhece que já trocou pelo prefixo dos IDs (ex.: FHNM-). Guarda a lista antiga p/ cópia de segurança.
function applyMiccaReplace(m, ac){
  const M=window.JETFOR_MICCA&&window.JETFOR_MICCA[ac]; if(!M||!m) return false;
  const ts=m.tarefas||[];
  if(ts.some(t=>t&&String(t.id||'').indexOf(M.prefixo)===0)) return false;
  const c=m.contadores=m.contadores||{}; const orig=JSON.parse(JSON.stringify(c));
  m._miccaBackup={versao:M.versao, em:new Date().toISOString(), tarefas:ts, contadores:orig};
  m.tarefas=JSON.parse(JSON.stringify(M.tarefas));
  // contadores da MICCA: só entram se o do app estiver vazio, menor, ou for a cópia antiga do TSN/CSN (TSO/CSO)
  Object.keys(M.contadores||{}).forEach(k=>{
    const v=M.contadores[k], a=num(orig[k]);
    const copia=/_(tso|cso)$/.test(k) && orig[k]!=null && a===num(orig[k.replace(/_tso$/,'_tsn').replace(/_cso$/,'_csn')]);
    if(a==null || a<v || copia) c[k]=v;
  });
  m._miccaPendente=true;
  return true;
}
// grava na nuvem a troca feita por applyMiccaReplace (com cópia de segurança no registro de atividades)
function persistMicca(ac){
  const m=STATE.acmaps[ac]; if(!m||!m._miccaPendente||!ONLINE||!DB) return;
  if(typeof podeAlterar==='function' && !podeAlterar('mapa',ac)) return;
  const M=window.JETFOR_MICCA[ac]; const bk=m._miccaBackup;
  if(bk){
    try{ localStorage.setItem('jetfor_backup_antes_'+M.versao+'_'+ac, JSON.stringify(bk)); }catch(e){}
    logAction('Cópia de segurança antes da MICCA ('+ac+')', JSON.stringify(bk));
  }
  SUPPRESS=true;
  acDoc(ac).update({tarefas:m.tarefas, contadores:m.contadores, updatedAt:new Date().toISOString()})
    .then(()=>{ SUPPRESS=false; m._miccaPendente=false;
      if(bk){ logAction('Substituiu o mapa pela '+M.versao, ac+' · '+m.tarefas.length+' itens'); toast('✔ Mapa do '+ac+' atualizado pela MICCA'); m._miccaBackup=null; }
      else logAction('Data alvo nos itens da MICCA', ac+' · '+(m._miccaAlvoN||0)+' itens: data real de cumprimento + data alvo');
      m._miccaAlvoN=0; })
    .catch(e=>{ SUPPRESS=false; console.error('micca '+ac,e); });
}
// v84: mapas que foram para a nuvem com a lista de DAs vazia (PR-FHN e PT-WHB, 31/07) recuperam
// as abas de DA do Excel embutido. Só age quando NÃO há nenhuma aba; Boletins voltam vazios.
function restoreEmptyDA(m, ac){
  const S=window.JETFOR_ACMAPS&&window.JETFOR_ACMAPS[ac]; if(!m||!S||!S.da||!S.da.sheets) return false;
  if(m.da && m.da.sheets && Object.keys(m.da.sheets).length) return false;
  const da=JSON.parse(JSON.stringify(S.da));
  Object.keys(da.sheets).forEach(k=>{ const sh=da.sheets[k];
    if(/^(sb|bm)\d/.test(k) || /^BOLETI/i.test(sh.title||'')){ sh.rows=[]; delete sh.stale; } });
  m.da=da; m._daPendente=true; return true;
}
function persistDA(ac){
  const m=STATE.acmaps[ac]; if(!m||!m._daPendente||!ONLINE||!DB) return;
  if(typeof podeAlterar==='function' && !podeAlterar('mapa',ac)) return;
  SUPPRESS=true;
  acDoc(ac).update({da:m.da, updatedAt:new Date().toISOString()})
    .then(()=>{ SUPPRESS=false; m._daPendente=false;
      const n=Object.keys(m.da.sheets).reduce((a,k)=>a+((m.da.sheets[k].rows||[]).length),0);
      logAction('Recuperou abas de DA do Excel ('+ac+')', ac+' · '+Object.keys(m.da.sheets).length+' abas · '+n+' linhas · Boletins vazios');
      if(ac===STATE.currentAC && typeof buildMapaSubtabs==='function'){ try{ buildMapaSubtabs(); }catch(e){} } })
    .catch(e=>{ SUPPRESS=false; console.error('da '+ac,e); });
}
// v77: nos itens da MICCA já gravados, troca a "data de cumprimento ajustada" pela data real + data alvo
function fixMiccaAlvo(m, ac){
  const M=window.JETFOR_MICCA&&window.JETFOR_MICCA[ac]; if(!M||!m) return;
  const ref={}; (M.tarefas||[]).forEach(t=>{ if(t.cal&&t.cal.alvo) ref[t.id]=t; });
  let n=0;
  (m.tarefas||[]).forEach(t=>{
    const r=t&&ref[t.id]; if(!r||!t.cal||t.cal.alvo) return;
    if(!/data de cumprimento ajustada/.test(t.obs||'')) return;     // usuário já mexeu: não toca
    t.cal=Object.assign({},t.cal,{exec:r.cal.exec, alvo:r.cal.alvo});
    t.obs=String(t.obs).replace(/\s*·?\s*data de cumprimento ajustada p\/ o vencimento mais cedo \(cumpr\. MICCA [^)]*\)/,'').trim();
    n++;
  });
  if(n){ m._miccaPendente=true; m._miccaAlvoN=n; }
}
function applyFullRebuild(m, ac){
  if(!window.JETFOR_FULL || !window.JETFOR_FULL[ac]) return;
  if(window.JETFOR_MICCA && window.JETFOR_MICCA[ac]) return;   // v76: mapa vem da MICCA, não da planilha antiga
  const target = window.JETFOR_FULL[ac];
  const cur = m.tarefas || [];
  const byName = {};
  cur.forEach(t=>{ const k=normName(t.nome); (byName[k]=byName[k]||[]).push(t); });
  m.tarefas = target.map((it,idx)=>{
    const nt = JSON.parse(JSON.stringify(it));
    if(nt.id==null) nt.id = ac+'-F'+idx;
    const k = normName(it.nome);
    const q = byName[k];
    const match = q && q.length ? q.shift() : null;
    if(match){
      // ESTRUTURA vem da full (Excel); ESTADO DE CUMPRIMENTO (baixas do usuário) vem do banco,
      // com ou sem histórico — assim nenhuma baixa se perde.
      if(match.exec!=null && match.exec!=='' && nt.base && nt.base!=='calendario') nt.exec = num(match.exec);
      if(match.vencFixo!=null && match.vencFixo!=='' && nt.vencFixo!=null) nt.vencFixo = num(match.vencFixo);
      if(match.cal && match.cal.exec){ nt.cal = { meses:(nt.cal&&nt.cal.meses!=null)?nt.cal.meses:(match.cal.meses!=null?match.cal.meses:null), exec:match.cal.exec }; }
      if(match.obs) nt.obs = match.obs;
      if(Array.isArray(match.hist) && match.hist.length) nt.hist = match.hist;
    }
    return nt;
  });
  // preserva itens que existiam no banco e NÃO estão na planilha (criados/editados pelo usuário) — nada some
  Object.keys(byName).forEach(k=>{ (byName[k]||[]).forEach(extra=>{ if(extra) m.tarefas.push(extra); }); });
}
function migrateMapsFull(){ Object.keys(STATE.acmaps||{}).forEach(ac=>{ const m=STATE.acmaps[ac]; applyMiccaReplace(m,ac); fixMiccaAlvo(m,ac); migrateEngineCounters(m); applyFullRebuild(m,ac); reclassIca(m); applyTaskPatch(m,ac); reclassGroups(m,ac); restoreEmptyDA(m,ac); }); }
function buildCounterGroups(){
  const ac = (cur()&&cur().aeronave)||{};
  const nM = ac.nMotores!=null? ac.nMotores : 2;
  const nH = ac.nHelices!=null? ac.nHelices : 0;
  const groups=[{key:'celula',dot:'#14284B',title:'Célula (Aeronave)',fields:[['celula_horas','Horas'],['celula_pousos','Pousos'],['celula_ciclos','Ciclos']]}];
  const mcols=['#1c5bb8','#b8631c','#2E7D32','#8a3ffa'];
  for(let i=1;i<=nM;i++) groups.push({key:'motor'+i,dot:mcols[(i-1)%4],title:'Motor '+i,fields:[['motor'+i+'_tsn','TSN (h)'],['motor'+i+'_tso','TSO (h)'],['motor'+i+'_csn','CSN'],['motor'+i+'_cso','CSO']]});
  for(let i=1;i<=nH;i++) groups.push({key:'helice'+i,dot:'#6b3fa0',title:'Hélice '+i,fields:[['helice'+i+'_tsn','TSN (h)'],['helice'+i+'_tso','TSO (h)']]});
  // v83: APU com horas próprias (não segue a célula)
  if(typeof hrTemApu==='function' && hrTemApu(STATE.currentAC)) groups.push({key:'apu',dot:'#8a6d1c',title:'APU',fields:[['apu_horas','Horas (h)']]});
  return groups;
}
function renderCounters(){
  const g=$('#cgrid'); g.innerHTML='';
  const info = {};
  buildCounterGroups().forEach(grp=>{
    const div=document.createElement('div'); div.className='cgroup';
    let html=`<div class="ctitle"><span class="dot" style="background:${grp.dot}"></span>${grp.title}</div>`;
    grp.fields.forEach(([k,lab])=>{
      const raw = STATE.contadores[k];
      const canNew = /_(tso|cso)$/.test(k);           // TSO/CSO podem ser NEW (sem 1º overhaul)
      const nw = canNew && isNew(raw);
      const val = nw ? 'NEW' : (raw!=null && raw!=='' ? raw : '');
      const btn = canNew ? `<button type="button" class="newbtn${nw?' on':''}" data-new="${k}" title="${nw?'Desmarcar NEW e digitar o valor desde o overhaul':'Ainda sem o 1º overhaul: marcar NEW (conta pelo '+(k.endsWith('_tso')?'TSN':'CSN')+')'}">NEW</button>` : '';
      const inp = nw ? `<input type="text" class="isnew" value="NEW" readonly tabindex="-1" title="Sem o 1º overhaul — as tarefas contam pelo ${k.endsWith('_tso')?'TSN':'CSN'}">`
                     : `<input type="number" step="any" data-ctr="${k}" value="${val}">`;
      html+=`<div class="cfield"><label>${lab}</label><span class="cinp">${btn}${inp}</span></div>`;
    });
    if(grp.note && info[grp.note]) html+=`<div class="cnote">${info[grp.note]}</div>`;
    div.innerHTML=html; g.appendChild(div);
  });
  g.querySelectorAll('input[data-ctr]').forEach(inp=>{
    const k=inp.dataset.ctr;
    inp.addEventListener('focus',()=>{ inp.dataset.old = (STATE.contadores[k]==null||STATE.contadores[k]==='') ? '' : String(STATE.contadores[k]); });
    inp.addEventListener('input',()=>{ STATE.contadores[k]=num(inp.value); renderTable(); saveLocalDebounced(); saveCountersCloudDebounced(); });
    // propagação: só quando termina de digitar (sair do campo / Enter), nunca a cada tecla
    inp.addEventListener('change',()=>{
      if(!/^celula_(horas|ciclos|pousos)$/.test(k)) return;
      const oldV = inp.dataset.old==='' || inp.dataset.old==null ? null : num(inp.dataset.old);
      inp.dataset.old = STATE.contadores[k]==null ? '' : String(STATE.contadores[k]);
      propagarCelula(k, oldV, STATE.contadores[k]);
    });
  });
  g.querySelectorAll('[data-new]').forEach(b=>b.addEventListener('click',()=>{
    const k=b.dataset.new; const C=STATE.contadores;
    const lbl=(k.startsWith('motor')?'Motor ':'Hélice ')+(k.match(/\d+/)||[''])[0]+' '+(k.endsWith('_tso')?'TSO':'CSO');
    if(isNew(C[k])){ C[k]=null; toast('NEW desmarcado: digite o '+(k.endsWith('_tso')?'TSO':'CSO')+' desde o overhaul'); logAction('Desmarcou NEW no contador', STATE.currentAC+' · '+lbl); }
    else { C[k]='NEW'; toast('✔ '+lbl+' = NEW · as tarefas contam pelo '+(k.endsWith('_tso')?'TSN':'CSN')); logAction('Marcou NEW no contador', STATE.currentAC+' · '+lbl); }
    renderCounters(); renderTable(); saveLocalDebounced(); saveCountersCloudDebounced();
    if(!isNew(C[k])){ const i=$('#cgrid input[data-ctr="'+k+'"]'); if(i) i.focus(); }
  }));
  $('#hoje').value = STATE.hoje||todayISO();
  // resumo compacto (mostrado quando os contadores estão recolhidos)
  const rz=$('#ctResumo'); if(rz){ const C=STATE.contadores||{}; const p=[];
    if(C.celula_horas!=null) p.push(fmtN(C.celula_horas,1)+' h');
    if(C.celula_pousos!=null) p.push(fmtN(C.celula_pousos,0)+' pousos');
    if(C.celula_ciclos!=null) p.push(fmtN(C.celula_ciclos,0)+' ciclos');
    rz.textContent = p.length? ('✈ '+p.join(' · ')) : '';
  }
}

// ---------- propagação célula → motores/hélices ----------
// Horas da célula → TSN/TSO de motores e hélices. Ciclos dos motores (CSN/CSO) acompanham os CICLOS da célula
// quando ela tem ciclos (≠ 0); se não tiver, acompanham os POUSOS. Pousos não mudam nada nos motores quando há ciclos.
// Valor anterior vazio ou 0 na célula = primeiro cadastro → não propaga. Campo do motor vazio ou NEW → fica como está.
function _propAlvos(k){
  const C=STATE.contadores; const ac=(cur()&&cur().aeronave)||{};
  const nM = ac.nMotores!=null? ac.nMotores : 2, nH = ac.nHelices!=null? ac.nHelices : 0;
  const temCiclos = num(C.celula_ciclos)!=null && num(C.celula_ciclos)!==0;
  const units=[];
  if(k==='celula_horas'){
    for(let i=1;i<=nM;i++) units.push({nome:'Motor '+i, campos:[['motor'+i+'_tsn','TSN'],['motor'+i+'_tso','TSO']]});
    for(let i=1;i<=nH;i++) units.push({nome:'Hélice '+i, campos:[['helice'+i+'_tsn','TSN'],['helice'+i+'_tso','TSO']]});
  } else if(k==='celula_ciclos' || (k==='celula_pousos' && !temCiclos)){
    for(let i=1;i<=nM;i++) units.push({nome:'Motor '+i, campos:[['motor'+i+'_csn','CSN'],['motor'+i+'_cso','CSO']]});
  }
  return units;
}
function propagarCelula(k, oldV, newV){
  if(oldV==null || oldV===0 || newV==null) return;          // primeiro cadastro: nada a somar
  const isH = k==='celula_horas';
  const d = isH ? +(newV-oldV).toFixed(1) : Math.round(newV-oldV);
  if(!d) return;
  const C=STATE.contadores;
  const units=_propAlvos(k).map(u=>{
    const linhas=u.campos.map(([ck,cl])=>{
      if(isNew(C[ck])) return {ck,cl,skip:'NEW — continua NEW'};
      if(C[ck]==null || C[ck]==='') return {ck,cl,skip:'vazio — não altera'};
      const de=num(C[ck]); const para=isH? +(de+d).toFixed(1) : de+d;
      return {ck,cl,de,para};
    });
    return {nome:u.nome, linhas, aplicavel:linhas.some(l=>!l.skip)};
  }).filter(u=>u.aplicavel);
  if(!units.length) return;
  const nomeCampo={celula_horas:'Horas', celula_ciclos:'Ciclos', celula_pousos:'Pousos'}[k];
  const alvoTxt = units.some(u=>u.nome.startsWith('Hélice')) ? 'motores e hélices' : 'motores';
  const un = isH?'FH':(k==='celula_pousos'?'pousos':'ciclos');
  const fmt = v => isH ? fmtN(v,1) : fmtN(v,0);
  const sinal = d>0?'+':'−';
  const aviso = d<0 ? `<div class="cfbnote" style="border-left-color:var(--od);background:#fdecea;border-color:#f3c2bd;margin:0 0 12px"><b>Atenção: você está DIMINUINDO a célula em ${fmt(-d)} ${un}.</b> Deseja alterar também os ${alvoTxt}?</div>` : '';
  const extra = (k==='celula_pousos') ? '<div class="hint" style="margin:-4px 0 10px">Como a célula não tem ciclos preenchidos, os pousos alimentam os ciclos dos motores.</div>' : '';
  let ov=$('#propOverlay');
  if(!ov){ ov=document.createElement('div'); ov.className='overlay'; ov.id='propOverlay'; document.body.appendChild(ov); }
  ov.innerHTML=`<div class="modal" style="width:560px;max-width:100%">
    <h3>Levar a diferença da célula para os ${alvoTxt}?</h3>
    <div class="mbody" style="display:block">
      ${aviso}
      <p class="lead" style="margin:0 0 10px">Célula · ${nomeCampo}: <b>${fmt(oldV)} → ${fmt(newV)}</b> (<b>${sinal}${fmt(Math.abs(d))} ${un}</b>). Aplicar a mesma diferença em:</p>
      ${extra}
      ${units.map((u,i)=>`<label class="propu"><input type="checkbox" data-pu="${i}" checked><span><b>${u.nome}</b><span class="propl">${u.linhas.map(l=> l.skip? `${l.cl}: <i>${l.skip}</i>` : `${l.cl} ${fmt(l.de)} → <b>${fmt(l.para)}</b>`).join(' · ')}</span></span></label>`).join('')}
      <div class="hint" style="margin-top:8px">Desmarque um motor ou hélice que não acompanhou a célula (ex.: removido ou trocado).</div>
    </div>
    <div class="mfoot"><button class="btn o" id="propUndo" title="Volta a célula para ${fmt(oldV)}">Desfazer alteração da célula</button>
      <div style="display:flex;gap:8px"><button class="btn o" id="propSo">Só a célula</button><button class="btn p" id="propOk">Aplicar</button></div></div>
  </div>`;
  ov.classList.add('show');
  const fechar=()=>ov.classList.remove('show');
  $('#propSo').onclick=()=>{ fechar(); logAction('Atualizou contador da célula (sem propagar)', STATE.currentAC+' · '+nomeCampo+' '+sinal+fmt(Math.abs(d))+' '+un); };
  $('#propUndo').onclick=()=>{ C[k]=oldV; fechar(); renderCounters(); renderTable(); saveLocalDebounced(); saveCountersCloudDebounced(); toast('Alteração da célula desfeita'); };
  $('#propOk').onclick=()=>{
    const feitos=[];
    ov.querySelectorAll('[data-pu]').forEach(cb=>{ if(!cb.checked) return; const u=units[+cb.dataset.pu];
      u.linhas.forEach(l=>{ if(!l.skip) C[l.ck]=l.para; }); feitos.push(u.nome); });
    fechar(); renderCounters(); renderTable(); saveLocalDebounced(); saveCountersCloudDebounced();
    if(feitos.length){ toast('✔ '+sinal+fmt(Math.abs(d))+' '+un+' aplicado em '+feitos.join(', ')); logAction('Atualizou contadores (célula → componentes)', STATE.currentAC+' · '+nomeCampo+' '+sinal+fmt(Math.abs(d))+' '+un+' → '+feitos.join(', ')); }
    else logAction('Atualizou contador da célula (sem propagar)', STATE.currentAC+' · '+nomeCampo+' '+sinal+fmt(Math.abs(d))+' '+un);
  };
}
let _lsT=null; function saveLocalDebounced(){ clearTimeout(_lsT); _lsT=setTimeout(saveLocal,500); }
// contadores vão sozinhos para a nuvem ~1,5 s depois da última alteração (grava SÓ os contadores da aeronave)
let _ctrT=null, _ctrAC=null;
function saveCountersCloudDebounced(){ clearTimeout(_ctrT); _ctrAC=STATE.currentAC; _ctrT=setTimeout(()=>saveCountersCloud(_ctrAC),1500); }
function saveCountersCloud(ac){
  ac = ac || STATE.currentAC; const m = STATE.acmaps && STATE.acmaps[ac]; if(!m) return;
  saveLocal();
  if(!(ONLINE && DB)) return;
  SUPPRESS=true;
  acDoc(ac).set({contadores:m.contadores, updatedAt:new Date().toISOString()},{merge:true})
    .then(()=>{ SUPPRESS=false; toast('✔ Horas salvas na nuvem'+(ac!==STATE.currentAC?' ('+ac+')':'')); })
    .catch(e=>{ SUPPRESS=false; console.error(e); toast(/permission/i.test(String(e&&e.message||e)) ? '⚠ Seu usuário não tem permissão para salvar na nuvem (só neste navegador)' : '⚠ Não salvou na nuvem — clique em 💾 Salvar'); });
}

// ---------- TABELA (render) ----------
function renderTable(){
  const q=($('#q').value||'').toLowerCase().trim();
  const fg=$('#fgrupo').value, fs=$('#fstatus').value;
  const tb=$('#tbody'); tb.innerHTML='';
  let counts={od:0,wn:0,ok:0,all:0};

  // agrupar por 'grupo' preservando ordem
  const order=[]; const byG={};
  STATE.tarefas.forEach(t=>{ if(!byG[t.grupo]){ byG[t.grupo]=[]; order.push(t.grupo); } byG[t.grupo].push(t); });

  let nr=0;
  order.forEach(gname=>{
    const rows=byG[gname];
    const visible=[];
    rows.forEach(t=>{
      if(t.categoria==='ica') return;   // ICA/Documentos vão em aba separada
      const c=compute(t);
      counts.all++; counts[c.status]++;
      if(fg && t.grupo!==fg) return;
      if(fs && c.status!==fs) return;
      if(q){
        const hay=(t.nome+' '+t.grupo+' '+(t.pn||'')+' '+(t.sn||'')+' '+(t.obs||'')).toLowerCase();
        if(!hay.includes(q)) return;
      }
      visible.push([t,c]);
    });
    if(!visible.length) return;
    // linha de grupo
    const gr=document.createElement('tr'); gr.className='grp';
    gr.innerHTML=`<td colspan="14"><span class="grpname">${esc(gname)}</span> <button class="btn o sm no-print grpedit" data-g="${esc(gname)}" title="renomear grupo">✎</button> <button class="btn o sm no-print grpdel" data-g="${esc(gname)}" title="remover grupo">🗑</button></td>`; tb.appendChild(gr);
    visible.forEach(([t,c])=>{ nr++; tb.appendChild(rowEl(t,c,nr)); });
  });
  // seleção / O.S.
  const chkAll=$('#chkAll'); if(chkAll) chkAll.checked=false;
  tb.querySelectorAll('.rowchk').forEach(cb=>cb.addEventListener('change',updateOSsel));
  tb.querySelectorAll('.grpedit').forEach(b=>b.addEventListener('click',e=>{ e.stopPropagation(); renomearGrupo(b.dataset.g); }));
  tb.querySelectorAll('.grpdel').forEach(b=>b.addEventListener('click',e=>{ e.stopPropagation(); removerGrupo(b.dataset.g); }));
  updateOSsel();

  // KPIs
  $('#kpis').innerHTML =
    `<span class="kpi all">Total ${counts.all}</span>`+
    `<span class="kpi od">🔴 ${counts.od}</span>`+
    `<span class="kpi wn">🟠 ${counts.wn}</span>`+
    `<span class="kpi ok">🟢 ${counts.ok}</span>`;
}

// ---------- seleção / Ordem de Serviço ----------
function selectedIds(){ return [...document.querySelectorAll('#tbl .rowchk:checked')].map(c=>c.dataset.id); }
function updateOSsel(){
  const n=selectedIds().length;
  const b=$('#btnOS');
  if(b){ $('#osCount').textContent=n; b.style.display = n>0 ? '' : 'none'; }
  const bx=$('#btnBaixa');
  if(bx){ $('#baixaCount').textContent=n; bx.style.display = n>0 ? '' : 'none'; }
}
// ---------- DAR BAIXA EM MASSA ----------
function _lbKey(){ return 'jetfor_lastbaixa_'+(STATE.currentAC||''); }
function getLastBaixa(){ try{ const s=localStorage.getItem(_lbKey()); return s?JSON.parse(s):null; }catch(e){ return null; } }
function setLastBaixa(o){ try{ localStorage.setItem(_lbKey(), JSON.stringify(o)); }catch(e){} }
function openBaixa(fresh){
  const ids=selectedIds(); if(!ids.length){ toast('Selecione tarefas'); return; }
  const groups=buildCounterGroups();
  const hoje=STATE.hoje||todayISO();
  const last = fresh ? null : getLastBaixa();
  let rd='';
  groups.forEach(g=>{
    rd+=`<div class="bxgroup"><div class="ctitle"><span class="dot" style="background:${g.dot}"></span>${g.title}</div><div class="bxfields">`;
    g.fields.forEach(([k,lab])=>{
      if(isNew(STATE.contadores[k])){ rd+=`<label class="bxfield">${lab}<input type="text" data-bx="${k}" value="NEW" readonly title="Sem o 1º overhaul: tarefas por ${k.endsWith('_tso')?'TSO usam o TSN':'CSO usam o CSN'}"></label>`; return; }
      const atual=STATE.contadores[k]!=null?STATE.contadores[k]:''; const v=(last&&last.readings&&last.readings[k]!=null&&last.readings[k]!=='')?last.readings[k]:atual; rd+=`<label class="bxfield">${lab}<input type="number" step="any" data-bx="${k}" value="${v}"></label>`; });
    rd+='</div></div>';
  });
  const hint = last ? `<div class="cfbnote" style="margin:0 0 10px"><b>↻ Reaproveitando a última baixa desta aeronave</b>${last.data?' — '+fmtDate(new Date(last.data+'T00:00:00')):''}${last.ref?' · '+esc(last.ref):''}. Confira e aplique (ideal para quando esqueceu um item). <a href="#" onclick="openBaixa(true);return false">Limpar e começar do zero</a></div>` : '';
  $('#baixaBody').innerHTML=`
    ${hint}
    <p class="lead"><b>${ids.length}</b> tarefa(s) selecionada(s). Informe a data e as leituras dos contadores no momento da execução — cada tarefa recebe a leitura correspondente à sua base e o VENC/DISP é recalculado.</p>
    <table class="ff"><tr><th>Data da execução</th><td><input type="date" id="bxData" value="${last&&last.data?last.data:hoje}" style="width:150px"></td>
      <th>Oficina executante</th><td><input id="bxRef" value="${last&&last.ref?esc(last.ref):''}" placeholder="Ex.: USA - Uirapuru (vai p/ Observações)"></td></tr>
      <tr><th>O.S. da oficina (nº)</th><td><input id="bxOsNum" value="" placeholder="Ex.: OS 028/2026" style="width:150px"></td>
      <th>PDF da O.S. (link)</th><td><input id="bxOsUrl" value="" placeholder="Cole o link do PDF no Drive"> ${osTerralBtn()}</td></tr></table>
    <div class="fsec">Leituras dos contadores na execução</div>
    <div class="bxgrid">${rd}</div>${_baixaAlvoHtml(ids)}`;
  $('#baixaOverlay').classList.add('show');
}
// v77: itens com data alvo pedem a validade da peça nova (vazio = volta a valer só os meses)
function _baixaAlvoHtml(ids){
  const its=ids.map(id=>STATE.tarefas.find(x=>x.id===id)).filter(t=>t&&t.cal&&t.cal.alvo);
  if(!its.length) return '';
  return '<div class="fsec">🎯 Validade da peça nova (data alvo)</div><p class="muted" style="font-size:12px;margin:0 0 6px">Estes itens vencem por data alvo. Informe a validade da peça instalada; deixe vazio para valer só os meses.</p><table class="ff">'+
    its.map(t=>`<tr><th>${esc(t.nome)}</th><td><input type="date" data-alvo="${esc(t.id)}" value="" style="width:160px"> <span class="muted" style="font-size:11px">atual: ${fmtDate(new Date(t.cal.alvo+'T00:00:00'))}</span></td></tr>`).join('')+'</table>';
}
function closeBaixa(){ $('#baixaOverlay').classList.remove('show'); }
function _baixaApply(ids,data,ref,readings,alvos,os){
  os=os||{}; const osNum=String(os.num||'').trim(), osUrl=osUrlOk(os.url)?String(os.url).trim():'';
  const m=cur(); let n=0, skip=0; const tarefas=[];
  ids.forEach(id=>{
    const t=m.tarefas.find(x=>x.id===id); if(!t) return;
    let upd=false, leitura=null;
    // TSO/CSO em NEW: a leitura da tarefa é a do TSN/CSN (tempo desde novo)
    let rv = readings[t.base];
    if(rv==null && t.base){ const fb=newFallback(t.base); if(fb && isNew(STATE.contadores[t.base])) rv=readings[fb]; }
    if(t.base && t.base!=='calendario' && t.intervalo!=null && rv!=null){ t.exec=rv; leitura=rv; upd=true; }
    if(t.cal){ t.cal.exec=data; upd=true; if(alvos && Object.prototype.hasOwnProperty.call(alvos,t.id)) t.cal.alvo=alvos[t.id]||null; }
    if(ref){ t.obs=ref; }   // oficina executante vai para o campo Observações
    if(upd){ t.hist=t.hist||[]; const he={data:data, oficina:ref||'', leitura:leitura, base:t.base, cal:!!t.cal}; if(osNum) he.osNum=osNum; if(osUrl) he.osUrl=osUrl; t.hist.push(he); n++; tarefas.push({id:t.id,nome:t.nome,base:t.base,leitura:leitura}); } else skip++;
  });
  return {n,skip,tarefas};
}
function aplicarBaixa(){
  const ids=selectedIds(); if(!ids.length){ closeBaixa(); return; }
  const root=$('#baixaBody');
  const dEl=root.querySelector('#bxData'); const data=(dEl?dEl.value.trim():'')||todayISO();
  const ref=(root.querySelector('#bxRef')||{}).value||'';
  const readings={}; root.querySelectorAll('[data-bx]').forEach(i=>{ readings[i.dataset.bx]=num(i.value); });
  const m=cur();
  const alvos={}; root.querySelectorAll('[data-alvo]').forEach(i=>{ alvos[i.dataset.alvo]=i.value||null; });
  const osNum=((root.querySelector('#bxOsNum')||{}).value||'').trim(), osUrl=((root.querySelector('#bxOsUrl')||{}).value||'').trim();
  if(osUrl && !osUrlOk(osUrl)){ toast('⚠ O link do PDF da O.S. precisa começar com https://'); return; }
  const res=_baixaApply(ids,data,ref,readings,alvos,{num:osNum,url:osUrl}); const n=res.n, skip=res.skip;
  if(res.n>0){ m.baixas=m.baixas||[]; const rb={ id:'bx'+Date.now().toString(36), data:data, ref:ref, readings:readings, tarefas:res.tarefas, criadoEm:new Date().toISOString(), por:(window.CURRENT_USER&&window.CURRENT_USER.nome)||'' }; if(osNum) rb.osNum=osNum; if(osUrl) rb.osUrl=osUrl; m.baixas.push(rb); }
  setLastBaixa({data:data, ref:ref, readings:readings});
  saveAll(); renderTable();
  toast('✔ Baixa aplicada em '+n+' tarefa(s)'+(skip?' ('+skip+' sem intervalo/calendário — não alteradas)':''));
  logAction('Deu baixa em tarefas', n+' tarefa(s) · '+STATE.currentAC+(ref?' · '+ref:''));
  closeBaixa();
  document.querySelectorAll('#tbl .rowchk:checked').forEach(c=>c.checked=false);
  const ca=$('#chkAll'); if(ca) ca.checked=false; updateOSsel();
}
function osNextLabel(){
  const y=(STATE.hoje||todayISO()).slice(0,4);
  const map=STATE.osProx||{}; const n=map[y]!=null?map[y]:(y==='2026'?10:1);
  return {y,n,label:String(n).padStart(3,'0')+'/'+y};
}
// ---------- O.S.: modelo de dados + formulário padrão (novo/editar) ----------
let OSCUR=null, OSCTX={mode:'novo',idx:-1};
function osBuildFromSelection(){
  const m=cur(); const a=m.aeronave||{}; const C=m.contadores||{};
  const ids=selectedIds(); const items=ids.map(id=>m.tarefas.find(t=>t.id===id)).filter(Boolean);
  const g=v=>v!=null?fmtN(v,1):'';
  const nM=2, nH=2; // modelo padrão sempre traz Motor 1/2 e Hélice 1/2 (hélice em branco no jato)
  const iso=STATE.hoje||todayISO();
  const d={
    numero:osNextLabel().label,
    dataISO:iso,
    dataAberturaBR:new Date(iso+'T00:00:00').toLocaleDateString('pt-BR'),
    oficina:'', matricula:(a.matricula||STATE.currentAC), sn:(a.sn||''), nM:nM, nH:nH,
    aer:{tsn:g(C.celula_horas),tso:'',pousos:g(C.celula_pousos),csn:g(C.celula_ciclos),cso:''},
    mot:[], hel:[],
    servicos:items.map(t=>esc0(t.nome)+(t.pn?' — P/N '+t.pn:'')+(t.sn?' · S/N '+t.sn:'')),
    execNum:'', execData:''
  };
  const cv=k=>C[k]!=null?C[k]:null;
  for(let i=1;i<=nM;i++) d.mot.push({pn:'',sn:'',tsn:g(cv('motor'+i+'_tsn')!=null?cv('motor'+i+'_tsn'):cv('motor'+i+'_horas')),tso:g(cv('motor'+i+'_tso')),csn:g(cv('motor'+i+'_csn')!=null?cv('motor'+i+'_csn'):cv('motor'+i+'_ciclos')),cso:g(cv('motor'+i+'_cso'))});
  for(let i=1;i<=nH;i++) d.hel.push({pn:'',sn:'',tsn:g(cv('helice'+i+'_tsn')!=null?cv('helice'+i+'_tsn'):cv('helice'+i+'_horas')),tso:g(cv('helice'+i+'_tso'))});
  return d;
}
function esc0(s){ return s==null?'':String(s); }
function osLegacyData(e){
  const m=cur(); const a=m.aeronave||{};
  return {numero:e.numero||osNextLabel().label, dataISO:e.data||todayISO(),
    dataAberturaBR:e.data?new Date(e.data+'T00:00:00').toLocaleDateString('pt-BR'):'',
    oficina:'', matricula:(a.matricula||STATE.currentAC), sn:(a.sn||''), nM:2, nH:2,
    aer:{tsn:'',tso:'',pousos:'',csn:'',cso:''},
    mot:[{pn:'',sn:'',tsn:'',tso:'',csn:'',cso:''},{pn:'',sn:'',tsn:'',tso:'',csn:'',cso:''}],
    hel:[{pn:'',sn:'',tsn:'',tso:''},{pn:'',sn:'',tsn:'',tso:''}],
    servicos:(e.itens||[]).slice(), execNum:'', execData:''};
}
function osInp(f,v,extra){ return `<input data-field="${f}" value="${esc(v||'')}" ${extra||''}>`; }
function osSvcLine(s,i){ return `<div class="ossvc"><b>${i+1})</b> <input class="svcinp" value="${esc(s||'')}"><button type="button" class="btn o sm no-print svcdel" data-i="${i}" title="remover">×</button></div>`; }
function osSvcValues(){ return Array.from($('#osBody').querySelectorAll('.svcinp')).map(e=>e.value); }
function osRenderSvcList(arr){
  const box=$('#osSvcList'); if(!box) return;
  box.innerHTML=arr.map((s,i)=>osSvcLine(s,i)).join('');
  box.querySelectorAll('.svcdel').forEach(b=>b.addEventListener('click',()=>{ const a=osSvcValues(); a.splice(+b.dataset.i,1); osRenderSvcList(a); }));
}
function osDocHTML(d){
  const logo=(window.JETFOR_SEED&&window.JETFOR_SEED.logo)||'';
  const logoHtml=logo?`<span class="fh-logobox"><img class="fh-logo" src="${logo}" alt="JetFor"></span>`:`<span class="fh-jf">✈ JETFOR</span>`;
  let util=`<tr><th>AERONAVE (Célula)</th><td colspan="2">Horas: ${osInp('aer.tsn',d.aer.tsn)}</td><td colspan="2">Pousos: ${osInp('aer.pousos',d.aer.pousos)}</td><td colspan="2">Ciclos: ${osInp('aer.csn',d.aer.csn)}</td></tr>`;
  d.mot.forEach((mo,i)=>{ util+=`<tr><th>Motor ${i+1}</th><td>P/N: ${osInp('mot.'+i+'.pn',mo.pn)}</td><td>S/N: ${osInp('mot.'+i+'.sn',mo.sn)}</td><td>TSN: ${osInp('mot.'+i+'.tsn',mo.tsn)}</td><td>TSO: ${osInp('mot.'+i+'.tso',mo.tso)}</td><td>CSN: ${osInp('mot.'+i+'.csn',mo.csn)}</td><td>CSO: ${osInp('mot.'+i+'.cso',mo.cso)}</td></tr>`; });
  d.hel.forEach((he,i)=>{ util+=`<tr><th>Hélice ${i+1}</th><td>P/N: ${osInp('hel.'+i+'.pn',he.pn)}</td><td>S/N: ${osInp('hel.'+i+'.sn',he.sn)}</td><td colspan="2">TSN: ${osInp('hel.'+i+'.tsn',he.tsn)}</td><td colspan="2">TSO: ${osInp('hel.'+i+'.tso',he.tso)}</td></tr>`; });
  return `
    <div class="osdoc">
      <table class="ff oshead">
        <tr><td class="oslogo" rowspan="3">${logoHtml}</td><td class="ostitle" colspan="4">ORDEM DE SERVIÇO</td></tr>
        <tr><th>Matrícula</th><th>Número de Série</th><th>O.S. Nº</th><td>${osInp('numero',d.numero)}</td></tr>
        <tr><td>${esc(d.matricula)}</td><td>${esc(d.sn)}</td><th>Data de Abertura</th><td>${osInp('dataAbertura',d.dataAberturaBR)}</td></tr>
      </table>
      <div class="fsec">OFICINA EXECUTORA</div>
      <table class="ff"><tr><td>${osInp('oficina',d.oficina,'placeholder="Ex.: USA - Uirapuru Serviços Aeronáuticos Ltda"')}</td></tr></table>
      <div class="fsec">REGISTRO DE UTILIZAÇÃO</div>
      <table class="ff util">${util}</table>
      <div class="fsec">SOLICITAÇÃO</div>
      <div class="fsec sub">SERVIÇOS A EXECUTAR</div>
      <div class="ossvcs" id="osSvcList"></div>
      <button type="button" class="btn o sm no-print" id="osSvcAdd" style="margin:6px 0 2px">+ adicionar item</button>
      <table class="ff"><tr><th>Nome Diretor de Manutenção</th><td>Leonardo Filipe de Araujo</td><th>CANAC/CREA/CFT</th><td>CREA 1713750589</td><th>Assinatura</th><td class="ossig"></td></tr></table>
      <div class="fsec">EXECUÇÃO</div>
      <table class="ff"><tr><th>Número da O.S.</th><td>${osInp('execNum',d.execNum)}</td><th>Data de Encerramento</th><td>${osInp('execData',d.execData,'placeholder="__/__/____"')}</td></tr>
        <tr class="no-print"><th>PDF da O.S. (link)</th><td colspan="2">${osInp('osUrl',d.osUrl||'','placeholder="Cole o link do PDF no Drive"')}</td><td>${osTerralBtn()}</td></tr></table>
      <div class="fsec">DECLARAÇÃO DE LIBERAÇÃO PARA RETORNO AO SERVIÇO</div>
      <div class="osdecl">Declaro que os serviços acima foram executados de acordo com as instruções técnicas e a legislação vigente. Os itens em ACR (se houver), foram transferidos para nova Ordem de Serviço, como descrita na ação executada do item específico. O(s) Produto(s) aeronáutico(s) afetado(s) por esta Ordem de Serviço está(ão) aeronavegáveis e autorizado(s) para retorno ao Serviço.</div>
      <table class="ff"><tr><th>Responsável</th><td>Leonardo Filipe de Araujo · CREA 1713750589</td><th>Assinatura</th><td class="ossig"></td></tr></table>
    </div>`;
}
function osSetPageOrient(on){
  let ps=document.getElementById('osPageStyle');
  if(!ps){ ps=document.createElement('style'); ps.id='osPageStyle'; document.head.appendChild(ps); }
  ps.textContent = on ? '@media print{@page{size:A4 portrait;margin:9mm}}' : '';
}
function osRender(d,mode,idx){
  OSCUR=d; OSCTX={mode:mode,idx:(idx==null?-1:idx)};
  osSetPageOrient(true);
  $('#osBody').innerHTML=osDocHTML(d);
  osRenderSvcList(d.servicos||[]);
  const add=$('#osSvcAdd'); if(add) add.addEventListener('click',()=>{ const a=osSvcValues(); a.push(''); osRenderSvcList(a); });
  const reg=$('#osReg'); if(reg) reg.textContent = mode==='edit' ? '✔ Salvar alterações' : '✔ Registrar no histórico';
  const del=$('#osDel'); if(del) del.style.display = mode==='edit' ? '' : 'none';
  const ttl=$('#osTitle'); if(ttl) ttl.textContent = mode==='edit' ? ('Ordem de Serviço '+d.numero+' — editar') : 'Ordem de Serviço (nova)';
  $('#osOverlay').classList.add('show'); document.body.classList.add('osopen');
}
function osCollect(){
  const root=$('#osBody'); const gv=f=>{const el=root.querySelector('[data-field="'+f+'"]');return el?el.value.trim():'';};
  const b=OSCUR||{};
  const d={ numero:gv('numero')||b.numero, dataAberturaBR:gv('dataAbertura'), dataISO:b.dataISO,
    oficina:gv('oficina'), matricula:b.matricula, sn:b.sn, nM:b.nM||0, nH:b.nH||0,
    aer:{tsn:gv('aer.tsn'),tso:gv('aer.tso'),pousos:gv('aer.pousos'),csn:gv('aer.csn'),cso:gv('aer.cso')},
    mot:[], hel:[], servicos:osSvcValues().map(s=>s.trim()).filter(Boolean),
    execNum:gv('execNum'), execData:gv('execData'), osUrl:gv('osUrl') };
  for(let i=0;i<d.nM;i++) d.mot.push({pn:gv('mot.'+i+'.pn'),sn:gv('mot.'+i+'.sn'),tsn:gv('mot.'+i+'.tsn'),tso:gv('mot.'+i+'.tso'),csn:gv('mot.'+i+'.csn'),cso:gv('mot.'+i+'.cso')});
  for(let i=0;i<d.nH;i++) d.hel.push({pn:gv('hel.'+i+'.pn'),sn:gv('hel.'+i+'.sn'),tsn:gv('hel.'+i+'.tsn'),tso:gv('hel.'+i+'.tso')});
  return d;
}
function osClose(){ $('#osOverlay').classList.remove('show'); document.body.classList.remove('osopen'); osSetPageOrient(false); OSCTX={mode:'novo',idx:-1}; }
function gerarOS(){
  const ids=selectedIds(); if(!ids.length){ toast('Selecione itens'); return; }
  osRender(osBuildFromSelection(),'novo');
}
function abrirOS(idx){
  const m=cur(); const e=(m.osHistorico||[])[idx]; if(!e) return;
  osRender(e.doc?clone(e.doc):osLegacyData(e),'edit',idx);
}
function osRegDispatch(){ if(OSCTX.mode==='edit') salvarOSedit(OSCTX.idx); else registrarOS(); }
function registrarOS(){
  const d=osCollect(); const m=cur(); if(!m.osHistorico) m.osHistorico=[];
  m.osHistorico.push({numero:d.numero, data:d.dataISO||STATE.hoje||todayISO(), itens:d.servicos.slice(), qtd:d.servicos.length, doc:d});
  const y=(d.dataISO||STATE.hoje||todayISO()).slice(0,4);
  STATE.osProx=STATE.osProx||{}; STATE.osProx[y]=(STATE.osProx[y]!=null?STATE.osProx[y]:(y==='2026'?10:1))+1;
  saveAll(); toast('✔ O.S. '+d.numero+' registrada no histórico'); osClose();
  logAction('Registrou O.S.', 'O.S. '+d.numero+' · '+STATE.currentAC+' · '+d.servicos.length+' item(ns)');
  if($('#mapa-sheet').style.display!=='none') renderHistoricoOS();
}
function salvarOSedit(idx){
  const d=osCollect(); const m=cur(); const e=(m.osHistorico||[])[idx]; if(!e){ osClose(); return; }
  e.numero=d.numero; e.itens=d.servicos.slice(); e.qtd=d.servicos.length; e.doc=d;
  saveAll(); toast('✔ O.S. '+d.numero+' atualizada'); osClose();
  logAction('Editou O.S.', 'O.S. '+d.numero+' · '+STATE.currentAC);
  if($('#mapa-sheet').style.display!=='none') renderHistoricoOS();
}
function excluirOS(idx){
  const m=cur(); const e=(m.osHistorico||[])[idx]; if(!e) return;
  if(!confirm('Excluir a O.S. '+e.numero+'? Esta ação não pode ser desfeita.\n(A numeração NÃO volta atrás — o número não será reutilizado.)')) return;
  m.osHistorico.splice(idx,1);
  saveAll(); toast('🗑 O.S. '+e.numero+' excluída');
  logAction('Excluiu O.S.', 'O.S. '+e.numero+' · '+STATE.currentAC);
  if($('#osOverlay').classList.contains('show')) osClose();
  if($('#mapa-sheet').style.display!=='none') renderHistoricoOS();
}
// v80: O.S. da oficina (Terral) guardadas no Google Drive compartilhado
const OS_TERRAL_URL='https://drive.google.com/drive/folders/1FdPjhcVHvDryejsACjOdYLDGDFMMlMHe';
function osUrlOk(u){ return /^https:\/\/[^\s"'<>]+$/i.test(String(u||'').trim()); }
function osLinkHtml(num,url){
  num=String(num||'').trim(); url=String(url||'').trim();
  if(url && osUrlOk(url)) return `<a href="${esc(url)}" target="_blank" rel="noopener" title="Abrir PDF da O.S.">📄 ${esc(num||'O.S.')}</a>`;
  return num?esc(num):'—';
}
function osTerralBtn(){ return `<a class="btn o sm no-print" href="${OS_TERRAL_URL}" target="_blank" rel="noopener" title="Abre a pasta de O.S. da Terral no Google Drive (precisa ter acesso ao Drive compartilhado)">📂 O.S. Terral no Drive</a>`; }
function renderHistoricoOS(){
  const h0=(cur().osHistorico)||[];
  let h=`<div class="panel"><h2><span class="tag">O.S.</span> Histórico de Ordens de Serviço — ${esc(STATE.currentAC)}</h2><div class="pbody">`;
  const prox=osNextLabel().label;
  h+=`<p class="lead">Próxima O.S. a emitir: <b>${prox}</b>. Clique em uma O.S. para abrir, editar e reimprimir. A numeração avança ao registrar uma nova.</p>`;
  h+=`<p style="margin:0 0 10px">${osTerralBtn()} <span class="muted" style="font-size:12px">PDFs das O.S. executadas pela oficina (abre só para quem tem acesso ao Drive).</span></p>`;
  if(!h0.length){ h+='<p class="lead">Nenhuma O.S. registrada ainda para esta aeronave.</p>'; }
  else{
    h+=`<div class="tblwrap"><table class="da"><thead><tr><th>O.S. Nº</th><th>Data</th><th class="num">Itens</th><th>Serviços</th><th>O.S. oficina</th><th class="num">Ações</th></tr></thead><tbody>`;
    h0.map((o,i)=>({o,i})).reverse().forEach(({o,i})=>{ h+=`<tr class="osrow" data-i="${i}" style="cursor:pointer"><td><b>${esc(o.numero)}</b></td><td>${fmtDate(new Date((o.data||'')+'T00:00:00'))}</td><td class="num">${o.qtd||(o.itens?o.itens.length:0)}</td><td class="obscell">${esc((o.itens||[]).join(' · '))}</td><td onclick="event.stopPropagation()">${osLinkHtml(o.doc&&o.doc.execNum,o.doc&&o.doc.osUrl)}</td><td class="num" style="white-space:nowrap"><button class="btn o sm" data-open="${i}">Abrir</button> <button class="btn o sm" data-del="${i}" title="excluir">🗑</button></td></tr>`; });
    h+=`</tbody></table></div>`;
  }
  h+=`</div></div>`;
  $('#mapa-sheet').innerHTML=h;
  $('#mapa-sheet').querySelectorAll('[data-open]').forEach(b=>b.addEventListener('click',e=>{ e.stopPropagation(); abrirOS(+b.dataset.open); }));
  $('#mapa-sheet').querySelectorAll('[data-del]').forEach(b=>b.addEventListener('click',e=>{ e.stopPropagation(); excluirOS(+b.dataset.del); }));
  $('#mapa-sheet').querySelectorAll('.osrow').forEach(r=>r.addEventListener('click',()=>abrirOS(+r.dataset.i)));
}
// ---------- Registro de Baixas (rastreabilidade) ----------
function renderBaixas(){
  const bx=(cur().baixas)||[];
  let h=`<div class="panel"><h2><span class="tag" style="background:#16a34a">Baixas</span> Registro de baixas — ${esc(STATE.currentAC)}</h2><div class="pbody">`;
  h+=`<p class="lead">Cada baixa em massa fica registrada aqui para rastreabilidade. Clique em um registro para ver os detalhes e, se preciso, <b>indicar mais tarefas</b> que foram executadas junto (mesma data/oficina/leituras) sem redigitar tudo.</p>`;
  if(!bx.length){ h+='<p class="lead">Nenhuma baixa registrada ainda para esta aeronave.</p>'; }
  else{
    h+=`<div class="tblwrap"><table class="da"><thead><tr><th>Data</th><th>Oficina</th><th>O.S.</th><th class="num">Tarefas</th><th>Registrado por</th><th class="num">Ações</th></tr></thead><tbody>`;
    bx.map((o,i)=>({o,i})).reverse().forEach(({o,i})=>{
      const dstr=o.data?fmtDate(new Date(o.data+'T00:00:00')):'—';
      const qtd=(o.tarefas&&o.tarefas.length)||0;
      h+=`<tr class="bxrow" data-i="${i}" style="cursor:pointer"><td><b>${dstr}</b></td><td>${esc(o.ref||'—')}</td><td onclick="event.stopPropagation()">${osLinkHtml(o.osNum,o.osUrl)}</td><td class="num">${qtd}</td><td>${esc(o.por||'—')}</td><td class="num" style="white-space:nowrap"><button class="btn o sm" data-bxopen="${i}">Abrir</button> <button class="btn o sm" data-bxdel="${i}" title="excluir registro">🗑</button></td></tr>`;
    });
    h+=`</tbody></table></div>`;
  }
  h+=`</div></div>`;
  $('#mapa-sheet').innerHTML=h;
  $('#mapa-sheet').querySelectorAll('[data-bxopen]').forEach(b=>b.addEventListener('click',e=>{ e.stopPropagation(); renderBaixaDetalhe(+b.dataset.bxopen); }));
  $('#mapa-sheet').querySelectorAll('[data-bxdel]').forEach(b=>b.addEventListener('click',e=>{ e.stopPropagation(); baixaDel(+b.dataset.bxdel); }));
  $('#mapa-sheet').querySelectorAll('.bxrow').forEach(r=>r.addEventListener('click',()=>renderBaixaDetalhe(+r.dataset.i)));
}
function baixaDel(i){
  const bx=(cur().baixas)||[]; const o=bx[i]; if(!o) return;
  if(!confirm('Excluir este registro de baixa? As tarefas já baixadas NÃO são revertidas — apenas o histórico deste registro é removido.')) return;
  bx.splice(i,1); cur().baixas=bx; saveAll();
  logAction('Excluiu registro de baixa', STATE.currentAC+(o.data?' · '+o.data:''));
  renderBaixas();
}
function renderBaixaDetalhe(i){
  const bx=(cur().baixas)||[]; const o=bx[i]; if(!o){ renderBaixas(); return; }
  const dstr=o.data?fmtDate(new Date(o.data+'T00:00:00')):'—';
  const rd=o.readings||{};
  const rk=Object.keys(rd).filter(k=>rd[k]!=null&&rd[k]!=='');
  let leit = rk.length ? rk.map(k=>`<span class="pill" style="background:#e2e8f0;color:#334155">${esc(k)}: <b>${esc(String(rd[k]))}</b></span>`).join(' ') : '<i>somente calendário</i>';
  let h=`<div class="panel"><h2><span class="tag" style="background:#16a34a">Baixa</span> ${dstr}${o.ref?' · '+esc(o.ref):''}</h2><div class="pbody">`;
  h+=`<p><a href="#" id="bxBack">← voltar ao registro de baixas</a></p>`;
  h+=`<table class="ff"><tr><th>Data</th><td>${dstr}</td><th>Oficina</th><td>${esc(o.ref||'—')}</td></tr>`;
  h+=`<tr><th>Registrado por</th><td>${esc(o.por||'—')}</td><th>Em</th><td>${o.criadoEm?fmtDate(new Date(o.criadoEm)):'—'}</td></tr>`;
  h+=`<tr><th>Leituras</th><td colspan="3">${leit}</td></tr>`;
  h+=`<tr><th>O.S. da oficina</th><td>${osLinkHtml(o.osNum,o.osUrl)}</td><th>Ligar PDF</th><td class="no-print"><input id="bxdOsNum" value="${esc(o.osNum||'')}" placeholder="nº da O.S." style="width:110px"> <input id="bxdOsUrl" value="${esc(o.osUrl||'')}" placeholder="link do PDF no Drive" style="width:220px"> <button class="btn g sm" id="bxdOsSave">Salvar</button> ${osTerralBtn()}</td></tr></table>`;
  h+=`<p class="muted" style="font-size:12px;margin:4px 0 0">Ao salvar, a O.S. também aparece no histórico de cada tarefa desta baixa.</p>`;
  const ts=(o.tarefas||[]);
  h+=`<div class="fsec">Tarefas baixadas neste registro (${ts.length})</div>`;
  if(!ts.length){ h+='<p class="lead">Nenhuma tarefa listada.</p>'; }
  else{
    h+=`<div class="tblwrap"><table class="da"><thead><tr><th>Tarefa</th><th>Base</th><th class="num">Leitura</th></tr></thead><tbody>`;
    ts.forEach(t=>{ h+=`<tr><td>${esc(t.nome||t.id)}</td><td>${esc(t.base||'—')}</td><td class="num">${t.leitura!=null?esc(String(t.leitura)):'—'}</td></tr>`; });
    h+=`</tbody></table></div>`;
  }
  // picker de tarefas para indicar mais itens ao mesmo registro
  const m=cur();
  const jaIds={}; ts.forEach(t=>jaIds[t.id]=1);
  const cand=(m.tarefas||[]).filter(t=>!jaIds[t.id]);
  h+=`<div class="fsec">Indicar mais tarefas a este registro</div>`;
  h+=`<p class="lead">Marque tarefas que foram executadas junto (mesma data, oficina e leituras). Elas recebem baixa e entram neste registro — sem redigitar.</p>`;
  h+=`<input id="bxPickSearch" placeholder="🔎 filtrar por nome, base ou grupo…" style="width:100%;max-width:420px;margin:0 0 8px;padding:7px 10px;border:1px solid #cbd5e1;border-radius:8px">`;
  h+=`<div id="bxPickList" style="max-height:320px;overflow:auto;border:1px solid #e2e8f0;border-radius:8px;padding:6px">`;
  cand.forEach(t=>{
    const grp=t.grupo||''; const base=t.base||'';
    h+=`<label class="bxpickrow" data-txt="${esc(((t.nome||'')+' '+base+' '+grp).toLowerCase())}" style="display:flex;align-items:center;gap:8px;padding:5px 6px;border-bottom:1px solid #f1f5f9;cursor:pointer"><input type="checkbox" class="bxpick" value="${esc(t.id)}"><span style="flex:1">${esc(t.nome||t.id)}</span><span class="pill" style="background:#e2e8f0;color:#334155">${esc(base||'cal')}</span></label>`;
  });
  if(!cand.length) h+='<p class="lead" style="margin:6px">Todas as tarefas desta aeronave já constam neste registro.</p>';
  h+=`</div>`;
  h+=`<div style="margin-top:10px"><button class="btn p" id="bxApplyExtras">✅ Aplicar baixa nas tarefas marcadas</button> <span id="bxPickCount" class="muted"></span></div>`;
  h+=`</div></div>`;
  $('#mapa-sheet').innerHTML=h;
  $('#bxBack').addEventListener('click',e=>{ e.preventDefault(); renderBaixas(); });
  $('#bxdOsSave').addEventListener('click',()=>baixaSalvarOS(i));
  const srch=$('#bxPickSearch'), list=$('#bxPickList');
  function upd(){ const n=list.querySelectorAll('.bxpick:checked').length; $('#bxPickCount').textContent=n?(n+' marcada(s)'):''; }
  if(srch) srch.addEventListener('input',()=>{ const q=srch.value.trim().toLowerCase(); list.querySelectorAll('.bxpickrow').forEach(r=>{ r.style.display=(!q||r.dataset.txt.indexOf(q)>=0)?'flex':'none'; }); });
  list.querySelectorAll('.bxpick').forEach(c=>c.addEventListener('change',upd));
  $('#bxApplyExtras').addEventListener('click',()=>baixaAplicarExtras(i));
}
function baixaSalvarOS(i){
  const bx=(cur().baixas)||[]; const o=bx[i]; if(!o) return;
  const num=($('#bxdOsNum').value||'').trim(), url=($('#bxdOsUrl').value||'').trim();
  if(url && !osUrlOk(url)){ toast('⚠ O link do PDF precisa começar com https://'); return; }
  if(num) o.osNum=num; else delete o.osNum;
  if(url) o.osUrl=url; else delete o.osUrl;
  // propaga para o histórico das tarefas desta baixa (mesma data e oficina)
  const m=cur(); let k=0;
  (o.tarefas||[]).forEach(rt=>{ const t=(m.tarefas||[]).find(x=>x.id===rt.id); if(!t||!t.hist) return;
    for(let j=t.hist.length-1;j>=0;j--){ const e=t.hist[j]; if(e.data===o.data && (e.oficina||'')===(o.ref||'')){ if(num) e.osNum=num; else delete e.osNum; if(url) e.osUrl=url; else delete e.osUrl; k++; break; } } });
  saveAll(); toast('✔ O.S. ligada à baixa'+(k?' e a '+k+' tarefa(s)':''));
  logAction('Ligou O.S. a uma baixa', STATE.currentAC+(o.data?' · '+o.data:'')+(num?' · '+num:''));
  renderBaixaDetalhe(i);
}
function baixaAplicarExtras(i){
  const bx=(cur().baixas)||[]; const o=bx[i]; if(!o){ renderBaixas(); return; }
  const ids=Array.from($('#mapa-sheet').querySelectorAll('.bxpick:checked')).map(c=>c.value);
  if(!ids.length){ toast('Marque ao menos uma tarefa'); return; }
  const res=_baixaApply(ids, o.data, o.ref||'', o.readings||{}, null, {num:o.osNum,url:o.osUrl});
  if(res.n>0){
    o.tarefas=(o.tarefas||[]).concat(res.tarefas);
    saveAll(); renderTable();
    toast('✔ '+res.n+' tarefa(s) adicionada(s) a esta baixa'+(res.skip?' ('+res.skip+' sem intervalo/calendário)':''));
    logAction('Indicou mais tarefas a uma baixa', res.n+' tarefa(s) · '+STATE.currentAC+(o.ref?' · '+o.ref:''));
  } else {
    toast('Nenhuma tarefa alterada (sem intervalo/calendário aplicável)');
  }
  renderBaixaDetalhe(i);
}
function baseTagClass(base){
  if(base&&base.startsWith('motor1')) return 'm1';
  if(base&&base.startsWith('motor2')) return 'm2';
  if(base==='calendario') return 'cal';
  return '';
}
// rótulo do tipo/base — nunca mostra "null": item sem base vira N/A (ou OC)
function tipoTag(t){
  if(t.base && BASE_LABEL[t.base]) return {cls:baseTagClass(t.base), txt:BASE_LABEL[t.base]};
  if(t.base) return {cls:baseTagClass(t.base), txt:t.base};
  if(t.tipoVenc==='oc') return {cls:'na', txt:'OC'};
  return {cls:'na', txt:'N/A'};
}
function rowEl(t,c,n){
  const tr=document.createElement('tr'); tr.className=c.status;
  const unit = c.num? c.num.unit : '';
  const venc = c.num? (c.num.venc!=null? fmtN(c.num.venc,1)+' '+unit : '—') : '—';
  let disp='—';
  if(c.num && c.num.disp!=null){
    const neg=c.num.disp<0;
    disp=`<span class="${neg?'disp-neg':''}">${fmtN(c.num.disp,1)} ${unit}</span>`;
  }
  let calHtml='—';
  if(c.cal){
    const dd=c.cal.disp; const neg=dd!=null&&dd<0;
    calHtml=`${c.cal.alvo?'<span title="vence pela data alvo (validade da peça)">🎯</span> ':''}${fmtDate(c.cal.venc)} <span class="${neg?'disp-neg':''}">(${dd!=null?dd+'d':'—'})</span>`;
  }
  const inter = (t.intervalo!=null? fmtN(t.intervalo,0)+' '+unit : (t.vencFixo!=null?'fixo':'—'));
  const exec = (t.exec!=null? fmtN(t.exec,1)+' '+unit : '—');
  const pill = `<span class="pill ${c.status}">${c.status==='od'?'VENCIDO':c.status==='wn'?'PRÓXIMO':'EM DIA'}</span>`;
  const obs = t.obs ? `<span title="${esc(t.obs)}">${esc(t.obs)}</span>` : '<span class="muted">—</span>';
  tr.innerHTML =
    `<td class="sel no-print"><input type="checkbox" class="rowchk" data-id="${esc(t.id)}"></td>`+
    `<td class="nrcol">${n}</td>`+
    `<td>${esc(t.nome)}</td>`+
    `<td class="muted">${esc(t.pn||'')}</td>`+
    `<td class="muted" title="${esc(t.sn||'')}">${esc(t.sn||'')}</td>`+
    `<td><span class="basetag ${tipoTag(t).cls}">${tipoTag(t).txt}</span></td>`+
    `<td class="num">${inter}</td>`+
    `<td class="num">${exec}</td>`+
    `<td class="num">${venc}</td>`+
    `<td class="num">${disp}</td>`+
    `<td>${calHtml}</td>`+
    `<td class="obscell">${obs}</td>`+
    `<td>${pill}</td>`+
    `<td class="act no-print"><button class="btn o sm" data-hist="${t.id}" title="histórico de cumprimentos">🕘</button> <button class="btn o sm" data-edit="${t.id}">✎</button></td>`;
  tr.style.cursor='pointer'; tr.title='Clique para ver o histórico de cumprimentos';
  tr.addEventListener('click',e=>{ if(e.target.closest('input,button,a,select')) return; openTaskHist(t.id); });
  tr.querySelector('[data-hist]').addEventListener('click',e=>{ e.stopPropagation(); openTaskHist(t.id); });
  tr.querySelector('[data-edit]').addEventListener('click',e=>{ e.stopPropagation(); openModal(t.id); });
  return tr;
}
function esc(s){ return (s==null?'':String(s)).replace(/[&<>"]/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[m])); }
function unitForBase(base){ base=base||''; if(base.includes('horas')) return 'h'; if(base.includes('ciclos')) return 'ciclos'; if(base.includes('pousos')) return 'pousos'; return ''; }
// ---------- histórico de cumprimentos por tarefa ----------
function openTaskHist(id){
  const t=cur().tarefas.find(x=>x.id===id); if(!t) return;
  const h=(t.hist||[]).slice().reverse();
  const ultExec = t.exec!=null ? (fmtN(t.exec,1)+' '+unitForBase(t.base)) : (t.cal&&t.cal.exec ? fmtDate(new Date(t.cal.exec+'T00:00:00')) : '—');
  let body=`<div class="fsec">${esc(t.nome)}</div>`;
  body+=`<p class="lead"><b>Grupo:</b> ${esc(t.grupo||'—')} · <b>Base:</b> ${esc(BASE_LABEL[t.base]||t.base||'N/A')} · <b>Intervalo:</b> ${t.intervalo!=null?fmtN(t.intervalo,0)+' '+unitForBase(t.base):(t.vencFixo!=null?'fixo':'—')}<br>
    <b>Última execução:</b> ${ultExec} · <b>Observação atual (oficina):</b> ${esc(t.obs||'—')}</p>`;
  if(!h.length){ body+=`<p class="lead muted">Nenhum cumprimento registrado ainda. Selecione a tarefa e use <b>Dar baixa</b> para registrar a execução, oficina e leitura.</p>`; }
  else{
    body+=`<div class="tblwrap"><table class="da"><thead><tr><th>Data</th><th>Oficina executante</th><th>O.S.</th><th>Leitura na execução</th></tr></thead><tbody>`;
    h.forEach(e=>{ const leit = e.leitura!=null ? (fmtN(e.leitura,1)+' '+unitForBase(e.base)) : (e.cal?'(calendário)':'—');
      body+=`<tr><td>${e.data?fmtDate(new Date(e.data+'T00:00:00')):'—'}</td><td>${esc(e.oficina||'—')}</td><td>${osLinkHtml(e.osNum,e.osUrl)}</td><td class="num">${leit}</td></tr>`; });
    body+=`</tbody></table></div>`;
  }
  // --- Transição: lançar os dados da última execução desta tarefa em outras ---
  const src=(t.hist&&t.hist.length)?h[0]:null; // h já está invertido (mais recente primeiro)
  if(src){
    const dSrc=src.data?fmtDate(new Date(src.data+'T00:00:00')):'—';
    const lSrc=src.leitura!=null?(fmtN(src.leitura,1)+' '+unitForBase(src.base)):(src.cal?'(calendário)':'—');
    body+=`<div class="fsec">↪ Lançar estes dados em outra(s) tarefa(s)</div>`;
    body+=`<p class="lead">Aplica a <b>última execução</b> desta tarefa (<b>${dSrc}</b> · ${esc(src.oficina||'—')} · ${lSrc}) em outras tarefas, sem redigitar. A leitura só entra em tarefas de <b>mesma base</b>; as demais recebem só a data/calendário. Fica registrado no histórico de cada tarefa e na aba Baixas.</p>`;
    body+=`<button class="btn o sm" id="htToggle" data-id="${esc(t.id)}">↪ Escolher tarefas destino…</button>`;
    body+=`<div id="htPick" style="display:none;margin-top:10px">`;
    body+=`<input id="htSearch" placeholder="🔎 filtrar por nome, base ou grupo…" style="width:100%;max-width:420px;margin:0 0 8px;padding:7px 10px;border:1px solid #cbd5e1;border-radius:8px">`;
    body+=`<div id="htList" style="max-height:240px;overflow:auto;border:1px solid #e2e8f0;border-radius:8px;padding:6px">`;
    const cand=(cur().tarefas||[]).filter(x=>x.id!==t.id);
    cand.forEach(x=>{ const base=x.base||''; const grp=x.grupo||'';
      body+=`<label class="htpickrow" data-txt="${esc(((x.nome||'')+' '+base+' '+grp).toLowerCase())}" style="display:flex;align-items:center;gap:8px;padding:5px 6px;border-bottom:1px solid #f1f5f9;cursor:pointer"><input type="checkbox" class="htpick" value="${esc(x.id)}"><span style="flex:1">${esc(x.nome||x.id)}</span><span class="pill" style="background:#e2e8f0;color:#334155">${esc(BASE_LABEL[base]||base||'cal')}</span></label>`;
    });
    if(!cand.length) body+='<p class="lead muted" style="margin:6px">Não há outras tarefas nesta aeronave.</p>';
    body+=`</div><div style="margin-top:10px"><button class="btn p" id="htApply" data-id="${esc(t.id)}">✅ Lançar nas tarefas marcadas</button> <span id="htCount" class="muted"></span></div></div>`;
  }
  $('#histTitle').textContent='Histórico de cumprimentos — '+STATE.currentAC;
  $('#histBody').innerHTML=body;
  const tg=$('#htToggle');
  if(tg){
    tg.addEventListener('click',()=>{ const pk=$('#htPick'); pk.style.display=(pk.style.display==='none')?'block':'none'; });
    const srch=$('#htSearch'), list=$('#htList');
    function upd(){ const n=list.querySelectorAll('.htpick:checked').length; $('#htCount').textContent=n?(n+' marcada(s)'):''; }
    if(srch) srch.addEventListener('input',()=>{ const q=srch.value.trim().toLowerCase(); list.querySelectorAll('.htpickrow').forEach(r=>{ r.style.display=(!q||r.dataset.txt.indexOf(q)>=0)?'flex':'none'; }); });
    list.querySelectorAll('.htpick').forEach(c=>c.addEventListener('change',upd));
    $('#htApply').addEventListener('click',()=>histLancarEmOutras(id));
  }
  $('#histOverlay').classList.add('show');
}
function histLancarEmOutras(id){
  const t=cur().tarefas.find(x=>x.id===id); if(!t) return;
  const h=(t.hist||[]).slice().reverse(); const src=h[0]; if(!src){ toast('Sem execução para lançar'); return; }
  const ids=Array.from($('#histBody').querySelectorAll('.htpick:checked')).map(c=>c.value);
  if(!ids.length){ toast('Marque ao menos uma tarefa destino'); return; }
  const data=src.data||todayISO(); const ref=src.oficina||'';
  const readings={}; if(src.base && src.base!=='calendario' && src.leitura!=null){ readings[src.base]=src.leitura; }
  const res=_baixaApply(ids,data,ref,readings,null,{num:src.osNum,url:src.osUrl});
  if(res.n>0){
    const m=cur(); m.baixas=m.baixas||[];
    m.baixas.push({ id:'bx'+Date.now().toString(36), data:data, ref:ref, readings:readings, tarefas:res.tarefas, criadoEm:new Date().toISOString(), por:(window.CURRENT_USER&&window.CURRENT_USER.nome)||'', origem:'transicao:'+(t.nome||t.id) });
    { const lb=m.baixas[m.baixas.length-1]; if(src.osNum) lb.osNum=src.osNum; if(src.osUrl) lb.osUrl=src.osUrl; }
    saveAll(); renderTable();
    toast('✔ Lançado em '+res.n+' tarefa(s)'+(res.skip?' ('+res.skip+' sem intervalo/calendário)':''));
    logAction('Lançou dados de tarefa em outras (transição)', res.n+' tarefa(s) · '+STATE.currentAC+' · origem: '+(t.nome||t.id));
  } else {
    toast('Nenhuma tarefa alterada (sem intervalo/calendário aplicável)');
  }
  openTaskHist(id); // recarrega o modal com as candidatas atualizadas
}
function closeHist(){ $('#histOverlay').classList.remove('show'); }

// ---------- grupos (seletor + gestão) ----------
function customGrupos(){ const m=cur(); m.grupos=m.grupos||[]; return m.grupos; }
function allGrupos(){ return [...new Set([...new Set(STATE.tarefas.map(t=>t.grupo).filter(Boolean))].concat(customGrupos()))]; }
function fillGroupFilters(){
  const all=allGrupos();
  const fsel=$('#fgrupo'); if(fsel){ const cv=fsel.value; fsel.innerHTML='<option value="">Todos os grupos</option>'+all.map(g=>`<option>${esc(g)}</option>`).join(''); fsel.value=cv; }
  const gsel=$('#f_grupo'); if(gsel){ const cv=gsel.value; gsel.innerHTML=all.map(g=>`<option>${esc(g)}</option>`).join(''); if(all.indexOf(cv)>=0) gsel.value=cv; }
}
function novoGrupo(){
  let g=prompt('Nome do novo grupo (ex.: 53 - FUSELAGE, GRANDES MODIFICAÇÕES):'); if(g==null) return; g=g.trim(); if(!g) return;
  if(allGrupos().indexOf(g)<0) customGrupos().push(g);
  fillGroupFilters(); $('#f_grupo').value=g; saveAll();
}
function renomearGrupo(old){
  let g=prompt('Renomear grupo:', old); if(g==null) return; g=g.trim(); if(!g||g===old) return;
  STATE.tarefas.forEach(t=>{ if(t.grupo===old) t.grupo=g; });
  const cg=customGrupos(); const i=cg.indexOf(old); if(i>=0) cg[i]=g; else if(cg.indexOf(g)<0 && !STATE.tarefas.some(t=>t.grupo===g)){}
  fillGroupFilters(); renderTable(); saveAll(); toast('✔ Grupo renomeado');
}
function removerGrupo(g){
  const temTarefas=STATE.tarefas.some(t=>t.grupo===g);
  if(temTarefas){ if(!confirm('O grupo "'+g+'" tem tarefas. Remover o grupo e mover essas tarefas para "Diversos"?')) return;
    STATE.tarefas.forEach(t=>{ if(t.grupo===g) t.grupo='Diversos'; }); }
  const cg=customGrupos(); const i=cg.indexOf(g); if(i>=0) cg.splice(i,1);
  fillGroupFilters(); renderTable(); saveAll(); toast('🗑 Grupo removido');
}

// ---------- MODAL (edição/criação) ----------
let editingId=null;
function catUnitOptions(cat){
  if(cat==='motor') return [['tsn','FH · TSN (horas)'],['tso','FH · TSO (horas)'],['csn','FC · CSN (ciclos)'],['cso','FC · CSO (ciclos)'],['','— só calendário']];
  if(cat==='helice') return [['tsn','FH · TSN (horas)'],['tso','FH · TSO (horas)'],['','— só calendário']];
  const o=[['horas','FH · Horas'],['ciclos','FC · Ciclos'],['pousos','Pousos']];
  if(typeof hrTemApu==='function' && hrTemApu(STATE.currentAC)) o.push(['apu_horas','APU · Horas']);
  return o.concat([['','— só calendário']]);
}
function deriveBase(cat,unit,idx){ if(!unit) return 'calendario'; if(unit==='apu_horas') return 'apu_horas'; if(cat==='celula') return 'celula_'+unit; return cat+idx+'_'+unit; }
// tipoVenc a partir da base (para o modo Vencimento)
function deriveTipoVenc(base){
  if(!base) return null;
  if(base==='calendario') return 'calendario';
  const suf=base.split('_').pop();
  if(suf==='pousos') return 'pousos';
  if(suf==='ciclos'||suf==='csn'||suf==='cso') return 'ciclos';
  return 'horas';
}
// mostra/oculta a calculadora conforme N/A / OC
function onTipoControleChange(){
  const modo=$('#f_tipoControle')?$('#f_tipoControle').value:'venc';
  const off = (modo==='na'||modo==='oc');
  document.querySelectorAll('#mbody .calcfld').forEach(el=>{ el.style.display = off?'none':''; });
}
function parseBaseToCatUnit(base){
  let m;
  if(!base||base==='calendario') return {cat:'celula',unit:'',idx:1};
  if((m=/^celula_(horas|ciclos|pousos)$/.exec(base))) return {cat:'celula',unit:m[1],idx:1};
  if(base==='apu_horas') return {cat:'celula',unit:'apu_horas',idx:1};
  if((m=/^motor(\d+)_(tsn|tso|csn|cso)$/.exec(base))) return {cat:'motor',unit:m[2],idx:+m[1]};
  if((m=/^helice(\d+)_(tsn|tso)$/.exec(base))) return {cat:'helice',unit:m[2],idx:+m[1]};
  if((m=/^motor(\d+)_horas$/.exec(base))) return {cat:'motor',unit:'tsn',idx:+m[1]};
  if((m=/^motor(\d+)_ciclos$/.exec(base))) return {cat:'motor',unit:'csn',idx:+m[1]};
  if((m=/^helice(\d+)_horas$/.exec(base))) return {cat:'helice',unit:'tsn',idx:+m[1]};
  return {cat:'celula',unit:'horas',idx:1};
}
function fillUnitSelect(cat,unit){ $('#f_unit').innerHTML=catUnitOptions(cat).map(([v,l])=>`<option value="${v}" ${v===unit?'selected':''}>${l}</option>`).join(''); }
function nUnits(cat){ const a=cur().aeronave||{}; return cat==='motor'?(a.nMotores!=null?a.nMotores:2):(cat==='helice'?(a.nHelices!=null?a.nHelices:0):0); }
function renderModalUnits(cat,checked){
  const box=$('#f_units'), hint=$('#f_unitsHint'); const n=nUnits(cat);
  if(cat==='celula'||n<=0){ box.innerHTML=''; box.style.display='none'; if(hint) hint.style.display='none'; return; }
  box.style.display=''; if(hint) hint.style.display='';
  const lbl=cat==='motor'?'Motor':'Hélice'; let h='';
  for(let i=1;i<=n;i++) h+=`<label class="chk"><input type="checkbox" class="unitchk" value="${i}" ${checked.indexOf(i)>=0?'checked':''}> ${lbl} ${i}</label>`;
  box.innerHTML=h;
}
function onCatChange(){
  const cat=$('#f_cat').value; const n=nUnits(cat);
  renderModalUnits(cat, n>0?Array.from({length:n},(_,i)=>i+1):[]);
  const opts=catUnitOptions(cat).map(o=>o[0]); const cu=$('#f_unit').value;
  fillUnitSelect(cat, opts.indexOf(cu)>=0?cu:opts[0]);
}
function openModal(id){
  editingId=id;
  const t = id? STATE.tarefas.find(x=>x.id===id) : {base:'celula_horas',categoria:'celula'};
  $('#modalTitle').textContent = id? 'Editar tarefa' : 'Nova tarefa';
  fillGroupFilters();
  const a=cur().aeronave||{}; const hasH=(a.nHelices!=null?a.nHelices:0)>0;
  const catSel=$('#f_cat'); const hOpt=catSel.querySelector('option[value="helice"]'); if(hOpt) hOpt.style.display=hasH?'':'none';
  if(t.grupo){ if(allGrupos().indexOf(t.grupo)<0) customGrupos().push(t.grupo); fillGroupFilters(); $('#f_grupo').value=t.grupo; }
  $('#f_nome').value=t.nome||'';
  const pu=parseBaseToCatUnit(t.base||'celula_horas');
  catSel.value=(pu.cat==='helice'&&!hasH)?'celula':pu.cat;
  if(id) renderModalUnits(catSel.value,[pu.idx]); else onCatChange();
  fillUnitSelect(catSel.value,pu.unit);
  $('#f_peca').value=t.peca||''; $('#f_fab').value=t.fabricante||'';
  $('#f_pn').value=t.pn||''; $('#f_sn').value=t.sn||'';
  $('#f_intervalo').value=t.intervalo!=null?t.intervalo:''; $('#f_exec').value=t.exec!=null?t.exec:'';
  $('#f_vencfixo').value=t.vencFixo!=null?t.vencFixo:'';
  $('#f_calmeses').value=t.cal&&t.cal.meses!=null?t.cal.meses:''; $('#f_calexec').value=t.cal&&t.cal.exec?t.cal.exec:''; $('#f_calalvo').value=t.cal&&t.cal.alvo?t.cal.alvo:'';
  $('#f_obs').value=t.obs||'';
  if($('#f_tipoControle')){ $('#f_tipoControle').value = (t.tipoVenc==='na')?'na':(t.tipoVenc==='oc'?'oc':'venc'); onTipoControleChange(); }
  $('#btnDelete').style.display=id?'inline-block':'none';
  $('#f_troca').style.display=id?'':'none';
  $('#overlay').classList.add('show');
}
function closeModal(){ $('#overlay').classList.remove('show'); editingId=null; }
function saveModal(){
  const nome=$('#f_nome').value.trim(); if(!nome){ toast('Informe a nomenclatura'); return; }
  const cat=$('#f_cat').value, unit=$('#f_unit').value;
  const cm=num($('#f_calmeses').value), ce=$('#f_calexec').value, ca=$('#f_calalvo').value;
  const modo=$('#f_tipoControle')?$('#f_tipoControle').value:'venc';
  const naoc=(modo==='na'||modo==='oc');
  const common={ nome, grupo:($('#f_grupo').value.trim()||'Diversos'), categoria:cat, unidade:null,
    peca:$('#f_peca').value.trim(), fabricante:$('#f_fab').value.trim(),
    pn:$('#f_pn').value.trim(), sn:$('#f_sn').value.trim(),
    intervalo: naoc?null:num($('#f_intervalo').value), exec: naoc?null:num($('#f_exec').value), vencFixo: naoc?null:num($('#f_vencfixo').value),
    obs:$('#f_obs').value.trim() };
  if(!naoc && ((cm!=null&&ce)||ca)) common.cal={meses:cm,exec:ce||null,alvo:ca||null};
  let idxs=[1];
  if(cat==='motor'||cat==='helice'){ idxs=[...document.querySelectorAll('#f_units .unitchk:checked')].map(c=>+c.value); if(!idxs.length){ toast('Selecione ao menos uma unidade (Motor/Hélice)'); return; } }
  function baseFor(idx){ return naoc? null : deriveBase(cat,unit,idx); }
  function tvFor(b){ return naoc? modo : deriveTipoVenc(b); }
  if(editingId){
    const i=STATE.tarefas.findIndex(x=>x.id===editingId); const old=STATE.tarefas[i]||{};
    const b=baseFor(cat==='celula'?1:idxs[0]);
    const rec=Object.assign({},old,common,{base:b,tipoVenc:tvFor(b)});
    if(naoc||!common.cal) delete rec.cal;
    STATE.tarefas[i]=rec;
  } else {
    idxs.forEach((idx,k)=>{ const b=baseFor(idx); STATE.tarefas.push(Object.assign({},common,{id:'t'+Date.now().toString(36)+k+Math.floor(Math.random()*1e3).toString(36),base:b,tipoVenc:tvFor(b)})); });
  }
  const _wasEdit=!!editingId;
  closeModal(); fillGroupFilters(); renderTable(); saveAll();
  logAction(_wasEdit?'Editou tarefa':'Criou tarefa', nome+' · '+STATE.currentAC);
}
function registrarTroca(){
  if(!editingId){ toast('Salve a tarefa antes de registrar a troca'); return; }
  const t=STATE.tarefas.find(x=>x.id===editingId); if(!t) return;
  const leituraStr=prompt('Leitura do contador na troca (horas/ciclos). Deixe vazio se não se aplica:',''); if(leituraStr===null) return;
  const leitura=num(leituraStr);
  t.peca=$('#f_peca').value.trim(); t.fabricante=$('#f_fab').value.trim(); t.pn=$('#f_pn').value.trim(); t.sn=$('#f_sn').value.trim();
  const data=STATE.hoje||todayISO();
  if(leitura!=null && t.base && t.base!=='calendario' && t.intervalo!=null){ t.exec=leitura; $('#f_exec').value=leitura; }
  if(t.cal) t.cal.exec=data;
  if(t.cal && t.cal.alvo){ const v=prompt('Validade da peça nova (data alvo, dd/mm/aaaa). Deixe vazio para valer só os meses:',''); if(v!==null){ const mm=/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v.trim()); t.cal.alvo = mm ? mm[3]+'-'+String(mm[2]).padStart(2,'0')+'-'+String(mm[1]).padStart(2,'0') : null; $('#f_calalvo').value=t.cal.alvo||''; } }
  t.hist=t.hist||[]; t.hist.push({data, oficina:'🔧 Troca de peça'+(t.peca?' — '+t.peca:'')+(t.fabricante?' ('+t.fabricante+')':''), leitura:leitura, base:t.base, cal:!!t.cal});
  saveAll(); renderTable(); toast('🔧 Troca registrada no histórico');
  logAction('Registrou troca de peça', (t.nome||'')+(t.peca?' — '+t.peca:''));
}
function deleteTask(){
  if(!editingId) return;
  const _t=STATE.tarefas.find(x=>x.id===editingId)||{};
  STATE.tarefas=STATE.tarefas.filter(x=>x.id!==editingId);
  closeModal(); fillGroupFilters(); renderTable(); saveAll();
  logAction('Excluiu tarefa', (_t.nome||'')+' · '+STATE.currentAC);
}

// ---------- EXPORT / IMPORT ----------
function exportJSON(){
  const data={acmaps:STATE.acmaps,frota:STATE.frota,hoje:STATE.hoje,currentAC:STATE.currentAC};
  const blob=new Blob([JSON.stringify(data,null,1)],{type:'application/json'});
  const a=document.createElement('a'); a.href=URL.createObjectURL(blob);
  a.download='JetFor_Mapas.json'; a.click();
}
function importJSON(file){
  const rd=new FileReader();
  rd.onload=()=>{ try{ const d=JSON.parse(rd.result);
    if(d.acmaps){ STATE.acmaps=d.acmaps; STATE.currentAC=(d.currentAC&&d.acmaps[d.currentAC])?d.currentAC:Object.keys(d.acmaps)[0]; STATE.contadores=cur().contadores; STATE.tarefas=cur().tarefas; }
    else { if(d.contadores) STATE.contadores=d.contadores; if(d.tarefas) STATE.tarefas=d.tarefas; }
    if(d.frota) STATE.frota=d.frota;
    if(d.hoje) STATE.hoje=d.hoje;
    buildMapaSubtabs(); renderAll(); if($('#view-inicio').dataset.done) drawFleet(); saveAll(); toast('✔ Importado');
    logAction('Importou dados (JSON)', file&&file.name||'');
  }catch(e){ toast('Arquivo inválido'); } };
  rd.readAsText(file);
}

// ---------- render tudo ----------
function renderAll(){ renderCounters(); fillGroupFilters(); renderTable(); }

// ---------- OBRIGAÇÕES MGM (seção referência) ----------
function renderObrig(){
  const F=window.JETFOR_FREQ; if(!F) return;
  const el=$('#view-obrig');
  const yn = v => v==='SIM' ? '<span class="badge2 sim">SIM</span>' : v==='NÃO' ? '<span class="badge2 nao">NÃO</span>' : esc(v);
  const mk = v => (v==='✓') ? '<td class="c yes">✓</td>' : '<td class="c no">–</td>';
  // frota REAL (nunca mais desatualiza): usa STATE.frota / JETFOR_DASH.fleet
  const fleet=((STATE&&STATE.frota&&STATE.frota.length)?STATE.frota:((window.JETFOR_DASH&&window.JETFOR_DASH.fleet)||[])).filter(f=>!f.fora);
  const enqShort = e => (e||'').replace('135.411','')||'—';
  const sascMats = fleet.filter(f=>f.sasc).map(f=>f.mat).join(', ')||'—';

  // 1) Frota e enquadramento
  let frota = `<div class="panel"><h2><span class="tag">1</span> Frota e enquadramento SASC</h2><div class="pbody">
    <p class="lead">Classificação pela configuração de assentos certificada no TCDS (10+ assentos, excluindo piloto ⇒ RBAC 135.411(a)(2) ⇒ entra no SASC/PMAC).</p>
    <div class="tblwrap"><table class="ref"><thead><tr>${F.frotaHead.map(h=>`<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>`;
  fleet.forEach(f=>{
    const row=[f.mat||'—', f.modelo||'—', f.tcds||'a levantar', f.assentos||'—', enqShort(f.enq), f.sasc?'SIM':'NÃO', f.sasc?'Aprovado (PMAC)':'Fabricante', f.obs||''];
    frota+=`<tr>${row.map((c,i)=> i===5?`<td>${yn(c)}</td>`:`<td>${esc(c)}</td>`).join('')}</tr>`;
  });
  frota+=`</tbody></table></div></div></div>`;

  // 2) Atividades e frequências (matriz por aeronave) — marcações calculadas pela frota real
  const acCols=fleet.map(f=>`<th style="writing-mode:vertical-rl;transform:rotate(180deg);white-space:nowrap;font-size:10px">${esc(f.mat||'')}</th>`).join('');
  function ativBlock(title,rows,scope){
    let h=`<tr class="subhdr"><td colspan="${5+fleet.length}">${title}</td></tr>`;
    rows.forEach(r=>{
      const marks=fleet.map(f=> (scope==='geral' || f.sasc) ? '✓' : '–');
      h+=`<tr><td class="c">${esc(r.n)}</td><td>${esc(r.atividade)}</td><td>${esc(r.freq)}</td>`+
        `<td>${esc(r.base)}</td><td>${esc(r.aplic)}</td>${marks.map(mk).join('')}</tr>`;
    });
    return h;
  }
  let ativ=`<div class="panel"><h2><span class="tag">2</span> Atividades e frequências — por aeronave</h2><div class="pbody">
    <p class="lead">Atividades gerais valem para toda a frota. As do PMAC/SASC valem só para a frota SASC (10+ assentos): <b>${esc(sascMats)}</b>.</p>
    <div class="tblwrap"><table class="ref matrix"><thead><tr>
      <th>Nº</th><th>Atividade</th><th>Frequência</th><th>Base normativa</th><th>Aplicabilidade</th>${acCols}
    </tr></thead><tbody>`;
  ativ+=ativBlock('ATIVIDADES GERAIS — TODA A FROTA',F.gerais,'geral');
  ativ+=ativBlock('ATIVIDADES SOMENTE DA FROTA SASC (10+ assentos)',F.sasc,'sasc');
  ativ+=`</tbody></table></div></div></div>`;

  // 3) Aplicabilidade MGM (10 elementos PMAC)
  let aplic=`<div class="panel"><h2><span class="tag">3</span> Aplicabilidade — 10 elementos do PMAC no MGM</h2><div class="pbody">
    <div class="tblwrap"><table class="ref"><thead><tr><th>Elemento do PMAC</th><th>Capítulo do MGM</th><th>Base</th></tr></thead><tbody>`;
  F.aplic.forEach(r=>{ aplic+=`<tr><td>${esc(r[0])}</td><td>${esc(r[1])}</td><td>${esc(r[2])}</td></tr>`; });
  aplic+=`</tbody></table></div></div></div>`;

  // 4) Metodologia
  let met=`<div class="panel"><h2><span class="tag">4</span> Metodologia e fases</h2><div class="pbody"><ul class="metod">`;
  F.metod.slice(1).forEach(l=>{ if(l && !l.startsWith('METODOLOGIA')) met+=`<li>${esc(l)}</li>`; });
  met+=`</ul></div></div>`;

  el.innerHTML = frota+ativ+aplic+met+
    `<p class="muted" style="font-size:11px;text-align:center">Fonte: MGM Rev 9.01 · IS 120-016 · RBAC 135.411/415/417 — documento de apoio, confira sempre a revisão vigente.</p>`;
  el.dataset.done='1';
}
// ---------- IIO (bloco detalhado, MGM 8.4.13) ----------
function iioHtml(){
  const I=window.JETFOR_IIO; if(!I) return '';
  let h=`<div class="comobox"><b>O que é IIO:</b> ${esc(I.definicao)}</div>`;
  h+=`<div class="iio-regra"><b>⚠ Regra de ouro:</b> ${esc(I.regraOuro)}</div>`;
  h+=`<div class="proc" style="border-left-color:#2E7D32"><b>Quem autoriza / certifica os inspetores de IIO (MGM 2.8.2):</b>
    <p style="margin:6px 0 4px">A responsabilidade de <b>autorizar e controlar</b> os inspetores de IIO é da <b>JetFor (operador)</b> — <b>inclusive quando o inspetor é de uma oficina contratada</b>. A ANAC certifica a habilitação do mecânico e a oficina 145 o qualifica internamente; mas, para o programa de IIO da JetFor, cabe ao operador:</p>
    <ul>
      <li><b>Exigir a relação atualizada</b> dos inspetores qualificados de cada provedor (nome, cargo/título e escopo autorizado) — lista que fica sempre à disposição da ANAC.</li>
      <li><b>Certificar a independência</b>: o inspetor de IIO deve ser separado das demais funções de manutenção e <b>não pode ser o mecânico que executou o serviço</b> (dupla inspeção).</li>
      <li><b>Treinar</b> os inspetores das contratadas nos procedimentos de IIO (a cargo do Gerente de Manutenção).</li>
      <li><b>Designar por escrito</b> cada inspetor (formulário <i>Designação de Inspetores</i>, MGM 8.4.3), descrevendo responsabilidades, autoridade e limitações.</li>
    </ul>
    <div class="hint">Em resumo: a JetFor não emite a licença do profissional, mas é ela quem <b>valida, treina, designa por escrito e responde pela independência</b> dos inspetores de IIO — mesmo os das oficinas contratadas.</div></div>`;
  h+=`<div class="proc"><b>Códigos de requisito:</b><ul class="cods">`+
     I.codigos.map(c=>`<li><span class="cod">${esc(c.c)}</span> ${esc(c.t)}</li>`).join('')+`</ul></div>`;
  h+=`<div class="proc"><b>Lista de IIO por sistema (MGM 8.4.13 · Tabela 8.2):</b><div class="iiogrid">`;
  I.sistemas.forEach(s=>{
    h+=`<div class="iiosis"><div class="iiosis-t">${esc(s.sis)}</div>`+
       s.itens.map(it=>`<div class="iioitem"><span>${esc(it[0])}</span><span class="cod2">${esc(it[1])}</span></div>`).join('')+
       `</div>`;
  });
  h+=`</div></div>`;
  h+=`<div class="iio2col"><div class="iiobox nao"><b>❌ O que NÃO é IIO:</b><ul>`+
     I.naoIIO.map(x=>`<li>${esc(x)}</li>`).join('')+`</ul></div>`;
  h+=`<div class="iiobox sim"><b>✅ Vira IIO quando:</b><ul>`+
     I.viraIIO.map(x=>`<li>${esc(x)}</li>`).join('')+`</ul></div></div>`;
  return h;
}
function atvToolBtn(a){
  if(!a.tool) return '';
  const map={confiab:{label:'▶ Abrir módulo de Confiabilidade',fn:'openConfiab(\'freq\')'}};
  const t=map[a.tool]; if(!t) return '';
  return `<div class="atvtool"><button class="btn p atvtoolbtn" onclick="event.stopPropagation();${t.fn}">${t.label}</button></div>`;
}
function detalheAtiv(a){
  let h;
  if(/\bIIO\b/.test(a.atv) && window.JETFOR_IIO) h=iioHtml();
  else if(a.comoHtml) h=a.comoHtml;
  else h=`<div class="comobox"><b>Como fazer:</b> ${esc(a.como||'—')}</div>`;
  return h + atvToolBtn(a);
}

// ---------- INÍCIO (Dashboard da frota) ----------
function matchAcmapKey(f){
  const am=STATE.acmaps||{};
  for(const k in am){ if(am[k].aeronave && am[k].aeronave.matricula && am[k].aeronave.matricula===f.mat) return k; }
  for(const k in am){ if(am[k].aeronave && f.modelo && am[k].aeronave.modelo===f.modelo) return k; }
  return null;
}
// ---------- PÁGINA INICIAL (layout "JetFor Frota", v67) ----------
// Os números saem do MESMO cálculo do mapa (computeWith + WARN). Nada aqui muda o cálculo.
const UNIT_TXT={h:'h',pou:'pousos',cic:'ciclos'};
function _urg(c){
  // item mais crítico de uma tarefa: menor razão disp/limiar entre a parte numérica e a de calendário
  let best=null;
  if(c.num && c.num.disp!=null){ const w=WARN[c.num.unit]||50; best={disp:c.num.disp,unit:c.num.unit,r:c.num.disp/w}; }
  if(c.cal && c.cal.disp!=null){ const r=c.cal.disp/WARN.dias; if(!best||r<best.r) best={disp:c.cal.disp,unit:'d',r:r}; }
  return best;
}
function _fmtDisp(u){ if(!u) return '—'; return u.unit==='d' ? u.disp+' d' : fmtN(u.disp,0)+' '+(UNIT_TXT[u.unit]||u.unit); }
function _taskSub(t){
  const cat=CAT_LABEL[t.categoria]||'';
  const parts=[];
  if(t.base && t.base!=='calendario' && t.intervalo!=null){ const u=baseUnit(t.base); parts.push('a cada '+fmtN(t.intervalo,0)+' '+(UNIT_TXT[u]||'h')); }
  if(t.cal && t.cal.meses) parts.push(t.cal.meses+' meses');
  return [cat||(t.base==='calendario'?'Calendário':''), parts.join(' / ')].filter(Boolean).join(' · ');
}
// status completo de uma aeronave (contagens + item mais urgente + lista de itens)
function fleetStatus(ac){
  const m=STATE.acmaps[ac]; if(!m) return null;
  const C=m.contadores||{}; const hoje=STATE.hoje||todayISO();
  const tarefas=(m.tarefas||[]).filter(t=>t.categoria!=='ica');
  if(!tarefas.length) return null;
  let od=0,wn=0,ok=0; const itens=[];
  tarefas.forEach(t=>{
    const c=computeWith(t,C,hoje);
    if(c.status==='od') od++; else if(c.status==='wn') wn++; else ok++;
    const u=_urg(c); if(u) itens.push({ac:ac,t:t,st:c.status,u:u});
  });
  itens.sort((a,b)=>a.u.r-b.u.r);
  return {od,wn,ok,total:tarefas.length,prox:itens[0]||null,itens:itens};
}
function _sev(s){ return !s?'na':s.od?'od':s.wn?'wn':'ok'; }
const _SEVRANK={od:0,wn:1,ok:2,na:3};
// ----- SASC do mês -----
const _FERIADOS_FIXOS=['01-01','04-21','05-01','09-07','10-12','11-02','11-15','11-20','12-25'];
function _diaUtil(d){ const w=d.getDay(); if(w===0||w===6) return false; const k=String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); return !_FERIADOS_FIXOS.includes(k); }
function _decimoDiaUtil(ano,mes){ const d=new Date(ano,mes,1); let n=0; while(true){ if(_diaUtil(d)){ n++; if(n===10) return new Date(d); } d.setDate(d.getDate()+1); } }
const _MESES=['janeiro','fevereiro','março','abril','maio','junho','julho','agosto','setembro','outubro','novembro','dezembro'];
function _rsiRef(){ const h=new Date(); const r=new Date(h.getFullYear(),h.getMonth()-1,1); return {key:r.getFullYear()+'-'+String(r.getMonth()+1).padStart(2,'0'), nome:_MESES[r.getMonth()], prazo:_decimoDiaUtil(h.getFullYear(),h.getMonth())}; }
function _podeEditar(){ const u=window.CURRENT_USER; return !window.AUTH_ENABLED || !u || u.papel!=='leitor'; }
function rsiToggle(){
  const r=_rsiRef(); STATE.rsiEnvios=STATE.rsiEnvios||{};
  if(STATE.rsiEnvios[r.key]){ if(!window.confirm('Desmarcar o RSI de '+r.nome+' como enviado?')) return; delete STATE.rsiEnvios[r.key]; logAction('Desmarcou RSI como enviado', r.key); }
  else { STATE.rsiEnvios[r.key]={em:new Date().toISOString(), por:(window.CURRENT_USER&&window.CURRENT_USER.nome)||''}; logAction('Marcou RSI como enviado', r.key); }
  saveLocal();
  if(ONLINE && DB){ acDoc('_geral').update({rsiEnvios:STATE.rsiEnvios,updatedAt:new Date().toISOString()}).then(()=>toast('✔ RSI atualizado na nuvem')).catch(e=>toast('⚠ '+(e.message||e))); }
  drawFleet();
}
function _sascMes(){
  const out=[]; const hoje=new Date(); hoje.setHours(0,0,0,0);
  // 1) RSI do mês anterior (RBAC 135.417)
  const r=_rsiRef(); const env=(STATE.rsiEnvios||{})[r.key];
  const pz=r.prazo.toLocaleDateString('pt-BR');
  if(env){ out.push({sev:'ok',t:`RSI de ${r.nome} enviado`,s:`Marcado em ${new Date(env.em).toLocaleDateString('pt-BR')}${env.por?' por '+esc(env.por):''} · RBAC 135.417`,act:'desfazer'}); }
  else{
    const atras=hoje>r.prazo; const dias=Math.round((r.prazo-hoje)/86400000);
    out.push({sev:atras?'od':'wn',t:`RSI de ${r.nome}${atras?' atrasado':''}`,s:`${atras?'Prazo era':'Prazo:'} ${pz} (10º dia útil)${!atras?(dias===0?' · vence hoje':' · faltam '+dias+' dia(s)'):''} · RBAC 135.417`,act:'marcar'});
  }
  // 2) Comitê SASC (reunião trimestral: mar, jun, set, dez)
  const m=hoje.getMonth(); const trim=[2,5,8,11];
  if(trim.includes(m)) out.push({sev:'wn',t:'Reunião trimestral do Comitê SASC',s:`Realizar em ${_MESES[m]} · MGM 5.6.2`});
  else { const nx=trim.find(x=>x>m); const prox=nx==null?2:nx; const vizinho=(prox===(m+1)%12);
    out.push({sev:vizinho?'wn':'ok',t:'Reunião trimestral do Comitê SASC',s:`${vizinho?'Agendar para':'Próxima em'} ${_MESES[prox]} · MGM 5.6.2`}); }
  // 3) Níveis de alerta (mesma regra da tela Níveis de Alerta)
  const cfg=niveisCfg();
  const cut=new Date(); cut.setMonth(cut.getMonth()-(cfg.janela||12)); const cutISO=cut.toISOString().slice(0,10);
  const win=(STATE.confiab||[]).filter(x=>(x.data||'')>=cutISO);
  const byAta={}; win.forEach(x=>{ const k=x.ata||'—'; (byAta[k]=byAta[k]||[]).push(x); });
  let nV=0,nA=0; Object.values(byAta).forEach(l=>{ if(l.some(x=>_niveisSens(x.tipo))||l.length>=(cfg.vermelho||3)) nV++; else if(l.length>=(cfg.amarelo||2)) nA++; });
  if(!win.length) out.push({sev:'na',t:'Níveis de alerta sem ocorrências',s:`Nenhuma ocorrência lançada em ${cfg.janela||12} meses · Confiabilidade`,go:'niveis'});
  else if(nV) out.push({sev:'od',t:`${nV} ATA(s) em vermelho nos níveis de alerta`,s:`${nA?nA+' em amarelo · ':''}Janela de ${cfg.janela||12} meses · por ATA`,go:'niveis'});
  else if(nA) out.push({sev:'wn',t:`${nA} ATA(s) em amarelo nos níveis de alerta`,s:`Janela de ${cfg.janela||12} meses · por ATA`,go:'niveis'});
  else out.push({sev:'ok',t:'Níveis de alerta dentro do limite',s:`${win.length} ocorrência(s) em ${cfg.janela||12} meses · por ATA`,go:'niveis'});
  return out;
}
function drawFleet(){
  const el=$('#view-inicio'); if(!el || !el.dataset.done) return;
  const fleet=STATE.frota||[], ats=window.JETFOR_DASH.atividades;
  // auto-vincula cada card ao mapa correspondente (por matrícula ou modelo)
  fleet.forEach(f=>{ if(!f.mapa){ const k=matchAcmapKey(f); if(k) f.mapa=k; } });
  // v71: só as aeronaves liberadas para o usuário (permissões por aeronave)
  const _acOkF=f=>(typeof acVisivel!=='function') || acVisivel(f.mapa||f.mat);
  const todos=fleet.map((f,i)=>{ const s=(f.mapa&&STATE.acmaps[f.mapa])?fleetStatus(f.mapa):null; return {f,i,s,sev:f.fora?'fora':_sev(s)}; }).filter(r=>_acOkF(r.f));
  // v73: aeronave retirada na Gestão da Frota (MGM 2.9) continua com card, mas fora das contas
  const rows=todos.filter(r=>!r.f.fora), foraRows=todos.filter(r=>r.f.fora);
  const comMapa=rows.filter(r=>r.s);
  const totOd=comMapa.reduce((a,r)=>a+r.s.od,0), totWn=comMapa.reduce((a,r)=>a+r.s.wn,0);
  const emDia=comMapa.filter(r=>r.sev==='ok').length;
  const nS=rows.filter(r=>r.f.sasc).length;
  const g=ats.filter(a=>a.escopo==='Geral').length, sA=ats.length-g;
  // cabeçalho
  const d=new Date(); const dt=d.toLocaleDateString('pt-BR',{weekday:'long',day:'numeric',month:'long',year:'numeric'});
  $('#hmDate').textContent=dt.charAt(0).toUpperCase()+dt.slice(1);
  const odRows=comMapa.filter(r=>r.sev==='od').sort((a,b)=>b.s.od-a.s.od || b.s.wn-a.s.wn || ((a.s.prox&&b.s.prox)? a.s.prox.u.r-b.s.prox.u.r:0));
  const wnRows=comMapa.filter(r=>r.sev==='wn');
  let lead;
  if(odRows.length){ const p=odRows[0]; lead=`<strong>${odRows.length} aeronave${odRows.length>1?'s':''} com itens vencidos.</strong> Comece pela ${esc(p.f.mat)}, que tem ${p.s.od} ${p.s.od>1?'itens vencidos':'item vencido'}${p.s.wn?` e ${p.s.wn} próximo${p.s.wn>1?'s':''} do vencimento`:''}.`; }
  else if(wnRows.length){ lead=`<b class="hm-wntxt">Nada vencido.</b> ${wnRows.length} aeronave${wnRows.length>1?'s têm':' tem'} itens próximos do vencimento.`; }
  else lead= comMapa.length? '<b class="hm-oktxt">Toda a frota com mapa está em dia.</b>' : 'Nenhuma aeronave com mapa cadastrado ainda.';
  $('#hmLead').innerHTML=lead;
  $('#hmAtv').innerHTML=`${ats.length} atividades cadastradas: ${g} gerais e ${sA} do SASC. <a href="#" id="hmLnkAtv">Ver atividades e frequências →</a>`;
  $('#hmLnkAtv').addEventListener('click',e=>{e.preventDefault(); switchView('freq');});
  // KPIs
  $('#hmKpis').innerHTML=[
    ['od',totOd,'','Itens vencidos na frota'],
    ['wn',totWn,'',`Próximos do vencimento (${WARN.h} h · ${WARN.pou} pousos/ciclos · ${WARN.dias} dias)`],
    ['ok',emDia,` de ${comMapa.length}`,'Aeronaves com mapa totalmente em dia'],
    ['sasc',nS,` de ${rows.length}`,'Aeronaves no SASC (≥10 assentos)']
  ].map(k=>`<div class="hm-kpi ${k[0]}"><div class="n">${k[1]}<small>${k[2]}</small></div><div class="l">${k[3]}</div></div>`).join('');
  // filtros
  const nAtt=rows.filter(r=>r.sev==='od'||r.sev==='wn').length;
  const F=el.dataset.filtro||'all';
  $('#hmFilters').innerHTML=[['all',`Todas (${rows.length})`],['att',`Precisam de atenção (${nAtt})`],['sasc',`SASC (${nS})`]].concat(foraRows.length?[['fora',`Fora da frota (${foraRows.length})`]]:[])
    .map(x=>`<button class="hm-chip" type="button" data-f="${x[0]}" aria-pressed="${F===x[0]}">${x[1]}</button>`).join('');
  $('#hmFilters').querySelectorAll('[data-f]').forEach(b=>b.addEventListener('click',()=>{ el.dataset.filtro=b.dataset.f; drawFleet(); }));
  // cards (problemas primeiro)
  const sorted=[...rows].sort((a,b)=>_SEVRANK[a.sev]-_SEVRANK[b.sev] || (a.s&&b.s? (b.s.od-a.s.od) || (b.s.wn-a.s.wn) || ((a.s.prox&&b.s.prox)? a.s.prox.u.r-b.s.prox.u.r:0) : 0));
  const vis= F==='fora' ? foraRows : sorted.filter(r=> F==='att'?(r.sev==='od'||r.sev==='wn') : F==='sasc'? !!r.f.sasc : true).concat(F==='all'?foraRows:[]);
  const card=r=>{
    const f=r.f, s=r.s, i=r.i;
    const temMapa=!!(f.mapa&&STATE.acmaps[f.mapa]);
    const st = r.sev==='fora' ? '<span class="hm-st na">Fora da frota</span>' : r.sev==='na' ? `<span class="hm-st na">${temMapa?'Sem tarefas':'Sem mapa'}</span>`
      : r.sev==='od' ? `<span class="hm-st od">${s.od} vencida${s.od>1?'s':''}</span>`
      : r.sev==='wn' ? `<span class="hm-st wn">${s.wn} próxima${s.wn>1?'s':''}</span>`
      : '<span class="hm-st ok">Em dia</span>';
    const pct=n=>(n/s.total*100).toFixed(1)+'%';
    const body = s ? `
      <div class="hm-bar" aria-hidden="true"><i class="b-od" style="width:${pct(s.od)}"></i><i class="b-wn" style="width:${pct(s.wn)}"></i><i class="b-ok" style="width:${pct(s.ok)}"></i></div>
      <div class="hm-legend"><span><b>${s.od}</b> vencidas</span><span><b>${s.wn}</b> próximas</span><span><b>${s.ok}</b> em dia</span></div>
      ${s.prox?`<div class="hm-next"><div><div class="lbl">Próximo vencimento</div><div class="what">${esc(s.prox.t.nome||'')}</div></div><div class="val ${s.prox.st}">${_fmtDisp(s.prox.u)}</div></div>`:''}
      <div class="hm-open">Abrir mapa de manutenção →</div>`
      : (f.mapa&&STATE.acmaps[f.mapa]) ? `<div class="hm-nomap">Mapa criado, ainda sem tarefas. Abra o mapa para cadastrar as tarefas ou importar a planilha.</div><div class="hm-open">Abrir mapa de manutenção →</div>`
      : `<div class="hm-nomap">Mapa ainda não cadastrado. Cadastre para acompanhar os vencimentos desta aeronave.</div>${typeof mnCardHtml==='function'?mnCardHtml(f,i):''}`;
    const foraTxt = f.fora ? `<div class="hm-nomap hm-foratxt">Aeronave fora da frota${f.fora.data?' desde '+esc(fmtDate(new Date(f.fora.data+'T00:00:00'))):''}${f.fora.rev?' (Gestão da Frota, rev. '+esc(f.fora.rev)+')':''}. O mapa e o histórico continuam guardados.</div>` : '';
    return `<article class="hm-ac ${(s||temMapa)?'clik':''}${f.fora?' hm-fora':''}" tabindex="0" data-i="${i}" data-sev="${r.sev}" aria-label="${esc(f.mat)}, ${esc(f.modelo)}${f.fora?', fora da frota':''}">
      <div class="hd"><div><div class="mat">${esc(f.mat)}</div><div class="model">${esc(f.modelo)}</div></div>
        <div class="hdr-right">${st}<button class="hm-kebab no-print" type="button" aria-label="Opções da ${esc(f.mat)}" aria-haspopup="menu">⋯</button>
          <div class="hm-menu" role="menu" hidden><button type="button" role="menuitem" data-edit="${i}">✎ Editar aeronave</button><button type="button" role="menuitem" class="danger" data-del="${i}">🗑 Remover aeronave</button></div></div></div>
      ${foraTxt}<div class="hm-tags"><span class="hm-tag ${f.sasc?'sasc':''}">${f.sasc?'SASC':'Não-SASC'}</span><span class="hm-tag mono">RBAC ${esc(f.enq)}</span></div>
      ${typeof hrCardHtml==='function'?hrCardHtml(f,i):''}
      ${body}
      <details class="hm-det"><summary>Detalhes técnicos</summary><dl><dt>TCDS</dt><dd>${esc(f.tcds)}</dd><dt>Assentos (excl. piloto)</dt><dd>${esc(f.assentos)}</dd><dt>Observação</dt><dd>${esc(f.obs)}</dd></dl></details>
    </article>`;
  };
  $('#dashFleet').innerHTML = (vis.length? vis.map(card).join('') : '<div class="hm-empty">Nenhuma aeronave neste filtro.</div>');
  const openFromCard=i=>{ const f=fleet[i]; if(f&&f.mapa&&STATE.acmaps[f.mapa]) openMap(f.mapa); else toast('Mapa ainda não disponível para esta aeronave'); };
  const closeMenus=()=>$('#dashFleet').querySelectorAll('.hm-menu').forEach(m=>m.hidden=true);
  $('#dashFleet').querySelectorAll('.hm-ac').forEach(c=>{
    c.addEventListener('click',e=>{
      if(e.target.closest('.hm-kebab')){ const m=c.querySelector('.hm-menu'); const was=m.hidden; closeMenus(); m.hidden=!was; return; }
      const hb=e.target.closest('[data-horas]'); if(hb){ closeMenus(); abrirHoras(+hb.dataset.horas); return; }
      const cm=e.target.closest('[data-criarmapa]'); if(cm){ closeMenus(); abrirCriarMapa(+cm.dataset.criarmapa); return; }
      const ed=e.target.closest('[data-edit]'); if(ed){ closeMenus(); openAcModal(+ed.dataset.edit); return; }
      const dl=e.target.closest('[data-del]'); if(dl){ closeMenus(); delAc(+dl.dataset.del); return; }
      if(e.target.closest('details')) return;
      closeMenus(); if(c.classList.contains('clik')) openFromCard(+c.dataset.i); else toast('Mapa ainda não disponível para esta aeronave');
    });
    c.addEventListener('keydown',e=>{ if((e.key==='Enter'||e.key===' ')&&e.target===c){ e.preventDefault(); c.click(); } });
  });
  // próximos vencimentos da frota (vencidos e próximos primeiro; completa com os seguintes)
  const all=[]; comMapa.forEach(r=>r.s.itens.forEach(x=>all.push(Object.assign({mat:r.f.mat,mapa:r.f.mapa},x))));
  all.sort((a,b)=>a.u.r-b.u.r);
  const top=all.slice(0,8);
  $('#hmDue').innerHTML = top.length ? top.map(x=>`<li data-map="${esc(x.mapa)}" tabindex="0"><span class="m">${esc(x.mat)}</span><span class="t">${esc(x.t.nome||'')}<small>${esc(_taskSub(x.t))}</small></span><span class="v ${x.st}">${_fmtDisp(x.u)}</span></li>`).join('')
    : '<li class="hm-none">Nenhum vencimento calculado.</li>';
  $('#hmDue').querySelectorAll('li[data-map]').forEach(li=>{ const go=()=>openMap(li.dataset.map); li.addEventListener('click',go); li.addEventListener('keydown',e=>{ if(e.key==='Enter'){ e.preventDefault(); go(); } }); });
  // SASC do mês
  $('#hmSascT').textContent='SASC em '+_MESES[new Date().getMonth()];
  const pode=_podeEditar();
  $('#hmSasc').innerHTML=_sascMes().map(x=>`<li><span class="dot ${x.sev}"></span><span class="t">${x.t}<small>${x.s}</small>
      ${x.act==='marcar'&&pode?'<button class="hm-link no-print" type="button" data-rsi="1">✓ Marcar como enviado</button>':''}
      ${x.act==='desfazer'&&pode?'<button class="hm-link muted no-print" type="button" data-rsi="1">Desmarcar</button>':''}
      ${x.go?'<button class="hm-link no-print" type="button" data-go="niveis">Ver níveis de alerta →</button>':''}</span></li>`).join('');
  $('#hmSasc').querySelectorAll('[data-rsi]').forEach(b=>b.addEventListener('click',rsiToggle));
  $('#hmSasc').querySelectorAll('[data-go]').forEach(b=>b.addEventListener('click',()=>{ switchView('sasc'); sascShow('alerta'); }));
}
function renderInicio(){
  const D=window.JETFOR_DASH; if(!D) return;
  if(!STATE.frota) STATE.frota=D.fleet.map(x=>Object.assign({},x));
  const el=$('#view-inicio'); if(el.dataset.done){ drawFleet(); return; }
  el.innerHTML=`
    <section class="hm-top">
      <div>
        <div class="hm-date" id="hmDate"></div>
        <h1>Frota JetFor</h1>
        <p class="hm-lead" id="hmLead"></p>
        <p class="hm-atv" id="hmAtv"></p>
      </div>
      <button class="hm-btn primary no-print" id="btnAddAc" type="button">＋ Adicionar aeronave</button>
    </section>
    <section class="hm-kpis" id="hmKpis" aria-label="Resumo da frota"></section>
    <div class="hm-grid">
      <section aria-labelledby="hmFrotaH">
        <div class="hm-sech"><h2 id="hmFrotaH">Aeronaves</h2><div class="hm-filters no-print" id="hmFilters" role="group" aria-label="Filtrar aeronaves"></div></div>
        <div class="hm-fleet" id="dashFleet"></div>
      </section>
      <aside class="hm-side">
        <section class="hm-panel" aria-labelledby="hmDueH"><h3 id="hmDueH">Próximos vencimentos</h3><ul class="hm-due" id="hmDue"></ul></section>
        <section class="hm-panel" aria-labelledby="hmSascT"><h3 id="hmSascT">SASC do mês</h3><ul class="hm-ob" id="hmSasc"></ul></section>
      </aside>
    </div>`;
  $('#btnAddAc').addEventListener('click',()=>openAcModal(null));
  document.addEventListener('click',e=>{ if(!e.target.closest('.hdr-right')) document.querySelectorAll('#dashFleet .hm-menu').forEach(m=>m.hidden=true); });
  el.dataset.done='1';
  drawFleet();
}

function renderFreq(){
  const D=window.JETFOR_DASH; if(!D) return;
  const el=$('#view-freq'); if(el.dataset.done) return;
  const ats=D.atividades;
  el.innerHTML=`
    <h2>Atividades &amp; Frequências</h2>
    ${D.modeloOperacional?`<div class="modelobox"><b>Modelo operacional:</b> ${esc(D.modeloOperacional)}</div>`:''}
    <div class="mantabs" id="dManTabs"></div>
    <div class="filters">
      <select id="dEsc"><option value="">Escopo: todos</option><option value="Geral">Geral (toda a frota)</option><option value="SASC">Somente SASC</option></select>
      <select id="dResp"><option value="">Responsável: todos</option><option value="JetFor">JetFor (controle)</option><option value="Oficina 145">Oficina 145</option><option value="ambos">JetFor + Oficina</option></select>
      <select id="dFreq"></select>
      <input id="dBusca" placeholder="Buscar atividade ou norma..."/>
    </div>
    <div class="tblwrap"><table class="dash"><thead><tr><th style="width:38%">Atividade</th><th>Frequência</th><th>Base</th><th>Escopo</th><th>Responsável</th></tr></thead><tbody id="dTb"></tbody></table></div>
    <div class="note" id="dCount"></div>
    <div class="note"><b>Como ler:</b> atividades <span class="tag g">Geral</span> valem para toda a frota; <span class="tag s">SASC</span> só para aeronaves 10+ assentos. <b>Responsável:</b> <span class="rtag jf">JetFor</span> = controle/administração feito internamente; <span class="rtag of">Oficina 145</span> = execução física por oficina contratada; <span class="rtag amb">JetFor + Oficina</span> = JetFor controla e a oficina executa. Clique numa linha para ver o "como fazer".</div>`;
  // filtros atividades
  const freqs=[...new Set(ats.map(a=>a.freq))];
  $('#dFreq').innerHTML='<option value="">Frequência: todas</option>'+freqs.map(x=>`<option>${esc(x)}</option>`).join('');
  const MAN_LBL={MGSO:'MGSO — Seg. Operacional',PTM:'PTM — Trein. Manutenção',PTO:'PTO — Trein. Operacional',MGO:'MGO — Ger. Operações'};
  const mans=[...new Set(ats.map(a=>a.manual).filter(Boolean))];
  // abas por manual (Todas · Base · MGSO · PTM · PTO · MGO)
  let manFilter='';
  const tabsDef=[['','Todas',ats.length],['__base','Base (MGM/RBAC)',ats.filter(a=>!a.manual).length]]
    .concat(mans.map(m=>[m,m,ats.filter(a=>a.manual===m).length]));
  $('#dManTabs').innerHTML=tabsDef.map(t=>`<button class="mantab${t[0]===''?' on':''}" data-man="${esc(t[0])}" title="${esc(MAN_LBL[t[0]]||'')}">${esc(t[1])} <span class="mtcount">${t[2]}</span></button>`).join('');
  $('#dManTabs').querySelectorAll('.mantab').forEach(b=>b.addEventListener('click',()=>{
    manFilter=b.dataset.man;
    $('#dManTabs').querySelectorAll('.mantab').forEach(x=>x.classList.toggle('on',x===b));
    draw();
  }));
  function respTag(resp){
    if(!resp) return '';
    const jf=resp.includes('JetFor'), of=resp.includes('Oficina');
    const cls = jf&&of?'amb':jf?'jf':'of';
    return `<span class="rtag ${cls}">${esc(resp)}</span>`;
  }
  function draw(){
    const esc_=$('#dEsc').value, fq=$('#dFreq').value, rf=$('#dResp').value, mn=manFilter, q=($('#dBusca').value||'').toLowerCase();
    const rows=ats.filter(a=>{
      if(esc_&&a.escopo!==esc_) return false;
      if(mn){ if(mn==='__base'){ if(a.manual) return false; } else if(a.manual!==mn) return false; }
      if(fq&&a.freq!==fq) return false;
      if(rf){
        if(rf==='ambos'){ if(!(a.resp&&a.resp.includes('JetFor')&&a.resp.includes('Oficina'))) return false; }
        else if(rf==='JetFor'){ if(a.resp!=='JetFor') return false; }
        else if(rf==='Oficina 145'){ if(a.resp!=='Oficina 145') return false; }
      }
      if(q&&!(a.atv.toLowerCase().includes(q)||a.base.toLowerCase().includes(q)||(a.resp||'').toLowerCase().includes(q)||(a.manual||'').toLowerCase().includes(q))) return false;
      return true;
    });
    $('#dTb').innerHTML=rows.map((a,i)=>{
      const temComo=!!a.como;
      const manChip=a.manual?` <span class="manchip m${esc(a.manual)}">${esc(a.manual)}</span>`:'';
      return `<tr class="atvrow ${temComo?'expandable':''}" data-i="${i}">
        <td><span class="caret">${temComo?'▸':''}</span>${esc(a.atv)}${manChip}</td>
        <td class="freq">${esc(a.freq)}</td><td>${esc(a.base)}</td>
        <td><span class="tag ${a.escopo==='SASC'?'s':'g'}">${a.escopo}</span></td>
        <td>${respTag(a.resp)}</td></tr>
        <tr class="atvdet" data-di="${i}" style="display:none"><td colspan="5">
          ${detalheAtiv(a)}</td></tr>`;
    }).join('')||'<tr><td colspan="5" style="color:#999">Nenhuma atividade com esses filtros.</td></tr>';
    $('#dTb').querySelectorAll('tr.expandable').forEach(tr=>{
      tr.addEventListener('click',()=>{
        const i=tr.dataset.i, det=$('#dTb').querySelector(`tr.atvdet[data-di="${i}"]`);
        const open=det.style.display!=='none';
        det.style.display=open?'none':'';
        tr.classList.toggle('open',!open);
        const c=tr.querySelector('.caret'); if(c) c.textContent=open?'▸':'▾';
      });
    });
    $('#dCount').textContent=rows.length+' de '+ats.length+' atividades exibidas. Clique numa linha para ver como fazer.';
  }
  ['dEsc','dFreq','dResp'].forEach(id=>$('#'+id).addEventListener('change',draw));
  $('#dBusca').addEventListener('input',draw);
  draw();
  el.dataset.done='1';
}

// ================= MÓDULO CONFIABILIDADE (SASC · MGM 5.6 / IS 120-016) =================
const CONFIAB_ATA=[['21','Ar condicionado'],['22','Piloto automático'],['23','Comunicações'],['24','Elétrico'],['25','Equip./Interiores'],['26','Proteção contra fogo'],['27','Comandos de voo'],['28','Combustível'],['29','Hidráulico'],['30','Proteção gelo/chuva'],['31','Instrumentos'],['32','Trem de pouso'],['33','Luzes'],['34','Navegação'],['35','Oxigênio'],['36','Pneumático'],['49','APU'],['52','Portas'],['56','Janelas'],['71','Grupo motopropulsor'],['72','Motor'],['73','Combustível do motor'],['74','Ignição'],['77','Indicação do motor'],['79','Óleo'],['80','Partida']];
const CONFIAB_TIPOS=['Reporte de piloto (PIREP)','Remoção não programada','Atraso / Cancelamento (mecânico)','Desligamento de motor em voo (IFSD)','Consumo de óleo','Pane / discrepância em manutenção','Outro'];

let CONFIAB_FROM='freq';
function openConfiab(from){
  if(from) CONFIAB_FROM=from;
  ['inicio','freq','mapa','obrig','sasc','forms','geral','oficinas'].forEach(v=>{ const el=$('#view-'+v); if(el) el.style.display='none'; });
  document.querySelectorAll('.navbtn').forEach(b=>b.classList.remove('active'));
  const cv=$('#view-confiab'); if(cv) cv.style.display='';
  renderConfiab();
  window.scrollTo(0,0);
}
function saveConfiab(){
  saveLocal();
  if(ONLINE && DB){
    try{ SUPPRESS=true; acDoc('_geral').set({confiab:(STATE.confiab||[]),confiabCfg:(STATE.confiabCfg||{}),updatedAt:new Date().toISOString()},{merge:true}).then(()=>{SUPPRESS=false;}).catch(()=>{SUPPRESS=false;}); toast('✔ Confiabilidade salva na nuvem'); }
    catch(e){ SUPPRESS=false; toast('⚠ Erro na nuvem — salvo local'); console.error(e); }
  } else { toast('✔ Salvo neste navegador'); }
}
function renderConfiab(){
  const el=$('#view-confiab'); if(!el) return;
  const frota=(STATE.frota||[]);
  const acOpts=frota.map(f=>`<option value="${esc(f.mat)}">${esc(f.mat)} — ${esc(f.modelo||'')}</option>`).join('');
  const ataList=CONFIAB_ATA.map(x=>`<option value="${x[0]}">${x[0]} — ${esc(x[1])}</option>`).join('');
  const tipoOpts=CONFIAB_TIPOS.map(t=>`<option>${esc(t)}</option>`).join('');
  el.innerHTML=`
   <div class="cfbwrap">
     <div class="cfbhead">
       <button class="btn o" onclick="switchView(CONFIAB_FROM||'freq')">← Voltar</button>
       <div><div class="cfbtitle">📊 Módulo de Confiabilidade <span class="sasctag">SASC</span></div>
       <div class="cfbsub">MGM 5.6 · IS 120-016 — coleta e análise de dados de confiabilidade</div></div>
     </div>
     <div class="cfbnote">Registre cada ocorrência (reporte de piloto, remoção não programada, atraso mecânico, IFSD, consumo de óleo…). Na próxima etapa o módulo vai calcular as taxas por ATA em janela de 12 meses e acender o painel de alerta automaticamente.</div>

     <div class="cfbcard">
       <div class="cfbcardt">Novo lançamento</div>
       <div class="cfbform">
         <label>Data<input type="date" id="cf_data" value="${todayISO()}"></label>
         <label>Aeronave<select id="cf_ac">${acOpts}</select></label>
         <label>Sistema (ATA)<select id="cf_ata"><option value="">—</option>${ataList}</select></label>
         <label>Tipo de ocorrência<select id="cf_tipo">${tipoOpts}</select></label>
         <label class="wide">Descrição<textarea id="cf_desc" rows="2" placeholder="O que aconteceu"></textarea></label>
         <label>Horas (TSN) no momento<input type="number" id="cf_horas" step="0.1"></label>
         <label>Ciclos<input type="number" id="cf_ciclos"></label>
         <label>Pousos<input type="number" id="cf_pousos"></label>
         <label>P/N<input type="text" id="cf_pn"></label>
         <label>S/N<input type="text" id="cf_sn"></label>
         <label class="wide">Ação tomada / status<textarea id="cf_acao" rows="2" placeholder="Investigação, ação corretiva, oficina responsável…"></textarea></label>
       </div>
       <div style="text-align:right;margin-top:8px"><button class="btn p" onclick="confiabAdd()">＋ Registrar ocorrência</button></div>
     </div>

     <div class="cfbcard">
       <div class="cfbcardt">📋 Discrepâncias de revisão (lote)</div>
       <div class="cfbnote" style="margin:6px 0 10px">Preencha os dados comuns da revisão <b>uma vez</b> e adicione quantas discrepâncias precisar. Todas são registradas juntas, com a mesma <b>origem</b>, para rastreá-las como um conjunto.</div>
       <div class="cfbform">
         <label>Data<input type="date" id="lt_data" value="${todayISO()}"></label>
         <label>Aeronave<select id="lt_ac">${acOpts}</select></label>
         <label class="wide">Revisão / OS de origem<input type="text" id="lt_origem" placeholder="Ex.: Revisão Fase 400h – OS WHB002/2026"></label>
         <label>Horas (TSN)<input type="number" id="lt_horas" step="0.1"></label>
         <label>Ciclos<input type="number" id="lt_ciclos"></label>
         <label>Pousos<input type="number" id="lt_pousos"></label>
       </div>
       <div class="cfbcardt" style="font-size:13px;margin-top:12px">Discrepâncias</div>
       <div class="tblwrap"><table class="cfbtable"><thead><tr><th style="min-width:120px">ATA</th><th style="min-width:150px">Tipo</th><th style="min-width:200px">Descrição</th><th style="min-width:160px">Ação / status</th><th style="min-width:90px">P/N</th><th style="min-width:90px">S/N</th><th></th></tr></thead><tbody id="ltLinhas"></tbody></table></div>
       <div style="margin-top:8px"><button class="btn o sm" onclick="cfLoteAddLinha()">＋ adicionar discrepância</button></div>
       <div style="text-align:right;margin-top:8px"><button class="btn p" onclick="cfLoteRegistrar()">✅ Registrar todas</button></div>
     </div>

     <div class="cfbcard">
       <div class="cfbcardt">Ocorrências registradas <span id="cfbCount" class="cfbcount"></span></div>
       <div class="tblwrap"><table class="cfbtable"><thead><tr><th>Data</th><th>Aeronave</th><th>ATA</th><th>Tipo</th><th>Descrição</th><th>Ação</th><th>Origem</th><th></th></tr></thead><tbody id="cfbList"></tbody></table></div>
     </div>
   </div>`;
  renderConfiabList();
  cfLoteAddLinha();
}
function _cfAtaOpts(){ return CONFIAB_ATA.map(x=>`<option value="${x[0]}">${x[0]} — ${esc(x[1])}</option>`).join(''); }
function _cfTipoOpts(){ return CONFIAB_TIPOS.map(t=>`<option>${esc(t)}</option>`).join(''); }
function cfLoteAddLinha(){
  const tb=$('#ltLinhas'); if(!tb) return;
  const tr=document.createElement('tr'); tr.className='ltrow';
  tr.innerHTML=`
    <td><select class="lt-ata" style="width:100%"><option value="">—</option>${_cfAtaOpts()}</select></td>
    <td><select class="lt-tipo" style="width:100%">${_cfTipoOpts()}</select></td>
    <td><textarea class="lt-desc" rows="1" style="width:100%" placeholder="discrepância"></textarea></td>
    <td><textarea class="lt-acao" rows="1" style="width:100%" placeholder="ação / status"></textarea></td>
    <td><input class="lt-pn" type="text" style="width:100%"></td>
    <td><input class="lt-sn" type="text" style="width:100%"></td>
    <td><button class="btn o sm" onclick="cfLoteDelLinha(this)" title="remover linha">🗑</button></td>`;
  tb.appendChild(tr);
}
function cfLoteDelLinha(btn){
  const tr=btn.closest('tr'); if(!tr) return;
  const tb=$('#ltLinhas'); tr.remove();
  if(tb && !tb.querySelector('.ltrow')) cfLoteAddLinha(); // sempre deixa ao menos 1 linha
}
function cfLoteRegistrar(){
  const g=id=>{const e=$('#'+id);return e?String(e.value).trim():'';};
  const data=g('lt_data'), ac=g('lt_ac'), origem=g('lt_origem'), horas=g('lt_horas'), ciclos=g('lt_ciclos'), pousos=g('lt_pousos');
  const rows=Array.from(document.querySelectorAll('#ltLinhas .ltrow'));
  const gv=(r,cls)=>{const e=r.querySelector(cls);return e?String(e.value).trim():'';};
  const linhas=rows.map(r=>({ ata:gv(r,'.lt-ata'), tipo:gv(r,'.lt-tipo'), desc:gv(r,'.lt-desc'), acao:gv(r,'.lt-acao'), pn:gv(r,'.lt-pn'), sn:gv(r,'.lt-sn') })).filter(l=>l.desc);
  if(!linhas.length){ toast('Adicione ao menos uma discrepância com descrição'); return; }
  const loteId='lote'+Date.now();
  STATE.confiab=STATE.confiab||[];
  linhas.forEach((l,i)=>{
    STATE.confiab.push({ id:'cf'+Date.now()+'_'+i+'_'+Math.floor(Math.random()*1000), data:data, ac:ac, ata:l.ata, tipo:l.tipo, desc:l.desc, horas:horas, ciclos:ciclos, pousos:pousos, pn:l.pn, sn:l.sn, acao:l.acao, origem:origem, loteId:loteId, criadoEm:new Date().toISOString() });
  });
  saveConfiab();
  toast('✔ '+linhas.length+' discrepância(s) registrada(s)'+(origem?' · '+origem:''));
  logAction('Registrou lote de discrepâncias (Confiabilidade)', linhas.length+' item(ns) · '+(ac||'')+(origem?' · '+origem:''));
  $('#ltLinhas').innerHTML=''; cfLoteAddLinha();
  $('#lt_origem').value='';
  renderConfiabList();
}
function renderConfiabList(){
  const tb=$('#cfbList'); if(!tb) return;
  const regs=(STATE.confiab||[]).slice().sort((a,b)=>(b.data||'').localeCompare(a.data||''));
  const cc=$('#cfbCount'); if(cc) cc.textContent=regs.length?`(${regs.length})`:'';
  tb.innerHTML = regs.length? regs.map(r=>`<tr>
     <td class="num">${esc(r.data||'')}</td><td>${esc(r.ac||'')}</td><td>${esc(r.ata||'')}</td>
     <td>${esc(r.tipo||'')}</td><td class="cfbdesc">${esc(r.desc||'')}</td><td class="cfbdesc">${esc(r.acao||'')}</td>
     <td class="cfbdesc">${esc(r.origem||'')}</td>
     <td><button class="btn o sm" onclick="confiabDel('${r.id}')">🗑</button></td></tr>`).join('')
    : '<tr><td colspan="8" style="color:#999;text-align:center;padding:14px">Nenhuma ocorrência registrada ainda.</td></tr>';
}
function confiabAdd(){
  const g=id=>{const e=$('#'+id);return e?String(e.value).trim():'';};
  const desc=g('cf_desc');
  if(!desc){ toast('Descreva a ocorrência'); return; }
  const reg={ id:'cf'+Date.now()+Math.floor(Math.random()*1000), data:g('cf_data'), ac:g('cf_ac'), ata:g('cf_ata'), tipo:g('cf_tipo'), desc:desc, horas:g('cf_horas'), ciclos:g('cf_ciclos'), pousos:g('cf_pousos'), pn:g('cf_pn'), sn:g('cf_sn'), acao:g('cf_acao'), criadoEm:new Date().toISOString() };
  STATE.confiab=STATE.confiab||[]; STATE.confiab.push(reg);
  saveConfiab();
  ['cf_desc','cf_pn','cf_sn','cf_acao','cf_horas','cf_ciclos','cf_pousos'].forEach(id=>{const e=$('#'+id);if(e)e.value='';});
  renderConfiabList();
  toast('✔ Ocorrência registrada');
  logAction('Registrou ocorrência (Confiabilidade)', (reg.ac||'')+' · '+(reg.tipo||'')+(reg.ata?' · ATA '+reg.ata:''));
}
function confiabDel(id){
  if(!window.confirm('Remover esta ocorrência?')) return;
  STATE.confiab=(STATE.confiab||[]).filter(r=>r.id!==id);
  saveConfiab(); renderConfiabList();
  logAction('Removeu ocorrência (Confiabilidade)', id);
}

// ================= NÍVEIS DE ALERTA (Confiabilidade — etapa 2) =================
function niveisCfg(){ STATE.confiabCfg=STATE.confiabCfg||{janela:12,amarelo:2,vermelho:3,horas:''}; return STATE.confiabCfg; }
function niveisSet(field,v){ const c=niveisCfg(); c[field]=(field==='horas')?v:(parseInt(v,10)||0); saveConfiab(); renderNiveisAlerta(); }
function _niveisSens(t){ return /IFSD|Desligamento de motor/i.test(t||''); }
function renderNiveisAlerta(){
  const body=$('#sascBody'); if(!body) return;
  const cfg=niveisCfg();
  const regs=(STATE.confiab||[]);
  const cut=new Date(); cut.setMonth(cut.getMonth()-(cfg.janela||12)); const cutISO=cut.toISOString().slice(0,10);
  const win=regs.filter(r=> (r.data||'') >= cutISO);
  const ATAL={}; CONFIAB_ATA.forEach(x=>ATAL[x[0]]=x[1]);
  const horas=parseFloat(cfg.horas)||0;
  const rate = n => horas>0 ? (n/horas*1000).toFixed(2) : null;
  // agrupa por ATA
  const byAta={}; win.forEach(r=>{ const k=(r.ata||'—'); (byAta[k]=byAta[k]||[]).push(r); });
  function statusFor(list){
    if(list.some(r=>_niveisSens(r.tipo))) return {cls:'od',lbl:'VERMELHO',rank:2};
    const n=list.length;
    if(n>=(cfg.vermelho||3)) return {cls:'od',lbl:'VERMELHO',rank:2};
    if(n>=(cfg.amarelo||2)) return {cls:'wn',lbl:'AMARELO',rank:1};
    return {cls:'ok',lbl:'VERDE',rank:0};
  }
  const ataRows=Object.keys(byAta).map(k=>({ata:k,list:byAta[k],st:statusFor(byAta[k])}))
    .sort((a,b)=> b.st.rank-a.st.rank || b.list.length-a.list.length);
  const nVerm=ataRows.filter(r=>r.st.rank===2).length, nAmar=ataRows.filter(r=>r.st.rank===1).length;
  // reincidentes por P/N
  const byPn={}; win.forEach(r=>{ const pn=(r.pn||'').trim(); if(pn){ (byPn[pn]=byPn[pn]||[]).push(r);} });
  const reinc=Object.keys(byPn).map(pn=>({pn,n:byPn[pn].length,ac:(byPn[pn][0].ac||''),ata:(byPn[pn][0].ata||'')})).filter(x=>x.n>=2).sort((a,b)=>b.n-a.n).slice(0,8);
  // tendência por mês
  const months=[]; for(let i=(cfg.janela||12)-1;i>=0;i--){ const d=new Date(); d.setMonth(d.getMonth()-i); months.push(d.toISOString().slice(0,7)); }
  const perMonth=months.map(m=> win.filter(r=>(r.data||'').slice(0,7)===m).length);
  const maxM=Math.max(1,...perMonth);
  const kpis=[['Ocorrências no período',win.length,''],['ATAs em vermelho',nVerm,nVerm?'od':'ok'],['ATAs em amarelo',nAmar,nAmar?'wn':'ok'],['Reincidentes (P/N)',reinc.length,reinc.length?'wn':'ok']];

  const board = ataRows.length ? ataRows.map(r=>{
    const rt=rate(r.list.length);
    const tipos=[...new Set(r.list.map(x=>x.tipo).filter(Boolean))];
    return `<div class="nvcard nv-${r.st.cls}">
      <div class="nvtop"><span class="nvata">ATA ${esc(r.ata)}</span><span class="nvst nv-${r.st.cls}">${r.st.lbl}</span></div>
      <div class="nvnome">${esc(ATAL[r.ata]||'')}</div>
      <div class="nvn">${r.list.length} <span>ocorrência(s)${rt?` · ${rt}/1000h`:''}</span></div>
      <div class="nvtipos">${tipos.slice(0,3).map(t=>esc(t)).join(' · ')||'—'}</div>
    </div>`;
  }).join('') : '<div class="cfbnote">Sem ocorrências no período. Registre no módulo de Confiabilidade.</div>';

  body.innerHTML=`<div class="dashview">
    <div class="cfbcardt">🚦 Níveis de Alerta — Confiabilidade (janela de ${cfg.janela||12} meses)</div>
    <div class="cfbnote">Painel calculado a partir das ocorrências do módulo de Confiabilidade. Método para <b>frota pequena</b>: janela móvel de 12 meses + gatilho por evento (qualquer <b>IFSD</b> já acende vermelho). Ajuste os limiares abaixo. <button class="btn o sm" style="margin-left:6px" onclick="openConfiab('sasc')">➕ Registrar ocorrência</button></div>
    <div class="filters">
      <label style="font-size:12px;font-weight:600;color:var(--navy2)">Janela (meses)
        <select onchange="niveisSet('janela',this.value)">${[6,12,24].map(m=>`<option value="${m}"${(cfg.janela||12)==m?' selected':''}>${m}</option>`).join('')}</select></label>
      <label style="font-size:12px;font-weight:600;color:var(--navy2)">Limiar amarelo (≥)
        <input type="number" min="1" value="${cfg.amarelo||2}" style="width:60px" onchange="niveisSet('amarelo',this.value)"></label>
      <label style="font-size:12px;font-weight:600;color:var(--navy2)">Limiar vermelho (≥)
        <input type="number" min="1" value="${cfg.vermelho||3}" style="width:60px" onchange="niveisSet('vermelho',this.value)"></label>
      <label style="font-size:12px;font-weight:600;color:var(--navy2)">Horas voadas no período (opcional)
        <input type="number" min="0" value="${esc(cfg.horas||'')}" placeholder="p/ taxa /1000h" style="width:120px" onchange="niveisSet('horas',this.value)"></label>
    </div>
    <div class="detkpis">${kpis.map(k=>`<div class="detkpi ${k[2]}"><div class="dn">${k[1]}</div><div class="dl">${k[0]}</div></div>`).join('')}</div>
    <div class="detcard"><div class="detct">Quadro de alerta por sistema (ATA)</div><div class="nvgrid">${board}</div></div>
    <div class="detgrid">
      <div class="detcard"><div class="detct">Reincidentes (mesmo P/N ≥ 2×)</div>
        ${reinc.length?`<table class="cfbtable"><thead><tr><th>P/N</th><th>Ocorr.</th><th>ATA</th><th>Aeronave</th></tr></thead><tbody>${reinc.map(x=>`<tr><td>${esc(x.pn)}</td><td><b>${x.n}</b></td><td>${esc(x.ata)}</td><td>${esc(x.ac)}</td></tr>`).join('')}</tbody></table>`:'<div style="color:#999;padding:8px">Nenhum P/N reincidente no período.</div>'}
      </div>
      <div class="detcard"><div class="detct">Tendência (ocorrências por mês)</div>
        <div class="nvtrend">${months.map((m,i)=>`<div class="nvbar" title="${m}: ${perMonth[i]}"><span style="height:${Math.round(perMonth[i]/maxM*70)+2}px"></span><em>${m.slice(5)}</em></div>`).join('')}</div>
      </div>
    </div>
    <div class="cfbnote" style="background:#f7f9fc;border-left-color:var(--gold)">Quando um ATA estoura o limiar (ou há um IFSD), abra investigação, defina ação corretiva e leve ao <b>Comitê SASC</b>. Este é o insumo do relatório mensal de confiabilidade (MGM 5.6 · IS 120-016).</div>
  </div>`;
}

// ================= MENU SASC (workspace do programa) =================
function openFormItem(k){
  switchView('forms');
  setTimeout(()=>{ const b=document.querySelector('#view-forms .fsbtn[data-form="'+k+'"]'); if(b) b.click(); },40);
}
const SASC_ITEMS=[
  {key:'geral', label:'📌 Visão geral', html:()=>`
    <div class="cfbnote">O <b>SASC</b> (Sistema de Análise e Supervisão da Continuidade — IS 120-016) é o programa de aeronavegabilidade continuada da frota <b>10+ assentos</b>. Aqui ficam as ferramentas para operá-lo: coleta de confiabilidade, comitê, relatórios, alertas e auditorias.</div>
    <div class="sascgrid">
      <div class="sasccard" onclick="openConfiab('sasc')"><div class="si">📊</div><div><b>Confiabilidade</b><div class="sd">Registrar ocorrências e (em breve) taxas e alertas por ATA.</div></div></div>
      <div class="sasccard" onclick="sascShow('comite')"><div class="si">🗓</div><div><b>Comitê SASC & Atas</b><div class="sd">Reunião trimestral · F-SASC-01.</div></div></div>
      <div class="sasccard" onclick="sascShow('alerta')"><div class="si">🚦</div><div><b>Níveis de Alerta</b><div class="sd">Relatório mensal de confiabilidade.</div></div></div>
      <div class="sasccard" onclick="openFormItem('rsi')"><div class="si">📄</div><div><b>RSI (135.417)</b><div class="sd">Interrupção mecânica mensal.</div></div></div>
      <div class="sasccard" onclick="switchView('oficinas')"><div class="si">🔍</div><div><b>Auditorias SASC</b><div class="sd">F-SASC-02 · oficinas e fornecedores.</div></div></div>
      <div class="sasccard" onclick="sascShow('iio')"><div class="si">✅</div><div><b>IIO</b><div class="sd">Itens de Inspeção Obrigatória.</div></div></div>
    </div>
    <div class="cfbnote" style="background:#f7f9fc;border-left-color:var(--gold)">A frota SASC hoje: <b>${((STATE&&STATE.frota)||[]).filter(f=>f.sasc&&!f.fora).map(f=>esc(f.mat+(f.modelo?' ('+f.modelo+')':''))).join(', ')||'—'}</b>. Veja a matriz completa na aba <a href="#" onclick="switchView('obrig');return false">Obrigações MGM (SASC / PMAC)</a>.</div>`},
  {key:'confiab', label:'📊 Confiabilidade', launch:()=>openConfiab('sasc')},
  {key:'comite', label:'🗓 Comitê SASC & Atas', html:()=>`
    <div class="cfbcardt">Comitê SASC & Atas (F-SASC-01)</div>
    <div class="cfbnote">Reunião <b>trimestral</b> do Comitê SASC para analisar indicadores de confiabilidade, itens acima do nível de alerta e a eficácia das ações corretivas. Registro em ata (formulário F-SASC-01), com decisões e responsáveis. Base: MGM 5.6 · IS 120-016.</div>
    <div class="sascph">🚧 Módulo em construção — aqui vai entrar o registro das reuniões (data, participantes, pauta, decisões) e o histórico de atas. Quer que eu monte na próxima etapa?</div>`},
  {key:'alerta', label:'🚦 Níveis de Alerta / Relatório', launch:()=>renderNiveisAlerta()},
  {key:'iio', label:'✅ Itens de Inspeção Obrigatória', html:()=> (window.JETFOR_IIO? iioHtml() : '<div class="cfbnote">Conteúdo de IIO não carregado.</div>')}
];
function sascShow(k){
  const it=SASC_ITEMS.find(x=>x.key===k)||SASC_ITEMS[0];
  document.querySelectorAll('#view-sasc .fsbtn[data-sasc]').forEach(b=>b.classList.toggle('active',b.dataset.sasc===it.key));
  const body=$('#sascBody'); if(!body) return;
  if(it.launch){ it.launch(); return; }
  body.innerHTML=`<div class="dashview">${it.html?it.html():''}</div>`;
}
function renderSasc(){
  const el=$('#view-sasc'); if(!el) return;
  if(!el.dataset.done){
    const side=SASC_ITEMS.map((it,i)=>`<button class="fsbtn ${i===0?'active':''}" data-sasc="${it.key}">${esc(it.label)}</button>`).join('');
    el.innerHTML=`<div class="formlayout">
      <aside class="formside no-print">
        <div class="fsgroup"><div class="fsgt">🛡 Programa SASC</div>${side}</div>
        <div class="fsgroup"><div class="fsgt">Relacionado</div>
          <button class="fsbtn link" onclick="switchView('obrig')">📋 Obrigações MGM (SASC/PMAC) ↗</button>
          <button class="fsbtn link" onclick="switchView('oficinas')">🏭 Oficinas & Auditorias ↗</button>
        </div>
      </aside>
      <div class="formmain"><div id="sascBody"></div></div>
    </div>`;
    el.querySelectorAll('.fsbtn[data-sasc]').forEach(b=>b.addEventListener('click',()=>sascShow(b.dataset.sasc)));
    el.dataset.done='1';
  }
  sascShow('geral');
}

// ---------- Sub-abas do MAPA: DA & Boletins (por aeronave) ----------
// ---------- DAs editáveis + calculadora (repetitivas) ----------
const DA_KEYS=['numero','sinopse','bs','cat','freq','data','tsn','tso','rprimario','disp','exec','venc','obs','cadpag','cumprido'];
let DACTX={sheet:null,idx:-1}; let DAFADT={removed:new Set()};
function fadtsOf(r){ return (r&&r.fadts&&r.fadts.length)?r.fadts:((r&&r.fadt)?[r.fadt]:[]); }
async function uploadFADT(file, ac, sheet){
  if(typeof STORAGE==='undefined' || !STORAGE){ toast('⚠ Ative o Firebase Storage p/ anexar FADT'); return null; }
  const safe=file.name.replace(/[^\w.\- ]+/g,'_');
  const path='das/'+ac+'/'+sheet+'/'+Date.now()+'_'+safe;
  try{ toast('Anexando '+file.name+'…'); const ref=STORAGE.ref().child(path); const snap=await ref.put(file); const url=await snap.ref.getDownloadURL(); return {url,path,nome:file.name}; }
  catch(e){ console.error(e); toast('⚠ Falha ao anexar: '+(e.code||e.message)); return null; }
}
function daRowNormalize(r){
  if(!r || r.sec!==undefined) return r;
  if(r.c){ const o={}; DA_KEYS.forEach((k,i)=>o[k]=r.c[i]!=null?r.c[i]:''); return o; }
  return r;
}
function daSheetCat(k){
  // v85: abas criadas pelo usuário guardam a parte (cat): celula, motorN, heliceN, apu
  const sh=cur()&&cur().da&&cur().da.sheets&&cur().da.sheets[k]; if(sh&&sh.cat) return sh.cat;
  return {celula:'celula',m1:'motor1',m2:'motor2',h1:'helice1',h2:'helice2'}[k]||'celula'; }
function daBaseOptions(k){
  const cat=daSheetCat(k);
  if(cat==='apu') return [['apu_horas','APU · Horas'],['calendario','Somente calendário']];
  if(cat==='celula') return [['celula_horas','FH · Horas'],['celula_ciclos','FC · Ciclos'],['celula_pousos','Pousos']].concat((typeof hrTemApu==='function'&&hrTemApu(STATE.currentAC))?[['apu_horas','APU · Horas']]:[]).concat([['calendario','Somente calendário']]);
  if(cat.indexOf('motor')===0) return [[cat+'_tsn','FH · TSN'],[cat+'_tso','FH · TSO'],[cat+'_csn','FC · CSN'],[cat+'_cso','FC · CSO'],['calendario','Somente calendário']];
  return [[cat+'_tsn','FH · TSN'],[cat+'_tso','FH · TSO'],['calendario','Somente calendário']];
}
function renderMapaSheet(k){
  const DA=cur().da; if(!DA||!DA.sheets[k]) return;
  const sh=DA.sheets[k];
  sh.rows=(sh.rows||[]).map(daRowNormalize);
  let h=`<div class="panel"><h2><span class="tag">${esc((sh.title||'DA').split('—')[0].trim())}</span> ${esc(sh.title||'DA')} — ${esc(STATE.currentAC)}</h2><div class="pbody">`;
  if(sh.stale) h+=`<div class="stale">⚠ Esta aba veio do Excel como template (dados de outra aeronave). Edite/limpe conforme as DAs reais.</div>`;
  const _nDA=(sh.rows||[]).filter(r=>r&&r.sec===undefined).length;
  h+=`<button class="btn g sm no-print" id="daNew" style="margin-bottom:10px">➕ Nova DA</button> <button class="btn o sm no-print" id="daLimpar" style="margin-bottom:10px">🧹 Limpar rodapés do template</button>
    <span class="daabaacts no-print"><button class="btn o sm" id="daAbaRen" style="margin-bottom:10px" title="Mudar o nome desta aba">✎ Renomear aba</button>${_nDA?'':' <button class="btn o sm" id="daAbaDel" style="margin-bottom:10px;color:var(--od)" title="Só aparece quando a aba está vazia">🗑 Excluir aba</button>'}</span>`;
  const NC=DA.cols.length;
  h+=`<div class="tblwrap"><table class="da datab"><thead><tr><th>#</th>${DA.cols.map(c=>`<th>${esc(c)}</th>`).join('')}<th class="no-print">Ações</th></tr></thead><tbody>`;
  let nr=0;
  sh.rows.forEach((r,idx)=>{
    if(r.sec!==undefined){ h+=`<tr class="dasec"><td colspan="${NC+2}">${esc(r.sec)} <button class="btn o sm no-print dasecdel" data-i="${idx}" title="remover seção">🗑</button></td></tr>`; return; }
    nr++;
    const tipo=r.tipo||(r.base?'repetitiva':'unica');
    let cells=DA_KEYS.map(key=>esc(r[key]!=null?r[key]:''));   // 15 colunas fiéis ao Excel
    if(tipo==='repetitiva'){
      const c=compute(r);
      if(c.num){ const u=c.num.unit;
        if(r.intervalo!=null) cells[4]=fmtN(r.intervalo,0)+' '+u;      // Freq.
        if(c.num.venc!=null) cells[11]=fmtN(c.num.venc,1)+' '+u;       // Venc.
        if(c.num.disp!=null) cells[9]=`<span class="${c.num.disp<0?'disp-neg':''}">${fmtN(c.num.disp,1)} ${u}</span>`; } // Disp.
      if(c.cal){ const dd=c.cal.disp; cells[11]=(cells[11]&&cells[11]!=='')?cells[11]+' · ':''; cells[11]+=`${c.cal.alvo?'🎯 ':''}${fmtDate(c.cal.venc)} <span class="${dd!=null&&dd<0?'disp-neg':''}">(${dd!=null?dd+'d':'—'})</span>`; }
    }
    const fadt=fadtsOf(r).map(fd=>`<a href="${esc(fd.url)}" target="_blank" rel="noopener" title="${esc(fd.nome)}" onclick="event.stopPropagation()">📎</a>`).join(' ');
    h+=`<tr class="darow" data-i="${idx}" style="cursor:pointer"><td class="nrcol">${tipo==='repetitiva'?'🔁':''}${nr}</td>${cells.map(c=>`<td>${c}</td>`).join('')}<td class="no-print">${fadt} <button class="btn o sm" data-daedit="${idx}">✎</button> <button class="btn o sm" data-dadel="${idx}">🗑</button></td></tr>`;
  });
  h+=`</tbody></table></div></div></div>`;
  $('#mapa-sheet').innerHTML=h;
  $('#daNew').addEventListener('click',()=>openDA(k,null));
  const _ren=$('#daAbaRen'); if(_ren) _ren.addEventListener('click',()=>renomearAbaDA(k));
  const _del=$('#daAbaDel'); if(_del) _del.addEventListener('click',()=>excluirAbaDA(k));
  const dl=$('#daLimpar'); if(dl) dl.addEventListener('click',()=>limparRodapes(k));
  $('#mapa-sheet').querySelectorAll('[data-daedit]').forEach(b=>b.addEventListener('click',e=>{e.stopPropagation();openDA(k,+b.dataset.daedit);}));
  $('#mapa-sheet').querySelectorAll('[data-dadel]').forEach(b=>b.addEventListener('click',e=>{e.stopPropagation();deleteDA(k,+b.dataset.dadel);}));
  $('#mapa-sheet').querySelectorAll('.darow').forEach(r=>r.addEventListener('click',()=>openDA(k,+r.dataset.i)));
  $('#mapa-sheet').querySelectorAll('.dasecdel').forEach(b=>b.addEventListener('click',e=>{e.stopPropagation(); if(confirm('Remover esta seção?')){ sh.rows.splice(+b.dataset.i,1); saveAll(); renderMapaSheet(k);} }));
}
function openDA(k,idx){
  DACTX={sheet:k,idx:(idx==null?-1:idx)};
  const sh=cur().da.sheets[k]; sh.rows=(sh.rows||[]).map(daRowNormalize);
  const r = idx!=null ? sh.rows[idx] : {tipo:'unica'};
  const tipo=r.tipo||(r.base?'repetitiva':'unica');
  const baseOpts=daBaseOptions(k);
  const v=x=>esc(r[x]||'');
  const isoOr=(x)=> (r[x]&&/^\d{4}-\d{2}-\d{2}/.test(r[x]))?r[x]:'';
  $('#daBody').innerHTML=`
    <div class="fld"><label>Nº da DA/AD</label><input id="da_num" value="${v('numero')}"></div>
    <div class="fld"><label>Categoria</label><input id="da_cat" value="${v('cat')}" placeholder="Ex.: T / Célula"></div>
    <div class="fld full"><label>Sinopse / assunto</label><input id="da_sin" value="${v('sinopse')}"></div>
    <div class="fld full"><label>BS / método de cumprimento</label><input id="da_bs" value="${v('bs')}"></div>
    <div class="fld full"><label>Tipo</label>
      <select id="da_tipo"><option value="unica" ${tipo==='unica'?'selected':''}>Única (uma vez)</option><option value="repetitiva" ${tipo==='repetitiva'?'selected':''}>🔁 Repetitiva (recorrente)</option></select></div>
    <div class="fld"><label>Base (contador)</label><select id="da_base">${baseOpts.map(([b,l])=>`<option value="${b}" ${r.base===b?'selected':''}>${l}</option>`).join('')}</select></div>
    <div class="fld"><label>Intervalo (freq.)</label><input id="da_int" type="number" step="any" value="${r.intervalo!=null?r.intervalo:''}"></div>
    <div class="fld"><label>Última execução (leitura)</label><input id="da_exec" type="number" step="any" value="${r.exec!=null?r.exec:''}"></div>
    <div class="fld"><label>Co-limite — Meses</label><input id="da_calm" type="number" step="1" value="${r.cal&&r.cal.meses!=null?r.cal.meses:''}"></div>
    <div class="fld"><label>Data últ. exec (calendário)</label><input id="da_cale" type="date" value="${r.cal&&r.cal.exec?r.cal.exec:''}"></div>
    <div class="fld"><label>Data de cumprimento</label><input id="da_data" type="date" value="${isoOr('data')}"></div>
    <div class="fld"><label>Cumprido</label><input id="da_cumpr" value="${v('cumprido')}" placeholder="Sim / Não / N/A"></div>
    <div class="fld"><label>R. Primário / ref.</label><input id="da_rprim" value="${v('rprimario')}"></div>
    <div class="fld"><label>Cad/Pág (FCDA)</label><input id="da_cad" value="${v('cadpag')}"></div>
    <div class="fld"><label>TSN</label><input id="da_tsn" value="${v('tsn')}"></div>
    <div class="fld"><label>TSO</label><input id="da_tso" value="${v('tso')}"></div>
    <div class="fld full" id="da_impGroup" style="display:${tipo==='repetitiva'?'none':''}"><label style="font-size:11px;color:#8a94a6">Campos importados do Excel (texto) — usados quando a DA é Única</label>
      <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;margin-top:4px">
        <input id="da_freqt" placeholder="Freq." value="${v('freq')}">
        <input id="da_venct" placeholder="Vence" value="${v('venc')}">
        <input id="da_dispt" placeholder="Restante/Situação" value="${v('disp')}">
      </div></div>
    <div class="fld full"><label>FADT / anexos (comprovantes)</label>
      <div id="da_fadtCur">${fadtsOf(r).length?fadtsOf(r).map((fd,i)=>`<div>📎 <a href="${esc(fd.url)}" target="_blank" rel="noopener">${esc(fd.nome)}</a> <button type="button" class="btn o sm fadtRm" data-i="${i}">remover</button></div>`).join(''):'<span class="muted">nenhum anexo</span>'}</div>
      <input type="file" id="da_fadt" class="no-print" multiple style="margin-top:5px">
      <span class="hint">Pode selecionar vários arquivos de uma vez.</span></div>
    <div class="fld full"><label>Observações</label><textarea id="da_obs">${esc(r.obs||'')}</textarea></div>`;
  DAFADT={removed:new Set()};
  $('#daTitle').textContent = idx!=null ? ('DA '+(r.numero||'')) : 'Nova DA';
  $('#daBody').querySelectorAll('.fadtRm').forEach(btn=>btn.addEventListener('click',()=>{ DAFADT.removed.add(+btn.dataset.i); btn.parentElement.style.opacity='.4'; btn.parentElement.querySelector('a').style.textDecoration='line-through'; btn.disabled=true; }));
  const toggleRep=()=>{ const rep=$('#da_tipo').value==='repetitiva';
    ['da_base','da_int','da_exec','da_calm','da_cale'].forEach(id=>{ const fld=$('#'+id).closest('.fld'); if(fld) fld.style.display=rep?'':'none'; });
    const ig=$('#da_impGroup'); if(ig) ig.style.display=rep?'none':''; };
  $('#da_tipo').addEventListener('change',toggleRep); toggleRep();
  $('#daOverlay').classList.add('show');
}
async function saveDA(){
  const k=DACTX.sheet; const sh=cur().da.sheets[k]; if(!sh){ closeDA(); return; }
  const g=id=>{const e=$('#'+id);return e?e.value.trim():'';};
  const tipo=$('#da_tipo').value;
  const row={ numero:g('da_num'), cat:g('da_cat'), sinopse:g('da_sin'), bs:g('da_bs'), tipo,
    data:g('da_data'), cumprido:g('da_cumpr'), rprimario:g('da_rprim'), cadpag:g('da_cad'),
    tsn:g('da_tsn'), tso:g('da_tso'), obs:g('da_obs') };
  if(tipo==='repetitiva'){
    row.base=$('#da_base').value; row.intervalo=num(g('da_int')); row.exec=num(g('da_exec'));
    const cm=num(g('da_calm')), ce=g('da_cale'); if(cm!=null&&ce) row.cal={meses:cm,exec:ce};
  } else {
    row.freq=g('da_freqt'); row.venc=g('da_venct'); row.disp=g('da_dispt');
  }
  if(!row.numero && !row.sinopse){ toast('Informe o nº ou a sinopse da DA'); return; }
  // anexos: mantém os existentes não-removidos + novos (em massa)
  let fadts = (DACTX.idx>=0) ? fadtsOf(sh.rows[DACTX.idx]).filter((_,i)=>!DAFADT.removed.has(i)) : [];
  const files=($('#da_fadt')||{}).files||[];
  for(const f of files){ const up=await uploadFADT(f, STATE.currentAC, k); if(up) fadts.push(up); }
  row.fadts=fadts; row.fadt=null;
  if(DACTX.idx>=0) sh.rows[DACTX.idx]=Object.assign({},sh.rows[DACTX.idx],row);
  else sh.rows.push(row);
  saveAll(); closeDA(); renderMapaSheet(k); toast('✔ DA salva');
}
function closeDA(){ $('#daOverlay').classList.remove('show'); DACTX.idx=-1; }
function deleteDA(k,idx){ const sh=cur().da.sheets[k]; if(!sh) return; if(!confirm('Excluir esta DA?')) return; sh.rows.splice(idx,1); saveAll(); renderMapaSheet(k); toast('🗑 DA excluída'); }
const DA_RODAPE_RX=/TERRAL\s*T[ÁA]XI|FORTALEZA\s*-?\s*CE|LEONARDO\s+FILIPE|N[ÃA]O\s+EXISTEM\s+CF|^\s*CF\s*N|CANAC\b|ASS\.?\s*:/i;
function daIsRodape(r){
  if(r.sec!==undefined) return DA_RODAPE_RX.test(r.sec||'');
  const t=((r.numero||'')+' '+(r.sinopse||'')+' '+(r.rprimario||'')+' '+(r.cumprido||'')+' '+(r.cadpag||''));
  if(DA_RODAPE_RX.test(t)) return true;
  // sem nº E sem sinopse E não é repetitiva = não é uma DA de verdade (rodapé/assinatura)
  if(!(r.numero||'').trim() && !(r.sinopse||'').trim() && !r.base && r.tipo!=='repetitiva') return true;
  return false;
}
function limparRodapes(k){
  const sh=cur().da.sheets[k]; if(!sh) return; sh.rows=(sh.rows||[]).map(daRowNormalize);
  const n=sh.rows.filter(daIsRodape).length;
  if(!n){ toast('Nenhum rodapé/linha-template pra limpar nesta aba'); return; }
  if(!confirm('Remover '+n+' linha(s) de rodapé/template (assinaturas, empresa, "não existem CF" etc.)? As DAs de verdade permanecem.')) return;
  sh.rows=sh.rows.filter(r=>!daIsRodape(r));
  saveAll(); renderMapaSheet(k); toast('🧹 '+n+' linha(s) removida(s)');
}
function renderICA(){
  const ica=(STATE.tarefas||[]).filter(t=>t.categoria==='ica');
  let h=`<div class="panel"><h2><span class="tag">ICA</span> ICA / Grandes Modificações — ${esc(STATE.currentAC)}</h2><div class="pbody">`;
  if(!ica.length){ h+='<p class="lead">Nenhum item de ICA/Grandes Modificações nesta aeronave.</p></div></div>'; $('#mapa-sheet').innerHTML=h; return; }
  h+=`<div class="tblwrap"><table class="da"><thead><tr><th>#</th><th>Nomenclatura</th><th>P/N</th><th>Tipo</th><th class="num">Intervalo</th><th class="num">Vence</th><th class="num">Restante</th><th>Calendário</th><th>Obs</th><th>Status</th><th class="no-print">Ações</th></tr></thead><tbody>`;
  ica.forEach((t,i)=>{
    const c=compute(t); const unit=c.num?c.num.unit:'';
    const venc=c.num&&c.num.venc!=null?fmtN(c.num.venc,1)+' '+unit:'—';
    const disp=c.num&&c.num.disp!=null?`<span class="${c.num.disp<0?'disp-neg':''}">${fmtN(c.num.disp,1)} ${unit}</span>`:'—';
    let cal='—'; if(c.cal){const dd=c.cal.disp;cal=`${c.cal.alvo?'🎯 ':''}${fmtDate(c.cal.venc)} <span class="${dd!=null&&dd<0?'disp-neg':''}">(${dd!=null?dd+'d':'—'})</span>`;}
    const inter=t.intervalo!=null?fmtN(t.intervalo,0)+(t.tipoVenc==='calendario'?'M':' '+unit):'—';
    const pill=`<span class="pill ${c.status}">${c.status==='od'?'VENCIDO':c.status==='wn'?'PRÓXIMO':'EM DIA'}</span>`;
    h+=`<tr class="${c.status}"><td class="nrcol">${i+1}</td><td>${esc(t.nome)}</td><td class="muted">${esc(t.pn||'')}</td>`+
       `<td><span class="basetag ${t.tipoVenc==='calendario'?'cal':(t.tipoVenc==='na'||!t.tipoVenc?'na':'')}">${TIPO_LABEL[t.tipoVenc]||'N/A'}</span></td>`+
       `<td class="num">${inter}</td><td class="num">${venc}</td><td class="num">${disp}</td><td>${cal}</td>`+
       `<td class="obscell">${t.obs?esc(t.obs):'<span class=muted>—</span>'}</td><td>${pill}</td>`+
       `<td class="act no-print"><button class="btn o sm" data-edit="${esc(t.id)}">✎</button></td></tr>`;
  });
  h+=`</tbody></table></div></div></div>`;
  $('#mapa-sheet').innerHTML=h;
  $('#mapa-sheet').querySelectorAll('[data-edit]').forEach(b=>b.addEventListener('click',()=>openModal(b.dataset.edit)));
}
function selectMapaSubtab(k){
  window._mapaSubAtual=k;
  const inMenu=(k!=='hist'&&k!=='docs');
  document.querySelectorAll('#mapaSubtabs .subtab').forEach(b=>b.classList.toggle('active',b.dataset.sheet===k));
  const grp=document.querySelector('#mapaSubtabs .subgrp'); if(grp) grp.classList.toggle('active',inMenu);
  const sel=$('#mapaTabSel'); if(sel && inMenu && sel.value!==k) sel.value=k;
  if(k==='mapa'){ $('#mapa-main').style.display=''; $('#mapa-sheet').style.display='none'; }
  else if(k==='ica'){ $('#mapa-main').style.display='none'; renderICA(); $('#mapa-sheet').style.display=''; }
  else if(k==='hist'){ $('#mapa-main').style.display='none'; renderHistoricoOS(); $('#mapa-sheet').style.display=''; }
  else if(k==='baixas'){ $('#mapa-main').style.display='none'; renderBaixas(); $('#mapa-sheet').style.display=''; }
  else if(k==='docs'){ $('#mapa-main').style.display='none'; renderDocs(STATE.currentAC); $('#mapa-sheet').style.display=''; }
  else { $('#mapa-main').style.display='none'; renderMapaSheet(k); $('#mapa-sheet').style.display=''; }
  window.scrollTo(0,0);
}
// ---------- v85: abas de DA / Boletins criadas pelo usuário ----------
function _daPartes(){
  const a=(cur()&&cur().aeronave)||{}; const nM=a.nMotores!=null?a.nMotores:2, nH=a.nHelices!=null?a.nHelices:0;
  const p=[['celula','Célula']];
  for(let i=1;i<=nM;i++) p.push(['motor'+i,'Motor '+i]);
  for(let i=1;i<=nH;i++) p.push(['helice'+i,'Hélice '+i]);
  if(typeof hrTemApu==='function' && hrTemApu(STATE.currentAC)) p.push(['apu','APU']);
  p.push(['outro','Outra (nome livre)']);
  return p;
}
function _daColsPadrao(){ const A=window.JETFOR_ACMAPS||{}; for(const k in A){ if(A[k]&&A[k].da&&A[k].da.cols&&A[k].da.cols.length) return JSON.parse(JSON.stringify(A[k].da.cols)); } return ['Nº','Sinopse','BS','Cat.','Freq.','Data','TSN','TSO','R. Primário','Disp.','Exec.','Venc.','Obs.','Cad/Pág','Cumprido']; }
function novaAbaDA(){
  let ov=$('#daAbaOverlay');
  if(!ov){ ov=document.createElement('div'); ov.className='overlay'; ov.id='daAbaOverlay'; document.body.appendChild(ov); }
  const partes=_daPartes();
  ov.innerHTML=`<div class="modal" role="dialog" aria-labelledby="daAbaTit" style="width:480px;max-width:100%">
    <h3 id="daAbaTit">Nova aba · ${esc(STATE.currentAC)}</h3>
    <div class="mbody">
      <div class="fld full"><label>Tipo</label><select id="dab_tipo"><option value="DA">DA (Diretriz de Aeronavegabilidade / AD / CF)</option><option value="Boletins">Boletins (SB / ASB)</option></select></div>
      <div class="fld full"><label>Parte da aeronave</label><select id="dab_parte">${partes.map(([v,l])=>`<option value="${v}">${esc(l)}</option>`).join('')}</select>
        <span class="hint">As DAs repetitivas desta aba vencem pelos contadores desta parte.</span></div>
      <div class="fld full" id="dab_livreF" style="display:none"><label>Nome da parte</label><input id="dab_livre" placeholder="Ex.: Trem de pouso, Aviônicos"></div>
      <div class="fld full"><label>Nome da aba</label><input id="dab_nome"></div>
      <div class="hint" id="dab_aviso" style="color:var(--od)"></div>
    </div>
    <div class="mfoot"><span></span><div><button class="btn o" type="button" id="dab_cancel">Cancelar</button><button class="btn p" type="button" id="dab_ok">Criar aba</button></div></div>
  </div>`;
  ov.classList.add('show');
  const nomeAuto=()=>{ const t=$('#dab_tipo').value, pv=$('#dab_parte').value; const pl= pv==='outro' ? ($('#dab_livre').value.trim()||'…') : (partes.find(x=>x[0]===pv)||['',''])[1]; return t+' — '+pl; };
  let editado=false;
  const upd=()=>{ $('#dab_livreF').style.display=$('#dab_parte').value==='outro'?'':'none'; if(!editado) $('#dab_nome').value=nomeAuto(); };
  $('#dab_tipo').onchange=upd; $('#dab_parte').onchange=upd; $('#dab_livre').oninput=upd;
  $('#dab_nome').oninput=()=>{ editado=true; };
  $('#dab_cancel').onclick=()=>ov.classList.remove('show');
  $('#dab_ok').onclick=()=>criarAbaDA($('#dab_tipo').value, $('#dab_parte').value, $('#dab_nome').value.trim());
  upd(); setTimeout(()=>$('#dab_tipo').focus(),50);
}
function criarAbaDA(tipo, parte, nome){
  const m=cur(); if(!m) return;
  if(!nome || /…$/.test(nome)){ $('#dab_aviso').textContent='Dê um nome para a aba.'; return; }
  m.da = m.da && m.da.sheets ? m.da : {cols:(m.da&&m.da.cols&&m.da.cols.length)?m.da.cols:_daColsPadrao(), sheets:{}};
  if(!m.da.cols||!m.da.cols.length) m.da.cols=_daColsPadrao();
  const existe=Object.keys(m.da.sheets).some(k=>normName(m.da.sheets[k].title||k)===normName(nome));
  if(existe){ $('#dab_aviso').textContent='Já existe uma aba com esse nome nesta aeronave.'; return; }
  const k='u'+Date.now().toString(36);
  m.da.sheets[k]={title:nome, cat:(parte==='outro'?'celula':parte), tipoAba:tipo, criadaPor:((window.CURRENT_USER||{}).nome||''), criadaEm:new Date().toISOString(), rows:[]};
  $('#daAbaOverlay').classList.remove('show');
  buildMapaSubtabs(); selectMapaSubtab(k); saveAll();
  toast('✔ Aba "'+nome+'" criada'); logAction('Criou aba de DA/Boletim', STATE.currentAC+' · '+nome);
}
function renomearAbaDA(k){
  const sh=cur().da&&cur().da.sheets[k]; if(!sh) return;
  const novo=window.prompt('Novo nome da aba:', sh.title||''); if(novo==null) return;
  const n=novo.trim(); if(!n){ toast('O nome não pode ficar vazio'); return; }
  if(Object.keys(cur().da.sheets).some(x=>x!==k && normName(cur().da.sheets[x].title||x)===normName(n))){ toast('Já existe uma aba com esse nome'); return; }
  const ant=sh.title; sh.title=n; buildMapaSubtabs(); selectMapaSubtab(k); saveAll();
  logAction('Renomeou aba de DA/Boletim', STATE.currentAC+' · '+(ant||k)+' → '+n);
}
function excluirAbaDA(k){
  const sh=cur().da&&cur().da.sheets[k]; if(!sh) return;
  if((sh.rows||[]).some(r=>r&&r.sec===undefined)){ toast('Só dá para excluir aba vazia. Exclua as DAs primeiro.'); return; }
  if(!window.confirm('Excluir a aba "'+(sh.title||k)+'"? Ela está vazia.')) return;
  delete cur().da.sheets[k]; buildMapaSubtabs(); selectMapaSubtab('mapa'); saveAll();
  toast('🗑 Aba excluída'); logAction('Excluiu aba de DA/Boletim (vazia)', STATE.currentAC+' · '+(sh.title||k));
}
function buildMapaSubtabs(){
  const da=cur().da||{sheets:{}}; const bar=$('#mapaSubtabs');
  const temICA=(cur().tarefas||[]).some(t=>t.categoria==='ica');
  // menu "Mapa de Manutenção" agrupa: mapa + ICA + todas as DAs/boletins
  let opts='<option value="mapa">Mapa de Manutenção</option>';
  if(temICA) opts+='<option value="ica">ICA / Grandes Modificações</option>';
  Object.keys(da.sheets||{}).forEach(k=>{ const sh=da.sheets[k]; const n=(sh.rows&&sh.rows.length)||0; opts+=`<option value="${esc(k)}">${esc(sh.title||k)}${n?'':' (vazio)'}</option>`; });
  bar.innerHTML =
    '<span class="subgrp active"><span class="subgrp-lbl">🔧 Mapa de Manutenção</span>'+
    '<select id="mapaTabSel" class="subsel" title="escolha o mapa ou a aba de DA/boletim">'+opts+'<option value="__nova">➕ Nova aba de DA / Boletim…</option></select></span>'+
    '<button class="subtab" data-sheet="hist">🗂 Histórico de O.S.</button>'+
    '<button class="subtab" data-sheet="baixas">✅ Baixas</button>'+
    '<button class="subtab" data-sheet="docs">📁 Documentos</button>';
  const sel=$('#mapaTabSel'); if(sel){ sel.addEventListener('change',()=>{ if(sel.value==='__nova'){ const a=window._mapaSubAtual; sel.value=(a && sel.querySelector('option[value="'+CSS.escape(a)+'"]'))?a:'mapa'; novaAbaDA(); return; } selectMapaSubtab(sel.value); }); }
  bar.querySelectorAll('.subtab').forEach(b=>b.addEventListener('click',()=>selectMapaSubtab(b.dataset.sheet)));
}
// ---------- trocar de aeronave ----------
function fillAcSwitch(){
  const sel=$('#acSwitch'); if(!sel) return;
  const acs=Object.keys(STATE.acmaps||{}).filter(k=>STATE.acmaps[k]&&STATE.acmaps[k].aeronave&&(typeof acVisivel!=='function'||acVisivel(k)));
  sel.innerHTML=acs.map(k=>{ const a=STATE.acmaps[k].aeronave||{}; return `<option value="${esc(k)}" ${k===STATE.currentAC?'selected':''}>✈ ${esc(a.matricula||k)} — ${esc(a.modelo||'')}</option>`; }).join('');
}
function openMap(ac){
  if(!ac || !STATE.acmaps[ac]){ toast('Mapa ainda não disponível para esta aeronave'); return; }
  if(typeof acVisivel==='function' && !acVisivel(ac)){ toast('🔒 Você não tem acesso à aeronave '+ac+'.'); return; }
  if(typeof pode==='function' && !pode('mapa','v')){ toast('🔒 Você não tem acesso ao Mapa de Manutenção.'); return; }
  STATE.currentAC=ac;
  const m=cur(); STATE.contadores=m.contadores; STATE.tarefas=m.tarefas;
  const a=m.aeronave||{};
  const label=`${a.matricula||ac} · ${a.modelo||''}${a.sn?' · S/N '+a.sn:''}`;
  $('#acbadge').textContent='✈ '+label;
  fillAcSwitch();
  $('#acinfo').textContent=label+(a.ano?' · '+a.ano:'');
  buildMapaSubtabs();
  fillGroupFilters(); renderCounters(); renderTable();
  selectMapaSubtab('mapa');
  subscribeAC(ac);
  switchView('mapa');
}

// ---------- FROTA: adicionar / editar / remover ----------
let acEditIdx=null;
function openAcModal(i){
  acEditIdx=i;
  const f = (i!=null && STATE.frota[i]) ? STATE.frota[i] : {enq:'135.411(a)(1)'};
  $('#acTitle').textContent = i!=null ? 'Editar aeronave' : 'Adicionar aeronave';
  $('#ac_mat').value=f.mat||''; $('#ac_modelo').value=f.modelo||''; $('#ac_fab').value=f.fab||'';
  $('#ac_tcds').value=f.tcds||''; $('#ac_assentos').value=f.assentos||'';
  $('#ac_enq').value=f.enq||'135.411(a)(1)'; $('#ac_obs').value=f.obs||'';
  $('#ac_mapa').checked=!!f.mapa;
  $('#ac_apu').checked=!!f.apu;
  $('#acDelete').style.display = i!=null ? 'inline-block':'none';
  $('#acOverlay').classList.add('show');
}
function closeAcModal(){ $('#acOverlay').classList.remove('show'); acEditIdx=null; }
function saveAcModal(){
  const enq=$('#ac_enq').value;
  const rec={
    mat:$('#ac_mat').value.trim()||'(sem matrícula)', modelo:$('#ac_modelo').value.trim(),
    fab:$('#ac_fab').value.trim(), tcds:$('#ac_tcds').value.trim()||'a levantar',
    assentos:$('#ac_assentos').value.trim(), enq:enq,
    sasc: enq.includes('(a)(2)'),
    obs:$('#ac_obs').value.trim(),
    mapa: $('#ac_mapa').checked ? ($('#ac_mat').value.trim()||'aeronave') : null,
    apu: $('#ac_apu').checked
  };
  if(!rec.modelo){ toast('Informe o modelo'); return; }
  const _wasEdit=acEditIdx!=null;
  if(acEditIdx!=null) STATE.frota[acEditIdx]=Object.assign({},STATE.frota[acEditIdx],rec);
  else STATE.frota.push(rec);
  closeAcModal(); drawFleet(); saveAll();
  logAction(_wasEdit?'Editou aeronave':'Adicionou aeronave', rec.mat+' · '+rec.modelo);
}
function delAc(i){
  const f=STATE.frota[i]; if(!f) return;
  if(!window.confirm(`Remover a aeronave ${f.mat} (${f.modelo}) do escopo?`)) return;
  STATE.frota.splice(i,1); drawFleet(); saveAll(); toast('Aeronave removida');
  logAction('Removeu aeronave', (f.mat||'')+' · '+(f.modelo||''));
}

// ---------- FORMULÁRIOS ----------
function renderForms(){
  const F=window.JETFOR_FORMS; if(!F) return;
  const el=$('#view-forms'); if(el.dataset.done) return;
  const sideForms=F.ordem.map((k,i)=>`<button class="fsbtn ${i===0?'active':''}" data-form="${k}">${esc(F.itens[k].label)}</button>`).join('');
  const outros=(F.outros||[]).map(o=>`<a class="fsbtn link" href="${o.url}" target="_blank" rel="noopener">${esc(o.nome)} ↗</a>`).join('');
  el.innerHTML=`<div class="formlayout">
    <aside class="formside no-print">
      <div class="fsgroup"><div class="fsgt">Formulários</div>${sideForms}</div>
      ${outros?`<div class="fsgroup"><div class="fsgt">Abrir no Drive</div>${outros}</div>`:''}
    </aside>
    <div class="formmain">
      <div class="formactions no-print">
        <button class="btn p sm" onclick="window.print()">🖨 Imprimir / Salvar PDF</button>
        <a class="btn g sm" id="dlDocx" href="#" download>⬇ Baixar modelo .docx</a>
        <span class="muted" style="font-size:11px">Preencha na tela e imprima/salve em PDF, ou baixe o modelo Word.</span>
      </div>
      <div id="formBody"></div>
    </div>
  </div>`;
  function show(k){
    const it=F.itens[k]; if(!it) return;
    el.querySelectorAll('.fsbtn').forEach(b=>b.classList.toggle('active',b.dataset.form===k));
    $('#formBody').innerHTML=it.build();
    const dl=$('#dlDocx');
    if(it.docx){
      dl.style.display=''; dl.href=it.docx;
      if(/^https?:/.test(it.docx)){ dl.target='_blank'; dl.removeAttribute('download'); dl.textContent='↗ Abrir modelo original (Drive)'; }
      else { dl.target=''; dl.setAttribute('download',''); dl.textContent='⬇ Baixar modelo .docx'; }
    } else dl.style.display='none';
  }
  el.querySelectorAll('.fsbtn[data-form]').forEach(b=>b.addEventListener('click',()=>show(b.dataset.form)));
  show(F.ordem[0]);
  el.dataset.done='1';
}

function switchView(v){
  if(typeof pode==='function' && window.PERM_TELAS && PERM_TELAS.some(t=>t.k===v && !t.adm) && !pode(v,'v')){ toast('🔒 Você não tem acesso a esta tela.'); return; }
  document.querySelectorAll('.navbtn').forEach(b=>b.classList.toggle('active',b.dataset.view===v));
  { const cv=$('#view-confiab'); if(cv) cv.style.display='none'; }
  $('#view-inicio').style.display = v==='inicio'?'':'none';
  $('#view-freq').style.display = v==='freq'?'':'none';
  $('#view-mapa').style.display = v==='mapa'?'':'none';
  $('#view-obrig').style.display = v==='obrig'?'':'none';
  $('#view-sasc').style.display = v==='sasc'?'':'none';
  $('#view-forms').style.display = v==='forms'?'':'none';
  $('#view-geral').style.display = v==='geral'?'':'none';
  $('#view-oficinas').style.display = v==='oficinas'?'':'none';
  { const vf=$('#view-listafrota'); if(vf) vf.style.display = v==='listafrota'?'':'none'; }
  { const vu=$('#view-usuarios'); if(vu) vu.style.display = v==='usuarios'?'':'none'; }
  { const vl=$('#view-logs'); if(vl) vl.style.display = v==='logs'?'':'none'; }
  { const vd=$('#view-detetive'); if(vd) vd.style.display = v==='detetive'?'':'none'; }
  if(v==='inicio') renderInicio();
  if(v==='freq') renderFreq();
  if(v==='sasc') renderSasc();
  if(v==='usuarios' && typeof renderUsuarios==='function') renderUsuarios();
  if(v==='logs' && typeof renderLogs==='function') renderLogs();
  if(v==='detetive' && typeof renderDetetive==='function') renderDetetive();
  if(v==='obrig') renderObrig();
  if(v==='forms') renderForms();
  if(v==='geral') renderDocsGeral();
  if(v==='oficinas') renderOficinas();
  if(v==='listafrota' && typeof renderListaFrota==='function') renderListaFrota();
  // subtítulo do cabeçalho: aeronave só no Mapa; nas demais abas, o nome da seção
  { const ac=$('#acinfo');
    if(ac){
      if(v==='mapa'){ const a=(cur().aeronave)||{}; const label=`${a.matricula||STATE.currentAC} · ${a.modelo||''}${a.sn?' · S/N '+a.sn:''}`; ac.textContent=label+(a.ano?' · '+a.ano:''); }
      else { const sec={inicio:'Frota',freq:'Atividades & Frequências',obrig:'Obrigações de manutenção',sasc:'SASC',forms:'Formulários',geral:'Documentos',oficinas:'Oficinas & Auditorias',listafrota:'Gestão da Frota (MGM 2.9)',usuarios:'Usuários',logs:'Registro de atividades',detetive:'Detetive JetFor'}; ac.textContent=sec[v]||''; }
    }
  }
  window.scrollTo(0,0);
}

// ---------- boot ----------
function clone(x){ return JSON.parse(JSON.stringify(x)); }
function boot(){
  const seed = window.JETFOR_SEED;
  $('#logo').src = seed.logo;
  const local = loadLocal();
  const acmaps = (local&&local.acmaps) || clone(window.JETFOR_ACMAPS||{});
  // merge: aeronaves novas do seed que ainda não estão salvas localmente entram sem apagar as existentes
  if(local && local.acmaps && window.JETFOR_ACMAPS){
    for(const k in window.JETFOR_ACMAPS){ if(!acmaps[k]) acmaps[k]=clone(window.JETFOR_ACMAPS[k]); }
  }
  const currentAC = (local&&local.currentAC && acmaps[local.currentAC]) ? local.currentAC : 'PT-LJQ';
  STATE = {
    acmaps: acmaps,
    currentAC: currentAC,
    contadores: acmaps[currentAC].contadores,
    tarefas: acmaps[currentAC].tarefas,
    hoje: (local&&local.hoje) || todayISO(),
    frota: (local&&local.frota) || (window.JETFOR_DASH? window.JETFOR_DASH.fleet.map(x=>Object.assign({},x)) : []),
    osProx: (local&&local.osProx) || {},
    docsGeral: (local&&local.docsGeral) || [],
    docCatsGeral: (local&&local.docCatsGeral) || [],
    oficinas: (local&&local.oficinas) || [],
    confiab: (local&&local.confiab) || [],
    confiabCfg: (local&&local.confiabCfg) || {janela:12,amarelo:2,vermelho:3,horas:''},
    rsiEnvios: (local&&local.rsiEnvios) || {}
  };
  migrateMapsFull();
  STATE.contadores=STATE.acmaps[currentAC].contadores; STATE.tarefas=STATE.acmaps[currentAC].tarefas;
  const a=acmaps[currentAC].aeronave||{};
  const label=`${a.matricula||currentAC} · ${a.modelo||''}${a.sn?' · S/N '+a.sn:''}`;
  $('#acinfo').textContent='Frota';   // view padrão é a inicial (Frota) — aeronave só aparece no Mapa
  if($('#acbadge')) $('#acbadge').textContent='✈ '+label;
  buildMapaSubtabs();
  renderAll();
  renderInicio();   // página inicial (dashboard) é a padrão
  initFirebase();

  // eventos
  $('#q').addEventListener('input',renderTable);
  $('#fgrupo').addEventListener('change',renderTable);
  $('#fstatus').addEventListener('change',renderTable);
  $('#hoje').addEventListener('change',e=>{ STATE.hoje=e.target.value; renderTable(); saveLocalDebounced(); });
  $('#btnAdd').addEventListener('click',()=>openModal(null));
  $('#btnOk').addEventListener('click',saveModal);
  $('#btnCancel').addEventListener('click',closeModal);
  $('#btnDelete').addEventListener('click',deleteTask);
  $('#btnSave').addEventListener('click',saveAll);
  $('#btnExport').addEventListener('click',exportJSON);
  $('#btnXlsExport').addEventListener('click',()=>window.exportarMapaExcel&&window.exportarMapaExcel());
  $('#btnXlsImport').addEventListener('click',()=>window.abrirImportarMapa&&window.abrirImportarMapa());
  $('#chkAll').addEventListener('change',e=>{ document.querySelectorAll('#tbl .rowchk').forEach(cb=>cb.checked=e.target.checked); updateOSsel(); });
  $('#btnOS').addEventListener('click',gerarOS);
  $('#btnBaixa').addEventListener('click',openBaixa);
  $('#baixaOk').addEventListener('click',aplicarBaixa);
  $('#baixaCancel').addEventListener('click',closeBaixa);
  $('#baixaOverlay').addEventListener('click',e=>{ if(e.target.id==='baixaOverlay') closeBaixa(); });
  $('#histClose').addEventListener('click',closeHist);
  $('#histOverlay').addEventListener('click',e=>{ if(e.target.id==='histOverlay') closeHist(); });
  $('#f_cat').addEventListener('change',onCatChange);
  if($('#f_tipoControle')) $('#f_tipoControle').addEventListener('change',onTipoControleChange);
  if($('#acSwitch')) $('#acSwitch').addEventListener('change',e=>{ if(e.target.value && e.target.value!==STATE.currentAC) openMap(e.target.value); });
  const ctT=$('#ctToggle');
  if(ctT){
    let col=false; try{ col=localStorage.getItem('jf_counters_collapsed')==='1'; }catch(e){}
    if(col){ $('#counters').classList.add('collapsed'); ctT.textContent='▸ contadores'; }
    ctT.addEventListener('click',()=>{ const c=$('#counters').classList.toggle('collapsed'); ctT.textContent=c?'▸ contadores':'▾ recolher'; try{ localStorage.setItem('jf_counters_collapsed',c?'1':'0'); }catch(e){} });
  }
  $('#f_grupoNew').addEventListener('click',e=>{ e.preventDefault(); novoGrupo(); });
  $('#f_troca').addEventListener('click',registrarTroca);
  $('#daOk').addEventListener('click',saveDA);
  $('#daCancel').addEventListener('click',closeDA);
  $('#daOverlay').addEventListener('click',e=>{ if(e.target.id==='daOverlay') closeDA(); });
  $('#osClose').addEventListener('click',osClose);
  $('#osReg').addEventListener('click',osRegDispatch);
  $('#osDel').addEventListener('click',()=>{ if(OSCTX.mode==='edit') excluirOS(OSCTX.idx); });
  $('#osOverlay').addEventListener('click',e=>{ if(e.target.id==='osOverlay') osClose(); });
  $('#ofOk').addEventListener('click',saveOficina);
  $('#ofCancel').addEventListener('click',closeOfModal);
  $('#ofOverlay').addEventListener('click',e=>{ if(e.target.id==='ofOverlay') closeOfModal(); });
  $('#audSave').addEventListener('click',salvarAuditoria);
  $('#audClose').addEventListener('click',closeAud);
  $('#audOverlay').addEventListener('click',e=>{ if(e.target.id==='audOverlay') closeAud(); });
  $('#btnImport').addEventListener('click',()=>$('#fileImport').click());
  $('#fileImport').addEventListener('change',e=>{ if(e.target.files[0]) importJSON(e.target.files[0]); e.target.value=''; });
  $('#overlay').addEventListener('click',e=>{ if(e.target.id==='overlay') closeModal(); });
  document.addEventListener('keydown',e=>{ if(e.key==='Escape') closeModal(); });
  document.querySelectorAll('.navbtn').forEach(b=>b.addEventListener('click',()=>{ document.body.classList.remove('navopen'); if(b.id==='btnLogout'){ if(typeof authLogout==='function') authLogout(); return; } if(b.dataset.view) switchView(b.dataset.view); }));
  { const h=$('#navHamb'); if(h) h.addEventListener('click',()=>document.body.classList.toggle('navopen'));
    const bk=$('#navBackdrop'); if(bk) bk.addEventListener('click',()=>document.body.classList.remove('navopen')); }
  /* menu lateral: rail que expande no hover; 📌 fixa aberto (com memória) */
  try{ if(localStorage.getItem('jetfor_navpinned')==='1') document.body.classList.add('navpinned'); }catch(e){}
  const navTgl=$('#navToggle');
  if(navTgl) navTgl.addEventListener('click',()=>{ const c=document.body.classList.toggle('navpinned'); try{ localStorage.setItem('jetfor_navpinned', c?'1':'0'); }catch(e){} });
  /* sub-abas do mapa são ligadas dinamicamente em buildMapaSubtabs() */
  $('#acOk').addEventListener('click',saveAcModal);
  $('#acCancel').addEventListener('click',closeAcModal);
  $('#acDelete').addEventListener('click',()=>{ if(acEditIdx!=null){ const i=acEditIdx; closeAcModal(); delAc(i); } });
  $('#acOverlay').addEventListener('click',e=>{ if(e.target.id==='acOverlay') closeAcModal(); });
}
document.addEventListener('DOMContentLoaded',boot);

// v78: mantém o cabeçalho da tabela do Mapa visível (logo abaixo da barra do topo) ao rolar a página
function stickMapHead(){
  const w=document.querySelector('.maptbl'), ths=document.querySelectorAll('#tbl thead th');
  if(!w||!ths.length||!w.offsetParent) return;
  const hd=document.querySelector('header'); const top=hd?Math.max(0,hd.getBoundingClientRect().bottom):0;
  const r=w.getBoundingClientRect(), h=ths[0].offsetHeight;
  const dy=Math.round(Math.max(0, Math.min(top-r.top, r.height-h*2)));
  const tf=dy?'translateY('+dy+'px)':'';
  ths.forEach(th=>{ if(th.style.transform!==tf){ th.style.transform=tf; th.classList.toggle('stuck',dy>0); } });
}
(function(){ let raf=0; const go=()=>{ if(!raf) raf=requestAnimationFrame(()=>{ raf=0; stickMapHead(); }); };
  window.addEventListener('scroll',go,{passive:true}); window.addEventListener('resize',go);
  document.addEventListener('DOMContentLoaded',()=>{ const tb=document.getElementById('tbody'); if(tb) new MutationObserver(go).observe(tb,{childList:true}); });
})();
