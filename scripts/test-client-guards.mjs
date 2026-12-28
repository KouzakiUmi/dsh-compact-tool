/**
 * Component-interaction guard suite (plain Node, no Electron/DOM needed).
 * Bundles the REAL `PolicyEditor`, `LimitNumberInput` and `DockPopover` with
 * esbuild in memory, supplying a tiny hook runner and jsx-runtime so we can
 * render the component tree to plain element objects and fire the ACTUAL
 * `<input>` onChange / onBlur / onKeyDown handlers returned by the components.
 * This exercises the real closures (candidate pre-check, LimitNumberInput
 * text state, Dock submitQuick) rather than only testing pure helpers.
 */
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// Active hook instance stack for the tiny deterministic hook runner.
const instances = new Map();
let currentInstance = null;
const currentRunner = {
  useState(initial) {
    const inst = currentInstance;
    const idx = inst.cursor++;
    if (!(idx in inst.slots)) inst.slots[idx] = { value: typeof initial === 'function' ? initial() : initial };
    const setState = next => {
      inst.slots[idx].value = typeof next === 'function' ? next(inst.slots[idx].value) : next;
    };
    return [inst.slots[idx].value, setState];
  },
  useRef(initial) {
    const inst = currentInstance;
    const idx = inst.cursor++;
    if (!(idx in inst.slots)) inst.slots[idx] = { current: initial };
    return inst.slots[idx];
  },
  useMemo(fn) { return fn(); },
  useCallback(fn) { return fn; },
  useEffect() {},
  useLayoutEffect(fn) { try { fn(); } catch {} },
  useSyncExternalStore(_sub, getSnapshot) { return getSnapshot(); },
};

const reactStub = `
export function useState(i){ return globalThis.__hookRunner.useState(i) }
export function useRef(i){ return globalThis.__hookRunner.useRef(i) }
export function useMemo(f){ return globalThis.__hookRunner.useMemo(f) }
export function useCallback(f){ return globalThis.__hookRunner.useCallback(f) }
export function useEffect(f, d){ return globalThis.__hookRunner.useEffect(f, d) }
export function useLayoutEffect(f, d){ return globalThis.__hookRunner.useLayoutEffect(f, d) }
export function useSyncExternalStore(s, g){ return globalThis.__hookRunner.useSyncExternalStore(s, g) }
`;
const jsxStub = `
export const Fragment = Symbol.for('test.fragment');
export function jsx(type, props, key){ return { type, props: props || {}, key: key ?? null } }
export const jsxs = jsx;
`;
globalThis.__hookRunner = currentRunner;

const control = { infoState: { status: 'ready', value: { contextWindow: 131072 } } };

