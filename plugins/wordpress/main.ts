import { definePlugin, SaffronError, type PluginContext, type Account, type PublishRequest, type PublishRecord, type ViewNode, type FetchInit } from '@saffron/plugin-api';
import { parse, images, toHtml } from '@saffron/markdown';
export interface WordPressAccount {id:string;site:string;username:string;prettyLinks:boolean}
export function normalizeSite(input:string): string {
 try { const u=new URL(/^[a-z]+:\/\//i.test(input.trim()) ? input.trim() : `https://${input.trim()}`); if(!['https:','http:'].includes(u.protocol) || u.username || u.password || u.search || u.hash) throw 0; return u.href.replace(/\/+$/,''); }
 catch {throw new SaffronError('invalid','站点地址无效');}
}
export function apiUrl(a:WordPressAccount,route:string,query:Record<string,string> = {}): string {
 const q=new URLSearchParams(query).toString();
 return a.prettyLinks ? `${a.site}/wp-json/wp/v2/${route}${q?'?'+q:''}` : `${a.site}/?rest_route=/wp/v2/${route}${q?'&'+q:''}`;
}
function auth(username:string,password:string) {const bytes=new TextEncoder().encode(username+':'+password);let text='';for(const b of bytes) text+=String.fromCharCode(b);return 'Basic '+btoa(text);}
function display(a:WordPressAccount): Account {return {id:a.id,label:`${a.username} · ${a.site.replace(/^https?:\/\//,'')}`};}
const failure=(code:string,message:string,detail?:string) => new SaffronError(code as any,message,detail);
export function createWordPress(ctx:PluginContext) {
 const accounts=async()=>await ctx.storage.get<WordPressAccount[]>('accounts') ?? [];
 async function fetchJson(url:string,init:FetchInit={}) {
  try{const response=await ctx.net.fetch(url,{...init,responseType:'text'});if(typeof response.body==='string'){try{response.body=JSON.parse(response.body);}catch{response.body=undefined;}}return response;} catch(e) {const err=e as SaffronError;if(err.code==='network') throw failure('network','无法连接网络',err.message);if(err.code==='timeout') throw failure('timeout','请求超时',err.message);throw e;}
 }
 async function request(a:WordPressAccount,password:string,route:string,init:FetchInit={},query:Record<string,string>={}) {
  const r=await fetchJson(apiUrl(a,route,query),{...init,headers:{Authorization:auth(a.username,password),...init.headers}});
  if(r.status<200 || r.status>=300) {
   let message=r.status===401?'应用密码无效':r.status===403?(route==='media'?'该账号没有上传文件的权限':'没有权限'):`WordPress 返回 ${r.status}${(r.body as any)?.message?'：'+(r.body as any).message:''}`;
   throw new SaffronError(r.status===404?'not_found':'network',message,undefined,{status:r.status});
  }
  return r;
 }
 async function verify(siteInput:string,username:string,password:string):Promise<WordPressAccount> {
  const site=normalizeSite(siteInput);username=username.trim();if(!username || !password) throw failure('invalid','请输入用户名和应用密码');
  let prettyLinks=true;let root;
  try{root=await fetchJson(site+'/wp-json/');}catch(e){if((e as SaffronError).code!=='invalid') throw e;}
  if(!root || root.status===404 || typeof root.body!=='object' || root.body===null) {prettyLinks=false;root=await fetchJson(site+'/?rest_route=/');}
  if(root.status<200 || root.status>=300 || !root.body || typeof root.body!=='object') throw failure('invalid','未找到 WordPress REST API');
  if(!(root.body as any).authentication?.['application-passwords']) throw failure('unsupported','需要 WordPress 5.6 及以上版本并启用应用密码');
  const a={id:`${username}@${site.replace(/^https?:\/\//,'')}`,site,username,prettyLinks};
  let user;try{user=await request(a,password,'users/me',{}, {context:'edit'});}catch(e){if((e as SaffronError).params?.status===401) throw failure('invalid','用户名或应用密码错误');throw e;}
  const caps=(user.body as any)?.capabilities;
  if(!caps?.publish_posts) throw failure('invalid','该账号没有发布文章的权限');
  if(!caps?.upload_files) throw failure('invalid','该账号不能上传图片（需要作者及以上角色）');
  return a;
 }
 async function settings() {ctx.ui.setView('settings',{type:'stack',gap:15,children:[{type:'list',items:(await accounts()).map(a=>({key:a.id,node:{type:'row',justify:'between',children:[{type:'text',text:display(a).label},{type:'button',id:'delete:'+a.id,label:'删除',variant:'text'}]}}))},{type:'button',id:'add',label:'添加账号'}]});}
 let dialogGeneration=0;
 async function addAccount(opts?:{windowId?:string}):Promise<Account|null> {
  const generation=++dialogGeneration;let alive=true;let saved:Account|null=null;let busy=false;
  const view=(values:Record<string,unknown>={},error?:string):ViewNode=>({type:'stack',gap:15,children:[{type:'input',id:'site',label:'站点地址',value:String(values.site??'')},{type:'input',id:'username',label:'用户名',value:String(values.username??'')},{type:'input',id:'password',label:'应用密码',secret:true,value:String(values.password??'')},...(error?[{type:'error',text:error} as ViewNode]:[])]});
  try {await ctx.ui.showDialog({title:'添加 WordPress 账号',view:view(),buttons:[{id:'cancel',label:'取消'},{id:'save',label:'校验并保存',variant:'primary'}],busyButton:'save',onBusyClick:async values=>{
   if(busy) return;busy=true;
   try {
    const a=await verify(String(values.site??''),String(values.username??''),String(values.password??''));
    if(!alive || generation!==dialogGeneration) return;
    try{await ctx.secrets.set('password:'+a.id,String(values.password));}catch(e){if((e as SaffronError).code==='unsupported') throw failure('unsupported','系统钥匙串不可用，无法保存应用密码');throw e;}
    if(!alive || generation!==dialogGeneration) return;
    const list=await accounts();if(!alive || generation!==dialogGeneration) return;
    await ctx.storage.set('accounts',[...list.filter(x=>x.id!==a.id),a]);
    saved=display(a);ctx.publish.notifyAccountsChanged('wordpress');await settings();
    if(alive && generation===dialogGeneration) ctx.ui.closeDialog({button:'save',values:{}});
   }catch(e){if(alive && generation===dialogGeneration) ctx.ui.updateDialog(view(values,(e as Error).message));}finally{busy=false;}
  }},opts);return saved;} finally {alive=false;}
 }
 async function terms(a:WordPressAccount,password:string,kind:'categories'|'tags',value:unknown) {
  const names=typeof value==='string'?[value]:Array.isArray(value)?value.filter((v):v is string=>typeof v==='string'):[];const ids:number[]=[];
  for(const name of names) {
   let found:any;
   for(let page=1;page<=5;page++) {const r=await request(a,password,kind,{}, {context:'view',per_page:'100',search:name,page:String(page)});const list=r.body as any[];found=list.find(t=>String(t.name).toLocaleLowerCase()===name.toLocaleLowerCase());if(found || list.length<100 || Number(r.headers['x-wp-totalpages']??5)<=page) break;}
   if(!found) {try{found=(await request(a,password,kind,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name})})).body;}catch(e){if((e as SaffronError).params?.status===403) throw failure('invalid',`该账号没有创建${kind==='categories'?'分类':'标签'}的权限，请先在 WordPress 中创建「${name}」`);throw e;}}
   ids.push(found.id);
  }return ids;
 }
 async function publish({article,account,options}:PublishRequest,progress:(text:string)=>void) {
  const a=(await accounts()).find(a=>a.id===account?.id);if(!a) throw failure('not_found','找不到该账号，请在设置中重新添加账号');
  const password=await ctx.secrets.get('password:'+a.id);if(!password) {ctx.publish.notifyAccountsChanged('wordpress');throw failure('not_found','找不到该账号的应用密码，请在设置中重新添加账号');}
  const pendingKey=`pending:${article.path}:${a.id}`;const pending=await ctx.storage.get<PublishRecord>(pendingKey);
  if(pending) {const history=await ctx.publishHistory.list(article.path);if(!history.some(h=>h.platform===pending.platform && h.account===pending.account && h.id===pending.id)) await ctx.publishHistory.add(article.path,pending);await ctx.storage.delete(pendingKey);}
  const tree=parse(article.body),refs=images(tree),rewrites=new Map<string,string>();let i=0;
  for(const {url} of refs) {
   const path=ctx.workspace.resolve(article.path,url);if(!path || rewrites.has(url)) continue;
   progress(`图片 ${++i}/${refs.filter(r=>ctx.workspace.resolve(article.path,r.url)).length}`);
   const data=await ctx.workspace.readFile(path);
   const digest=await crypto.subtle.digest('SHA-256',data.slice().buffer);const hash=Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
   const key=`media:${a.id}:${hash}`;let media=await ctx.storage.get<{url:string;mediaId:number;uploadedAt:string}>(key);
   if(!media) {const r=await request(a,password,'media',{method:'POST',body:{multipart:[{name:'file',fileName:path.split('/').pop(),data}]}});const m=r.body as any;if(!m?.source_url || !m.id) throw failure('invalid','WordPress 返回的媒体数据无效');media={url:m.source_url,mediaId:m.id,uploadedAt:new Date().toISOString()};try{await ctx.storage.set(key,media);}catch{/* Cache persistence must not fail a publish. */}}
   rewrites.set(url,media.url);
  }
  const categories=await terms(a,password,'categories',article.meta.categories),tags=await terms(a,password,'tags',article.meta.tags);
  const status=options.status??'publish';if(!['draft','publish'].includes(status)) throw failure('invalid','发布状态无效');
  const init={method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title:article.title,content:toHtml(tree,{rewriteImage:url=>rewrites.get(url)??url}),status,categories,tags})};
  const previous=(await ctx.publishHistory.list(article.path)).find(h=>h.platform==='wordpress' && h.account===a.id);
  let response;try{response=await request(a,password,previous?.id?'posts/'+encodeURIComponent(previous.id):'posts',init);}catch(e){if(previous?.id && (e as SaffronError).code==='not_found') response=await request(a,password,'posts',init);else throw e;}
  const post=response.body as any;if(!post?.id || (status==='publish' && !post.link)) throw failure('invalid','WordPress 返回的文章数据无效');
  const url=status==='publish'?post.link:`${a.site}/wp-admin/post.php?post=${post.id}&action=edit`;
  const record:PublishRecord={platform:'wordpress',account:a.id,id:String(post.id),url,status:status==='publish'?'公开':'草稿',at:new Date().toISOString()};
  try {await ctx.storage.set(pendingKey,record);await ctx.publishHistory.add(article.path,record);await ctx.storage.delete(pendingKey);}catch(e){throw failure('io','已发布成功，但写入发布记录失败，下次发布时会自动补写',(e as Error).message);}
  return {kind:'published',url} as const;
 }
 return {verify,publish,addAccount,settings,listAccounts:async()=>(await accounts()).map(display),async removeAccount(id:string) {await ctx.secrets.delete('password:'+id);await ctx.storage.set('accounts',(await accounts()).filter(a=>a.id!==id));ctx.publish.notifyAccountsChanged('wordpress');await settings();}};
}
export default definePlugin({async activate(ctx) {
 const wp=createWordPress(ctx);ctx.publish.registerTarget('wordpress',wp);ctx.commands.register('saffron.wordpress.addAccount',{run:()=>wp.addAccount()});
 ctx.ui.onAction('settings',async action=>{if(action.nodeId==='add') await wp.addAccount({windowId:action.windowId});if(action.nodeId.startsWith('delete:')) await wp.removeAccount(action.nodeId.slice(7));});await wp.settings();
}});
