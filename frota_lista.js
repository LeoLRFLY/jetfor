/* ==========================================================================
   JetFor · Gestão da Frota (MGM rev 09.01, item 2.9 · RBAC 119.49 e 135.143)  — v82
   Segue o documento oficial "Gerenciamento de Frota – JetFor Aviation" (rev. 30)
   e vem preenchida com a EO rev. 52 (10/06/2026):
     1. Informações do operador   2. Área de operações   3. Aeronaves autorizadas
     4. Operações PBN e códigos   5. Controle de revisões 6. Procedimento de atualização
   - As matrículas vêm do cadastro da frota (STATE.frota); retirada = card "Fora da frota".
   - Dados de cada aeronave ficam em mapas/_geral.listaFrota.ac[mat].
   - Revisões 02 a 30 vêm do documento oficial (LF_HIST); a partir da 31 são emitidas
     no app e guardam a "foto" da lista (snap).
   Permissões (tela 'listafrota'): ver; criar = incluir / emitir revisão;
   editar = alterar a lista; excluir = retirar / desfazer a última revisão.
   ========================================================================== */
'use strict';

const LF_OPER = {
  razao:'TERRAL TÁXI AÉREO LTDA', fantasia:'JETFOR AVIATION', coa:'2007-07-2CHQ-02-04', coaData:'09/02/2024',
  cnpj:'01.274.847/0001-27', area:'Nacional',
  sede:'Aeroporto Pinto Martins - TAG / Praça Brig. Eduardo Gomes, s/n, Aeroporto, Fortaleza - CE, SBFZ, 60420-290',
  pessoal:[['Gestor Responsável','José Dilson Pessoa Araújo Filho'],['Diretor de Operações','Thiago Flores Rodrigues'],
           ['Piloto Chefe','Eduardo Povoas Correa'],['Diretor de Manutenção','Leonardo Filipe de Araújo'],
           ['Diretor de Segurança Operacional','Francisco Fabiano Souza Lopes']]
};

// Colunas de capacidade. g:'of' = colunas do Gerenciamento oficial; g:'mgm' = demais itens do modelo MGM 8.4.23
const LF_CAPS = [
  {k:'tpax',   n:'Transporte de PAX',          g:'of'},
  {k:'cca',    n:'Carga em CCA',               g:'of'},
  {k:'aem',    n:'Aeromédico',                 g:'of'},
  {k:'efb',    n:'EFB',                        g:'of'},
  {k:'ifr',    n:'IFR',                        g:'of'},
  {k:'rvsm',   n:'RVSM',                       g:'of'},
  {k:'pbn',    n:'PBN',                        g:'of'},
  {k:'agua',   n:'Grandes Ext. de Água',       g:'of'},
  {k:'terreno',n:'Terreno Desabitado',         g:'mgm'},
  {k:'pmac',   n:'PMAC',                       g:'mgm'},
  {k:'ofs',    n:'Offshore',                   g:'mgm'},
  {k:'op243d', n:'Op. 135.243(d)',             g:'mgm'},
  {k:'ifrsp',  n:'IFR Single Pilot c/ PAX',    g:'mgm'},
  {k:'mel',    n:'MEL',                        g:'mgm'},
  {k:'ilscat2',n:'ILS CAT II',                 g:'mgm'},
  {k:'hgs',    n:'HGS',                        g:'mgm'},
  {k:'interc', n:'Intercâmbio',                g:'mgm'},
  {k:'ped',    n:'PED (uso expandido)',        g:'mgm'},
  {k:'nathla', n:'NAT HLA',                    g:'mgm'}
];
const LF_PBN = [
  {k:'rnav1',n:'RNAV 1'},{k:'rnav2',n:'RNAV 2'},{k:'rnav5',n:'RNAV 5'},{k:'rnav10',n:'RNAV 10'},
  {k:'rnp1b',n:'RNP 1 Básico'},{k:'rnp1a',n:'RNP 1 Avançado'},{k:'rnp4',n:'RNP 4'},{k:'rnp2',n:'RNP 2'},
  {k:'rnpapch',n:'RNP APCH'},{k:'rnpar',n:'RNP AR APCH'},{k:'apv',n:'APV Baro VNAV'}
];
const LF_VAL = {S:'S', N:'N', '?':'?'};
const LF_VALN = {S:'Sim', N:'Não', '?':'?'};