const stubsPlugin = {
  name: 'client-guards-stubs',
  setup(b) {
    b.onResolve({ filter: /^react$/ }, () => ({ path: 'react-stub', namespace: 'stub' }));
    b.onResolve({ filter: /^react\/jsx-runtime$/ }, () => ({ path: 'jsx-stub', namespace: 'stub' }));
    b.onResolve({ filter: /^react-dom(\/client)?$/ }, () => ({ path: 'react-dom-stub', namespace: 'stub' }));
    b.onResolve({ filter: /^\.\/hooks\.js$/ }, () => ({ path: 'hooks-stub', namespace: 'stub' }));
    b.onResolve({ filter: /^\.\/remote\.js$/ }, () => ({ path: 'remote-stub', namespace: 'stub' }));
    b.onResolve({ filter: /^\.\/preview\.js$/ }, () => ({ path: 'preview-stub', namespace: 'stub' }));
    b.onResolve({ filter: /^\.\/dialog\.js$/ }, () => ({ path: 'dialog-stub', namespace: 'stub' }));
    b.onResolve({ filter: /^\.\/writeQueue\.js$/ }, () => ({ path: 'wq-stub', namespace: 'stub' }));
    b.onResolve({ filter: /^\.\/store\.js$/ }, () => ({ path: 'store-stub', namespace: 'stub' }));

    b.onLoad({ filter: /.*/, namespace: 'stub' }, args => {
      switch (args.path) {
        case 'react-stub': return { contents: reactStub, loader: 'js' };
        case 'jsx-stub': return { contents: jsxStub, loader: 'js' };
        case 'react-dom-stub': return { contents: 'export const createPortal = (n) => n;', loader: 'js' };
        case 'hooks-stub':
          return {
            loader: 'js',
            contents: `
export function useRemote(){ return { state: globalThis.__testControl.infoState, reload(){}, chainEpoch:1, concludedChain:1, resolvedChain:1 } }
export function useConfigDraft(init){ return { saving:false, error:null, savedAt:null, config:init, epoch:()=>0, setConfig(){}, begin(){}, mutate(){}, reseed(){} } }
export function useDebouncedWriter(){ const w = () => {}; w.enqueueWrite = async () => {}; return w }
export function useWriteDirtiness(){ return false }
export async function withTimeout(p){ return p }
`,
          };
        case 'remote-stub': return { contents: 'export const remoteHandle = () => ({}); export const setRemoteHandle = () => {}; export const compactToolRemote = { descriptors: [] };', loader: 'js' };
        case 'preview-stub': return { contents: 'export const DEFAULT_RESERVE_TOKENS = 8192; export const reserveTokens = () => 8192; export const reserveStore = () => ({ subscribe: () => () => {}, getSnapshot: () => 8192 }); export const setReserveTokens = () => {};', loader: 'js' };
        case 'dialog-stub':
          return {
            loader: 'js',
            contents: `
export const configRevision = { subscribe: () => () => {}, getSnapshot: () => 0 };
export function bumpConfigRevision(){}
export function consumeDockPopover(){ return false }
export function openDialog(){}
export function requestDockPopover(){}
export function closeDialog(){}
export function useConfigRevision(){ return 0 }
export function useDialogRequest(){ return null }
export function useDockPopoverRequest(){ return false }
`,
          };
        case 'wq-stub': return { contents: "export const policyScope = (p, m) => 'pol:' + p + '/' + m; export const scopeDirty = () => false;", loader: 'js' };
        case 'store-stub': return { contents: 'export function createStore(v){ return { getSnapshot: () => v, subscribe: () => () => {}, set(n){ v = n } } }', loader: 'js' };
        default: return null;
      }
    });

    b.onResolve({ filter: /^virtual:guards-entry$/ }, () => ({ path: 'guards-entry', namespace: 'virtual' }));
    b.onLoad({ filter: /.*/, namespace: 'virtual' }, () => ({
      resolveDir: root,
      loader: 'tsx',
      contents: `
export { PolicyEditor, LimitNumberInput } from './src/client/PolicyEditor.tsx';
export { DockPopover } from './src/client/DockEntry.tsx';
export { en } from './src/client/locales.ts';
`,
    }));
  },
};

