/**
 * Deep policy contract & multi-preset data-safety suite for Core 0.4.0-alpha.2+.
 * Requires an asar-capable Node runtime (DSH Electron node with
 * ELECTRON_RUN_AS_NODE=1) and DSH_INSTALL_DIR pointing at @deepseek-ai/dsh (or
 * app.asar root). Runs `lib/index.js` (built plugin) against the REAL
 * compaction-basic `resolveConfig` / `resolveTargetPolicy` / `resolveCompactSpec`
 * plus the plugin's own shared TS modules. Never touches a real profile or disk
 * outside in-memory fixtures.
 */
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {createRequire,registerHooks,stripTypeScriptTypes} from 'node:module';
import {dirname,join} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

assert.ok(process.env.DSH_INSTALL_DIR,'Set DSH_INSTALL_DIR to @deepseek-ai/dsh or app.asar');
const inputPkg=join(process.env.DSH_INSTALL_DIR,'package.json');
const hostPkgPath=existsSync(inputPkg)&&JSON.parse(readFileSync(inputPkg,'utf8')).name==='@deepseek-ai/dsh'
 ? inputPkg
 : join(process.env.DSH_INSTALL_DIR,'node_modules','@deepseek-ai','dsh','package.json');
const host=createRequire(hostPkgPath);
const basicDir=dirname(host.resolve('@deepseek-ai/dsh-compaction-basic/package.json'));
const cwdUrl=pathToFileURL(process.cwd()+ '/').href;
const cordisUrl=pathToFileURL(host.resolve('@deepseek-ai/cordis')).href;

const hook=registerHooks({
 resolve(specifier,context,next){
  if (context.parentURL && specifier.startsWith('.') && specifier.endsWith('.js') && context.parentURL.includes('/src/')) {
   const base=new URL(specifier.slice(0,-3),context.parentURL).href;
   for (const ext of ['.ts','.tsx']) {
    const candidate=base+ext;
    try { if (existsSync(fileURLToPath(candidate))) return {url:candidate,shortCircuit:true} } catch {}
   }
  }
  if (specifier.startsWith('@deepseek-ai/') && context.parentURL && (context.parentURL.includes('/src/') || context.parentURL.includes('/lib/index.js'))) {
   return {url:pathToFileURL(host.resolve(specifier)).href,shortCircuit:true};
  }
  return next(specifier,context);
 },
 load(url,context,next){
  if (url.startsWith('file:') && url.endsWith('.ts') && (url.includes('dsh-compaction-basic/src/') || url.startsWith(cwdUrl+'src/'))) {
   const code=readFileSync(new URL(url),'utf8');
   return {format:'module',source:stripTypeScriptTypes(code,{mode:'transform'}),shortCircuit:true};
  }
  return next(url,context);
 },
});

const {Context}=await import(cordisUrl);
const {resolveConfig,resolveTargetPolicy,resolveCompactSpec}=await import(pathToFileURL(join(basicDir,'src','config.ts')).href);
const {default:Plugin}=await import(cwdUrl+'lib/index.js');
const {validatePolicyConfig}=await import(cwdUrl+'src/policy.ts');
const {mergePolicy,combinePolicyPatches,applyPolicyPatch,policyRowsOf}=await import(cwdUrl+'src/shared.ts');
const {thresholdTokens,quoteTokens,runtimeBudgetCheck}=await import(cwdUrl+'src/client/format.ts');

let suites=0;
function ok(name){ suites+=1; console.log('  ok - '+name); }

function mulberry32(seed){ return function(){ let t=seed+=0x6D2B79F5; t=Math.imul(t^(t>>>15),t|1); t^=t+Math.imul(t^(t>>>7),t|61); return ((t^(t>>>14))>>>0)/4294967296; }; }
function pick(rand,arr){ return arr[Math.floor(rand()*arr.length)]; }
function rejectsSync(fn,re){ let err=null; try{ fn(); }catch(e){ err=e; } assert.ok(err,'expected throw'); if(re) assert.match(String(err.message),re); return err; }
async function rejectsAsync(fn,re){ let err=null; try{ await fn(); }catch(e){ err=e; } assert.ok(err,'expected rejection'); if(re) assert.match(String(err.message),re); return err; }