// ---- dados da EO rev. 52 (10/06/2026) ----
function _lfC(of, mgm){ // of: 8 letras (tpax..agua); mgm: 11 letras (terreno..nathla)
  const c={}; const ks=LF_CAPS.map(k=>k.k); const s=(of+mgm).split('');
  ks.forEach((k,i)=>c[k]=s[i]||'?'); return c;
}
function _lfP(a){ const p={}; LF_PBN.forEach((k,i)=>p[k.k]=a[i]||'Não'); return p; }
const LF_NOR_SIM='Território Brasileiro, incluindo Fernando de Noronha', LF_NOR_NAO='Território Brasileiro, exceto Fernando de Noronha';
const LF_EO52 = {
  rev:'52', data:'2026-06-10', ordem:['PP-SCF','PS-ALT','PP-LJA','PT-WHB','PR-ARN'],
  ac:{
    'PP-SCF':{fab:'BEECH AIRCRAFT',    modelo:'C90',    sn:'LJ-824',   pax:'5', area:{intl:'N',desc:LF_NOR_SIM}, c:_lfC('SNNSSNSS','NNNNN?NNNNN'), pbn:_lfP(['D2','C2','B2','Não','O2','Não','Não','Não','Não','Não','Não'])},
    'PS-ALT':{fab:'BEECH AIRCRAFT',    modelo:'C90A',   sn:'LJ-1296',  pax:'5', area:{intl:'N',desc:LF_NOR_SIM}, c:_lfC('SNNNSNNS','NNNNN?NNNNN'), pbn:_lfP([])},
    'PP-LJA':{fab:'EMBRAER',           modelo:'EMB-505',sn:'50500211', pax:'9', area:{intl:'N',desc:LF_NOR_SIM}, c:_lfC('SNNSSSSS','NNNNN?NNNNN'), pbn:_lfP(['D2','C2','B2','A1','O2','Não','L1','Não','Sim','Não','Sim (S2)'])},
    'PT-WHB':{fab:'HAWKER BEECHCRAFT', modelo:'400A',   sn:'RK-73',    pax:'8', area:{intl:'N',desc:LF_NOR_NAO}, c:_lfC('SNNSSSSN','NNNNN?NNNNN'), pbn:_lfP(['D2, D3','C2, C3','B2, B3, B4','Não','O2','Não','L1','Não','Não','Não','Não'])},
    'PR-ARN':{fab:'HAWKER BEECHCRAFT', modelo:'B200GT', sn:'BY-021',   pax:'9', area:{intl:'N',desc:LF_NOR_NAO}, c:_lfC('SNNSSNSN','NNNNN?NNNNN'), pbn:_lfP(['D2','C2','B2, B4','Não','O2','Não','Não','Continental','Não','Não','Sim (S2)'])}
  }
};
// Foto da revisão 30 (07/05/2026), para comparar na primeira revisão emitida pelo app.
// Só as colunas que existem no documento oficial.
const LF_REV30 = (function(){
  const s=JSON.parse(JSON.stringify(LF_EO52.ordem.map(m=>Object.assign({mat:m},LF_EO52.ac[m]))));
  s.forEach(r=>{ const c={}; LF_CAPS.filter(k=>k.g==='of').forEach(k=>c[k.k]=r.c[k.k]); r.c=c; });
  s[0].pbn=_lfP(['D2, D3','C2, C3','B2, B3, B4','Não','O2','Não','L1','Não','Não','Não','Não']); // PP-SCF na rev. 30
  return s;
})();
// Revisões 02 a 30, como publicadas no documento oficial
const LF_HIST = [
  ['30','2026-05-07','Exclusão do modelo A200. Processo nº 00066.004534/2026-98'],
  ['29','2026-05-05','Inclusão da autorização para operação RNP APCH (com Baro-VNAV), código S2, para o modelo B200GT. Processo nº 00066.00558/2026-95'],
  ['28','2026-04-23','Inclusão da autorização para utilização de Electronic Flight Bag (EFB) para a aeronave Textron Aviation modelo B200GT. Processo nº 00066.001841/2026-17'],
  ['27','2026-03-11','Inclusão da aeronave modelo B200GT com autorização para operação configuração passageiro e PBN RNAV 1 (D2), RNP 2 (Continental), RNP 1 (O2), RNAV 2 (C2) e RNAV 5 (B2, B4). Processo 00066.009670/2025-93'],
  ['26','2025-12-04','Exclusão do Piloto Chefe Abel da Silva Alelaf. Processo 00066.013854/2025-58'],
  ['25','2025-12-03','Correção do modelo da aeronave devido a ajuste no banco de dados do Sistema Santos Dumont. Processo 00066.014158/2025-69'],
  ['24','2025-11-18','Revisão nº 45 das especificações operativas (SEI 12351440), com a inclusão da autorização para operação sob grandes extensões de água para o modelo C90A. Processo 00066.006023/2025-20'],
  ['23','2025-10-13','Revisão nº 44 das Especificações Operativas: exclusão da autorização de operação aeromédica do modelo A200 (item 02 do FOP 225 nº 032/2025). Processo 00066.009671/2025-38'],
  ['22','2025-09-22','Alteração do cargo de Gerente de Segurança Operacional: substituição do Sr. Rômulo Pompeu de Almeida Filho pelo Sr. Francisco Fabiano Souza Lopes. Processo 00066.009958/2025-68'],
  ['21','2025-09-22','Alteração do cargo de Piloto Chefe: substituição do Sr. Marcio Jorge Silveira Tinoco pelo Sr. Abel da Silva Alelaf. Processo 00066.010630/2025-94'],
  ['20','2025-09-15','Alteração do Gerenciamento de Frota em razão da exclusão da aeronave Hawker 400A, de prefixo PR-AEX'],
  ['19','2025-09-12','Alteração do cargo de Diretor de Operações: substituição do Sr. Marcio Jorge Silveira Tinoco pelo Sr. Thiago Flores Rodrigues. Processo 00066.010627/2025-71'],
  ['18','2025-06-02','Auto inclusão, segundo a IS 119-004, de aeronave de mesmo modelo constante na EO, Hawker 400A, de prefixo PT-WHB (publicado como "PT-WHR"), com as autorizações PBN, EFB e RVSM'],
  ['17','2025-05-15','Autorização da operação PBN, aproximação RNP APCH com Baro-VNAV (S2), para o modelo EMB-505. Processo nº 00066.015514/2024-81'],
  ['16','2025-04-09','Autorização de utilização de EFB para aeronave modelo EMB-505 de marcas PP-LJA. Processo 00066.003199/2025-20'],
  ['15','2025-03-25','Autorização para operações PBN RNAV 10 (A1), RNAV 5 (B2), RNAV 2 (C2), RNAV 1 (D2), RNP 4 (L1) e RNP 1 (O2) para o modelo EMB-505. Processo 00066.0155514/2024-81'],
  ['14','2025-02-18','Autorização para operações RVSM para o modelo EMB-505. Processo 00066.015511/2024-47'],
  ['13','2025-02-17','Autorização para operação sobre grandes extensões de água para o modelo EMB-505. Processo 00066.015515/2024-25'],
  ['12','2025-01-09','Inclusão de novo modelo de aeronave EMB-505 / PP-LJA, inclusão de autorização PAX. Processo 00066.005514/2024-72'],
  ['11','2024-03-06','Autorizações operacionais para voos PBN na aeronave modelo C90 (BE9L). Processo 00066.014714/2023-35'],
  ['10','2024-02-09','Alteração do nome fantasia para JetFor Aviation, com a revisão do COA e EO. Processo 00058.0030/2024-30'],
  ['09','2023-09-20','Autorização de operações RVSM para a aeronave 400A. Processo 00066.005765/2023-76'],
  ['08','2023-08-14','Autorização de operações PBN para a aeronave modelo 400A. Processo 00066.006693/2023-84'],
  ['07','2023-06-14','Inclusão do modelo C90A de marcas PS-ALT. Processo 00066.010791/2022-35'],
  ['06','2023-05-29','Autorização de utilização de EFB para aeronave modelo 400A de marcas PR-AEX. Processo 00066.003796/2023-92'],
  ['05','2023-05-07','Alteração do Diretor de Manutenção: passa a atuar no cargo o Sr. Leonardo Filipe de Araújo. Processo 00066.004201/2023-16'],
  ['04','2023-01-10','Revisão emitida em razão da atualização do COA: o número (revisão) do COA passou de 2007-07-2CHQ-02-02 para 2007-07-2CHQ-02-03'],
  ['03','2022-10-21','A empresa terá um piloto chefe para aviões turboélice (Sr. Márcio Jorge Silveira Tinoco) e para equipamentos a jato (Sr. Eduardo Povoas Correa, CANAC 120830). Processo 00066.011160/2022-33'],
  ['02','2022-09-19','Inclusão do modelo Hawker 400A (00066.007839/2022-28). Migração para o Sistema Santos Dumont, processo 00066.010330/2022-62']
].map(r=>({n:r[0], data:r[1], txt:r[2], hist:true}));
const LF_ASSIN_DEF = [
  {papel:'Elaborado por', cargo:'Operações',            nome:'Diogo Dourado Sales Motta'},
  {papel:'Revisado por',  cargo:'Diretor de Operações', nome:'Thiago Flores Rodrigues'},
  {papel:'Aprovado por',  cargo:'Gestor Responsável',   nome:'José Dilson Pessoa Araújo Filho'}
];
// Aeronaves do cadastro que não estão na EO: só dados de partida
const LF_DEF = {
  'PR-FHN':{fab:'Cessna Aircraft', modelo:'Citation II (550)',   sn:'550-0222'},
  'PT-LJQ':{fab:'Cessna Aircraft', modelo:'Citation S550 (SII)', sn:'S550-0113'}
};

const LF = { dados:null, carregado:false, editando:false, rascunho:null, rascGeral:null, emitindo:false, incluindo:false, preInc:null };

function _lfMat(x){ return (typeof permMat==='function') ? permMat(x) : String(x||'').toUpperCase(); }
function _lfE(s){ return (typeof esc==='function') ? esc(s) : String(s==null?'':s); }
function _lfData(iso){ if(!iso) return '__/__/____'; const p=String(iso).slice(0,10).split('-'); return p.length===3 ? p[2]+'/'+p[1]+'/'+p[0] : iso; }
function _lfHoje(){ return (typeof STATE!=='undefined' && STATE && STATE.hoje) || new Date().toISOString().slice(0,10); }
function _lfPode(op){ return (typeof pode==='function') ? pode('listafrota',op) : true; }
function _lfCopia(o){ return JSON.parse(JSON.stringify(o)); }

// Aplica a EO 52 uma vez (fica só na tela até salvar ou emitir a revisão)
function _lfMigrar(D){
  if(D.eoAplicada===LF_EO52.rev) return;
  Object.keys(LF_EO52.ac).forEach(mat=>{
    const ant=D.ac[mat]||{}; const novo=_lfCopia(LF_EO52.ac[mat]);
    // o que a EO não diz (MEL) fica como você já tinha marcado
    if(ant.c && ant.c.mel && ant.c.mel!=='?') novo.c.mel=ant.c.mel;
    D.ac[mat]=novo;
  });
  D.eo={rev:LF_EO52.rev, data:LF_EO52.data};
  D.eoAplicada=LF_EO52.rev; D._pendSalvar=true;
}
function _lfDados(){
  if(!LF.dados){ try{ const s=localStorage.getItem('jetfor_listafrota'); if(s) LF.dados=JSON.parse(s); }catch(e){} }
  if(!LF.dados || typeof LF.dados!=='object') LF.dados={};
  const D=LF.dados;
  if(!D.ac || typeof D.ac!=='object') D.ac={};
  if(!Array.isArray(D.revs)) D.revs=[];
  if(!D.manter || typeof D.manter!=='object') D.manter={};
  if(!Array.isArray(D.assin) || !D.assin.length) D.assin=_lfCopia(LF_ASSIN_DEF);
  _lfMigrar(D);
  if(!D.eo) D.eo={rev:LF_EO52.rev, data:LF_EO52.data};
  return D;
}

function _lfSnCadastro(f, mat){
  try{ const m=STATE.acmaps && STATE.acmaps[mat]; if(m && m.aeronave && m.aeronave.sn) return m.aeronave.sn; }catch(e){}
  const o=String((f&&f.obs)||'').match(/S\/N\s*([A-Z0-9\-]+)/i);
  return o ? o[1] : '';
}
function _lfLinhaPadrao(f, mat){
  const d=LF_DEF[mat]||{};
  const c={}; LF_CAPS.forEach(k=>c[k.k]='?'); c.tpax='S';
  return {fab:d.fab||f.fab||'', modelo:d.modelo||f.modelo||'', sn:d.sn||_lfSnCadastro(f,mat), pax:'', area:{intl:'N',desc:''}, c:c, pbn:_lfP([])};
}
function _lfNorm(mat, sv){
  const c={}; LF_CAPS.forEach(k=>c[k.k]=(sv.c&&sv.c[k.k])||'?');
  const p={}; LF_PBN.forEach(k=>p[k.k]=(sv.pbn&&sv.pbn[k.k]!=null&&sv.pbn[k.k]!=='')?sv.pbn[k.k]:'Não');
  const a=sv.area||{};
  return {mat:mat, fab:sv.fab||'', modelo:sv.modelo||'', sn:sv.sn||'', pax:sv.pax!=null?String(sv.pax):'', area:{intl:a.intl||'N', desc:a.desc||''}, c:c, pbn:p};
}
// Linhas atuais: frota ativa do cadastro (ordem da EO primeiro) + dados da lista
function lfLinhas(){
  const D=_lfDados();
  const frota=(typeof STATE!=='undefined' && STATE && STATE.frota) || [];
  const vistos={}; const out=[];
  frota.forEach(f=>{
    if(f.fora) return;
    const mat=_lfMat(f.mat); if(!mat || vistos[mat]) return; vistos[mat]=1;
    const sv=D.ac[mat] ? Object.assign(_lfLinhaPadrao(f,mat), D.ac[mat]) : _lfLinhaPadrao(f,mat);
    out.push(_lfNorm(mat, sv));
  });
  const ord=m=>{ const i=LF_EO52.ordem.indexOf(m); return i<0?99:i; };
  return out.sort((a,b)=>ord(a.mat)-ord(b.mat));
}

