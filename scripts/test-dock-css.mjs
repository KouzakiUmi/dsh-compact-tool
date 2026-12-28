/**
 * Dock native-meter hide CSS verification in a real Chromium engine.
 * Bundles src/client/index.tsx with esbuild, executes its real `apply()` with
 * a mock ctx/document to capture the ACTUAL injected stylesheet text, then
 * runs Microsoft Edge / Chrome headless (with --no-sandbox) on a fixture DOM
 * that mirrors the real slot renderer (`Anchor` display:contents wrappers
 * around the custom entry span, stock ContextMeter span as a direct child).
 */
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const built=await build({
  entryPoints:[join(root,'src/client/index.tsx')],
  bundle:true,write:false,format:'cjs',platform:'browser',jsx:'automatic',
  external:['react','react/jsx-runtime','react-dom','react-dom/client','@deepseek-ai/*'],
  logLevel:'silent',
});
const code=built.outputFiles[0].text;

const styles=[];
const documentMock={
  head:{appendChild(el){styles.push(el)}},
  createElement(tag){assert.equal(tag,'style');return {dataset:{},textContent:'',remove(){const i=styles.indexOf(this);if(i>=0)styles.splice(i,1)}}},
};
const reactStub={useState:()=>[null,()=>{}],useRef:()=>({current:null}),useEffect:()=>{},useMemo:(f)=>f(),useCallback:(f)=>f,useSyncExternalStore:()=>null};
const moduleMock={exports:{}};
const requireStub=(id)=>{
  if(id==='react'||id==='react/jsx-runtime') return id==='react/jsx-runtime'?{jsx:()=>({}),jsxs:()=>({}),Fragment:'frag'}:reactStub;
  if(id==='react-dom') return {createPortal:x=>x};
  return {};
};
const fn=new Function('module','exports','require','document',code);
const origGlobalDoc=globalThis.document;
globalThis.document=documentMock;
try {
  fn(moduleMock,moduleMock.exports,requireStub,documentMock);
  const effects=[];
  const ctx={
    remote:{$mount:()=>()=>{}},
    get:()=>undefined,
    effect(f){ effects.push(f()); },
    locale:{register:()=>()=>{},bind:()=>k=>k},
    slots:{inject(_n,f){return f()},register:()=>()=>{}},
  };
  moduleMock.exports.apply(ctx);
  for(const dispose of effects.reverse()) if(typeof dispose==='function') dispose();
} finally {
  if(origGlobalDoc===undefined) delete globalThis.document; else globalThis.document=origGlobalDoc;
}

assert.equal(styles.length,0,'style elements cleaned up on dispose; captured via spy below');
// Re-run without disposing first so we read the live injected stylesheet text.
const liveStyles=[];
const doc2={
  head:{appendChild(el){liveStyles.push(el)}},
  createElement(){return {dataset:{},textContent:'',remove(){}}},
};
globalThis.document=doc2;
try {
  const m2={exports:{}};
  new Function('module','exports','require','document',code)(m2,m2.exports,requireStub,doc2);
  m2.exports.apply({
    remote:{$mount:()=>()=>{}},get:()=>undefined,effect(f){f()},locale:{register:()=>()=>{},bind:()=>k=>k},
    slots:{inject(_n,f){return f()},register:()=>()=>{}},
  });
} finally {
  if(origGlobalDoc===undefined) delete globalThis.document; else globalThis.document=origGlobalDoc;
}
assert.equal(liveStyles.length,1,'exactly one dock stylesheet injected');
const injectedCss=liveStyles[0].textContent;
assert.ok(injectedCss.includes(":has([data-composer-stat='compact-tool'])"));
assert.ok(!/:has\([^)]*>/.test(injectedCss),':has() must not use direct-child > (slot Anchor wrappers)');

const browsers=[
  process.env.CHROME_BIN,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/chromium','/usr/bin/chromium-browser','/usr/bin/google-chrome',
].filter(Boolean);
const browser=browsers.find(p=>existsSync(p));
assert.ok(browser,'No Edge/Chrome/Chromium binary found for real CSS engine check');

const dir=mkdtempSync(join(tmpdir(),'compact-tool-css-'));
try {
  const htmlPath=join(dir,'fixture.html');
  const html=`<!doctype html><html><head><meta charset="utf-8"></head><body>
<div data-composer-dock id="dock-composer">
  <div data-slot="conversation.composer.dock" style="display: contents">
    <div data-plugin="@mileskent/dsh-compact-tool" data-slot-item="" style="display: contents">
      <span data-composer-stat="compact-tool" id="custom-ring" style="display: inline-flex">自定义环</span>
    </div>
  </div>
  <span style="anchor-name: --dsh-context-abc" id="stock-in-composer">原生环</span>
</div>
<div data-composer-dock id="dock-other">
  <span style="anchor-name: --dsh-context-def" id="stock-in-other">原生环B</span>
</div>
<pre id="out"></pre>
<script>
const st=document.createElement('style');
st.textContent=${JSON.stringify(injectedCss)};
document.head.appendChild(st);
document.getElementById('out').textContent=JSON.stringify({
  customDisplay:getComputedStyle(document.getElementById('custom-ring')).display,
  stockInComposerDisplay:getComputedStyle(document.getElementById('stock-in-composer')).display,
  stockInOtherDisplay:getComputedStyle(document.getElementById('stock-in-other')).display
});
</script></body></html>`;
  writeFileSync(htmlPath,html,'utf8');
  const dump=execFileSync(browser,[
    '--headless=new','--no-sandbox','--disable-gpu','--no-first-run','--no-default-browser-check',
    `--user-data-dir=${join(dir,'ud')}`,'--dump-dom',`file:///${htmlPath.replace(/\\/g,'/')}`,
  ],{encoding:'utf8',timeout:30000,stdio:['ignore','pipe','pipe']});
  const m=dump.match(/<pre id="out">([^<]+)<\/pre>/);
  assert.ok(m,'Chromium did not evaluate the fixture script');
  const res=JSON.parse(m[1].replace(/&quot;/g,'"'));
  assert.equal(res.customDisplay,'inline-flex','custom ring visible');
  assert.equal(res.stockInComposerDisplay,'none','stock ContextMeter hidden inside the dock that hosts our ring');
  assert.equal(res.stockInOtherDisplay,'inline','stock ContextMeter preserved in docks without our ring');
  console.log('Dock hide CSS verified in real Chromium:',JSON.stringify(res));
} finally {
  rmSync(dir,{recursive:true,force:true});
}