/* ------------------------------------------------------------------ */
/* 1. Static validation parity with REAL Core resolveConfig (fuzz)      */
/* ------------------------------------------------------------------ */
{
 const rand=mulberry32(20261228);
 const ratioPool=[-0.1,0,0.05,0.16,0.5,0.8,0.9,0.95,1,1.2];
 const intPool=[-1,0,1,1024,4096,8192,16384,32768,65536];
 const posIntPool=[0,1,1024,4096,8192,16384,32768,65536];
 const boolPool=[true,false];
 const routePool=['','a','b','other'];
 let staticAgree=0, mergedChecked=0, specChecked=0;
 const limitPool=[undefined,{}, {thresholdChars:2023},{thresholdChars:2022},{headChars:1200},{tailChars:100},{thresholdChars:1024,headChars:1000,tailChars:100},{headChars:0,tailChars:0},{thresholdChars:0}];
 const fillFields=(target)=>{
  const keys=['thresholdRatio','headroomTokens','retainTail','retainRatio','retainTokens','quoteRatio','quoteTokens','quoteBeforeSummary','includeFailedToolCalls','maxTokens','minSummaryTokens','maxSummaryOmissions','maxPressureFailures','maxOverflowRetries','summarizationProvider'];
  const n=Math.floor(rand()*7);
  for(let i=0;i<n;i++){
   const k=pick(rand,keys);
   if(k==='thresholdRatio'||k==='retainRatio'||k==='quoteRatio') target[k]=pick(rand,ratioPool);
   else if(k==='headroomTokens'||k==='retainTokens'||k==='quoteTokens'||k==='maxSummaryOmissions'||k==='maxOverflowRetries') target[k]=pick(rand,intPool);
   else if(k==='maxTokens'||k==='minSummaryTokens'||k==='maxPressureFailures') target[k]=pick(rand,posIntPool);
   else if(k==='retainTail'||k==='quoteBeforeSummary'||k==='includeFailedToolCalls') target[k]=pick(rand,boolPool);
   else if(k==='summarizationProvider'){ const p=pick(rand,routePool); target.summarizationProvider=p; target.summarizationModel=p; }
  }
  if(rand()<0.3){
   const limits=pick(rand,limitPool);
   if(limits!==undefined) target.summaryToolResultLimits=structuredClone(limits);
  }
 };
 for(let iter=0;iter<700;iter++){
  const cfg={};
  fillFields(cfg);
  if(rand()<0.5) cfg.auto=pick(rand,[true,false]);
  if(rand()<0.65){
   const count=Math.floor(rand()*3)+1;
   const rows=[];
   for(let r=0;r<count;r++){
    const row={provider:rand()<0.2?'a':'p',model:rand()<0.2?'m':`m${r%2}`};
    fillFields(row);
    rows.push(row);
   }
   cfg.modelPolicies=rows;
  }
  let engineOk=true;
  try { resolveConfig(cfg); } catch { engineOk=false; }
  let pluginOk=true;
  try { validatePolicyConfig(cfg); } catch { pluginOk=false; }
  assert.equal(pluginOk,engineOk,'static validation mismatch at iter '+iter+' cfg='+JSON.stringify(cfg));
  staticAgree++;

  if(engineOk){
   const eng=resolveConfig(cfg);
   for(const target of [{provider:'p',model:'m'},{provider:'a',model:'m'},{provider:'p-other',model:'other'}]){
    const override=policyRowsOf(cfg).find(p=>p.provider===target.provider&&p.model===target.model)??null;
    const merged=mergePolicy(cfg,override);
    const expected=resolveTargetPolicy(eng,target);
    for(const key of ['thresholdRatio','headroomTokens','retainTail','retainRatio','retainTokens','quoteRatio','quoteTokens','quoteBeforeSummary','includeFailedToolCalls','summarizationProvider','summarizationModel','maxTokens','minSummaryTokens','maxSummaryOmissions','summaryToolResultLimits','maxPressureFailures','maxOverflowRetries']){
     assert.deepEqual(merged[key],expected[key],`mergePolicy mismatch ${key} at iter ${iter}: ${JSON.stringify(merged[key])} != ${JSON.stringify(expected[key])}`);
    }
    assert.deepEqual(Object.hasOwn(merged,'retainTokens'),Object.hasOwn(expected,'retainTokens'),'retention form key presence mismatch');
    mergedChecked++;

    // Runtime spec check vs runtimeBudgetCheck + threshold/quote/retain formulas
    for(const W of [32768,65536,128000,131072,200000,1048576]){
     const reserve=pick(rand,[0,8192,32768]);
     const pol=resolveTargetPolicy(eng,target);
     let specOk=true, spec=null;
     try { spec=resolveCompactSpec(pol,W,reserve); } catch { specOk=false; }
     const uiCheck=runtimeBudgetCheck(W,reserve,merged);
     assert.equal(uiCheck.ok,specOk,`runtimeBudgetCheck mismatch W=${W} reserve=${reserve} cfg=${JSON.stringify(cfg)} target=${JSON.stringify(target)}`);
     if(specOk){
      assert.equal(thresholdTokens(W,merged.thresholdRatio,merged.headroomTokens),spec.thresholdTokens,'threshold formula');
      assert.equal(quoteTokens(W,merged.retainTail,merged.quoteRatio,merged.quoteTokens),spec.quoteTokens,'quote cap');
      if(merged.retainTail){
       const ret=merged.retainTokens!==undefined?merged.retainTokens:Math.floor((W-reserve)*merged.retainRatio);
       assert.equal(ret,spec.retainTokens,'retain budget');
      } else {
       assert.equal(spec.retainTokens,0,'quote mode spec.retainTokens must be 0');
      }
      specChecked++;
     }
    }
   }
  }
 }
 assert.ok(staticAgree===700);
 ok(`fuzz parity: ${staticAgree} configs static validatePolicyConfig == Core resolveConfig; ${mergedChecked} mergePolicy == resolveTargetPolicy; ${specChecked} runtimeBudgetCheck/threshold/quote == resolveCompactSpec`);
}