// ---------- revisões ----------
function _lfUltSnap(){ const D=_lfDados(); const u=D.revs[D.revs.length-1]; return u ? {n:u.n, snap:u.snap||[]} : {n:'30', snap:LF_REV30}; }
function _lfTxtArea(a){ return (a.intl==='S'?'internacional; ':'')+(a.desc||'—'); }
function lfDiferencas(){
  const agora=lfLinhas(); const base=_lfUltSnap();
  const antes={}; base.snap.forEach(r=>antes[r.mat]=r);
  const novo={}; agora.forEach(r=>novo[r.mat]=r);
  const itens=[];
  base.snap.forEach(r=>{ if(!novo[r.mat]) itens.push({t:'rem', txt:'Saiu '+r.mat+(r.modelo?' ('+r.modelo+')':'')}); });
  agora.forEach(r=>{
    const a=antes[r.mat];
    if(!a){ itens.push({t:'add', txt:'Entrou '+r.mat+(r.modelo?' ('+r.modelo+(r.sn?', S/N '+r.sn:'')+')':'')}); return; }
    const m=[];
    if((a.fab||'')!==(r.fab||'')) m.push('fabricante "'+(r.fab||'—')+'"');
    if((a.modelo||'')!==(r.modelo||'')) m.push('modelo "'+(r.modelo||'—')+'"');
    if((a.sn||'')!==(r.sn||'')) m.push('S/N '+(r.sn||'—'));
    if(a.pax!=null && String(a.pax)!==String(r.pax)) m.push('config. máx. PAX '+(r.pax||'—'));
    if(a.area && _lfTxtArea(a.area)!==_lfTxtArea(r.area)) m.push('área "'+_lfTxtArea(r.area)+'"');
    LF_CAPS.forEach(k=>{ if(!a.c || !(k.k in a.c)) return; const va=a.c[k.k]||'?', vn=r.c[k.k]||'?'; if(va!==vn) m.push(k.n+' '+LF_VALN[vn]+' (antes '+LF_VALN[va]+')'); });
    if(a.pbn) LF_PBN.forEach(k=>{ const va=a.pbn[k.k]||'Não', vn=r.pbn[k.k]||'Não'; if(va!==vn) m.push(k.n+' '+vn+' (antes '+va+')'); });
    if(m.length) itens.push({t:'chg', txt:r.mat+': '+m.join('; ')});
  });
  return {base:base.n, itens:itens, agora:agora};
}
function _lfTodasRevs(){ const D=_lfDados(); return D.revs.slice().reverse().concat(LF_HIST); }
function _lfRevAtual(){ const D=_lfDados(); return D.revs.length ? D.revs[D.revs.length-1] : LF_HIST[0]; }
function _lfProxNumero(){
  let n=0; _lfTodasRevs().forEach(r=>{ const v=parseInt(r.n,10); if(!isNaN(v) && v>n) n=v; });
  return String(n+1).padStart(2,'0');
}

// ---------- nuvem ----------
function lfCarregar(){
  if(LF.carregado) return;
  if(typeof ONLINE==='undefined' || !ONLINE || typeof DB==='undefined' || !DB) return;
  LF.carregado=true;
  acDoc('_geral').get().then(snap=>{
    const d=(snap.exists && snap.data()) || {};
    if(d.listaFrota){ LF.dados=d.listaFrota; _lfDados(); try{ localStorage.setItem('jetfor_listafrota', JSON.stringify(LF.dados)); }catch(e){} }
    const v=document.getElementById('view-listafrota'); if(v && v.style.display!=='none' && !LF.editando && !LF.emitindo && !LF.incluindo) renderListaFrota();
  }).catch(e=>{ LF.carregado=false; console.error('listaFrota',e); });
}
async function _lfGravar(msg, comFrota){
  const D=_lfDados();
  const pend=D._pendSalvar; delete D._pendSalvar;
  try{ localStorage.setItem('jetfor_listafrota', JSON.stringify(D)); }catch(e){}
  if(comFrota){ try{ if(typeof saveLocal==='function') saveLocal(); }catch(e){} try{ if(typeof drawFleet==='function') drawFleet(); }catch(e){} }
  if(typeof ONLINE!=='undefined' && ONLINE && typeof DB!=='undefined' && DB){
    try{
      const upd={listaFrota:_lfCopia(D), updatedAt:new Date().toISOString()};
      if(comFrota) upd.frota=STATE.frota;
      await acDoc('_geral').update(upd);
      toast('✔ '+msg+' (salvo na nuvem)'); return true;
    }catch(e){
      console.error(e); if(pend) D._pendSalvar=true;
      toast('⚠ Não salvou na nuvem: '+((e&&e.code)==='permission-denied' ? 'sem permissão (veja as regras do Firebase)' : (e.message||e)));
      return false;
    }
  }
  toast('✔ '+msg+' (salvo neste navegador)'); return true;
}

// ---------- editar ----------
function lfEditar(){
  const D=_lfDados();
  LF.editando=true; LF.emitindo=false; LF.incluindo=false;
  LF.rascunho=_lfCopia(lfLinhas());
  LF.rascGeral={eo:_lfCopia(D.eo), assin:_lfCopia(D.assin)};
  renderListaFrota();
}
function lfCancelar(){ LF.editando=false; LF.emitindo=false; LF.incluindo=false; LF.rascunho=null; LF.rascGeral=null; LF.preInc=null; renderListaFrota(); }
function lfSet(i, campo, v){
  const r=LF.rascunho && LF.rascunho[i]; if(!r) return;
  const p=campo.split('.');
  if(p.length===2){ r[p[0]][p[1]]=String(v).trim(); } else r[campo]=String(v).trim();
  if(p[0]==='c'){ const el=document.getElementById('lfc_'+i+'_'+p[1]); if(el) el.className='lfsel lf'+(v==='?'?'q':v); }
}
function lfSetGeral(campo, i, v){
  const G=LF.rascGeral; if(!G) return;
  if(campo==='eoRev') G.eo.rev=String(v).trim();
  else if(campo==='eoData') G.eo.data=v;
  else if(G.assin[i]) G.assin[i][campo]=String(v).trim();
}
async function lfSalvar(){
  const D=_lfDados(); if(!LF.rascunho) return;
  LF.rascunho.forEach(r=>{ const o=_lfCopia(r); delete o.mat; D.ac[r.mat]=o; });
  if(LF.rascGeral){ D.eo=LF.rascGeral.eo; D.assin=LF.rascGeral.assin; }
  const ok=await _lfGravar('Lista da frota atualizada');
  if(typeof logAction==='function') logAction('Alterou a lista de gestão da frota (MGM 2.9)','');
  if(ok){ LF.editando=false; LF.rascunho=null; LF.rascGeral=null; }
  renderListaFrota();
}
async function lfSalvarEO(){ await _lfGravar('Dados da EO '+LF_EO52.rev+' gravados'); renderListaFrota(); }

// ---------- emitir revisão ----------
function lfAbrirEmissao(){ LF.emitindo=true; LF.editando=false; LF.incluindo=false; renderListaFrota(); const t=document.getElementById('lfTxt'); if(t) t.focus(); }
async function lfEmitir(){
  const D=_lfDados();
  const n=(document.getElementById('lfNum').value||'').trim() || _lfProxNumero();
  const data=document.getElementById('lfDataRev').value || _lfHoje();
  const txt=(document.getElementById('lfTxt').value||'').trim();
  if(!txt){ toast('Escreva o resumo desta revisão.'); return; }
  const u=window.CURRENT_USER||{};
  D.revs.push({n:n, data:data, txt:txt, eo:_lfCopia(D.eo), por:u.nome||u.email||'', uid:u.uid||'', ts:new Date().toISOString(), snap:_lfCopia(lfLinhas())});
  let comFrota=false;
  if(_lfPodeFrota('e')) (STATE.frota||[]).forEach(f=>{ if(f.fora && !f.fora.rev){ f.fora.rev=n; comFrota=true; } });
  const ok=await _lfGravar('Revisão '+n+' emitida', comFrota);
  if(!ok){ D.revs.pop(); renderListaFrota(); return; }
  if(typeof logAction==='function') logAction('Emitiu revisão do Gerenciamento de Frota', 'Rev. '+n+' · '+txt);
  LF.emitindo=false; renderListaFrota();
}
async function lfExcluirRev(){
  const D=_lfDados(); const r=D.revs[D.revs.length-1]; if(!r) return;
  if(!confirm('Desfazer a revisão '+r.n+' de '+_lfData(r.data)+'?\nA lista volta a comparar com a revisão anterior.')) return;
  D.revs.pop();
  const ok=await _lfGravar('Revisão '+r.n+' desfeita');
  if(!ok){ D.revs.push(r); }
  else if(typeof logAction==='function') logAction('Desfez revisão do Gerenciamento de Frota', 'Rev. '+r.n);
  renderListaFrota();
}

