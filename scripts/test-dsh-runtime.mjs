
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {createRequire,registerHooks} from 'node:module';
import {dirname,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import vm from 'node:vm';
// Opt-in, credential-free Core fixture. Uses published Host tooling and shared
// React without touching an installed profile or opening a Desktop window.
assert.ok(process.env.DSH_INSTALL_DIR,'Set DSH_INSTALL_DIR to the installed @deepseek-ai/dsh package');
const hostBase=join(process.env.DSH_INSTALL_DIR,'package.json');
const host=createRequire(hostBase);
const runtime=host('./package.json').version;

const pkg=JSON.parse(readFileSync('package.json','utf8'));
const loadServer=id=>import(pathToFileURL(host.resolve(id)).href);
const entryURL=pathToFileURL(join(process.cwd(),'lib/index.js')).href;
const {Context}=await loadServer('@deepseek-ai/cordis');
const boot=await loadServer('@deepseek-ai/dsh-app-boot');
assert.equal(pkg.engines.dsh, '>=0.2.0-rc.2');
assert.equal(pkg.dsh.compatibility.runtime, pkg.engines.dsh);
for (const version of ['0.2.0-rc.2','0.3.0-rc.5','0.4.0-alpha.1','0.5.0-alpha.2','1.0.0']) {
  assert.equal(boot.evaluatePluginCompatibility(pkg,{},version),undefined,version);
}
assert.notEqual(boot.evaluatePluginCompatibility(pkg,{},'0.2.0-rc.1'),undefined);
assert.equal(boot.evaluatePluginCompatibility(pkg,{},runtime),undefined);
const ctx=new Context();
const row={options:{id:'compaction-basic',name:'@deepseek-ai/dsh-compaction-basic',config:{auto:true}}};
const stopEditor=ctx.provide('configEditor',{entries:()=>[row],async edit(e,fn){e.options.config=fn(e.options.config,{})}});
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
 assert.equal(service.describe().config.auto,true);
 assert.equal((await service.patchGlobal({auto:false})).auto,false);
 assert.equal(service.describe().config.auto,false);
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
const names=['settings.section','conversation.composer.dock','conversation.input.model.options','shell.overlay'];
const core=new SlotCore();
const removeRoot=core.register({name:'root',children:Object.fromEntries(names.map(name=>[name,{kind:'list',scope:'root'}]))},()=>null);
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
for(const name of names) {
 const list=core.entriesOfSlot(name);
 assert.equal(list.length,1,name);
 assert.ok(React.isValidElement(React.createElement(list[0].component)));
}
assert.equal(styles.size,1);
for(const f of effects.reverse()) await (await f)?.();
for(const name of names) assert.equal(core.entriesOfSlot(name).length,0,name);
assert.equal(styles.size,0);
assert.equal(mounted,undefined);
removeRoot();
console.log('DSH '+runtime+' / shared React '+React.version+': Host mounted, config receipt, client ModuleLoader, four slots and disposal passed.');
