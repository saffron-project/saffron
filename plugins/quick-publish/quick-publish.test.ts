import {it,expect,vi} from 'vitest';
import {activateQuickPublish} from './main.js';
import type {PluginContext} from '@saffron/plugin-api';
it('excludes copy cards, confirms before network and keeps independent failure states',async()=>{
 const commands=new Map<string,any>();let view:any;let confirm='cancel';const run=vi.fn(async(id:string)=>{if(id==='bad')throw Error('失败');return {kind:'published',url:'url'};});
 const targets=[{id:'good',pluginId:'test.good',name:'Good',mode:'api',needsAccount:false},{id:'bad',pluginId:'test.bad',name:'Bad',mode:'api',needsAccount:false},{id:'copy',pluginId:'test.copy',name:'Copy',mode:'copy',needsAccount:false}];
 const cards=targets.map(t=>({id:t.id,targetId:t.id,accountId:null,options:{}}));
 const ctx={storage:{get:async()=>cards,set:vi.fn()},workspace:{current:async()=>({path:'a.md',title:'Article'}),onDidChangeCurrent:()=>({dispose(){}}),onDidChangeMeta:()=>({dispose(){}})},commands:{register:(id:string,def:any)=>{commands.set(id,def);return {setEnabled:vi.fn(),dispose(){}};}},publish:{list:async()=>targets,onDidChangeTargets:()=>({dispose(){}}),run},publishHistory:{list:async()=>[]},ui:{setView:(_:string,v:any)=>{view=v;},onAction:()=>({dispose(){}}),showDialog:vi.fn(async()=>({button:confirm,values:{}})),notify:vi.fn()}} as unknown as PluginContext;
 await activateQuickPublish(ctx);const command=commands.get('saffron.quick-publish.publishAll');await command.run();expect(run).not.toHaveBeenCalled();const spec=(ctx.ui.showDialog as any).mock.calls[0][0];expect(JSON.stringify(spec)).not.toContain('Copy');expect(spec.defaultButton).toBe('cancel');confirm='publish';await command.run();expect(run.mock.calls.map(c=>c[0]).sort()).toEqual(['bad','good']);expect(JSON.stringify(view)).toContain('失败');
});
