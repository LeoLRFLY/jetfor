/* ==========================================================================
   JetFor · Atualizar horas pelo card da aeronave (v83)
   - O card da Início mostra horas, ciclos e pousos da célula (e APU, se tiver).
   - Botão "Atualizar horas": o usuário escolhe digitar o TOTAL novo ou o
     VOADO no período. O app calcula a diferença e soma em motores e hélices
     (mesma regra da tela do mapa). APU tem horas próprias, lançadas à parte.
   - Quem pode: permissão "Atualizar horas" (editar), dada pelo admin.
   - Grava contadores + histórico (horasHist) no documento da aeronave,
     numa transação: se alguém mudou as horas no meio, nada é gravado.
   ========================================================================== */
'use strict';

// ---------- helpers ----------
function hrFrotaDe(ac){ return (STATE.frota||[]).find(f=>f && f.mapa===ac) || null; }
function hrTemApu(ac, C){ const f=hrFrotaDe(ac); C=C||((STATE.acmaps[ac]||{}).contadores)||{}; return !!(f && f.apu) || (C.apu_horas!=null && C.apu_horas!==''); }
function hrPode(ac){ return (typeof pode!=='function') || pode('horas','e',ac); }
function hrFmt(k,v){ if(v==null||v==='') return '—'; return /_horas$|_tsn$|_tso$/.test(k) ? fmtN(num(v),1) : fmtN(num(v),0); }
const HR_CAMPOS=[['celula_horas','Horas','h',0.1],['celula_ciclos','Ciclos','ciclos',1],['celula_pousos','Pousos','pousos',1],['apu_horas','APU · horas','h',0.1]];
const HR_NOME={celula_horas:'Célula · horas', celula_ciclos:'Célula · ciclos', celula_pousos:'Célula · pousos', apu_horas:'APU · horas'};

// ---------- card da Início ----------
function hrCardHtml(f, i){
  const m=f && f.mapa && STATE.acmaps[f.mapa]; if(!m) return '';
  const C=m.contadores||{};
  const p=[];
  if(C.celula_horas!=null && C.celula_horas!=='') p.push(`<span><b>${fmtN(num(C.celula_horas),1)}</b> h</span>`);
  if(num(C.celula_ciclos)) p.push(`<span><b>${fmtN(num(C.celula_ciclos),0)}</b> ciclos</span>`);
  if(num(C.celula_pousos)) p.push(`<span><b>${fmtN(num(C.celula_pousos),0)}</b> pousos</span>`);
  if(hrTemApu(f.mapa,C) && C.apu_horas!=null && C.apu_horas!=='') p.push(`<span>APU <b>${fmtN(num(C.apu_horas),1)}</b> h</span>`);
  const h=(m.horasHist||[]); const u=h.length?h[h.length-1]:null;
  const quando = u ? `Atualizado em ${esc(fmtDate(new Date((u.data||u.ts.slice(0,10))+'T00:00:00')))}${u.por?' por '+esc(u.por):''}` : 'Horas totais da aeronave';
  const btn = (!f.fora && hrPode(f.mapa)) ? `<button type="button" class="hm-hrbtn no-print" data-horas="${i}">⏱ Atualizar horas</button>` : '';
  return `<div class="hm-hrs"><div class="hm-hrs-v">${p.length?p.join(''):'<span class="hm-hrs-s">Sem horas cadastradas</span>'}</div><div class="hm-hrs-f"><span class="hm-hrs-s">${quando}</span>${btn}</div></div>`;
}