const built = await build({
  stdin: { contents: 'export * from "virtual:guards-entry"', resolveDir: root, loader: 'js' },
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'browser',
  jsx: 'automatic',
  plugins: [stubsPlugin],
  logLevel: 'silent',
});
globalThis.__testControl = control;
const mod = { exports: {} };
new Function('module', 'exports', built.outputFiles[0].text)(mod, mod.exports);
const { PolicyEditor, DockPopover, en } = mod.exports;
const t = (key, vars) => {
  let s = en[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
};

// Tree expansion: executes function components with per-instance hook slots.
function expand(node, path = 'r') {
  if (node === null || node === undefined || typeof node === 'boolean') return null;
  if (Array.isArray(node)) return node.map((c, i) => expand(c, `${path}[${i}]`)).filter(Boolean);
  if (typeof node !== 'object') return node;
  if (typeof node.type === 'function') {
    const instId = `${path}:${node.type.name || 'anonymous'}`;
    let inst = instances.get(instId);
    if (!inst) { inst = { slots: [], cursor: 0 }; instances.set(instId, inst); }
    inst.cursor = 0;
    const prev = currentInstance;
    currentInstance = inst;
    let rendered;
    try { rendered = node.type(node.props); } finally { currentInstance = prev; }
    return expand(rendered, instId);
  }
  if (typeof node.type === 'symbol') {
    return expand(node.props?.children, `${path}/frag`);
  }
  const props = { ...node.props };
  if ('children' in props) {
    const ch = expand(props.children, `${path}/c`);
    props.children = Array.isArray(ch) ? ch : (ch === null ? [] : [ch]);
  }
  return { type: node.type, props };
}

function findAllInputs(node, type, acc = []) {
  if (node === null || node === undefined || typeof node !== 'object') return acc;
  if (Array.isArray(node)) { for (const c of node) findAllInputs(c, type, acc); return acc; }
  if (node.type === type) acc.push(node);
  const ch = node.props?.children;
  if (ch !== undefined) findAllInputs(ch, type, acc);
  return acc;
}

function findSliderInputByLabel(tree, labelText) {
  // Locate the SliderField component element in the unexpanded tree is harder post-expansion;
  // SliderField renders label text inside the same row as the range input. Match by outer row text.
  function walk(n) {
    if (!n || typeof n !== 'object') return null;
    if (Array.isArray(n)) { for (const c of n) { const r = walk(c); if (r) return r; } return null; }
    if (n.props) {
      const range = findAllInputs(n, 'input').filter(i => i.props.type === 'range');
      const texts = [];
      collectText(n, texts);
      if (range.length === 1 && texts.join(' ').includes(labelText)) return range[0];
      if (n.props.children) {
        const kids = Array.isArray(n.props.children) ? n.props.children : [n.props.children];
        for (const k of kids) { const r = walk(k); if (r) return r; }
      }
    }
    return null;
  }
  return walk(tree);
}

function collectText(n, out) {
  if (n === null || n === undefined || typeof n === 'boolean') return;
  if (typeof n === 'string' || typeof n === 'number') { out.push(String(n)); return; }
  if (Array.isArray(n)) { for (const c of n) collectText(c, out); return; }
  if (n.props?.children !== undefined) collectText(n.props.children, out);
}

/* ------------------------------------------------------------------ */
/* 1. LimitNumberInput / PolicyEditor input behavior (Astra blocker 5) */
/* ------------------------------------------------------------------ */
{
  instances.clear();
  const calls = [];
  let globalState = {}; // explicit global config in state (override=false editor)
  const render = () => expand({ type: PolicyEditor, props: {
    config: globalState,
    globalConfig: globalState,
    override: false,
    catalog: null,
    t,
    onField: (k, v) => { calls.push({ [k]: v }); const next = { ...globalState }; if (v === null) delete next[k]; else next[k] = v; globalState = next; },
    onFields: p => {
      calls.push(p);
      const next = structuredClone(globalState);
      for (const [k, v] of Object.entries(p)) {
        if (k === 'summaryToolResultLimits' && v !== null && typeof v === 'object') {
          const m = { ...(next.summaryToolResultLimits ?? {}) };
          for (const [sk, sv] of Object.entries(v)) { if (sv === null) delete m[sk]; else m[sk] = sv; }
          if (Object.keys(m).length) next.summaryToolResultLimits = m; else delete next.summaryToolResultLimits;
        } else if (v === null) delete next[k];
        else next[k] = v;
      }
      globalState = next;
    },
    contextWindow: 131072,
    reserveTokens: 8192,
  } }, 'limits-test');
  const labelHead = en['f.headChars'];

  // Case A: focus without editing then blur → ZERO onFields calls.
  let tree = render();
  let numInput = findSliderLabelNumberInput(tree, labelHead);
  assert.ok(numInput, 'found headChars number input');
  numInput.props.onBlur({ target: { value: String(numInput.props.value) } });
  assert.equal(calls.length, 0, 'unedited blur must NOT write');

  // Case B: type a valid value -> immediate commit once; after controlled re-render blur -> NO second commit.
  tree = render();
  numInput = findSliderLabelNumberInput(tree, labelHead);
  numInput.props.onChange({ target: { value: '900' } });
  assert.equal(calls.length, 1, 'valid typed value commits once');
  assert.deepEqual(calls[0], { summaryToolResultLimits: { headChars: 900 } });
  tree = render(); // parent applies new config -> props.value becomes 900
  numInput = findSliderLabelNumberInput(tree, labelHead);
  numInput.props.onBlur({ target: { value: '900' } });
  assert.equal(calls.length, 1, 'blur after already-committed value must not write again');

  // Case C: type an out-of-range value (not committed live) -> Escape -> blur -> NO commit at all.
  numInput = findSliderLabelNumberInput(tree, labelHead);
  numInput.props.onChange({ target: { value: '999999' } }); // exceeds static max 32768 -> held as text only
  numInput.props.onKeyDown({ key: 'Escape' });
  tree = render(); // after Escape, text state is null
  numInput = findSliderLabelNumberInput(tree, labelHead);
  numInput.props.onBlur({ target: { value: '999999' } });
  assert.equal(calls.length, 1, 'Escape then blur must NOT commit the discarded text');

  // Case D: limitsExpressionLocked — when global limits is a whole !!js marker, number inputs are disabled.
  globalState = { summaryToolResultLimits: { __jsExpr: '({ thresholdChars: 4096 })' } };
  calls.length = 0;
  tree = render();
  const limitsInputs = findSliderLabelNumberInput(tree, en['f.thresholdChars']);
  assert.equal(limitsInputs.props.disabled, true, 'limits input disabled over whole js expression');
  limitsInputs.props.onBlur({ target: { value: String(limitsInputs.props.value) } });
  assert.equal(calls.length, 0);
  console.log('  ok - LimitNumberInput unedited blur / repeat blur / Escape / expression-lock behavior');
}

function findSliderLabelNumberInput(tree, labelText) {
  function walk(n) {
    if (!n || typeof n !== 'object') return null;
    if (Array.isArray(n)) { for (const c of n) { const r = walk(c); if (r) return r; } return null; }
    const ranges = findAllInputs(n, 'input').filter(i => i.props.type === 'range');
    const numbers = findAllInputs(n, 'input').filter(i => i.props.type === 'number');
    const texts = [];
    collectText(n, texts);
    if (numbers.length === 1 && ranges.length === 0 && texts.join(' ').includes(labelText)) return numbers[0];
    if (n.props?.children) {
      const kids = Array.isArray(n.props.children) ? n.props.children : [n.props.children];
      for (const k of kids) { const r = walk(k); if (r) return r; }
    }
    return null;
  }
  return walk(tree);
}

/* ------------------------------------------------------------------ */
/* 2. DockPopover quick sliders actually enforce budget pre-check       */
/*    (Astra blocker 1: W=131072, headroom 16384 used to write)          */
/* ------------------------------------------------------------------ */
{
  control.infoState = { status: 'ready', value: { contextWindow: 131072 } };
  instances.clear();
  const wireCalls = [];
  const props = {
    sessionId: 's1',
    route: { provider: 'p', model: 'm' },
    useProjection: () => ({ pressureTokens: 10000, contextWindow: 131072 }),
    t,
    panelRef: { current: null },
    anchorRef: { current: null },
    base: null,
    globalRaw: {}, // default global policy
    policy: null,
    setPolicy() {},
    draft: { saving: false, error: null, savedAt: null },
    onField(key, value) { wireCalls.push({ [key]: value }); },
    onFields(p) { wireCalls.push(p); },
    writer: { enqueueWrite: async () => {} },
    onWriteFailed() {},
    onClose() {},
  };
  const renderDock = () => expand({ type: DockPopover, props }, 'dock');

  let tree = renderDock();
  const headroomLabel = en['mini.headroom'];
  let hSlider = findSliderInputByLabel(tree, headroomLabel);
  assert.ok(hSlider, 'found dock headroom range slider');

  // Fire the exact counterexample from Astra: headroom = 16384 on W=131072.
  hSlider.props.onChange({ target: { value: '16384' } });
  assert.equal(wireCalls.length, 0, 'Dock quick slider must NOT write budget-illegal headroom 16384');
  tree = renderDock();
  const texts = []; collectText(tree, texts);
  assert.ok(texts.join(' ').includes(en['f.candidateBlocked']), 'Dock shows candidateBlocked hint when write refused');

  // A valid headroom value (65536) DOES write.
  hSlider = findSliderInputByLabel(tree, headroomLabel);
  hSlider.props.onChange({ target: { value: '65536' } });
  assert.equal(wireCalls.length, 1, 'legal Dock headroom value writes');
  assert.deepEqual(wireCalls[0], { headroomTokens: 65536 });

  // Also verify PolicyEditor on the same window rejects the exact same headroom 16384 value.
  instances.clear();
  const editorCalls = [];
  const eTree = expand({ type: PolicyEditor, props: {
    config: { provider: 'p', model: 'm' },
    globalConfig: {},
    override: true,
    catalog: null,
    t,
    onField: (k, v) => editorCalls.push({ [k]: v }),
    onFields: p => editorCalls.push(p),
    contextWindow: 131072,
    reserveTokens: 8192,
  } }, 'pe-131k');
  const eHead = findSliderInputByLabel(eTree, en['f.headroomTokens']);
  eHead.props.onChange({ target: { value: '16384' } });
  assert.equal(editorCalls.length, 0, 'PolicyEditor rejects the same illegal headroom value');
  console.log('  ok - DockPopover quick sliders & PolicyEditor share budget gate on W=131072');

  // windowPending (modelInfo loading): all three quick sliders disabled and refuse onChange.
  control.infoState = { status: 'loading' };
  wireCalls.length = 0;
  instances.clear();
  tree = renderDock();
  const ranges = findAllInputs(tree, 'input').filter(i => i.props.type === 'range');
  assert.ok(ranges.length >= 3, 'three quick range inputs rendered');
  for (const r of ranges) assert.equal(r.props.disabled, true, 'quick sliders disabled while window pending');
  for (const r of ranges) r.props.onChange({ target: { value: '4000' } });
  assert.equal(wireCalls.length, 0, 'pending window refuses all quick slider writes');
  console.log('  ok - Dock quick sliders freeze while modelInfo window is loading');
}