/* ------------------------------------------------------------------ */
/* 2. Pure patch composition helpers (debounce + nested limits)         */
/* ------------------------------------------------------------------ */
{
 // Two leaves merge; null sub-key deletion survives; leaf-then-whole-null merges to whole-null;
 // whole-null THEN leaf cannot be merged incrementally (queue flushes sequentially instead, tested in group 7).
 const combined=combinePolicyPatches(
  {summaryToolResultLimits:{headChars:1000}},
  {summaryToolResultLimits:{tailChars:200}},
 );
 assert.deepEqual(combined,{summaryToolResultLimits:{headChars:1000,tailChars:200}});
 const combined2=combinePolicyPatches(
  {summaryToolResultLimits:{headChars:1000}},
  {summaryToolResultLimits:{headChars:null,tailChars:150}},
 );
 assert.deepEqual(combined2,{summaryToolResultLimits:{headChars:null,tailChars:150}});
 const combined3=combinePolicyPatches(
  {summaryToolResultLimits:{headChars:1000,tailChars:100}},
  {summaryToolResultLimits:null},
 );
 assert.deepEqual(combined3,{summaryToolResultLimits:null});
 assert.throws(()=>combinePolicyPatches({summaryToolResultLimits:null},{summaryToolResultLimits:{headChars:900}}),/flush sequentially/,'whole-null then leaf must not be merged into one incremental patch');

 const target={summaryToolResultLimits:{thresholdChars:4096,headChars:2000},keep:'me'};
 applyPolicyPatch(target,{summaryToolResultLimits:{tailChars:200}});
 assert.deepEqual(target,{summaryToolResultLimits:{thresholdChars:4096,headChars:2000,tailChars:200},keep:'me'});
 applyPolicyPatch(target,{summaryToolResultLimits:{headChars:null}});
 assert.deepEqual(target.summaryToolResultLimits,{thresholdChars:4096,tailChars:200},'leaf null deletes only that leaf');
 applyPolicyPatch(target,{summaryToolResultLimits:{thresholdChars:null,tailChars:null}});
 assert.ok(!('summaryToolResultLimits' in target),'empty limits object removed');
 assert.equal(target.keep,'me');
 ok('applyPolicyPatch / combinePolicyPatches nested leaf semantics');
}

/* ------------------------------------------------------------------ */
/* 3. Host service on real preset cordis:group fixtures                 */
/* ------------------------------------------------------------------ */
function makePresetEntry(id,compactionConfig){
 const row={id:'compaction-basic',name:'@deepseek-ai/dsh-compaction-basic'};
 if(compactionConfig!==undefined) row.config=structuredClone(compactionConfig);
 return {
  options:{
   id:`preset-${id}`,
   name:'@deepseek-ai/dsh-agent-preset',
   config:{id,plugins:[
    {id:'compaction',name:'cordis:group',group:true,isolate:{compaction:true,toolResultPruner:true},config:[
     row,
     {id:'command-compact',name:'@deepseek-ai/dsh-command-compact'},
    ]},
   ]},
  },
  compactionRow:row,
 };
}

async function makeHost(presetConfigs,opts={}){
 const rows=presetConfigs.map(([id,cfg])=>makePresetEntry(id,cfg));
 const entries=rows.map(r=>({options:r.options}));
 const editCalls=[];
 const failPlan=opts.failPlan??new Map(); // presetId -> number of initial edit() calls to fail
 const ctx=new Context();
 const stopEditor=ctx.provide('configEditor',{
  entries:()=>entries,
  async edit(entry,fn){
   const presetId=entry.options.config.id;
   editCalls.push({presetId});
   const left=failPlan.get(presetId)??0;
   if(left>0){
    failPlan.set(presetId,left-1);
    throw new Error(`simulated non-transient write failure on ${presetId}`);
   }
   entry.options.config=fn(structuredClone(entry.options.config??{}),{});
  },
 });
 const stopLlm=ctx.provide('llm',{listProviders:()=>[],listModels:async()=>[],resolveModelInfo:async(p,m)=>({provider:p,id:m,name:m,context:{contextWindow:128000}})});
 ctx.provide('agentPresets',{defaultId:opts.defaultId??presetConfigs[0][0]});
 const fiber=await ctx.plugin(Plugin);
 const svc=ctx.get('compactTool');
 const cfgOf=(id)=>{
  const preset=rows.find(r=>r.options.config.id===id);
  const group=preset.options.config.plugins.find(p=>p.id==='compaction');
  const row=group.config.find(c=>c.id==='compaction-basic');
  return row.config??{};
 };
 const drain=async()=>{
  for(let i=0;i<6;i++){
   const p=svc.pending;
   if(p) await p;
   await new Promise(r=>setTimeout(r,25));
   if(!svc.pending) break;
  }
  await new Promise(r=>setTimeout(r,20));
 };
 return {
  svc,rows,cfgOf,editCalls,drain,entries,
  async dispose(){
   await drain();
   await fiber?.dispose();
   if(stopLlm) await stopLlm();
   if(stopEditor) await stopEditor();
  },
 };
}

function assertEngineLoads(rowCfg,label){
 try { return resolveConfig(rowCfg); }
 catch(e){ throw new Error(`${label}: engine resolveConfig rejected plugin-written config ${JSON.stringify(rowCfg)}: ${e.message}`); }
}