// ---------- janela ----------
let HR=null;   // {ac, mat, C (contadores atuais), modo, vals, data, obs, excl:Set}
async function abrirHoras(i){
  const f=(STATE.frota||[])[i]; if(!f || !f.mapa || !STATE.acmaps[f.mapa]){ toast('Mapa ainda não disponível para esta aeronave'); return; }
  if(!hrPode(f.mapa)){ toast('🔒 Você não tem permissão para atualizar horas'+(f.mat?' da '+f.mat:'')+'.'); return; }
  const ac=f.mapa, m=STATE.acmaps[ac];
  // pega os números mais novos da nuvem antes de abrir
  if(ONLINE && DB){
    try{ const s=await acDoc(ac).get(); const d=s.exists?s.data():null;
      if(d){ if(d.contadores){ const tmp={contadores:JSON.parse(JSON.stringify(d.contadores)),tarefas:[]}; migrateEngineCounters(tmp); m.contadores=Object.assign(m.contadores||{},tmp.contadores); } if(d.horasHist) m.horasHist=d.horasHist; if(ac===STATE.currentAC) STATE.contadores=m.contadores; }
    }catch(e){ console.warn('horas: leitura', e); }
  }
  HR={ac, mat:f.mat||ac, i, modo:'total', vals:{}, data:todayISO(), obs:'', excl:new Set()};
  hrDesenhar();
  $('#hrOverlay').classList.add('show');
  setTimeout(()=>{ const e=$('#hrOverlay input[data-hr="celula_horas"]'); if(e) e.focus(); },50);
}
function hrFechar(){ const o=$('#hrOverlay'); if(o) o.classList.remove('show'); HR=null; }

// calcula o que muda (célula/APU + motores/hélices), sem gravar
function hrPlano(C){
  const S=HR; const ac=STATE.acmaps[S.ac]; const a=(ac&&ac.aeronave)||{};
  const nM=a.nMotores!=null?a.nMotores:2, nH=a.nHelices!=null?a.nHelices:0;
  const erros=[], base=[], deltas={};
  HR_CAMPOS.forEach(([k,lbl,un])=>{
    if(k==='apu_horas' && !hrTemApu(S.ac,C)) return;
    const v=num(S.vals[k]); if(v==null) return;
    const de=num(C[k]);
    let para;
    if(S.modo==='total') para=v;
    else { if(de==null){ erros.push(`${HR_NOME[k]}: ainda não há total cadastrado. Use "Total novo" na primeira vez.`); return; } if(v<0){ erros.push(`${HR_NOME[k]}: o voado no período não pode ser negativo.`); return; } para=de+v; }
    para = un==='h' ? +para.toFixed(1) : Math.round(para);
    if(de!=null && para===de) return;
    const d = de==null ? null : (un==='h' ? +(para-de).toFixed(1) : para-de);
    base.push({k, lbl:HR_NOME[k], un, de, para, d});
    if(d!=null && d!==0) deltas[k]=d;
  });
  // mesma regra da tela do mapa: horas → TSN/TSO de motores e hélices;
  // ciclos da célula → CSN/CSO dos motores (se a célula não tem ciclos, os pousos fazem esse papel)
  const temCiclos=num(C.celula_ciclos)!=null && num(C.celula_ciclos)!==0;
  const dCic = temCiclos ? deltas.celula_ciclos : deltas.celula_pousos;
  const units=[];
  const linha=(ck,cl,d,isH)=>{
    if(isNew(C[ck])) return {ck,cl,skip:'NEW, continua NEW'};
    if(C[ck]==null || C[ck]==='') return {ck,cl,skip:'vazio, não altera'};
    const de=num(C[ck]); return {ck,cl,de,para: isH? +(de+d).toFixed(1) : de+d, isH};
  };
  for(let n=1;n<=nM;n++){
    const ls=[];
    if(deltas.celula_horas){ ls.push(linha('motor'+n+'_tsn','TSN',deltas.celula_horas,true)); ls.push(linha('motor'+n+'_tso','TSO',deltas.celula_horas,true)); }
    if(dCic){ ls.push(linha('motor'+n+'_csn','CSN',dCic,false)); ls.push(linha('motor'+n+'_cso','CSO',dCic,false)); }
    if(ls.some(l=>!l.skip)) units.push({id:'motor'+n, nome:'Motor '+n, linhas:ls});
  }
  for(let n=1;n<=nH;n++){
    const ls=[];
    if(deltas.celula_horas){ ls.push(linha('helice'+n+'_tsn','TSN',deltas.celula_horas,true)); ls.push(linha('helice'+n+'_tso','TSO',deltas.celula_horas,true)); }
    if(ls.some(l=>!l.skip)) units.push({id:'helice'+n, nome:'Hélice '+n, linhas:ls});
  }
  const ciclosVia = (!temCiclos && deltas.celula_pousos) ? 'pousos' : null;
  return {erros, base, units, ciclosVia, desce: base.some(b=>b.d!=null && b.d<0)};
}