// ---------- incluir / retirar aeronave (mexe no cadastro da frota = cards da Início) ----------
function _lfPodeFrota(op){ return (typeof pode==='function') ? pode('frota',op) : true; }
function _lfAvisoFrota(){ toast('🔒 Para mexer na frota você também precisa poder alterar o Mapa com todas as aeronaves.'); }
function _lfIdxFrota(mat){ return (STATE.frota||[]).findIndex(f=>_lfMat(f.mat)===mat); }
function lfAbrirInclusao(pre){ LF.incluindo=true; LF.editando=false; LF.emitindo=false; LF.preInc=pre||null; renderListaFrota(); const t=document.getElementById('lfiMat'); if(t) t.focus(); }
function lfIncluirEO(mat){ const a=LF_EO52.ac[mat]; if(!a) return; lfAbrirInclusao({mat:mat, fab:a.fab, modelo:a.modelo, sn:a.sn}); }
async function lfIncluir(){
  if(!_lfPodeFrota('c')){ _lfAvisoFrota(); return; }
  const v=id=>(document.getElementById(id).value||'').trim();
  const mat=_lfMat(v('lfiMat'));
  if(!/^[A-Z]{2}-[A-Z]{3}$/.test(mat)){ toast('Digite a matrícula no formato PT-ABC.'); return; }
  const fab=v('lfiFab'), modelo=v('lfiMod'), sn=v('lfiSn'), enq=v('lfiEnq')||'135.411(a)(1)';
  if(!modelo){ toast('Digite o modelo da aeronave.'); return; }
  STATE.frota=STATE.frota||[];
  const i=_lfIdxFrota(mat);
  if(i>=0 && !STATE.frota[i].fora){ toast(mat+' já está na frota.'); return; }
  if(i>=0){ delete STATE.frota[i].fora; Object.assign(STATE.frota[i],{fab:fab||STATE.frota[i].fab, modelo:modelo, enq:enq, sasc:enq==='135.411(a)(2)'}); }
  else STATE.frota.push({mat:mat, modelo:modelo, fab:fab, tcds:'a levantar', assentos:'', enq:enq, sasc:enq==='135.411(a)(2)', obs:sn?'S/N '+sn:'', mapa:null});
  const D=_lfDados();
  if(!D.ac[mat]){
    const base=LF_EO52.ac[mat] ? _lfCopia(LF_EO52.ac[mat]) : _lfLinhaPadrao({}, mat);
    D.ac[mat]=Object.assign(base, {fab:fab||base.fab, modelo:modelo, sn:sn||base.sn});
  }
  const ok=await _lfGravar(mat+' incluída na frota', true);
  if(typeof logAction==='function') logAction('Incluiu aeronave na Gestão da Frota', mat+' · '+modelo);
  if(ok){ LF.incluindo=false; LF.preInc=null; LF.emitindo=_lfPode('c'); }
  renderListaFrota();
}
async function lfRetirar(mat){
  if(!_lfPodeFrota('e')){ _lfAvisoFrota(); return; }
  const i=_lfIdxFrota(mat); if(i<0) return;
  if(!confirm('Retirar '+mat+' da frota?\n\nO card continua na Início com o aviso "Fora da frota", e o mapa e o histórico ficam guardados. Depois, emita a nova revisão.')) return;
  const u=window.CURRENT_USER||{};
  STATE.frota[i].fora={data:_lfHoje(), por:u.nome||u.email||''};
  const ok=await _lfGravar(mat+' retirada da frota', true);
  if(!ok){ delete STATE.frota[i].fora; renderListaFrota(); return; }
  if(typeof logAction==='function') logAction('Retirou aeronave da Gestão da Frota', mat);
  LF.emitindo=_lfPode('c'); LF.editando=false; LF.incluindo=false;
  renderListaFrota();
}
async function lfReincluir(mat){
  if(!_lfPodeFrota('e')){ _lfAvisoFrota(); return; }
  const i=_lfIdxFrota(mat); if(i<0) return;
  if(!confirm('Voltar '+mat+' para a frota?')) return;
  const ant=STATE.frota[i].fora; delete STATE.frota[i].fora;
  const ok=await _lfGravar(mat+' de volta à frota', true);
  if(!ok){ STATE.frota[i].fora=ant; renderListaFrota(); return; }
  if(typeof logAction==='function') logAction('Reincluiu aeronave na Gestão da Frota', mat);
  LF.emitindo=_lfPode('c'); renderListaFrota();
}
async function lfManter(mat){
  const D=_lfDados(); const u=window.CURRENT_USER||{};
  D.manter[mat]={data:_lfHoje(), por:u.nome||u.email||''};
  const ok=await _lfGravar(mat+' mantida na frota');
  if(!ok) delete D.manter[mat];
  else if(typeof logAction==='function') logAction('Manteve aeronave fora da EO na Gestão da Frota', mat);
  renderListaFrota();
}
async function lfCorrigirMat(de, para){
  if(!_lfPodeFrota('e')){ _lfAvisoFrota(); return; }
  const i=_lfIdxFrota(de); if(i<0) return;
  if(_lfIdxFrota(para)>=0){ toast(para+' já existe no cadastro.'); return; }
  if(!confirm('Corrigir a matrícula '+de+' para '+para+' no cadastro da frota?')) return;
  const f=STATE.frota[i]; const ant=f.mat; f.mat=para;
  const ok=await _lfGravar('Matrícula corrigida para '+para, true);
  if(!ok){ f.mat=ant; renderListaFrota(); return; }
  if(typeof logAction==='function') logAction('Corrigiu matrícula na Gestão da Frota', de+' → '+para);
  renderListaFrota();
}