// 3a. Retired key rejected on RPC write, unknown keys rejected without creating bare rows; legacy leftovers stripped on save.
{
 const h=await makeHost([['A',{}],['B',{compactionRetries:2,thresholdRatio:0.88}]]);
 try {
  const before=h.cfgOf('A');
  await rejectsAsync(()=>h.svc.patchGlobal({compactionRetries:2}),/unknown key "compactionRetries"/);
  assert.deepEqual(h.cfgOf('A'),before,'failed patchGlobal must not mutate config');
  await rejectsAsync(()=>h.svc.setModelPolicy('p','m',{compactionRetries:2}),/unknown key "compactionRetries"/);
  await rejectsAsync(()=>h.svc.setModelPolicy('p','m',{unsupported:10}),/unknown key "unsupported"/);
  assert.equal(h.cfgOf('A').modelPolicies,undefined,'unknown-key setModelPolicy must NOT create a bare row');
  await rejectsAsync(()=>h.svc.patchGlobal({modelPolicies:[{provider:'p',model:'m',compactionRetries:1}]}),/unknown key "compactionRetries"/);

  // Explicit null deletion is allowed and clears retired keys everywhere.
  await h.svc.patchGlobal({compactionRetries:null});
  await h.drain();
  assert.ok(!('compactionRetries' in h.cfgOf('B')),'patchGlobal(compactionRetries:null) strips leftover retired key on B');
  assert.equal(h.cfgOf('B').thresholdRatio,0.88,'independent thresholdRatio on B preserved');
  assertEngineLoads(h.cfgOf('A'),'A');
  assertEngineLoads(h.cfgOf('B'),'B');

  // Ordinary unrelated save also strips a leftover compactionRetries without touching other fields.
  const rawB=h.rows[1].options.config.plugins.find(p=>p.id==='compaction').config.find(c=>c.id==='compaction-basic');
  rawB.config.compactionRetries=3;
  await h.svc.patchGlobal({auto:false});
  await h.drain();
  assert.ok(!('compactionRetries' in h.cfgOf('B')),'ordinary save strips leftover compactionRetries');
  assert.equal(h.cfgOf('B').auto,false);
  assert.equal(h.cfgOf('B').thresholdRatio,0.88);

  // Bare {} upsert still creates a row.
  await h.svc.setModelPolicy('p','m',{});
  assert.deepEqual(h.cfgOf('A').modelPolicies,[{provider:'p',model:'m'}]);
  assertEngineLoads(h.cfgOf('A'),'A with bare override');
 } finally { await h.dispose(); }
 ok('retired compactionRetries handling & strict RPC key whitelist (no silent bare-row creation)');
}

// 3b. All 9 new keys preserved on unrelated edits in global and row scopes; outputs accepted by real resolveConfig.
{
 const newKeys={
  retainTail:true,
  quoteRatio:0.2,
  quoteTokens:12000,
  quoteBeforeSummary:true,
  includeFailedToolCalls:true,
  minSummaryTokens:4096,
  maxSummaryOmissions:2,
  summaryToolResultLimits:{thresholdChars:3000,tailChars:200},
  maxPressureFailures:4,
 };
 for(const [key,val] of Object.entries(newKeys)){
  const h=await makeHost([['A',{thresholdRatio:0.9,[key]:structuredClone(val)}],['B',{modelPolicies:[{provider:'p',model:'m',[key]:structuredClone(val)}],retainTail:key==='retainTail'?undefined:true}]]);
  try {
   if(key==='retainTail'&&val===true){ /* retainRatio default 0.16 < 0.9 is valid */ }
   await h.svc.patchGlobal({auto:false});
   await h.drain();
   if(key==='retainTail') assert.equal(h.cfgOf('A').retainTail,true,`global ${key} preserved`);
   assert.ok(key in h.cfgOf('A')||key==='retainTail',`global ${key} must survive`);
   assertEngineLoads(h.cfgOf('A'),`A after ${key}`);

   const rowBefore=policyRowsOf(h.cfgOf('B')).find(r=>r.provider==='p'&&r.model==='m');
   assert.ok(rowBefore&&key in rowBefore,`row ${key} preserved`);
   await h.svc.setModelPolicy('p','m',{quoteTokens:4096});
   await h.drain();
   const rowAfter=policyRowsOf(h.cfgOf('B')).find(r=>r.provider==='p'&&r.model==='m');
   assert.ok(rowAfter&&key in rowAfter,`row ${key} preserved after row write`);
   assertEngineLoads(h.cfgOf('B'),`B after row ${key} edit`);
  } finally { await h.dispose(); }
 }
 // quote mode allows retainRatio >= thresholdRatio (engine ignores retainRatio when retainTail is not true).
{
 const h=await makeHost([['A',{thresholdRatio:0.8,retainRatio:0.5}]]);
 try {
  await h.svc.patchGlobal({thresholdRatio:0.4});
  await h.drain();
  assertEngineLoads(h.cfgOf('A'),'quote-mode retainRatio >= thresholdRatio');
  // Flipping retainTail to true must now FAIL validation and leave config unchanged.
  await rejectsAsync(()=>h.svc.patchGlobal({retainTail:true}),/retainRatio/);
  assert.equal(h.cfgOf('A').retainTail,undefined,'rejected retainTail:true flip left no key');
 } finally { await h.dispose(); }
}
 ok('all 9 new keys survive unrelated global/row writes; quote-mode retainRatio decoupling & retainTail flip check');
}

