import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import type {IncomingMessage} from 'node:http';
import type {WorkspaceDirectories} from '../../apps/host/workspace-directories.ts';
import {WorkspaceAppService} from '../../apps/host/workspace-apps/service.ts';
import {workspaceAppRequest} from '../../apps/host/workspace-apps/routes.ts';
import {createViffrMcpServer} from '../../apps/host/mcp/server.ts';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
const descriptor={type:'viffr-app',version:2,id:'counter',name:'Counter',entry:'counter/index.html',compute:'counter/compute.js',stateSchema:{type:'object',additionalProperties:false,properties:{count:{type:'number',minimum:0}}}};
async function fixture(t:import('node:test').TestContext){
  const root=await mkdtemp(join(tmpdir(),'workspace-apps-'));t.after(()=>rm(root,{recursive:true,force:true}));
  for(const id of ['one','two']){await mkdir(join(root,id,'counter'),{recursive:true});await writeFile(join(root,id,'counter.vapp'),JSON.stringify(descriptor));await writeFile(join(root,id,'counter/index.html'),'<h1>Counter</h1>');await writeFile(join(root,id,'counter/compute.js'),'globalThis.viffrCompute=s=>({double:(s.count??0)*2});');}
  return {root,service:new WorkspaceAppService(root,'one',join(root,'one'))};
}
test('workspace UI state persists, previews are read-only, schema and revision checks preserve edits',async t=>{
  const {root,service}=await fixture(t);assert.equal((await service.list()).length,1);
  const initial=await service.read('counter');assert.equal(initial.revision,0);
  const preview=await service.change('counter',{expectedRevision:0,patch:{count:3}},'AI',true);assert.deepEqual(preview.computed,{double:6});assert.equal((await service.read('counter')).revision,0);
  const saved=await service.change('counter',{expectedRevision:0,expectedDefinition:initial.definitionRevision,patch:{count:3}},'Human');assert.equal(saved.revision,1);
  await service.analysis('counter',{expectedRevision:1,text:'Reviewed'},'AI');assert.equal((await service.read('counter')).analysis?.text,'Reviewed');
  await assert.rejects(service.change('counter',{expectedRevision:0,patch:{count:4}},'AI'),/changed/);
  await assert.rejects(service.change('counter',{expectedRevision:1,patch:{count:-1}},'AI'),/schema/);
  const reloaded=await new WorkspaceAppService(root,'one',join(root,'one')).read('counter');assert.equal(reloaded.state.count,3);
  assert.equal((await new WorkspaceAppService(root,'two',join(root,'two')).read('counter')).revision,0);
  assert.equal((await service.change('counter',{expectedRevision:1,patch:{count:4}},'AI')).analysis,null);
  await service.analysis('counter',{expectedRevision:2,text:'Second review'},'AI');
  await writeFile(join(root,'one/counter/compute.js'),'globalThis.viffrCompute=s=>s.count*3;');
  assert.equal((await service.read('counter')).analysis,null);
  await assert.rejects(service.change('counter',{expectedRevision:2,expectedDefinition:initial.definitionRevision,patch:{}},'AI'),/changed/);
});
test('asset reads reject symlink files and symlink ancestors',async t=>{
  if(process.platform==='win32'){t.skip('Creating symlinks requires developer mode or privileges on Windows; native coverage remains pending.');return;}
  const {root,service}=await fixture(t);
  await rm(join(root,'one/counter/index.html'));await symlink(join(root,'two/counter/index.html'),join(root,'one/counter/index.html'));await assert.rejects(service.bundle('counter'),/regular/);
  await rm(join(root,'one/counter'),{recursive:true});await symlink(join(root,'two/counter'),join(root,'one/counter'));await assert.rejects(service.bundle('counter'),/links/);
});
test('official MCP client and UI routes share state, enforce workspace scope and read-only access',async t=>{
  const {root,service}=await fixture(t);
  const call=async<T>(path:string,input?:unknown):Promise<T>=>{
    const url=new URL(path,'http://host'),id=url.searchParams.get('workspaceId')!;
    const request=Readable.from(input===undefined?[]:[Buffer.from(JSON.stringify(input))]) as IncomingMessage;request.method=input===undefined?'GET':'POST';
    return await workspaceAppRequest(request,url,id,root,{find:(id:string)=>join(root,id)} as WorkspaceDirectories) as T;
  };
  for(const access of ['full','read-only'] as const){
    const server=createViffrMcpServer(call,'one',access),client=new Client({name:'app-test',version:'1'}),[a,b]=InMemoryTransport.createLinkedPair();
    t.after(async()=>{await client.close();await server.close();});await server.connect(b);await client.connect(a);
    const names=(await client.listTools()).tools.map(x=>x.name);assert.ok(names.includes('workspace_app_preview'));assert.equal(names.includes('workspace_app_update'),access==='full');
    const parse=(result:any)=>JSON.parse(result.content[0].text);
    const read=parse(await client.callTool({name:'workspace_app_read',arguments:{workspaceId:'one',appId:'counter'}}));
    const preview=await client.callTool({name:'workspace_app_preview',arguments:{workspaceId:'one',appId:'counter',expectedRevision:read.revision,patch:{count:5}}});assert.deepEqual(parse(preview).computed,{double:10});
    assert.equal((await client.callTool({name:'workspace_app_read',arguments:{workspaceId:'two',appId:'counter'}})).isError,true);
    const update=await client.callTool({name:'workspace_app_update',arguments:{workspaceId:'one',appId:'counter',expectedRevision:read.revision,patch:{count:5}}});
    if(access==='full'){assert.equal(parse(update).writer,'AI: app-test');assert.equal((await service.read('counter')).state.count,5);}else assert.equal(update.isError,true);
  }
});