// ---------- tela ----------
function _lfCel(v){ return v==='S' ? '<td class="lfS">S</td>' : v==='N' ? '<td class="lfN">N</td>' : '<td class="lfq">?</td>'; }
function _lfInp(i,campo,val,ph,w){ return '<input class="lfinp"'+(w?' style="min-width:'+w+'px"':'')+' value="'+_lfE(val||'')+'" placeholder="'+_lfE(ph||'')+'" onchange="lfSet('+i+',\''+campo+'\',this.value)">'; }
function _lfTabAeronaves(linhas, editar){
  const ret = !editar && _lfPode('x') && _lfPodeFrota('e');
  const nOf=LF_CAPS.filter(k=>k.g==='of').length, nMg=LF_CAPS.length-nOf;
  const cab='<tr><th colspan="6" class="grp l">Aeronave</th><th colspan="'+nOf+'" class="grp">Colunas do Gerenciamento oficial (EO)</th><th colspan="'+nMg+'" class="grp">Demais itens do modelo MGM 8.4.23</th>'+(ret?'<th class="grp"></th>':'')+'</tr>'+
    '<tr><th>Item</th><th class="l">Matrícula</th><th class="l">Fabricante</th><th class="l">Modelo</th><th class="l">N° de série</th><th class="cap"><span>Config. máx. PAX</span></th>'+
    LF_CAPS.map(k=>'<th class="cap"><span>'+_lfE(k.n)+'</span></th>').join('')+(ret?'<th></th>':'')+'</tr>';
  const corpo=linhas.map((r,i)=>{
    if(editar){
      return '<tr><td>'+(i+1)+'</td><td class="l"><b>'+_lfE(r.mat)+'</b></td><td class="l">'+_lfInp(i,'fab',r.fab,'Fabricante',120)+'</td><td class="l">'+_lfInp(i,'modelo',r.modelo,'Modelo',80)+'</td>'+
        '<td class="l">'+_lfInp(i,'sn',r.sn,'S/N',80)+'</td><td>'+_lfInp(i,'pax',r.pax,'PAX',40)+'</td>'+
        LF_CAPS.map(k=>{ const v=r.c[k.k]||'?'; return '<td><select id="lfc_'+i+'_'+k.k+'" class="lfsel lf'+(v==='?'?'q':v)+'" title="'+_lfE(k.n)+'" onchange="lfSet('+i+',\'c.'+k.k+'\',this.value)">'+
          ['S','N','?'].map(o=>'<option value="'+o+'"'+(o===v?' selected':'')+'>'+o+'</option>').join('')+'</select></td>'; }).join('')+'</tr>';
    }
    return '<tr><td>'+(i+1)+'</td><td class="l"><b>'+_lfE(r.mat)+'</b></td><td class="l">'+_lfE(r.fab)+'</td><td class="l">'+_lfE(r.modelo)+'</td>'+
      '<td class="l lfmono">'+(r.sn?_lfE(r.sn):'<span class="lfmiss">?</span>')+'</td><td class="lfmono">'+(r.pax?_lfE(r.pax):'<span class="lfmiss">?</span>')+'</td>'+
      LF_CAPS.map(k=>_lfCel(r.c[k.k])).join('')+(ret?'<td><button class="btn o sm lfret" onclick="lfRetirar(\''+r.mat+'\')" title="Retirar da frota">Retirar</button></td>':'')+'</tr>';
  }).join('');
  return '<div class="lfscroll"><table class="lftab lfvert"><thead>'+cab+'</thead><tbody>'+(corpo||'<tr><td colspan="30">Nenhuma aeronave no cadastro da frota.</td></tr>')+'</tbody></table></div>';
}
function _lfTabArea(linhas, editar){
  return '<div class="lfscroll"><table class="lftab"><thead><tr><th class="l">Aeronave</th><th>Internacional</th><th class="l">Descrição</th></tr></thead><tbody>'+
    linhas.map((r,i)=> editar
      ? '<tr><td class="l"><b>'+_lfE(r.mat)+'</b></td><td><select class="lfsel" onchange="lfSet('+i+',\'area.intl\',this.value)">'+['N','S'].map(o=>'<option value="'+o+'"'+(o===r.area.intl?' selected':'')+'>'+LF_VALN[o]+'</option>').join('')+'</select></td><td class="l">'+_lfInp(i,'area.desc',r.area.desc,'Ex.: Território Brasileiro, incluindo Fernando de Noronha',320)+'</td></tr>'
      : '<tr><td class="l"><b>'+_lfE(r.mat)+'</b></td><td class="'+(r.area.intl==='S'?'lfS':'lfN')+'">'+LF_VALN[r.area.intl]+'</td><td class="l">'+(r.area.desc?_lfE(r.area.desc):'<span class="lfmiss">a preencher</span>')+'</td></tr>'
    ).join('')+'</tbody></table></div>';
}
function _lfTabPbn(linhas, editar, base){
  const antes={}; (base||[]).forEach(r=>antes[r.mat]=r);
  return '<div class="lfscroll"><table class="lftab"><thead><tr><th>Item</th><th class="l">Matrícula</th>'+LF_PBN.map(k=>'<th>'+_lfE(k.n)+'</th>').join('')+'</tr></thead><tbody>'+
    linhas.map((r,i)=>'<tr><td>'+(i+1)+'</td><td class="l"><b>'+_lfE(r.mat)+'</b></td>'+LF_PBN.map(k=>{
      const v=r.pbn[k.k]||'Não';
      if(editar) return '<td>'+_lfInp(i,'pbn.'+k.k,v,'Não',58)+'</td>';
      const a=antes[r.mat]&&antes[r.mat].pbn; const mud=a && (a[k.k]||'Não')!==v;
      return '<td class="'+(mud?'lfchg':(v==='Não'?'lfN':''))+'"'+(mud?' title="Antes: '+_lfE(a[k.k]||'Não')+'"':'')+'>'+_lfE(v)+'</td>';
    }).join('')+'</tr>').join('')+'</tbody></table></div>';
}
function _lfTabRevs(comBotoes){
  const D=_lfDados(); const todas=_lfTodasRevs();
  const lin=todas.map(r=>{
    let btn='';
    if(comBotoes){
      const idx=D.revs.indexOf(r);
      btn='<td class="no-print" style="white-space:nowrap">'+(idx>=0?'<button class="btn o sm" onclick="lfImprimir('+idx+')" title="Imprimir esta revisão">🖨</button>'+
        (idx===D.revs.length-1 && _lfPode('x') ? ' <button class="btn o sm lfdel" onclick="lfExcluirRev()" title="Desfazer esta revisão">↶</button>' : ''):'')+'</td>';
    }
    return '<tr'+(r.hist?' class="lfhist"':'')+'><td><b>'+_lfE(r.n)+'</b></td><td class="lfmono">'+_lfData(r.data)+'</td><td class="l">'+_lfE(r.txt||'')+'</td><td class="l">'+_lfE(r.hist?'documento oficial':(r.por||''))+'</td>'+btn+'</tr>';
  }).join('');
  return '<div class="lfscroll lfrevscroll"><table class="lftab"><thead><tr><th>Revisão</th><th>Data</th><th class="l">Resumo</th><th class="l">Por</th>'+(comBotoes?'<th class="no-print"></th>':'')+'</tr></thead><tbody>'+lin+'</tbody></table></div>';
}
function _lfPendencias(){
  const D=_lfDados(); const linhas=lfLinhas(); const mats=linhas.map(r=>r.mat);
  const it=[]; const pf=_lfPodeFrota('e');
  linhas.forEach(r=>{
    if(LF_EO52.ac[r.mat] || D.manter[r.mat]) return;
    if(r.mat==='PR-LJA' && mats.indexOf('PP-LJA')<0) return; // tratado abaixo
    it.push('<div class="lfit"><p><b>'+_lfE(r.mat)+'</b>'+(r.modelo?' ('+_lfE(r.modelo)+')':'')+' está no cadastro do app, mas não consta na lista de aeronaves da EO '+_lfE(D.eo.rev)+'.</p><div class="lfbtns">'+
      (pf&&_lfPode('x')?'<button class="btn o sm lfret" onclick="lfRetirar(\''+r.mat+'\')">Retirar da frota</button>':'')+
      (_lfPode('e')?'<button class="btn o sm lfedit" onclick="lfManter(\''+r.mat+'\')">Manter (inclusão em andamento)</button>':'')+'</div></div>');
  });
  if(mats.indexOf('PR-LJA')>=0 && mats.indexOf('PP-LJA')<0)
    it.push('<div class="lfit"><p>O Phenom está como <b>PR-LJA</b> no cadastro. Na EO é <b>PP-LJA</b> (S/N 50500211).</p><div class="lfbtns">'+(pf?'<button class="btn o sm lfedit" onclick="lfCorrigirMat(\'PR-LJA\',\'PP-LJA\')">Corrigir para PP-LJA</button>':'')+'</div></div>');
  LF_EO52.ordem.forEach(m=>{
    if(mats.indexOf(m)>=0) return;
    if(m==='PP-LJA' && mats.indexOf('PR-LJA')>=0) return;
    const fora=(STATE.frota||[]).some(f=>f.fora && _lfMat(f.mat)===m);
    it.push('<div class="lfit"><p><b>'+m+'</b> consta na EO '+LF_EO52.rev+', mas '+(fora?'está como "Fora da frota" no app':'não está no cadastro do app')+'.</p><div class="lfbtns">'+
      (pf&&_lfPode('c')?(fora?'<button class="btn o sm lfre" onclick="lfReincluir(\''+m+'\')">Voltar para a frota</button>':'<button class="btn o sm lfinc" onclick="lfIncluirEO(\''+m+'\')">Incluir</button>'):'')+'</div></div>');
  });
  if(!D.revs.length)
    it.push('<div class="lfit"><p><b>PBN do PP-SCF:</b> a revisão 30 tinha D3, C3, B3, B4 e L1. A EO 52 autoriza só D2, C2, B2 e O2. A tabela já segue a EO (células azuis). Emita a revisão 31 para registrar.</p></div>');
  return it;
}