// 3c. minSummaryTokens/maxTokens row chains (explicit matrix) enforced identically to Core.
{
 const cases=[
  [{},{},true],
  [{headroomTokens:32768},{},true],
  [{},{headroomTokens:8192},true],
  [{maxTokens:33000},{headroomTokens:8192},true],
  [{maxTokens:4096},{maxTokens:65536},true],
  [{minSummaryTokens:8193},{headroomTokens:8192},false],
  [{},{headroomTokens:0},false],
  [{maxTokens:1024},{headroomTokens:0},true],
 ];
 for(const [g,r,expectedOk] of cases){
  const full={...g,modelPolicies:[{provider:'p',model:'m',...r}]};
  let engOk=true; try{ resolveConfig(full); }catch{ engOk=false; }
  assert.equal(engOk,expectedOk,`matrix expectation itself matches Core for ${JSON.stringify(full)}`);
  const h=await makeHost([['A',structuredClone(full)]]);
  try {
   if(engOk){
    await h.svc.patchGlobal({auto:false});
    await h.drain();
    assertEngineLoads(h.cfgOf('A'),'matrix write');
    const eng=resolveConfig(h.cfgOf('A'));
    const pol=resolveTargetPolicy(eng,{provider:'p',model:'m'});
    const merged=mergePolicy(h.cfgOf('A'),policyRowsOf(h.cfgOf('A'))[0]);
    assert.equal(merged.maxTokens,pol.maxTokens);
    assert.equal(merged.minSummaryTokens,pol.minSummaryTokens);
   } else {
    // Existing config is already invalid to Core: Host rejects writing onto it and leaves it unchanged.
    await rejectsAsync(()=>h.svc.patchGlobal({auto:false}));
   }
  } finally { await h.dispose(); }
 }
 ok('minSummaryTokens / maxTokens backfill matrix verified against real resolveConfig');
}

// 3d. Multi-preset data safety: independent keys survive, nested limits converge leaf-by-leaf, never whole-row clobber.
{
 // d1: B has new keys & independent summary route — normal write on A never clobbers B.
 const B0={
  retainTail:true,
  summarizationProvider:'other',
  summarizationModel:'other-model',
  summaryToolResultLimits:{tailChars:100},
  modelPolicies:[{provider:'q',model:'qm',quoteTokens:5000}],
 };
 const h=await makeHost([['A',{}],['B',structuredClone(B0)]]);
 try {
  await h.svc.patchGlobal({auto:false});
  await h.drain();
  const b=h.cfgOf('B');
  assert.equal(b.retainTail,true,'B retainTail preserved');
  assert.equal(b.summarizationProvider,'other');
  assert.equal(b.summarizationModel,'other-model');
  assert.deepEqual(b.summaryToolResultLimits,{tailChars:100},'untouched B limits tailChars preserved');
  assert.deepEqual(b.modelPolicies,B0.modelPolicies,'B modelPolicies untouched by global auto write');
  assert.equal(b.auto,false,'B received auto:false');
  assertEngineLoads(b,'B after A auto write');

  // d2: force B's first edit to fail -> catch-up must converge ONLY touched leaves/fields.
  // Test leaf-scoped summaryToolResultLimits convergence on a B whose tailChars is independent.
  const h2=await makeHost([
   ['A',{summaryToolResultLimits:{tailChars:120}}],
   ['B',{summaryToolResultLimits:{thresholdChars:4000,tailChars:80},summarizationProvider:'sec',summarizationModel:'sec-m'}],
  ],{failPlan:new Map([['B',1]])});
  try {
   // Change only headChars on global; B has independent tailChars=80 and summarization route.
   await h2.svc.patchGlobal({summaryToolResultLimits:{headChars:900}});
   await h2.drain();
   const a=h2.cfgOf('A');
   const b2=h2.cfgOf('B');
   assert.deepEqual(a.summaryToolResultLimits,{tailChars:120,headChars:900});
   assert.deepEqual(b2.summaryToolResultLimits,{thresholdChars:4000,tailChars:80,headChars:900},'catch-up merged ONLY headChars, preserving B thresholdChars & tailChars');
   assert.equal(b2.summarizationProvider,'sec');
   assert.equal(b2.summarizationModel,'sec-m');
   assertEngineLoads(b2,'B after catch-up leaf convergence');
  } finally { await h2.dispose(); }

  // d3: catch-up whose copied values would conflict with B's independent keys -> byte-restore B, NEVER full-row overwrite.
  const B3before={summaryToolResultLimits:{thresholdChars:1000,tailChars:900},summarizationProvider:'sec2',summarizationModel:'sec2-m',retainTail:true};
  const h3=await makeHost([['A',{}],['B',structuredClone(B3before)]],{failPlan:new Map([['B',1]])});
  try {
   // A changes headChars to 500 -> A itself valid (500+39+448 <= 2048); B would get 500+39+900=1439 > B's thresholdChars 1000 -> conflict on B.
   await h3.svc.patchGlobal({summaryToolResultLimits:{headChars:500}});
   await h3.drain();
   assert.deepEqual(h3.cfgOf('B'),B3before,'conflicting B row must be byte-restored, keeping all independent keys');
   assertEngineLoads(h3.cfgOf('A'),'A valid');
  } finally { await h3.dispose(); }

  // d4: B carries a hand-written unknown key not managed by plugin -> B must NOT be overwritten wholesale on auto write.
  const B4before={unknownLegacyField:123,summarizationProvider:'keep-p',summarizationModel:'keep-m',retainTail:true};
  const h4=await makeHost([['A',{}],['B',structuredClone(B4before)]]);
  try {
   await h4.svc.patchGlobal({auto:false});
   await h4.drain();
   assert.deepEqual(h4.cfgOf('B'),B4before,'pre-invalid B row untouched by catch-up (no data loss)');
  } finally { await h4.dispose(); }

  // d5: row-scoped summaryToolResultLimits update & leaf null deletion & row removal never leave ghost objects.
  const h5=await makeHost([['A',{}]]);
  try {
   await h5.svc.setModelPolicy('p','m',{summaryToolResultLimits:{tailChars:200}});
   await h5.drain();
   assert.deepEqual(policyRowsOf(h5.cfgOf('A'))[0],{provider:'p',model:'m',summaryToolResultLimits:{tailChars:200}});
   await h5.svc.setModelPolicy('p','m',{summaryToolResultLimits:{thresholdChars:3000}});
   await h5.drain();
   assert.deepEqual(policyRowsOf(h5.cfgOf('A'))[0].summaryToolResultLimits,{tailChars:200,thresholdChars:3000},'row limits leaf merge');
   await h5.svc.setModelPolicy('p','m',{summaryToolResultLimits:{tailChars:null,thresholdChars:null}});
   await h5.drain();
   assert.deepEqual(h5.cfgOf('A').modelPolicies,undefined,'row dropped when last field (its last limits leaf) removed, no {} residue');
   assertEngineLoads(h5.cfgOf('A'),'A after row limits removal');
  } finally { await h5.dispose(); }
 } finally { await h.dispose(); }
 ok('multi-preset data safety: independent keys preserved, leaf-level limits convergence & catch-up, conflict/pre-invalid byte-restore');
}

