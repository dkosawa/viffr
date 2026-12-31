import { getQuickJS } from 'quickjs-emscripten';

/** A fresh WebAssembly interpreter per evaluation; no Node, I/O or module loader is exposed. */
export async function computeApp(source: string, state: Record<string, unknown>, milliseconds = 250): Promise<unknown> {
  if (Buffer.byteLength(source) > 512 * 1024) throw new Error('App calculation bundle exceeds 512 KiB.');
  const engine = await getQuickJS(), runtime = engine.newRuntime();
  runtime.setMemoryLimit(32 * 1024 * 1024); runtime.setMaxStackSize(512 * 1024);
  const deadline = Date.now() + milliseconds; runtime.setInterruptHandler(() => Date.now() > deadline);
  const context = runtime.newContext();
  try {
    // Capture JSON primitives before app code runs. No host callbacks are installed.
    const program = `(function(){const parse=JSON.parse, stringify=JSON.stringify;const input=parse(${JSON.stringify(JSON.stringify(state))});\n${source}\nif(typeof globalThis.viffrCompute!=='function')throw Error('Missing viffrCompute(state).');const result=globalThis.viffrCompute(input);if(result&&typeof result.then==='function')throw Error('Calculations must be synchronous.');return stringify(result);})()`;
    const result = context.evalCode(program, 'workspace-app-compute.js');
    if (result.error) { const failure = context.dump(result.error); result.error.dispose(); throw new Error(`App calculation failed: ${String(failure?.message ?? failure).slice(0,500)}`); }
    try {
      const output = context.getString(result.value);
      if (!output || Buffer.byteLength(output) > 2 * 1024 * 1024) throw new Error('Calculation must return JSON of at most 2 MiB.');
      return JSON.parse(output);
    } finally { result.value.dispose(); }
  } finally { context.dispose(); runtime.dispose(); }
}