function renderListaFrota(){
  const el=document.getElementById('view-listafrota'); if(!el) return;
  lfCarregar();
  const D=_lfDados(); const dif=lfDiferencas(); const atual=_lfRevAtual();
  const linhas = LF.editando && LF.rascunho ? LF.rascunho : dif.agora;
  const G = LF.editando && LF.rascGeral ? LF.rascGeral : {eo:D.eo, assin:D.assin};
  const nQ=dif.agora.reduce((s,r)=>s+LF_CAPS.filter(k=>(r.c[k.k]||'?')==='?').length,0);

  let pills='';
  if(dif.itens.length) pills+='<span class="lfpill lfwarn">'+dif.itens.length+' mudança'+(dif.itens.length>1?'s':'')+' desde a revisão '+_lfE(dif.base)+' ainda não registrada'+(dif.itens.length>1?'s':'')+'</span>';
  if(nQ) pills+='<span class="lfpill lfwarn">'+nQ+' campo'+(nQ>1?'s':'')+' "?" a conferir</span>';

  let botoes='';
  if(LF.editando) botoes='<button class="btn g" onclick="lfSalvar()">✔ Salvar lista</button><button class="btn o" onclick="lfCancelar()">Cancelar</button>';
  else if(!LF.incluindo){
    if(_lfPode('c') && _lfPodeFrota('c')) botoes+='<button class="btn o lfinc" onclick="lfAbrirInclusao()">➕ Incluir aeronave</button>';
    if(_lfPode('e')) botoes+='<button class="btn o lfedit" onclick="lfEditar()">✏️ Editar lista</button>';
    if(_lfPode('c')) botoes+='<button class="btn p lfnew" onclick="lfAbrirEmissao()">📌 Emitir revisão '+_lfE(_lfProxNumero())+'</button>';
    botoes+='<button class="btn o" onclick="lfImprimir()">🖨 Imprimir</button>';
  }
  const revbox = LF.editando
    ? '<div class="lfrevbox"><span>Revisão Gerenciamento</span><span>Revisão EO</span><b>'+_lfE(atual.n)+'</b><b><input class="lfinp" style="width:56px" value="'+_lfE(G.eo.rev)+'" onchange="lfSetGeral(\'eoRev\',0,this.value)"></b>'+
      '<span class="lfmono">'+_lfData(atual.data)+'</span><span><input class="lfinp" type="date" value="'+_lfE(G.eo.data)+'" onchange="lfSetGeral(\'eoData\',0,this.value)"></span></div>'
    : '<div class="lfrevbox"><span>Revisão Gerenciamento</span><span>Revisão EO</span><b>'+_lfE(atual.n)+'</b><b>'+_lfE(D.eo.rev)+'</b><span class="lfmono">'+_lfData(atual.data)+'</span><span class="lfmono">'+_lfData(D.eo.data)+'</span></div>';

  let aviso='';
  if(D._pendSalvar && !LF.editando) aviso='<div class="lfann">Os dados da <b>EO rev. '+LF_EO52.rev+'</b> foram carregados nesta tela. Eles ficam gravados quando você emitir a revisão '+_lfE(_lfProxNumero())+', salvar a lista'+(_lfPode('e')?', ou <button class="btn o sm lfedit" onclick="lfSalvarEO()">gravar agora</button>':'')+'.</div>';

  let inclusao='';
  if(LF.incluindo){
    const p=LF.preInc||{};
    inclusao='<div class="panel lfemit"><h2>➕ Incluir aeronave na frota</h2><div class="pbody">'+
      '<p class="lead">A aeronave entra nesta lista e ganha um card na Início. Depois, emita a nova revisão.</p>'+
      '<div class="lfform"><label>Matrícula<input id="lfiMat" placeholder="PT-ABC" maxlength="8" value="'+_lfE(p.mat||'')+'"></label>'+
      '<label>Fabricante<input id="lfiFab" placeholder="BEECH AIRCRAFT" value="'+_lfE(p.fab||'')+'"></label>'+
      '<label>Modelo<input id="lfiMod" placeholder="C90GTi" value="'+_lfE(p.modelo||'')+'"></label>'+
      '<label>N° de série<input id="lfiSn" placeholder="LJ-0000" value="'+_lfE(p.sn||'')+'"></label>'+
      '<label>Enquadramento<select id="lfiEnq"><option value="135.411(a)(1)">135.411(a)(1) · até 9 assentos (não-SASC)</option><option value="135.411(a)(2)">135.411(a)(2) · 10+ assentos (SASC)</option></select></label></div>'+
      '<div class="lfbtns"><button class="btn g" onclick="lfIncluir()">✔ Incluir na frota</button><button class="btn o" onclick="lfCancelar()">Cancelar</button></div>'+
      '</div></div>';
  }
  let emissao='';
  if(LF.emitindo){
    const sug=(D.revs.length?'':'Atualização para a EO rev. '+D.eo.rev+' ('+_lfData(D.eo.data)+'). ')+dif.itens.map(x=>x.txt).join('. ')+(dif.itens.length?'.':'');
    emissao='<div class="panel lfemit"><h2>📌 Emitir revisão '+_lfE(_lfProxNumero())+'</h2><div class="pbody">'+
      (dif.itens.length ? '<p class="lead">Mudanças desde a revisão '+_lfE(dif.base)+':</p><div class="lfdiff">'+dif.itens.map(x=>'<div class="lf'+x.t+'">'+(x.t==='add'?'+ ':x.t==='rem'?'− ':'✎ ')+_lfE(x.txt)+'</div>').join('')+'</div>'
        : '<p class="lead">Nada mudou na lista desde a revisão '+_lfE(dif.base)+'. Você pode emitir mesmo assim, por exemplo para registrar uma nova revisão da EO.</p>')+
      (_lfPendencias().length>1 || (_lfPendencias().length===1 && D.revs.length) ? '<div class="lfann">Ainda há pendências no quadro "Pendências para você decidir". Se emitir agora, a revisão registra a lista como está, incluindo aeronaves que não constam na EO.</div>' : '')+
      '<div class="lfform"><label>Nº da revisão<input id="lfNum" value="'+_lfE(_lfProxNumero())+'"></label>'+
      '<label>Data<input id="lfDataRev" type="date" value="'+_lfE(_lfHoje())+'"></label></div>'+
      '<label class="lfwide">Resumo (pode editar)<textarea id="lfTxt" rows="3">'+_lfE(sug)+'</textarea></label>'+
      '<div class="lfbtns"><button class="btn g" onclick="lfEmitir()">✔ Registrar revisão</button><button class="btn o" onclick="lfCancelar()">Cancelar</button></div>'+
      '</div></div>';
  }
  const pend=(LF.editando||LF.incluindo)?[]:_lfPendencias();
  const secPend = pend.length ? '<div class="panel"><h2>⚠️ Pendências para você decidir</h2><div class="pbody"><div class="lfpend">'+pend.join('')+'</div></div></div>' : '';

  const fora=(STATE.frota||[]).filter(f=>f.fora);
  const podeRe=_lfPode('c') && _lfPodeFrota('e');
  const secFora = fora.length ? '<div class="panel"><h2>Aeronaves fora da frota</h2><div class="pbody">'+
    '<p class="lead">Continuam com card na Início (aviso "Fora da frota"), com mapa e histórico guardados.</p>'+
    '<div class="lfscroll"><table class="lftab"><thead><tr><th class="l">Matrícula</th><th class="l">Modelo</th><th>Saiu em</th><th>Na revisão</th><th class="l">Por</th>'+(podeRe?'<th></th>':'')+'</tr></thead><tbody>'+
    fora.map(f=>{ const m=_lfMat(f.mat); return '<tr><td class="l"><b>'+_lfE(m)+'</b></td><td class="l">'+_lfE(f.modelo||'')+'</td><td>'+_lfData(f.fora.data)+'</td><td>'+_lfE(f.fora.rev||'ainda não emitida')+'</td><td class="l">'+_lfE(f.fora.por||'')+'</td>'+
      (podeRe?'<td><button class="btn o sm lfre" onclick="lfReincluir(\''+m+'\')">Voltar para a frota</button></td>':'')+'</tr>'; }).join('')+
    '</tbody></table></div></div></div>' : '';

  const assin = '<div class="lfscroll" style="margin-top:10px"><table class="lftab"><thead><tr>'+G.assin.map(a=>'<th>'+_lfE(a.papel)+'</th>').join('')+'</tr></thead><tbody><tr>'+
    G.assin.map((a,i)=> LF.editando
      ? '<td><input class="lfinp" value="'+_lfE(a.nome)+'" onchange="lfSetGeral(\'nome\','+i+',this.value)"><input class="lfinp" style="margin-top:4px" value="'+_lfE(a.cargo)+'" onchange="lfSetGeral(\'cargo\','+i+',this.value)"></td>'
      : '<td><b>'+_lfE(a.nome)+'</b><br><span class="lfsub">'+_lfE(a.cargo)+'</span></td>').join('')+'</tr></tbody></table></div>';

  el.innerHTML=
    '<div class="panel"><div class="pbody lftop">'+
      '<div><div class="lftitle">Gerenciamento de Frota · JetFor Aviation</div>'+
      '<div class="lfsub">'+_lfE(LF_OPER.razao)+' · CNPJ '+LF_OPER.cnpj+' · COA '+LF_OPER.coa+' · Área: '+LF_OPER.area+'<br>RBAC 119.49 e 135.143 · MGM rev 09.01, itens 2.9 e 8.4.23</div>'+
      (pills?'<div class="lfpills">'+pills+'</div>':'')+'</div>'+
      revbox+
      '<div class="lfbtns">'+botoes+'</div>'+
    '</div></div>'+
    aviso+inclusao+emissao+secPend+
    '<div class="panel"><h2><span class="tag">1</span> Informações do operador</h2><div class="pbody">'+
      '<details><summary>Razão social, COA, sede e pessoal de administração (EO '+_lfE(D.eo.rev)+')</summary><div class="lfoper">'+
      '<div><span>Razão social</span><b>'+LF_OPER.razao+'</b></div><div><span>Nome fantasia</span><b>'+LF_OPER.fantasia+'</b></div>'+
      '<div><span>COA</span><b>'+LF_OPER.coa+'</b></div><div><span>Data do COA</span><b>'+LF_OPER.coaData+'</b></div>'+
      '<div><span>CNPJ</span><b>'+LF_OPER.cnpj+'</b></div><div><span>Área de atuação</span><b>'+LF_OPER.area+'</b></div>'+
      '<div class="lfw"><span>Sede operacional</span><b>'+_lfE(LF_OPER.sede)+'</b></div>'+
      LF_OPER.pessoal.map(p=>'<div><span>'+_lfE(p[0])+'</span><b>'+_lfE(p[1])+'</b></div>').join('')+
      '</div></details></div></div>'+
    '<div class="panel"><h2><span class="tag">2</span> Área de operações</h2><div class="pbody">'+_lfTabArea(linhas, LF.editando)+'</div></div>'+
    '<div class="panel"><h2><span class="tag">3</span> Aeronaves autorizadas</h2><div class="pbody">'+
      (LF.editando?'<p class="lead">As matrículas vêm do cadastro da frota (cards da Início). Marque cada item conforme as Especificações Operativas.</p>':'')+
      _lfTabAeronaves(linhas, LF.editando)+
      '<div class="lflegend"><span><b class="lfS">S</b> autorizado</span><span><b class="lfN">N</b> não autorizado</span><span><b class="lfq" style="padding:0 5px">?</b> não consta na EO, conferir</span></div>'+
    '</div></div>'+
    '<div class="panel"><h2><span class="tag">4</span> Operações PBN autorizadas e código dos equipamentos</h2><div class="pbody">'+
      _lfTabPbn(linhas, LF.editando, _lfUltSnap().snap)+
      (LF.editando?'':'<div class="lflegend"><span><b class="lfchg" style="padding:0 5px">azul</b> difere da revisão '+_lfE(dif.base)+'</span></div>')+
    '</div></div>'+
    '<div class="panel"><h2><span class="tag">5</span> Controle de revisões</h2><div class="pbody">'+_lfTabRevs(true)+'</div></div>'+
    '<div class="panel"><h2><span class="tag">6</span> Procedimento de atualização</h2><div class="pbody lfmgm">'+_lfProcHtml()+assin+'</div></div>'+
    secFora;
}
function _lfProcHtml(){
  return '<p>A JetFor Aviation, em conformidade com a seção 135.143 do RBAC nº 135, estabelece que é sua responsabilidade garantir que cada aeronave esteja com os equipamentos necessários para cada tipo de operação, aprovados e em condições operáveis, antes de ser designada para operação segundo o RBAC nº 135.</p>'+
    '<p>O Gerente de Operações é o responsável pelas atualizações das aeronaves e autorizações aprovadas. Ele poderá delegar as atribuições aos demais responsáveis pelo controle operacional, mas manterá a responsabilidade final pelo controle das aeronaves e autorizações/operações.</p>'+
    '<p>Para o cumprimento das seções 119.49(a)(4)(i) e 119.49(c)(6)(i) do RBAC nº 119, a empresa mantém atualizada a listagem de cada aeronave (tipo, matrícula e número de série) operada, detalhando as suas capacidades e autorizações no mesmo formato e detalhamento que as EO apresentam para o modelo, de forma a garantir que somente aeronaves capacitadas sejam designadas para as operações autorizadas.</p>'+
    '<p>Cópias dessas listagens são mantidas nas bases (principais e secundárias) administrativas, operacionais e de manutenção, e disponibilizadas à ANAC sempre que solicitadas. Uma cópia é mantida a bordo das aeronaves, na pasta de documentos, junto com a cópia das Especificações Operativas.</p>'+
    '<p>Controle formal do gerenciamento (aprovações, revisões, publicação e distribuição):</p><ol>'+
    '<li>Atualizar a listagem sempre que incluir ou excluir uma autorização para qualquer modelo de aeronave;</li>'+
    '<li>As análises de operações especiais e aprovação para as aeronaves de mesmo modelo, quando incluídas na frota, ficam a cargo do Diretor de Operações e do Diretor de Manutenção. Inclusões de novos modelos seguem o processo junto à ANAC e, em consequência, são incluídas no Gerenciamento;</li>'+
    '<li>Essas aprovações utilizam como base os requisitos do regulamento vigente;</li>'+
    '<li>Os documentos do processo de análise são arquivados junto ao setor de operações;</li>'+
    '<li>Distribuir aos detentores a listagem atualizada; e</li>'+
    '<li>Colocar a listagem atualizada nas pastas de documentos das aeronaves, junto com a cópia das Especificações Operativas.</li></ol>'+
    '<p><b>Nota:</b> caso a JetFor Aviation deixe de possuir direitos de uso e operação sobre pelo menos uma aeronave de um determinado modelo e/ou com determinada autorização operacional ou de manutenção por mais de 30 (trinta) dias, deverá solicitar à ANAC a revisão de suas EO para retirada do modelo, ou para atualização das autorizações operacionais e/ou de manutenção afetadas.</p>';
}