// 3e. summaryToolResultLimits validation (2023/2022 boundary + row inheritance fit).
{
 const h=await makeHost([['A',{}]]);
 try {
  await h.svc.patchGlobal({summaryToolResultLimits:{thresholdChars:2023}}); // 1536+39+448 = 2023
  assertEngineLoads(h.cfgOf('A'),'2023 accepted');
  await rejectsAsync(()=>h.svc.patchGlobal({summaryToolResultLimits:{thresholdChars:2022}}),/summaryToolResultLimits/);
  // Whole-object write failing fit (head 600 + 39 + tail 448 = 1087 > 1000)
  await rejectsAsync(()=>h.svc.patchGlobal({summaryToolResultLimits:{thresholdChars:1000,headChars:600}}),/summaryToolResultLimits/);
  // Unknown sub-key submitted via RPC rejected clearly
  await rejectsAsync(()=>h.svc.patchGlobal({summaryToolResultLimits:{typoKey:5}}),/summaryToolResultLimits\.typoKey/);
  // Existing config with extra sub-key (Core ignores extra keys) does not block unrelated writes:
  h.cfgOf('A').summaryToolResultLimits={thresholdChars:3000,extraNote:1};
  await h.svc.patchGlobal({auto:false});
  assertEngineLoads(h.cfgOf('A'),'extra sub-key tolerated on read like Core');
 } finally { await h.dispose(); }
 ok('summaryToolResultLimits 2023/2022 boundary, fit guard, RPC sub-key whitelist, read tolerance of extra keys');
}

/* ------------------------------------------------------------------ */
/* 4. !!js expression defer & certifiability                           */
/* ------------------------------------------------------------------ */
{
 // 4a. quote mode with marker thresholdRatio: retainRatio write does NOT defer ratio comparison.
 const h1=await makeHost([['A',{thresholdRatio:{__jsExpr:'0.8'}}]]);
 try {
  await h1.svc.patchGlobal({retainRatio:0.5}); // quote mode default -> retainRatio not compared to thresholdRatio
  await h1.drain();
  assert.deepEqual(h1.cfgOf('A').thresholdRatio,{__jsExpr:'0.8'},'marker preserved');
  assert.equal(h1.cfgOf('A').retainRatio,0.5);
 } finally { await h1.dispose(); }

 // 4b. retainTail: true with marker thresholdRatio -> retainRatio write participates in deferred step -> refused.
 const h2=await makeHost([['A',{thresholdRatio:{__jsExpr:'0.8'},retainTail:true}]]);
 try {
  await rejectsAsync(()=>h2.svc.patchGlobal({retainRatio:0.2}),/uncertifiable|deferred/);
  assert.ok(!('retainRatio' in h2.cfgOf('A')),'uncertifiable write left config untouched');
  await h2.svc.patchGlobal({auto:false}); // unrelated key NOT in the deferred comparison -> allowed
  assert.equal(h2.cfgOf('A').auto,false);
 } finally { await h2.dispose(); }

 // 4c. limits leaf marker -> another leaf of the sum is uncertifiable, unrelated auto is fine.
 const h3=await makeHost([['A',{summaryToolResultLimits:{tailChars:{__jsExpr:'448'}}}]]);
 try {
  await rejectsAsync(()=>h3.svc.patchGlobal({summaryToolResultLimits:{headChars:900}}),/uncertifiable|deferred/);
  await h3.svc.patchGlobal({auto:false});
  assert.equal(h3.cfgOf('A').auto,false);
 } finally { await h3.dispose(); }

 // 4d. retainTail marker -> ratio write cannot be certified.
 const h4=await makeHost([['A',{retainTail:{__jsExpr:'true'},retainRatio:0.2}]]);
 try {
  await rejectsAsync(()=>h4.svc.patchGlobal({thresholdRatio:0.5}),/uncertifiable|deferred/);
 } finally { await h4.dispose(); }
 ok('!!js marker deferral & certifiability gates (retainTail-scoped ratio, limits sum leaves, marker preservation)');
}