function hrDesenhar(){
  const S=HR; if(!S) return;
  const m=STATE.acmaps[S.ac]; const C=m.contadores||{};
  let ov=$('#hrOverlay');
  if(!ov){ ov=document.createElement('div'); ov.className='overlay'; ov.id='hrOverlay'; document.body.appendChild(ov);
    ov.addEventListener('click',e=>{ if(e.target===ov) hrFechar(); }); }
  const apu=hrTemApu(S.ac,C);
  const campos=HR_CAMPOS.filter(([k])=>k!=='apu_horas'||apu);
  const tot=S.modo==='total';
  const h=(m.horasHist||[]).slice(-5).reverse();
  ov.innerHTML=`<div class="modal hrmodal" role="dialog" aria-labelledby="hrTit" style="width:620px;max-width:100%">
    <h3 id="hrTit">Atualizar horas · ${esc(S.mat)}</h3>
    <div class="mbody" style="display:block">
      <div class="hrmodo" role="radiogroup" aria-label="Como lançar">
        <label class="${tot?'on':''}"><input type="radio" name="hrmodo" value="total"${tot?' checked':''}> <b>Total novo</b><small>Digito os totais da aeronave (ex.: 5.230,4 h)</small></label>
        <label class="${!tot?'on':''}"><input type="radio" name="hrmodo" value="voado"${!tot?' checked':''}> <b>Voado no período</b><small>Digito só o que voou (ex.: +3,5 h e 2 ciclos)</small></label>
      </div>
      <table class="hrtab"><thead><tr><th></th><th>Atual</th><th>${tot?'Total novo':'Voado no período'}</th><th>Fica</th></tr></thead><tbody>
      ${campos.map(([k,lbl,un,st])=>{ const de=num(C[k]); const v=num(S.vals[k]); const semTot=!tot && de==null;
        const fica = v==null ? '' : (tot ? v : (de==null ? '?' : de+v));
        return `<tr${k==='apu_horas'?' class="hrapu"':''}><th>${esc(lbl)}${k==='apu_horas'?'<small>horas próprias, não segue a célula</small>':''}</th>
          <td class="n">${hrFmt(k,de)}</td>
          <td><input type="number" inputmode="decimal" step="${st}" min="0" data-hr="${k}" value="${S.vals[k]!=null?esc(S.vals[k]):''}"${semTot?' disabled title="Sem total cadastrado: lance primeiro em Total novo"':''} placeholder="${semTot?'sem total':(tot?(de!=null?String(de):''):'+0')}" aria-label="${esc(lbl)}: ${tot?'total novo':'voado no período'}"></td>
          <td class="n" data-fica="${k}">${fica===''?'':(fica==='?'?'?':hrFmt(k,fica))}</td></tr>`; }).join('')}
      </tbody></table>
      <div class="hrrow">
        <div class="fld"><label for="hrData">Data do lançamento</label><input type="date" id="hrData" value="${esc(S.data)}"></div>
        <div class="fld" style="flex:1"><label for="hrObs">Observação (opcional)</label><input id="hrObs" value="${esc(S.obs)}" placeholder="Ex.: voos de 01 a 03/12, diário de bordo nº 123"></div>
      </div>
      <div id="hrPlano"></div>
      ${h.length?`<details class="hrhist"><summary>Últimos lançamentos</summary><ul>${h.map(x=>`<li><b>${esc(fmtDate(new Date((x.data||x.ts.slice(0,10))+'T00:00:00')))}</b> · ${esc(x.por||'')} · ${x.modo==='voado'?'voado no período':'total novo'}: ${Object.keys(x.mud||{}).filter(k=>HR_NOME[k]).map(k=>esc(HR_NOME[k])+' '+hrFmt(k,x.mud[k][0])+' → '+hrFmt(k,x.mud[k][1])).join(', ')}${x.obs?' · '+esc(x.obs):''}</li>`).join('')}</ul></details>`:''}
    </div>
    <div class="mfoot"><span class="hint" style="font-size:11px">Grava na nuvem e recalcula o mapa na hora.</span>
      <div style="display:flex;gap:8px"><button class="btn o" type="button" id="hrCancel">Cancelar</button><button class="btn p" type="button" id="hrOk">Salvar</button></div></div>
  </div>`;
  ov.querySelectorAll('input[name="hrmodo"]').forEach(r=>r.onchange=()=>{ S.modo=r.value; S.vals={}; hrDesenhar(); const e=ov.querySelector('input[data-hr]'); if(e) e.focus(); });
  ov.querySelectorAll('input[data-hr]').forEach(inp=>inp.oninput=()=>{ S.vals[inp.dataset.hr]=inp.value; hrAtualizaFica(); hrDesenharPlano(); });
  $('#hrData').onchange=e=>{ S.data=e.target.value; };
  $('#hrObs').oninput=e=>{ S.obs=e.target.value; };
  $('#hrCancel').onclick=hrFechar;
  $('#hrOk').onclick=()=>horasSalvar(S.ac);
  ov.onkeydown=e=>{ if(e.key==='Escape') hrFechar(); };
  hrDesenharPlano();
}
function hrAtualizaFica(){
  const S=HR, C=STATE.acmaps[S.ac].contadores||{};
  document.querySelectorAll('#hrOverlay [data-fica]').forEach(td=>{
    const k=td.dataset.fica, v=num(S.vals[k]), de=num(C[k]);
    td.textContent = v==null ? '' : (S.modo==='total' ? hrFmt(k,v) : (de==null ? '?' : hrFmt(k,de+v)));
    td.classList.toggle('desce', v!=null && de!=null && S.modo==='total' && v<de);
  });
}
function hrDesenharPlano(){
  const S=HR, box=$('#hrPlano'); if(!S||!box) return;
  const C=STATE.acmaps[S.ac].contadores||{};
  const P=hrPlano(C);
  const sinal=d=>d==null?'':(d>0?'+':'−');
  let html='';
  if(P.erros.length) html+=`<div class="cfbnote hrerr">${P.erros.map(esc).join('<br>')}</div>`;
  if(P.desce) html+=`<div class="cfbnote hrerr"><b>Atenção: o total novo é MENOR que o atual.</b> Só salve se for uma correção.</div>`;
  if(P.base.length){
    html+=`<div class="hrplano"><div class="hrpt">O que vai mudar</div>`;
    html+=P.base.map(b=>`<div class="hrpl"><b>${esc(b.lbl)}</b> ${hrFmt(b.k,b.de)} → <b>${hrFmt(b.k,b.para)}</b>${b.d!=null?` <span class="hrd${b.d<0?' neg':''}">(${sinal(b.d)}${hrFmt(b.k,Math.abs(b.d))} ${b.un})</span>`:' <span class="hint">primeiro cadastro, não soma nos componentes</span>'}</div>`).join('');
    if(P.units.length){
      html+=`<div class="hrpt" style="margin-top:10px">Somar a diferença em:</div>`;
      if(P.ciclosVia) html+=`<div class="hint" style="margin:-2px 0 6px">A célula não tem ciclos preenchidos: os pousos alimentam os ciclos dos motores.</div>`;
      html+=P.units.map(u=>`<label class="propu"><input type="checkbox" data-hrun="${u.id}"${S.excl.has(u.id)?'':' checked'}><span><b>${esc(u.nome)}</b><span class="propl">${u.linhas.map(l=>l.skip?`${l.cl}: <i>${esc(l.skip)}</i>`:`${l.cl} ${l.isH?fmtN(l.de,1):fmtN(l.de,0)} → <b>${l.isH?fmtN(l.para,1):fmtN(l.para,0)}</b>`).join(' · ')}</span></span></label>`).join('');
      html+=`<div class="hint">Desmarque um motor ou hélice que não acompanhou a aeronave (ex.: removido ou trocado).</div>`;
    }
    html+=`</div>`;
  }
  box.innerHTML=html;
  box.querySelectorAll('[data-hrun]').forEach(cb=>cb.onchange=()=>{ if(cb.checked) S.excl.delete(cb.dataset.hrun); else S.excl.add(cb.dataset.hrun); });
  const ok=$('#hrOk'); if(ok) ok.disabled = !!P.erros.length || !P.base.length;
}

