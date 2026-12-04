// v86: Criar mapa para aeronave que ainda não tem (ex.: PP-SCF, PP-LJA)
// Cria o documento mapas/{matrícula} com dados da aeronave, contadores da célula e abas de DA vazias.
// Nunca sobrescreve: se já existir mapa na nuvem com essa matrícula, só carrega.
function mnKey(f){ const k=permMat(f && (f.mapa||f.mat)); return /^[A-Z]{2}-[A-Z]{3}$/.test(k)?k:null; }
function mnTemMapa(f){ return !!(f && f.mapa && STATE.acmaps[f.mapa]); }
function mnPodeCriar(){ return typeof pode!=='function' || (pode('mapa','c') && (typeof todasAeronaves!=='function' || todasAeronaves())); }
function mnCardHtml(f,i){
  if(f.fora || mnTemMapa(f) || !mnKey(f) || !mnPodeCriar()) return '';
  return `<button class="hm-hrbtn mn-btn no-print" type="button" data-criarmapa="${i}">🛠 Criar mapa</button>`;
}
function mnPalpite(modelo){
  const s=String(modelo||'').toUpperCase();
  if(/PC-?12|CARAVAN|208|TBM|MERIDIAN/.test(s)) return {m:1,h:1};
  if(/KING|B200|B300|B350|C90|E90|F90|KA\s?\d|BE-?20|BE-?9/.test(s)) return {m:2,h:2};
  return {m:2,h:0};
}
function abrirCriarMapa(i){
  const f=STATE.frota[i]; if(!f) return;
  if(!mnPodeCriar()){ toast('🔒 Você não tem permissão para criar mapa.'); return; }
  const ac=mnKey(f); if(!ac){ toast('Matrícula inválida. Corrija em "Editar aeronave".'); return; }
  const pg=mnPalpite(f.modelo);
  let ov=$('#mnOverlay');
  if(!ov){ ov=document.createElement('div'); ov.className='overlay'; ov.id='mnOverlay'; document.body.appendChild(ov); }
  ov.innerHTML=`<div class="modal" role="dialog" aria-labelledby="mnTit" style="width:560px;max-width:100%">
    <h3 id="mnTit">Criar mapa · ${esc(ac)}</h3>
    <div class="mbody">
      <div class="hint full" style="margin-bottom:6px">O mapa começa sem tarefas. Depois você cadastra as tarefas uma a uma ou pelo "Importar planilha".</div>
      <div class="fld"><label>Matrícula</label><input id="mn_mat" value="${esc(ac)}" readonly></div>
      <div class="fld"><label>Modelo</label><input id="mn_modelo" value="${esc(f.modelo||'')}"></div>
      <div class="fld"><label>Nº de série (S/N)</label><input id="mn_sn" placeholder="Ex.: 50500123"></div>
      <div class="fld"><label>Ano</label><input id="mn_ano" type="number" placeholder="Ex.: 2012"></div>
      <div class="fld"><label>Nº de motores</label><input id="mn_nm" type="number" min="1" max="4" value="${pg.m}"></div>
      <div class="fld"><label>Nº de hélices</label><input id="mn_nh" type="number" min="0" max="4" value="${pg.h}"></div>
      <div class="fld full"><label><input type="checkbox" id="mn_apu" ${f.apu?'checked':''}> Tem APU (horas próprias)</label></div>
      <div class="fld full" style="margin-top:6px"><b>Contadores atuais da célula</b> <span class="hint">(opcional, pode preencher depois)</span></div>
      <div class="fld"><label>Horas</label><input id="mn_h" type="number" step="any"></div>
      <div class="fld"><label>Ciclos</label><input id="mn_c" type="number" step="any"></div>
      <div class="fld"><label>Pousos</label><input id="mn_p" type="number" step="any"></div>
      <div class="fld" id="mn_apuF" style="${f.apu?'':'display:none'}"><label>APU horas</label><input id="mn_apuh" type="number" step="any"></div>
      <div class="hint full">Motores e hélices: preencha depois no painel de Contadores do mapa.</div>
      <div class="hint full" id="mn_aviso" style="color:var(--od)"></div>
    </div>
    <div class="mfoot"><span></span><div><button class="btn o" type="button" id="mn_cancel">Cancelar</button><button class="btn p" type="button" id="mn_ok">Criar mapa</button></div></div>
  </div>`;
  ov.classList.add('show');
  $('#mn_apu').onchange=()=>{ $('#mn_apuF').style.display=$('#mn_apu').checked?'':'none'; };
  $('#mn_cancel').onclick=()=>ov.classList.remove('show');
  $('#mn_ok').onclick=()=>{
    const n=id=>{ const v=$(id).value.trim(); return v===''?null:Number(v); };
    criarMapaSalvar(i,{modelo:$('#mn_modelo').value.trim(), sn:$('#mn_sn').value.trim(), ano:n('#mn_ano'),
      nMotores:n('#mn_nm'), nHelices:n('#mn_nh'), apu:$('#mn_apu').checked,
      h:n('#mn_h'), c:n('#mn_c'), p:n('#mn_p'), apuh:n('#mn_apuh')});
  };
}
function mnMontar(ac, d){
  const nM=Math.max(1,Math.min(4,d.nMotores||1)), nH=Math.max(0,Math.min(4,d.nHelices||0));
  const C={}; if(d.h!=null) C.celula_horas=d.h; if(d.c!=null) C.celula_ciclos=d.c; if(d.p!=null) C.celula_pousos=d.p;
  if(d.apu && d.apuh!=null) C.apu_horas=d.apuh;
  const sheets={celula:{title:'DA — Célula',cat:'celula',rows:[]}};
  for(let k=1;k<=nM;k++) sheets['m'+k]={title:'DA — Motor '+k,cat:'motor'+k,rows:[]};
  for(let k=1;k<=nH;k++) sheets['h'+k]={title:'DA — Hélice '+k,cat:'helice'+k,rows:[]};
  for(let k=1;k<=nM;k++) sheets['sb'+k]={title:'Boletins — Motor '+k,cat:'motor'+k,rows:[]};
  return {aeronave:{matricula:ac, modelo:d.modelo, sn:d.sn||'', ano:d.ano||'', nMotores:nM, nHelices:nH},
    contadores:C, tarefas:[], da:{cols:_daColsPadrao(), sheets}, osHistorico:[], horasHist:[]};
}
async function criarMapaSalvar(i, d){
  const f=STATE.frota[i]; if(!f) return;
  const ac=mnKey(f), av=$('#mn_aviso');
  if(!d.modelo){ av.textContent='Informe o modelo.'; return; }
  if(!d.nMotores || d.nMotores<1 || d.nMotores>4){ av.textContent='Nº de motores deve ser de 1 a 4.'; return; }
  if(d.nHelices==null || d.nHelices<0 || d.nHelices>4){ av.textContent='Nº de hélices deve ser de 0 a 4.'; return; }
  if(STATE.acmaps[ac]){ av.textContent='Já existe mapa para '+ac+'.'; return; }
  const btn=$('#mn_ok'); btn.disabled=true; btn.textContent='Criando…';
  try{
    let m;
    if(ONLINE && DB){
      const snap=await acDoc(ac).get();
      if(snap.exists){ // já existe na nuvem: não sobrescreve, só carrega
        const x=snap.data()||{}; m={aeronave:x.aeronave||{matricula:ac,modelo:d.modelo}, contadores:x.contadores||{}, tarefas:x.tarefas||[], da:x.da||{cols:_daColsPadrao(),sheets:{}}, osHistorico:x.osHistorico||[], horasHist:x.horasHist||[], docs:x.docs||[]};
        toast('Já existia um mapa de '+ac+' na nuvem. Ele foi carregado, nada foi apagado.');
      } else {
        m=mnMontar(ac,d);
        await acDoc(ac).set(Object.assign({},m,{criadoPor:((window.CURRENT_USER||{}).nome||''), updatedAt:new Date().toISOString()}));
        toast('✔ Mapa de '+ac+' criado');
      }
    } else { m=mnMontar(ac,d); toast('✔ Mapa de '+ac+' criado neste navegador'); }
    STATE.acmaps[ac]=m;
    f.mapa=ac; f.apu=!!d.apu; if(!f.modelo) f.modelo=d.modelo;
    if(ONLINE && DB) await acDoc('_geral').set({frota:STATE.frota, updatedAt:new Date().toISOString()},{merge:true});
    saveLocal();
    logAction('Criou mapa de manutenção', ac+' · '+d.modelo);
    $('#mnOverlay').classList.remove('show');
    drawFleet(); openMap(ac);
  }catch(e){ console.error(e); btn.disabled=false; btn.textContent='Criar mapa'; av.textContent='Não foi possível criar: '+(e&&e.code==='permission-denied'?'sem permissão na nuvem.':(e&&e.message||e)); }
}
// Mapas criados no app (não vêm no pacote do sistema): carrega da nuvem nos outros aparelhos
let _mnCarregando={};
function carregarMapasExtras(){
  if(!ONLINE || !DB) return;
  (STATE.frota||[]).forEach(f=>{
    const ac=f && f.mapa; if(!ac || STATE.acmaps[ac] || _mnCarregando[ac]) return;
    if(typeof acVisivel==='function' && !acVisivel(ac)) return;
    _mnCarregando[ac]=true;
    acDoc(ac).get().then(snap=>{
      if(!snap.exists || STATE.acmaps[ac]) return;
      const x=snap.data()||{};
      const m={aeronave:x.aeronave||{matricula:ac,modelo:f.modelo||''}, contadores:x.contadores||{}, tarefas:x.tarefas||[], da:x.da||{cols:_daColsPadrao(),sheets:{}},
        osHistorico:x.osHistorico||[], horasHist:x.horasHist||[], docs:x.docs||[], docCatsExtra:x.docCatsExtra||[], grupos:x.grupos||[], baixas:x.baixas||[]};
      migrateEngineCounters(m); reclassIca(m);
      STATE.acmaps[ac]=m; saveLocal();
      if($('#view-inicio').dataset.done) drawFleet();
    }).catch(()=>{}).finally(()=>{ _mnCarregando[ac]=false; });
  });
}