/* ------------------------------------------------------------------ */
/* 5. Blocker 2: whole summaryToolResultLimits !!js marker protection   */
/* ------------------------------------------------------------------ */
{
 const exprMarker={__jsExpr:'({ thresholdChars: 4096, headChars: 1800, tailChars: 200 })'};
 // Primary preset carrying a whole limits expression rejects leaf patches (set AND null) and keeps expression intact.
 const h1=await makeHost([['A',{summaryToolResultLimits:structuredClone(exprMarker)}]]);
 try {
  await rejectsAsync(()=>h1.svc.patchGlobal({summaryToolResultLimits:{headChars:900}}),/!!js expression/);
  await rejectsAsync(()=>h1.svc.patchGlobal({summaryToolResultLimits:{headChars:null}}),/!!js expression/);
  assert.deepEqual(h1.cfgOf('A').summaryToolResultLimits,exprMarker,'primary expression must survive refused leaf patches');
  // Explicit whole-object null deletion IS allowed (distinguished from leaf edit).
  await h1.svc.patchGlobal({summaryToolResultLimits:null});
  await h1.drain();
  assert.ok(!('summaryToolResultLimits' in h1.cfgOf('A')),'explicit whole-object null deletes expression cleanly');
  assertEngineLoads(h1.cfgOf('A'),'A after explicit limits null');
 } finally { await h1.dispose(); }

 // Model row scope primary protection.
 const hRow=await makeHost([['A',{modelPolicies:[{provider:'p',model:'m',summaryToolResultLimits:structuredClone(exprMarker)}]}]]);
 try {
  await rejectsAsync(()=>hRow.svc.setModelPolicy('p','m',{summaryToolResultLimits:{headChars:900}}),/!!js expression/);
  assert.deepEqual(policyRowsOf(hRow.cfgOf('A'))[0].summaryToolResultLimits,exprMarker,'row expression preserved');
 } finally { await hRow.dispose(); }

 // Secondary preset B has limits expression while primary A has plain literal limits:
 // primary A leaf edit succeeds, B's expression is NEVER overwritten by A's leaf merge.
 const h2=await makeHost([
  ['A',{summaryToolResultLimits:{thresholdChars:4096}}],
  ['B',{summaryToolResultLimits:structuredClone(exprMarker),summarizationProvider:'b-prov',summarizationModel:'b-mod'}],
 ]);
 try {
  await h2.svc.patchGlobal({summaryToolResultLimits:{headChars:1200}});
  await h2.drain();
  assert.deepEqual(h2.cfgOf('A').summaryToolResultLimits,{thresholdChars:4096,headChars:1200},'A literal limits updated');
  assert.deepEqual(h2.cfgOf('B').summaryToolResultLimits,exprMarker,'B limits !!js expression preserved byte-for-byte');
  assert.equal(h2.cfgOf('B').summarizationProvider,'b-prov');
 } finally { await h2.dispose(); }
 ok('whole summaryToolResultLimits !!js expression preserved against leaf patches on primary & secondary presets');
}

/* ------------------------------------------------------------------ */
/* 6. Blocker 3: marker evaluating to undefined -> backfill chain defer */
/* ------------------------------------------------------------------ */
{
 // Ground-truth check on real Core: when maxTokens evaluates to undefined, headroom backfills it.
 let coreThrew=false;
 try { resolveConfig({ maxTokens: undefined, headroomTokens: 4096, minSummaryTokens: 8192 }); } catch { coreThrew=true; }
 assert.equal(coreThrew,true,'sanity: Core rejects maxTokens=undefined backfilled to 4096 with minSummaryTokens 8192');

 // (a) Global max marker evaluating undefined + explicit global min 8192 -> headroom 4096 must be refused.
 const h1=await makeHost([['A',{maxTokens:{__jsExpr:'undefined'},minSummaryTokens:8192}]]);
 try {
  await rejectsAsync(()=>h1.svc.patchGlobal({headroomTokens:4096}),/uncertifiable|deferred/);
  assert.ok(h1.cfgOf('A').headroomTokens===undefined,'uncertifiable headroom write left config untouched');
  await h1.svc.patchGlobal({auto:false}); // unrelated write still allowed
  assert.equal(h1.cfgOf('A').auto,false);
  assert.deepEqual(h1.cfgOf('A').maxTokens,{__jsExpr:'undefined'});
 } finally { await h1.dispose(); }

 // (b) Global max marker + row explicit min -> row headroom write refused.
 const h2=await makeHost([['A',{maxTokens:{__jsExpr:'undefined'},modelPolicies:[{provider:'p',model:'m',minSummaryTokens:8192}]}]]);
 try {
  await rejectsAsync(()=>h2.svc.setModelPolicy('p','m',{headroomTokens:4096}),/uncertifiable|deferred/);
  assert.equal(h2.cfgOf('A').modelPolicies[0].headroomTokens,undefined,'row headroom not written');
 } finally { await h2.dispose(); }

 // (c) Row max marker + row explicit min -> global headroom write (row headroom unset) refused.
 const h3=await makeHost([['A',{modelPolicies:[{provider:'p',model:'m',maxTokens:{__jsExpr:'undefined'},minSummaryTokens:8192}]}]]);
 try {
  await rejectsAsync(()=>h3.svc.patchGlobal({headroomTokens:4096}),/uncertifiable|deferred/);
 } finally { await h3.dispose(); }

 // (d) Row retainTokens marker may evaluate to undefined and fall back to GLOBAL retainRatio (0.7)
 // when row sets no retainRatio; lowering row thresholdRatio to 0.6 would then violate 0.7 < threshold.
 const h4=await makeHost([['A',{thresholdRatio:0.9,retainRatio:0.7,modelPolicies:[{provider:'p',model:'m',retainTail:true,retainTokens:{__jsExpr:'maybeUndefined'}}]}]]);
 try {
  await rejectsAsync(()=>h4.svc.setModelPolicy('p','m',{thresholdRatio:0.6}),/uncertifiable|deferred/);
  await rejectsAsync(()=>h4.svc.patchGlobal({thresholdRatio:0.6}),/uncertifiable|deferred/);
 } finally { await h4.dispose(); }
 ok('!!js markers evaluating to undefined keep downstream backfill/retention positions in defer set');
}