// ---------- impressão (A4 deitado, no formato do documento oficial) ----------
function lfImprimir(idxRev){
  const D=_lfDados();
  const rev = (idxRev!=null) ? D.revs[idxRev] : null;
  const linhas = rev ? (rev.snap||[]).map(r=>_lfNorm(r.mat, r)) : lfLinhas();
  const eo = (rev && rev.eo) || D.eo;
  const atual = rev || _lfRevAtual();
  const revs = rev ? D.revs.slice(0, idxRev+1).reverse().concat(LF_HIST) : _lfTodasRevs();
  const dif = rev ? null : lfDiferencas();
  const pend = dif && dif.itens.length;
  const cel=v=> v==='S'?'<td>S</td>':v==='N'?'<td>N</td>':'<td class="q">?</td>';
  const tArea='<table><thead><tr><th>Aeronave</th><th>Internacional</th><th>Descrição</th></tr></thead><tbody>'+
    linhas.map(r=>'<tr><td><b>'+_lfE(r.mat)+'</b></td><td>'+LF_VALN[r.area.intl]+'</td><td class="l">'+_lfE(r.area.desc||'')+'</td></tr>').join('')+'</tbody></table>';
  const tAc='<table><thead><tr><th>Item</th><th>Matrícula</th><th>Fabricante</th><th>Modelo</th><th>N° de série</th><th class="cap"><div>Config. máx. PAX</div></th>'+
    LF_CAPS.map(k=>'<th class="cap'+(k.g==='mgm'?' mgm':'')+'"><div>'+_lfE(k.n)+'</div></th>').join('')+'</tr></thead><tbody>'+
    linhas.map((r,i)=>'<tr><td>'+(i+1)+'</td><td><b>'+_lfE(r.mat)+'</b></td><td class="l">'+_lfE(r.fab)+'</td><td class="l">'+_lfE(r.modelo)+'</td><td>'+_lfE(r.sn||'?')+'</td><td>'+_lfE(r.pax||'?')+'</td>'+LF_CAPS.map(k=>cel(r.c[k.k])).join('')+'</tr>').join('')+'</tbody></table>';
  const tPbn='<table><thead><tr><th>Item</th><th>Matrícula</th>'+LF_PBN.map(k=>'<th>'+_lfE(k.n)+'</th>').join('')+'</tr></thead><tbody>'+
    linhas.map((r,i)=>'<tr><td>'+(i+1)+'</td><td><b>'+_lfE(r.mat)+'</b></td>'+LF_PBN.map(k=>'<td>'+_lfE(r.pbn[k.k]||'Não')+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
  const tRev='<table class="revs"><thead><tr><th>Revisão</th><th>Data</th><th>Resumo</th></tr></thead><tbody>'+
    revs.map(r=>'<tr><td>'+_lfE(r.n)+'</td><td>'+_lfData(r.data)+'</td><td class="l">'+_lfE(r.txt||'')+'</td></tr>').join('')+'</tbody></table>';
  const oper='<table class="oper"><tbody>'+
    '<tr><th>Razão Social do Operador</th><td>'+LF_OPER.razao+'</td><th>Nome Fantasia</th><td>'+LF_OPER.fantasia+'</td></tr>'+
    '<tr><th>Número do COA</th><td>'+LF_OPER.coa+'</td><th>Data da emissão do COA</th><td>'+LF_OPER.coaData+'</td></tr>'+
    '<tr><th>CNPJ</th><td>'+LF_OPER.cnpj+'</td><th>Área de Atuação</th><td>'+LF_OPER.area+'</td></tr>'+
    '<tr><th>Endereço da Sede Operacional</th><td colspan="3">'+_lfE(LF_OPER.sede)+'</td></tr>'+
    '<tr><th>Bases secundárias</th><td colspan="3">N/A</td></tr>'+
    LF_OPER.pessoal.map(p=>'<tr><th>'+_lfE(p[0])+'</th><td colspan="3">'+_lfE(p[1])+'</td></tr>').join('')+'</tbody></table>';
  const assin='<table class="sig"><thead><tr>'+D.assin.map(a=>'<th>'+_lfE(a.papel)+'</th><th>Data</th>').join('')+'</tr></thead><tbody><tr>'+
    D.assin.map(a=>'<td><div class="ln"></div>'+_lfE(a.nome)+'<br>'+_lfE(a.cargo)+'</td><td>'+_lfData(atual.hist?'':atual.data)+'</td>').join('')+'</tr></tbody></table>';
  const html='<!doctype html><html><head><meta charset="utf-8"><title>Gerenciamento de Frota · Rev. '+_lfE(atual.n)+'</title><style>'+
    '@page{size:A4 landscape;margin:9mm}body{font-family:Arial,sans-serif;color:#111;font-size:9.5px;margin:0}'+
    '.hd{display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #14284B;padding-bottom:6px;margin-bottom:6px}'+
    'h1{font-size:15px;margin:0}h2{font-size:11px;margin:12px 0 4px;text-align:center;text-transform:uppercase}'+
    '.rb{border-collapse:collapse}.rb td,.rb th{border:1px solid #777;padding:3px 8px;text-align:center;font-size:9.5px}'+
    'table{border-collapse:collapse;width:100%}th,td{border:1px solid #777;padding:3px 4px;text-align:center;vertical-align:middle}'+
    'th{background:#e4e9f2;font-size:8.5px}th.cap{height:92px;padding:2px}th.cap div{writing-mode:vertical-rl;transform:rotate(180deg);margin:auto;white-space:nowrap}'+
    'th.mgm{background:#f1f1f1}td.l,th.l{text-align:left}td.q{background:#fff3c4}.revs td.l{text-align:left}.revs th:nth-child(3){width:78%}'+
    '.oper th{text-align:left;width:18%}.oper td{text-align:left}.leg{font-size:8.5px;color:#444;margin-top:3px}'+
    '.proc{font-size:9.5px;line-height:1.45}.proc p{margin:4px 0}.proc ol{margin:4px 0 4px 18px;padding:0}'+
    '.sig td{height:54px;vertical-align:bottom;font-size:9px}.sig .ln{border-top:1px solid #111;margin:0 10px 2px}'+
    '.warn{color:#a00;font-weight:bold;text-align:center;margin:4px 0}tr{break-inside:avoid}h2{break-after:avoid}</style></head><body>'+
    '<div class="hd"><h1>GERENCIAMENTO DE FROTA – JETFOR AVIATION</h1>'+
    '<table class="rb"><tr><th>Revisão Gerenciamento de Frota</th><th>Revisão EO</th></tr><tr><td><b>'+_lfE(atual.n)+'</b></td><td><b>'+_lfE(eo.rev)+'</b></td></tr>'+
    '<tr><th>Data da Revisão</th><th>Data da Revisão</th></tr><tr><td>'+_lfData(atual.data)+'</td><td>'+_lfData(eo.data)+'</td></tr></table></div>'+
    (pend?'<div class="warn">Atenção: esta impressão tem mudanças que ainda não foram registradas em revisão.</div>':'')+
    '<h2>1. Informações do Operador</h2>'+oper+
    '<h2>2. Área de Operações</h2>'+tArea+
    '<h2>3. Aeronaves Autorizadas</h2>'+tAc+
    '<div class="leg">S = autorizado · N = não autorizado · ? = não consta na EO. Colunas em cinza: demais itens do modelo MGM 8.4.23.</div>'+
    '<h2>4. Operações PBN Autorizadas e Código dos Equipamentos</h2>'+tPbn+
    '<h2>5. Controle de Revisões</h2>'+tRev+
    '<h2>6. Procedimento de Atualização</h2><div class="proc">'+_lfProcHtml()+'</div>'+assin+
    '</body></html>';
  const ifr=document.createElement('iframe'); ifr.style.position='fixed'; ifr.style.right='0'; ifr.style.bottom='0'; ifr.style.width='0'; ifr.style.height='0'; ifr.style.border='0';
  document.body.appendChild(ifr);
  const d=ifr.contentWindow.document; d.open(); d.write(html); d.close();
  setTimeout(function(){ try{ ifr.contentWindow.focus(); ifr.contentWindow.print(); }catch(e){} setTimeout(function(){ try{ifr.remove();}catch(e){} }, 1500); }, 350);
  if(typeof logAction==='function') logAction('Imprimiu o Gerenciamento de Frota', 'Rev. '+atual.n);
}

// ---------- estilo da tela ----------
(function(){
  if(document.getElementById('lfCSS')) return;
  const st=document.createElement('style'); st.id='lfCSS';
  const V='#view-listafrota ';
  st.textContent=
    V+'.lftop{display:flex;flex-wrap:wrap;gap:12px;justify-content:space-between;align-items:flex-start}'+
    V+'.lftitle{font-size:17px;font-weight:700;color:var(--navy)}'+
    V+'.lfsub{color:#5d6677;font-size:12px;margin-top:3px;line-height:1.5}'+
    V+'.lfpills{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}'+
    V+'.lfpill{background:#e6ebf4;color:var(--navy);border-radius:20px;padding:3px 10px;font-size:11.5px;font-weight:600}'+
    V+'.lfpill.lfwarn{background:var(--warnbg);color:#8a6508}'+
    V+'.lfrevbox{display:grid;grid-template-columns:auto auto;gap:2px 14px;border:1px solid var(--line);border-radius:6px;padding:8px 12px;font-size:11.5px;color:#5d6677}'+
    V+'.lfrevbox b{font-size:16px;color:var(--navy)}'+
    V+'.lfbtns{display:flex;flex-wrap:wrap;gap:8px;align-items:center}'+
    V+'.lfann{background:#fff6d6;border:1px solid #e0c060;border-radius:8px;padding:10px 12px;margin-bottom:14px;font-size:12.5px}'+
    V+'.lfpend{display:flex;flex-direction:column;gap:8px}'+
    V+'.lfit{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center;justify-content:space-between;border:1px solid var(--line);border-left:4px solid var(--gold);border-radius:6px;padding:8px 10px}'+
    V+'.lfit p{margin:0;max-width:90ch;line-height:1.5;font-size:12.5px}'+
    V+'.lfscroll{overflow-x:auto;border:1px solid var(--line);border-radius:6px}'+
    V+'.lfrevscroll{max-height:420px;overflow-y:auto}'+
    V+'.lftab{border-collapse:collapse;width:100%;font-size:12px}'+
    V+'.lftab th,'+V+'.lftab td{border-bottom:1px solid var(--line);padding:6px 7px;text-align:center;vertical-align:middle}'+
    V+'.lftab th{background:var(--navy);color:#fff;font-weight:600;font-size:11px;line-height:1.25;position:static}'+
    V+'.lftab th.grp{background:var(--navy2)!important;color:#fff!important;height:auto}'+
    V+'.lfvert th:not(.grp){height:150px}'+V+'.lfvert th.cap{padding:6px 3px}'+
    V+'.lftab th.cap span{writing-mode:vertical-rl;transform:rotate(180deg);white-space:nowrap;display:inline-block}'+
    V+'.lftab .l{text-align:left}'+
    V+'.lftab tbody tr:nth-child(even) td{background:var(--zebra)}'+
    V+'.lftab tr.lfhist td{color:#5d6677}'+
    V+'.lfmono{font-variant-numeric:tabular-nums}'+
    V+'.lfmiss{color:var(--od)!important;font-weight:700}'+
    V+'.lfS{color:var(--ok);font-weight:700}'+V+'.lfN{color:#8a94a6}'+
    V+'td.lfq,'+V+'b.lfq{background:var(--warnbg)!important;color:#8a6508;font-weight:700}'+
    V+'td.lfchg,'+V+'b.lfchg{background:#dff0ff!important;color:#1b5c9a;font-weight:700}'+
    V+'.lflegend{display:flex;flex-wrap:wrap;gap:14px;font-size:11.5px;color:#5d6677;margin-top:8px}'+
    V+'.lfinp{width:100%;min-width:60px;border:1px solid var(--line);border-radius:5px;padding:4px 6px;font-size:12px;font-family:inherit}'+
    V+'.lfsel{border:1px solid var(--line);border-radius:5px;padding:3px 2px;font-size:11.5px;font-weight:700}'+
    V+'.lfsel.lfS{background:var(--okbg)}'+V+'.lfsel.lfN{background:#eef2f8;color:#5d6677}'+V+'.lfsel.lfq{background:var(--warnbg);color:#8a6508}'+
    V+'.lfdiff{display:flex;flex-direction:column;gap:6px;margin:6px 0 10px}'+
    V+'.lfdiff div{padding:6px 10px;border-radius:6px;font-weight:600}'+
    V+'.lfadd{background:var(--okbg);color:var(--ok)}'+V+'.lfrem{background:var(--odbg);color:var(--od)}'+V+'.lfchg{background:var(--warnbg);color:#8a6508}'+
    V+'.lfform{display:flex;flex-wrap:wrap;gap:12px}'+
    V+'label{display:flex;flex-direction:column;gap:3px;font-size:11.5px;color:#5d6677;margin-bottom:8px}'+
    V+'label input,'+V+'label textarea,'+V+'label select{border:1px solid var(--line);border-radius:6px;padding:6px 8px;font-size:12.5px;font-family:inherit}'+
    V+'.lfwide textarea{width:100%}'+
    V+'.lfemit{border:2px solid var(--gold)}'+
    V+'details summary{cursor:pointer;font-weight:600;color:var(--navy)}'+
    V+'.lfoper{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:8px 16px;margin-top:10px}'+
    V+'.lfoper div{display:flex;flex-direction:column;gap:2px;min-width:0}'+V+'.lfoper span{font-size:11px;color:#5d6677}'+V+'.lfoper .lfw{grid-column:1/-1}'+
    V+'.lfmgm p,'+V+'.lfmgm li{max-width:95ch;line-height:1.6;font-size:12.5px}'+V+'.lfmgm p{margin:0 0 8px}';
  document.head.appendChild(st);
})();