// aplica o plano sobre um objeto de contadores (cópia) e devolve o que mudou
function hrAplicar(C, P, excl){
  const N=JSON.parse(JSON.stringify(C||{})); const mud={};
  P.base.forEach(b=>{ N[b.k]=b.para; mud[b.k]=[b.de,b.para]; });
  P.units.forEach(u=>{ if(excl.has(u.id)) return; u.linhas.forEach(l=>{ if(!l.skip){ N[l.ck]=l.para; mud[l.ck]=[l.de,l.para]; } }); });
  return {N, mud};
}

async function horasSalvar(ac){
  const S=HR; if(!S || S.ac!==ac) return;
  if(!(ONLINE && DB)){ toast('⚠ Sem conexão com a nuvem: tente de novo quando a internet voltar.'); return; }
  const m=STATE.acmaps[ac];
  const C0=JSON.parse(JSON.stringify(m.contadores||{}));
  const P=hrPlano(C0);
  if(P.erros.length || !P.base.length) return;
  if(!S.data){ toast('Informe a data do lançamento'); return; }
  const btn=$('#hrOk'); if(btn){ btn.disabled=true; btn.textContent='Salvando…'; }
  const {N, mud}=hrAplicar(C0, P, S.excl);
  const u=window.CURRENT_USER||{};
  const reg={ ts:new Date().toISOString(), data:S.data, por:u.nome||u.email||'', uid:u.uid||'', modo:S.modo, obs:(S.obs||'').trim(), mud };
  const ref=acDoc(ac);
  try{
    let hist=[];
    await DB.runTransaction(async tx=>{
      const snap=await tx.get(ref);
      if(!snap.exists) throw new Error('SEMDOC');
      const d=snap.data()||{};
      const tmp={contadores:JSON.parse(JSON.stringify(d.contadores||{})),tarefas:[]}; migrateEngineCounters(tmp);
      // alguém mudou estes números depois que a janela abriu? então não grava
      const mudou=Object.keys(mud).some(k=>{ const a=tmp.contadores[k], b=C0[k]; return !((a==null||a==='')&&(b==null||b==='')) && String(num(a))!==String(num(b)); });
      if(mudou){ const e=new Error('MUDOU'); e.fresh=tmp.contadores; throw e; }
      hist=(Array.isArray(d.horasHist)?d.horasHist:[]).concat([reg]).slice(-200);
      tx.set(ref,{contadores:Object.assign({},tmp.contadores,N), horasHist:hist, updatedAt:reg.ts},{merge:true});
    });
    Object.assign(m.contadores, N); m.horasHist=hist;
    if(ac===STATE.currentAC){ STATE.contadores=m.contadores; try{ renderCounters(); renderTable(); }catch(e){} }
    saveLocal();
    const resumo=P.base.map(b=>b.lbl+' '+hrFmt(b.k,b.de)+' → '+hrFmt(b.k,b.para)).join('; ');
    const comps=P.units.filter(x=>!S.excl.has(x.id)).map(x=>x.nome);
    logAction('Atualizou horas pelo card', S.mat+' · '+(S.modo==='voado'?'voado no período':'total novo')+' · '+resumo+(comps.length?' · somado em '+comps.join(', '):'')+(reg.obs?' · '+reg.obs:''));
    hrFechar(); drawFleet();
    toast('✔ Horas da '+S.mat+' atualizadas'+(comps.length?' (e '+comps.join(', ')+')':''));
  }catch(e){
    if(btn){ btn.disabled=false; btn.textContent='Salvar'; }
    const msg=String(e&&e.message||e);
    if(msg==='MUDOU'){ Object.assign(m.contadores, e.fresh||{}); hrDesenhar(); toast('⚠ As horas desta aeronave foram alteradas agora há pouco. Confira os números e salve de novo.'); return; }
    if(msg==='SEMDOC'){ toast('⚠ O mapa desta aeronave ainda não está na nuvem. Abra o mapa e clique em 💾 Salvar primeiro.'); return; }
    console.error(e);
    toast(/permission/i.test(msg) ? '🔒 Sem permissão para gravar as horas na nuvem.' : '⚠ Não foi possível salvar: '+msg);
  }
}
