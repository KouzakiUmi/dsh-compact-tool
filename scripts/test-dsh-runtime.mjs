import assert from 'node:assert/strict';
import {existsSync,readFileSync,readdirSync} from 'node:fs';
import {createRequire,registerHooks,stripTypeScriptTypes} from 'node:module';
import {dirname,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import vm from 'node:vm';
// Opt-in, credential-free Core fixture. Uses installed Host tooling and shared
// React without touching an installed profile or opening a Desktop window.
// Run with an Electron/DSH Node runtime that can read app.asar paths.
assert.ok(process.env.DSH_INSTALL_DIR,'Set DSH_INSTALL_DIR to the installed @deepseek-ai/dsh package or app.asar root');
const inputPkg=join(process.env.DSH_INSTALL_DIR,'package.json');
const hostPkgPath=existsSync(inputPkg)&&JSON.parse(readFileSync(inputPkg,'utf8')).name==='@deepseek-ai/dsh'
 ? inputPkg
 : join(process.env.DSH_INSTALL_DIR,'node_modules','@deepseek-ai','dsh','package.json');
const hostBase=hostPkgPath;
const host=createRequire(hostBase);
const runtime=host('./package.json').version;

const pkg=JSON.parse(readFileSync('package.json','utf8'));
const loadServer=id=>import(pathToFileURL(host.resolve(id)).href);
const entryURL=pathToFileURL(join(process.cwd(),'lib/index.js')).href;
const {Context}=await loadServer('@deepseek-ai/cordis');
const boot=await loadServer('@deepseek-ai/dsh-app-boot');
assert.equal(pkg.engines.dsh,'>=0.4.0-alpha.2');
assert.equal(pkg.dsh.compatibility.runtime,pkg.engines.dsh);
for (const version of ['0.4.0-alpha.2','0.4.0-alpha.3','0.4.0-rc.1','0.5.0-alpha.2','1.0.0']) {
  assert.equal(boot.evaluatePluginCompatibility(pkg,{},version),undefined,version);
}
for (const version of ['0.2.0-rc.2','0.3.0-rc.5','0.4.0-alpha.1']) {
  assert.notEqual(boot.evaluatePluginCompatibility(pkg,{},version),undefined,version);
}
assert.equal(boot.evaluatePluginCompatibility(pkg,{},runtime),undefined);

// Real RC1 load-time validator from dsh-compaction-basic/src/config.ts.
const basicPkgDir=dirname(host.resolve('@deepseek-ai/dsh-compaction-basic/package.json'));
const tsHook=registerHooks({
 load(url,c,next){
  if(url.startsWith('file:')&&url.includes('dsh-compaction-basic/src/')&&url.endsWith('.ts')){
   const code=readFileSync(new URL(url),'utf8');
   return {format:'module',source:stripTypeScriptTypes(code,{mode:'transform'}),shortCircuit:true};
  }
  return next(url,c);
 },
});
const {resolveConfig}=await import(pathToFileURL(join(basicPkgDir,'src','config.ts')).href).finally(()=>tsHook.deregister());

const ctx=new Context();
const compactionRow={id:'compaction-basic',name:'@deepseek-ai/dsh-compaction-basic',config:{auto:true}};
const presetRow={
 options:{
  id:'preset-standard',
  name:'@deepseek-ai/dsh-agent-preset',
  config:{id:'standard',plugins:[
   {id:'compaction',name:'cordis:group',group:true,config:[compactionRow,{id:'command-compact',name:'@deepseek-ai/dsh-command-compact'}]},
  ]},
 },
};
const stopEditor=ctx.provide('configEditor',{entries:()=>[presetRow],async edit(e,fn){e.options.config=fn(e.options.config,{})}});
const stopLlm=ctx.provide('llm',{listProviders:()=>[]});
const hook=registerHooks({resolve(specifier,c,next){
 if(c.parentURL===entryURL && specifier.startsWith('@deepseek-ai/')) return next(specifier,{...c,parentURL:pathToFileURL(hostBase).href});
 return next(specifier,c);
}});
let hostFiber;
try {
 const {default:Plugin}=await import(entryURL);
 hostFiber=await ctx.plugin(Plugin);
 const service=ctx.get('compactTool');
 const found=compactionRow.config;
 assert.equal(found.auto,true);
 const after=await service.patchGlobal({auto:false,quoteRatio:0.2,retainTail:false});
 assert.equal(after.auto,false);
 assert.equal(after.quoteRatio,0.2);
 resolveConfig(after); // real engine accepts everything the plugin wrote
 assert.equal(service.describe().config.auto,false);
 await assert.rejects(()=>service.patchGlobal({compactionRetries:2}),/unknown key "compactionRetries"/);
 await assert.rejects(()=>service.patchGlobal({bogusKey:1}),/unknown key "bogusKey"/);
 const persistedRow=presetRow.options.config.plugins[0].config.find(c=>c.id==='compaction-basic');
 assert.equal(persistedRow.config.auto,false);
 assert.equal(persistedRow.config.quoteRatio,0.2);
 resolveConfig(persistedRow.config);
} finally {await hostFiber?.dispose();await stopLlm();await stopEditor();hook.deregister();}

const modules='@deepseek-ai/dsh-client-modules', react='@deepseek-ai/dsh-client-ui-react', slots='@deepseek-ai/dsh-client-ui-slots';
const ids=new Set([modules,react,slots,...pkg.dsh.client.inject]);
for(const id of ids){
 const metadata=host(id+'/package.json').dsh?.client;
 assert.ok(metadata,id);
 for(const dep of metadata.inject??[]) ids.add(dep);
}
const entries=[...ids,pkg.name].map(id=>({
 id,url:'plugins/??'+id+'/client.js&rev=1',rev:'1',
 ...(id===pkg.name?pkg.dsh.client:host(id+'/package.json').dsh.client)
}));
const graph={rev:'1',entries,batches:entries.map(({id,url,rev,immediately})=>({
 entries:[id],url,rev,phase:immediately?'bootstrap':'application'
}))};
const {bootInjections}=await loadServer(modules);
const styles=new Set();
const document={
 head:{appendChild(style){styles.add(style)}},
 createElement(name){assert.equal(name,'style');const style={dataset:{},remove(){styles.delete(style)}};return style;}
};
const realm=vm.createContext({window:{},document,TextEncoder,TextDecoder,AbortController,URL,console,queueMicrotask,setTimeout,clearTimeout});
const evaluate=file=>vm.runInContext(readFileSync(file,'utf8'),realm,{filename:file,timeout:3000});
vm.runInContext(bootInjections(graph)[0].text,realm);
for(const {id} of entries){
 const exported=id===pkg.name?undefined:host(id+'/package.json').exports?.['./client'];
 const f=id===pkg.name?join(process.cwd(),pkg.exports['./client'].default):typeof exported?.browser==='string'?join(dirname(host.resolve(id+'/package.json')),exported.browser):host.resolve(id+'/client');
 for(const ch of readdirSync(dirname(f)).filter(n=>/^client\..+\.js$/.test(n) && !/^client\.(?:browser|node)\.js$/.test(n))) {const chunk=join(dirname(f),ch); if(readFileSync(chunk,'utf8').includes('__ModuleLoader__')) evaluate(chunk);}
 evaluate(f);
}
const table=realm.window.__ModuleLoader__.create({boot:graph,staticModules:[],loadBundle(url){throw Error('Unexpected network '+url)}});
const lib=await table.import(pkg.name);
const React=await table.import('react');
const {SlotCore}=await table.import(slots);
assert.ok(React.version);
const semver = host('semver');
assert.ok(semver.satisfies(React.version,pkg.peerDependencies.react));
assert.ok(semver.satisfies(host('@deepseek-ai/cordis/package.json').version,pkg.peerDependencies['@deepseek-ai/cordis']));
assert.ok(semver.satisfies(runtime,pkg.engines.dsh,{includePrerelease:true}));
// Real slot kind/scope declarations from RC1 Core.
const slotSpecs={
 'settings.section':{kind:'list',scope:'root'},
 'shell.overlay':{kind:'list',scope:'root'},
 'conversation.composer.dock':{kind:'list',scope:'session'},
 'conversation.input.model.options':{kind:'list',scope:'session'},
};
const core=new SlotCore();
const removeRoot=core.register({name:'root',children:Object.fromEntries(Object.entries(slotSpecs).map(([name,spec])=>[name,spec]))},()=>null);
const effects=[];
let mounted;
lib.apply({
 get(){return {}},
 remote:{$mount(r){ mounted=r;return ()=>{mounted=undefined}}},
 locale:{register(){return ()=>{}},bind(){return n=>n}},
 effect(fn){effects.push(Promise.resolve(fn()))},
 slots:{inject(n,fn){assert.ok(core.specDynamic(n),n);return fn()},register(o,f){return core.register(o,f)}}
});
assert.equal(mounted.descriptors.length,7);
for(const [name,spec] of Object.entries(slotSpecs)) {
 const list=core.entriesOfSlot(name);
 assert.equal(list.length,1,name);
 assert.equal(core.specDynamic(name).scope,spec.scope,name);
 assert.ok(React.isValidElement(React.createElement(list[0].component)));
}
assert.equal(styles.size,1);
// Guard against wrapper regressions: slot list entries are wrapped in display:contents
// Anchor elements, so :has(...) must use a descendant match (no `>` inside :has).
const injectedCss=[...styles][0].textContent;
assert.ok(injectedCss.includes(":has([data-composer-stat='compact-tool'])"),'dock hide CSS must scope via :has([data-composer-stat=...])');
assert.ok(!/:has\([^)]*>/.test(injectedCss),'dock hide CSS must NOT use direct-child > inside :has (slot Anchor wrappers break it)');
for(const f of effects.reverse()) await (await f)?.();
for(const name of Object.keys(slotSpecs)) assert.equal(core.entriesOfSlot(name).length,0,name);
assert.equal(styles.size,0);
assert.equal(mounted,undefined);
removeRoot();
console.log('DSH '+runtime+' / shared React '+React.version+': preset Host mount, RC1 resolveConfig write gate, ModuleLoader, real slot scopes and disposal passed.');