/* ------------------------------------------------------------------ */
/* 7. Blocker 4: patch algebra & REAL writeQueue ordering equivalence   */
/* ------------------------------------------------------------------ */
{
 const wq=await import(cwdUrl+'src/client/writeQueue.ts');
 // Pure algebra property for all combinable pairs on non-empty objects (incl. extra unknown sub-keys tolerated by Core).
 const originals=[
  {summaryToolResultLimits:{thresholdChars:4096,headChars:1800,tailChars:200}},
  {summaryToolResultLimits:{thresholdChars:4096,extraNote:1}},
  {summaryToolResultLimits:{thresholdChars:4096,headChars:1800}},
  {},
 ];
 const pairs=[
  [{summaryToolResultLimits:{headChars:1000}},{summaryToolResultLimits:{tailChars:100}}],
  [{summaryToolResultLimits:{headChars:1000}},{summaryToolResultLimits:{headChars:null}}],
  [{summaryToolResultLimits:{headChars:1000}},{summaryToolResultLimits:null}],
  [{summaryToolResultLimits:null},{summaryToolResultLimits:null}],
  [{auto:false},{thresholdRatio:0.8}],
 ];
 for(const orig of originals){
  for(const [p1,p2] of pairs){
   const sequential=structuredClone(orig);
   applyPolicyPatch(sequential,p1);
   applyPolicyPatch(sequential,p2);
   const combinedPatch=combinePolicyPatches(p1,p2);
   const viaCombined=structuredClone(orig);
   applyPolicyPatch(viaCombined,combinedPatch);
   assert.deepEqual(viaCombined,sequential,'patch algebra must hold for combinable pairs');
  }
 }
 // Non-combinable pair explicitly refuses to combine.
 assert.throws(()=>combinePolicyPatches({summaryToolResultLimits:null},{summaryToolResultLimits:{headChars:900}}),/flush sequentially/);

 // Real writeQueue behavior: p1 (whole null) then p2 (leaf) in the SAME debounce window must flush in order,
 // NOT merge into one leaf patch that resurrects original threshold/tail leaves.
 wq.resetWriteQueueForTests();
 const scope='pol:p/m';
 let persisted={provider:'p',model:'m',summaryToolResultLimits:{thresholdChars:4096,headChars:1800,tailChars:200}};
 const wirePatches=[];
 const commit=async patch=>{ wirePatches.push(structuredClone(patch)); applyPolicyPatch(persisted,patch); };
 wq.scheduleWrite(scope,{summaryToolResultLimits:null},{commit},60_000);
 wq.scheduleWrite(scope,{summaryToolResultLimits:{headChars:900}},{commit},60_000);
 wq.flushWrite(scope);
 const deadline=Date.now()+3000;
 while(wq.scopeDirty(scope)&&Date.now()<deadline) await new Promise(r=>setTimeout(r,10));
 assert.equal(wq.scopeDirty(scope),false,'writeQueue drained within deadline');
 assert.deepEqual(persisted,{provider:'p',model:'m',summaryToolResultLimits:{headChars:900}},'no resurrected leaves after real debounce queue flush');
 assert.deepEqual(wirePatches,[{summaryToolResultLimits:null},{summaryToolResultLimits:{headChars:900}}],'flushed in causal order');

 // Combinable leaf edits in one debounce window still merge into ONE wire write and match sequential apply.
 wq.resetWriteQueueForTests();
 persisted={provider:'p',model:'m'};
 wirePatches.length=0;
 wq.scheduleWrite(scope,{summaryToolResultLimits:{headChars:900}},{commit},60_000);
 wq.scheduleWrite(scope,{summaryToolResultLimits:{tailChars:150}},{commit},60_000);
 wq.flushWrite(scope);
 const deadline2=Date.now()+3000;
 while(wq.scopeDirty(scope)&&Date.now()<deadline2) await new Promise(r=>setTimeout(r,10));
 assert.equal(wirePatches.length,1,'combinable leaf patches still coalesce into one wire call');
 assert.deepEqual(persisted.summaryToolResultLimits,{headChars:900,tailChars:150});
 wq.resetWriteQueueForTests();
 ok('patch combination algebra & real writeQueue causal flush for whole-null -> leaf edits');
}

console.log(`Policy contract suite passed: ${suites} groups verified against real Core compaction-basic.`);
