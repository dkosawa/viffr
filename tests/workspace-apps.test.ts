import test from 'node:test';
import assert from 'node:assert/strict';
import {parseViffrApp,localAppPath,mergeAppState,validateAppState} from '../packages/viffr-apps/index.ts';
import {computeApp} from '../apps/host/workspace-apps/compute.ts';
import {localAppDocument,permittedLocalAppMessage,LOCAL_APP_PROTOCOL} from '../apps/web/src/viffr-apps/local-bridge.ts';
test('local descriptors reject escaping, native alternate and reserved paths',()=>{
  for(const path of ['../secret','/root','C:/app','C:\\app','\\\\server\\app','app//x','app/./x','app/NUL.txt','app/end.','app/end ','app/x:stream'])assert.throws(()=>localAppPath(path),path);
  assert.equal(localAppPath('Tools/My app/index.html'),'Tools/My app/index.html');
  const app=parseViffrApp(JSON.stringify({type:'viffr-app',version:2,id:'counter',name:'Counter',entry:'counter/index.html'}));
  assert.equal(app.version,2);
});
test('merge patch preserves sibling inputs and rejects prototype keys, excessive depth and non-JSON numbers',()=>{
  assert.deepEqual(mergeAppState({inputs:{a:1,b:2},rows:[1],old:true},{inputs:{a:3},rows:[2],old:null}),{inputs:{a:3,b:2},rows:[2]});
  assert.throws(()=>mergeAppState({},JSON.parse('{"__proto__":{"bad":true}}')));
  assert.throws(()=>validateAppState({n:Infinity}));
  let deep:Record<string,unknown>={};for(let i=0;i<70;i++)deep={deep};assert.throws(()=>validateAppState(deep));
});
test('calculation interpreter has no Node globals or shared state and interrupts runaway code',async()=>{
  assert.deepEqual(await computeApp('globalThis.viffrCompute=s=>({double:s.n*2,node:typeof process,network:typeof fetch});',{n:4}),{double:8,node:'undefined',network:'undefined'});
  await computeApp('globalThis.secret=123;globalThis.viffrCompute=()=>1;',{});
  assert.equal(await computeApp('globalThis.viffrCompute=()=>typeof secret;',{}),'undefined');
  await assert.rejects(computeApp('while(true){}',{},20),/interrupted/);
  await assert.rejects(computeApp('globalThis.viffrCompute=async()=>1;',{}),/synchronous/);
  await assert.rejects(computeApp('globalThis.viffrCompute=()=>undefined;',{}));
});
test('local UI has network restrictions and a narrow message protocol',()=>{
  const doc=localAppDocument('<!doctype html><html><body>Hi</body></html>');
  assert.match(doc,/connect-src 'none'/);assert.match(doc,/form-action 'none'/);assert.match(doc,/Object.defineProperty/);
  assert.ok(permittedLocalAppMessage({protocol:LOCAL_APP_PROTOCOL,id:1,method:'preview',params:{patch:{}}}));
  for(const message of [{protocol:LOCAL_APP_PROTOCOL,id:1,method:'bundle'},{protocol:LOCAL_APP_PROTOCOL,id:1,method:'read',params:[]},{protocol:'other',id:1,method:'read'}])assert.equal(permittedLocalAppMessage(message),false);
});
